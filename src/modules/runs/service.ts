/**
 * Run CRUD + the rules around weather status (D-24) and the ±120s
 * duplicate window. Pure of request plumbing so the workers-pool tests
 * exercise it directly; server-fn glue lives in functions.ts.
 */
import { and, between, desc, eq, inArray, notInArray, sql } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../env";
import { outfitEntries, runs, userProfiles } from "../../db/schema-core";
import { roundCoordinate } from "../../lib/coords";
import { ControlRefusal } from "../../lib/control-refusal";
import { calendarDay, runZoneOf } from "../../lib/dates";
import { readInChunks } from "../../lib/chunked";
import type { Conditions, ManualSky, RunDraft } from "../../lib/contracts";
import { newUlid, ulidSchema } from "../../lib/ids";
import type { Ulid } from "../../lib/ids";
import type { CoreDb } from "./core-db";
import { bandMiddleC } from "../../lib/contracts/temperature";
import { pinPrimary } from "../../lib/sql/d1-session";
import { selectOwnedRow } from "../../lib/sql/owned";
import { isWithinRateLimit } from "../ops/limits";
import { answeredRow, keyRow, keyedRow, keyedTarget } from "../ops/create-keys";
import { guarded, runGuarded } from "../../lib/sql/batch-guard";
import { manualReadingsForRuns, observationsForRuns } from "../weather";
import type { WeatherReading } from "../weather";
import { canRetryWeather, canSetConditions } from "./run-conditions";
import { RUNS_LISTED, monthOf } from "./run-months";
import type { CutMonth } from "./run-months";
import { viewerZone } from "../notifications";
import { duplicateRunWhere, type Span } from "./overlap";

export type RunRow = typeof runs.$inferSelect;

/**
Weather is never typed by a human on the default path (D-24): indoor runs
never get conditions; outdoor runs with a location wait for the weather
module; outdoor runs with no resolvable location are immediately eligible
for the flagged manual-temp fallback.
*/
export function initialWeatherStatus(
  draft: Pick<RunDraft, "indoor" | "lat" | "lng">,
): "none" | "pending" | "failed" {
  if (draft.indoor) return "none";
  if (draft.lat !== undefined && draft.lng !== undefined) return "pending";
  return "failed";
}

/**
 * Where a run is stored as starting (STR-14): nowhere for an indoor run,
 * and otherwise its point rounded to the precision the weather works at —
 * before it is stored, which is also before it is sent, because the
 * provider is asked about the stored point. See `lib/coords.ts`.
 */
export function storedStart(draft: {
  indoor: boolean;
  lat?: number | undefined;
  lng?: number | undefined;
}): { lat: number | undefined; lng: number | undefined } {
  if (draft.indoor) return { lat: undefined, lng: undefined };
  return {
    lat: draft.lat === undefined ? undefined : roundCoordinate(draft.lat),
    lng: draft.lng === undefined ? undefined : roundCoordinate(draft.lng),
  };
}

/**
The first run `duplicateRunWhere` finds, if any.
*/
export async function findDuplicateRun(
  db: CoreDb,
  userId: string,
  span: Span,
): Promise<RunRow | undefined> {
  const rows = await db
    .select()
    .from(runs)
    .where(duplicateRunWhere(userId, span))
    .limit(1);
  return rows[0];
}

/**
 * How many runs one runner may type in a day, Try again on a run's
 * weather included (the owner, 2026-11-23: the same number as a day's run
 * files). A number the owner may retune.
 */
export const MANUAL_RUNS_PER_DAY = 30;

const DAY_S = 24 * 60 * 60;

/**
 * What a runner reads past the day's count: on the form for a new run,
 * and on a run's sheet for Try again. Literals, as the upload's are, and
 * a test pins each number to `MANUAL_RUNS_PER_DAY`.
 */
export const MANUAL_RUN_REFUSALS = {
  log: "That's all the runs you can type in today. You can log more tomorrow.",
  retry: "That's all the weather checks for today. You can try again tomorrow.",
} as const;

/**
 * Count one of the runner's typed runs or retries today, or refuse it
 * with the sentence they read.
 */
async function spendManualRun(
  db: CoreDb,
  userId: string,
  refusal: string,
): Promise<void> {
  const isWithin = await isWithinRateLimit(
    db,
    "manual-run-runner",
    userId,
    MANUAL_RUNS_PER_DAY,
    DAY_S,
  );
  if (!isWithin) throw new ControlRefusal(refusal);
}

/**
 * Where a run started, for the weather: its own point, else the runner's
 * saved place for an outdoor run with none (design doc 102, open question
 * 1), else nowhere.
 */
export async function withSavedPlace(
  db: CoreDb,
  userId: string,
  draft: Pick<RunDraft, "indoor" | "lat" | "lng">,
): Promise<Parameters<typeof storedStart>[0]> {
  const { indoor, lat, lng } = draft;
  if (indoor || (lat !== undefined && lng !== undefined)) {
    return { indoor, lat, lng };
  }
  const [profile] = await db
    .select({ lat: userProfiles.lat, lng: userProfiles.lng })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId))
    .limit(1);
  return {
    indoor,
    lat: profile?.lat ?? undefined,
    lng: profile?.lng ?? undefined,
  };
}

export interface CreatedRun {
  id: string;
  /**
  Wider than the set a fresh insert can produce, because the idempotent
  path returns an existing run whose weather may since have resolved.
  */
  weatherStatus: RunRow["weatherStatus"];
}

/**
Manual entry. Outdoor drafts without coordinates fall back to the user's
home location (design doc 102, open question 1) so the weather module can
still resolve conditions. Within `MANUAL_RUNS_PER_DAY` a runner; past
it, a `ControlRefusal` the form shows, and nothing is stored.
*/
export async function createManualRun(
  db: PrimaryCoreDb,
  userId: string,
  draft: RunDraft,
  idempotencyKey?: string,
): Promise<CreatedRun> {
  // Resubmission of a key we already have returns the run it made. A
  // double-click, a browser POST replay and a retry over a flaky
  // connection are indistinguishable from a genuine second submission
  // without one, and all three used to create a duplicate run.
  if (idempotencyKey !== undefined) {
    const answered = await keyedRun(db, userId, idempotencyKey);
    if (answered !== undefined) return answered;
  }
  // After the repeat's read, so a resent submission is not counted twice.
  await spendManualRun(db, userId, MANUAL_RUN_REFUSALS.log);
  const withHome = await withSavedPlace(db, userId, draft);
  const weatherStatus = initialWeatherStatus(withHome);
  const id = newUlid();
  const insert = db.insert(runs).values({
    id,
    userId,
    source: "manual",
    startedAt: draft.startedAt,
    durationS: draft.durationS,
    distanceM: draft.distanceM,
    ...storedStart(withHome),
    indoor: draft.indoor,
    effort: draft.effort,
    title: draft.title,
    weatherStatus,
    idempotencyKey,
  });
  if (idempotencyKey === undefined) {
    await insert;
    return { id, weatherStatus };
  }
  const keyed = { userId, kind: "run", key: idempotencyKey } as const;
  const made = await runGuarded(db, [
    // First, so a copy of this press racing past the read above finds the
    // key taken and logs nothing (design 325).
    ...guarded(
      db,
      keyRow(db, { ...keyed, targetId: id, while: sql`1` }),
      "run-key",
    ),
    insert,
  ]);
  return made.ok
    ? { id, weatherStatus }
    : answeredRun(db, userId, await keyedTarget(db, keyed));
}

/**
 * The run a save's key made, if one has (`keyedRow`): refused when it has
 * gone since; nothing for a key that made none.
 */
async function keyedRun(
  db: PrimaryCoreDb,
  userId: string,
  idempotencyKey: string,
): Promise<CreatedRun | undefined> {
  const run = await keyedRow(db, runs, {
    userId,
    kind: "run",
    key: idempotencyKey,
  });
  return run === undefined ? undefined : createdRunOf(run);
}

/**
 * The run a key made, for a press that repeats it: refused when the run
 * has gone since (`answeredRow`).
 */
async function answeredRun(
  db: PrimaryCoreDb,
  userId: string,
  runId: string | undefined,
): Promise<CreatedRun> {
  return createdRunOf(await answeredRow(db, runs, userId, runId));
}

function createdRunOf(run: typeof runs.$inferSelect): CreatedRun {
  return { id: run.id, weatherStatus: run.weatherStatus };
}

/**
 * What R1's save needs to ask for the run's weather without making the
 * runner wait for it: `modules/weather`'s `attachObservation`, what keeps
 * the Worker alive past the response (`waitUntil`, from `src/env`), and
 * where a failure is reported (`ops`'s `captureException`).
 */
export interface WeatherOnSave {
  readonly attach: WeatherWrites["attach"];
  readonly keepAlive: (work: Promise<unknown>) => void;
  readonly report: (error: unknown, context: Record<string, string>) => void;
}

/**
 * Ask for a saved run's weather without making its runner wait, when it is
 * still owed any: `saveManualRun` says why losing the attempt is safe.
 */
export function askForWeather(
  run: CreatedRun,
  userId: string,
  weather: WeatherOnSave,
): void {
  if (run.weatherStatus !== "pending") return;
  const runId = ulidSchema.parse(run.id);
  weather.keepAlive(
    (async () => {
      try {
        await weather.attach(runId);
      } catch (error: unknown) {
        weather.report(error, { surface: "runs.attachOnSave", runId, userId });
      }
    })(),
  );
}

/**
 * R1's save: the run, then its weather asked for after the answer.
 *
 * The attempt is not awaited. It is one provider call per hour the run
 * spans (design 054), each with a ten-second timeout, and the runner is
 * already on to picking the kit. The run is stored `pending` first, and
 * that marker is what makes losing the attempt safe: a Worker that dies
 * before it lands, or a provider that is down, leaves a run the hourly
 * retry re-drives (law 8c — the observation lives in the other database).
 * A resubmission whose run is still pending asks again, which the attach
 * makes harmless (law 1).
 *
 * Never fails the save (law 5): a failed attempt is reported, and the
 * marker stays.
 */
export async function saveManualRun(
  db: PrimaryCoreDb,
  userId: string,
  draft: RunDraft,
  idempotencyKey: string | undefined,
  weather: WeatherOnSave,
): Promise<CreatedRun> {
  const created = await createManualRun(db, userId, draft, idempotencyKey);
  askForWeather(created, userId, weather);
  return created;
}

export async function getRun(
  db: CoreDb,
  userId: string,
  runId: string,
): Promise<RunRow | undefined> {
  return selectOwnedRow(db, runs, { id: runId, userId });
}

/**
 * How many runs a runner has — what disconnecting Strava keeps (T3b: "All
 * 186 runs, their outfits and verdicts"). Counted on `runs_user_started`.
 */
export async function countRuns(db: CoreDb, userId: string): Promise<number> {
  return db.$count(runs, eq(runs.userId, userId));
}

/**
 * A run's conditions as a screen draws them: the temperature, how wet, and
 * the zone the run's date is written in. Manual conditions included — a
 * runner who set a band sees it — and marked, so they read "SET BY YOU".
 */
export interface RunConditions extends Required<Pick<Conditions, "timeZone">> {
  tempC: number;
  feelsLikeC: number;
  humidity: number;
  windKph: number;
  precipMm: number;
  condition: string;
  isSetByYou: boolean;
  /**
   * The sky the runner picked in R2b, when they set the conditions and
   * the sheet asked (round 26, item 2). Never on a real reading.
   */
  sky: ManualSky | undefined;
}

/**
 * A reading as a screen draws it. Whether the runner set it is the caller's
 * to say: it knows which read the reading came from, and only the band
 * read finds a hand-set one.
 */
function asRunConditions(
  reading: Omit<WeatherReading, "source">,
  isSetByYou: boolean,
): RunConditions {
  return {
    tempC: reading.tempC,
    feelsLikeC: reading.feelsLikeC,
    humidity: reading.humidity,
    windKph: reading.windKph,
    precipMm: reading.precipMm,
    condition: reading.condition,
    timeZone: reading.timeZone,
    isSetByYou,
    sky: reading.sky,
  };
}

/**
 * What the runs list and run detail need of a run beyond its row: its
 * conditions, and its entry — a run with a verdict opens D, one with only
 * a kit opens A3 (round 22, R: *"A run with a verdict opens D; these are
 * the runs that aren't entries yet"*).
 */
export interface RunSummary {
  id: string;
  source: RunRow["source"];
  startedAt: number;
  durationS: number;
  distanceM: number;
  indoor: boolean;
  weatherStatus: RunRow["weatherStatus"];
  /**
  Whether R2b may be offered — see `canSetConditions`.
  */
  canSetConditions: boolean;
  /**
   * Whether the run has a place to ask the weather about. Without one, R
   * says so (Round 62 · 354) and R2b offers no Try again.
   */
  hasPlace: boolean;
  conditions: RunConditions | undefined;
  entryId: string | undefined;
  hasVerdict: boolean;
  /**
  The verdict itself, −2..+2, for the list's mark (Round 55 · 235).
  */
  verdict: number | undefined;
  /**
  Who to credit for the run's data (G1); only a Garmin run has one.
  */
  deviceName: string | undefined;
  /**
   * The clock the run's start reads on, on every screen (P2a-02): the run's
   * own zone, from its observation (R-96), else its runner's own clock
   * (their place's zone, else their device's, #1110), else none, which a
   * screen prints as UTC and says so. The device's zone is the one its
   * cookie brought the server, never the browser's own at render: the
   * list and run detail render on the server, and the parsed card and the
   * duplicate receipt once said one time while they said another.
   */
  clockZone: string | undefined;
}

function summaryOf(
  run: RunRow,
  entry: { id: string; verdict: number | null } | undefined,
  conditions: RunConditions | undefined,
  homeZone: string | undefined,
): RunSummary {
  return {
    id: run.id,
    source: run.source,
    startedAt: run.startedAt,
    durationS: run.durationS,
    distanceM: run.distanceM,
    indoor: run.indoor,
    weatherStatus: run.weatherStatus,
    deviceName: run.deviceName ?? undefined,
    canSetConditions: canSetConditions(run),
    hasPlace: run.lat !== null && run.lng !== null,
    conditions,
    entryId: entry?.id,
    hasVerdict: entry?.verdict != undefined,
    verdict: entry?.verdict ?? undefined,
    clockZone: runZoneOf(conditions?.timeZone, homeZone),
  };
}

/**
 * The entries these runs have, by run id. One read, owner-scoped, in
 * chunks under D1's parameter cap; `entries_run` is UNIQUE, so a run has
 * at most one.
 */
async function entriesByRun(
  db: CoreDb,
  userId: string,
  runIds: readonly string[],
): Promise<Map<string, { id: string; verdict: number | null }>> {
  const rows = await readInChunks([...runIds], (chunk) =>
    db
      .select({
        id: outfitEntries.id,
        runId: outfitEntries.runId,
        verdict: outfitEntries.verdict,
      })
      .from(outfitEntries)
      .where(
        and(
          eq(outfitEntries.userId, userId),
          inArray(outfitEntries.runId, chunk),
        ),
      ),
  );
  return new Map(rows.map((row) => [row.runId, row]));
}

/**
 * Each run's conditions, as the list and run detail show them.
 *
 * `DIALED_WEATHER` is a second database, so this is correlated in code,
 * never joined (CLAUDE.md, D1's one exception). Two reads: the real
 * observation at each run's cell, and the band each run's runner set, by
 * run id.
 *
 * **A band wins, and is only ever its own run's.** It is what the runner
 * chose for this run, so a real reading someone else's run later fetched
 * into the same cell does not replace it; and it is read by run, never by
 * cell, so it never reaches anyone else's run (B1).
 *
 * From the weather primary: the runner may have just set the band, or a
 * retry fetched the reading, and only core carries a bookmark (#2248).
 */
async function conditionsFor(
  list: readonly RunRow[],
): Promise<Map<string, RunConditions | undefined>> {
  pinPrimary("weather");
  const ids = list.map((run) => ulidSchema.parse(run.id));
  // Any length: the weather read chunks itself under D1's parameter cap.
  const [observations, bands] = await Promise.all([
    observationsForRuns(ids),
    manualReadingsForRuns(ids),
  ]);
  const conditions = new Map<string, RunConditions | undefined>();
  for (const [runId, observation] of observations) {
    conditions.set(runId, asRunConditions(observation, false));
  }
  for (const [runId, band] of bands) {
    conditions.set(runId, asRunConditions(band, true));
  }
  return conditions;
}

/**
 * Runs as the screens draw them: their conditions and their entries, read
 * for the whole list at once.
 */
async function summariesOf(
  db: CoreDb,
  userId: string,
  list: readonly RunRow[],
): Promise<RunSummary[]> {
  const [entries, conditions, home] = await Promise.all([
    entriesByRun(
      db,
      userId,
      list.map((run) => run.id),
    ),
    conditionsFor(list),
    viewerZone(db, userId),
  ]);
  return list.map((run) =>
    summaryOf(run, entries.get(run.id), conditions.get(run.id), home.homeZone),
  );
}

/**
 * One run, as run detail and A1 draw it — read exactly as the list reads
 * it, so a run never says one thing in the list and another on its page.
 */
export async function summaryOfRun(
  db: CoreDb,
  userId: string,
  run: RunRow,
): Promise<RunSummary | undefined> {
  const [summary] = await summariesOf(db, userId, [run]);
  return summary;
}

/**
 * The runs list (round 22, "R Runs list"): the runner's last fifty runs,
 * newest first, each with the badge its conditions earn and the door its
 * entry opens. Covered by `runs(user_id, started_at)`.
 */
export async function listRunSummaries(
  db: CoreDb,
  userId: string,
  shown: number = RUNS_LISTED,
): Promise<RunSummary[]> {
  const list = await db
    .select()
    .from(runs)
    .where(eq(runs.userId, userId))
    .orderBy(desc(runs.startedAt))
    .limit(shown);
  return summariesOf(db, userId, list);
}

/**
 * The runs list as R58·299 draws it: the newest `shown` runs, how many
 * there are in all (for "Show 50 more" and the end line), and the oldest
 * listed month counted whole when the list stops inside it.
 */
export interface RunListPage {
  runs: RunSummary[];
  total: number;
  cutMonth: CutMonth | undefined;
}

export async function listRunPage(
  db: CoreDb,
  userId: string,
  shown: number,
): Promise<RunListPage> {
  const [listed, total] = await Promise.all([
    listRunSummaries(db, userId, shown),
    countRuns(db, userId),
  ]);
  return {
    runs: listed,
    total,
    cutMonth: await cutMonthOf(db, userId, listed, total),
  };
}

/**
 * How far before the oldest listed run its month can still reach: a month
 * is at most 31 days, and a run's own clock is within a day of UTC.
 */
const MONTH_REACH_S = 32 * 86_400;

/**
 * The cut month's whole count. Only the oldest listed month can be cut:
 * the list is newest first, so every month above it is listed whole. Its
 * other runs are the ones at or before the oldest listed run's start and
 * within a month of it, each read on its own clock as the list reads its
 * own (P2a-02), so a run near midnight lands in the month it was run in.
 */
async function cutMonthOf(
  db: CoreDb,
  userId: string,
  listed: readonly RunSummary[],
  total: number,
): Promise<CutMonth | undefined> {
  const oldest = listed.at(-1);
  if (oldest === undefined || listed.length >= total) return undefined;
  const month = monthOf(oldest);
  const ids = new Set(listed.map((run) => run.id));
  const window = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.userId, userId),
        between(
          runs.startedAt,
          oldest.startedAt - MONTH_REACH_S,
          oldest.startedAt,
        ),
      ),
    );
  // In code, not SQL, for two reasons. The listed runs the window holds
  // are only the oldest and any started the same second (newest first),
  // so the id filter throws away a row or two. And a run's clock comes
  // from its observation, in DIALED_WEATHER, a join D1 cannot express.
  const before = window.filter((run) => !ids.has(run.id));
  const [conditions, home] = await Promise.all([
    conditionsFor(before),
    viewerZone(db, userId),
  ]);
  const isInMonth = (run: {
    startedAt: number;
    clockZone: string | undefined;
  }): boolean => monthOf(run) === month;
  const count =
    listed.filter((run) => isInMonth(run)).length +
    before.filter((run) =>
      isInMonth({
        startedAt: run.startedAt,
        clockZone: runZoneOf(conditions.get(run.id)?.timeZone, home.homeZone),
      }),
    ).length;
  return { month, count };
}

/**
One run, as run detail draws it; nothing when it is not this runner's.
*/
export async function getRunSummary(
  db: CoreDb,
  userId: string,
  runId: string,
): Promise<RunSummary | undefined> {
  const run = await getRun(db, userId, runId);
  return run === undefined ? undefined : summaryOfRun(db, userId, run);
}

/**
 * The weather module's two writes, handed in so the rules around them can
 * be tested against a fake as well as the real thing. Both are
 * `modules/weather`'s own (`attachObservation`, `recordManualObservation`);
 * neither throws on a provider failure — a run the provider cannot answer
 * for stays `pending`, which is the reconciliation marker the hourly cron
 * re-drives (law 8c).
 */
export interface WeatherWrites {
  /**
   * What the attempt came to — `attachObservation`'s outcome: "attached",
   * "manual" or "skipped-resolved" when the run's conditions are settled,
   * anything else when they are not.
   */
  attach: (runId: Ulid) => Promise<string>;
  record: (runId: Ulid, tempC: number, sky: ManualSky) => Promise<void>;
}

/**
 * Ask for a run's weather again: back to `pending`, then one attempt now.
 * A gap between the two heals itself — `pending` is what the cron reads.
 */
async function refetchWeather(
  db: CoreDb,
  weather: Pick<WeatherWrites, "attach">,
  runId: string,
): Promise<void> {
  await db
    .update(runs)
    .set({ weatherStatus: "pending" })
    .where(eq(runs.id, runId));
  await weather.attach(ulidSchema.parse(runId));
}

/**
 * The shape both of R2b's mutations share: load the run, refuse if it is
 * not this runner's or `isEligible` refuses it, otherwise make the write.
 * Extracted because the two calls were the same guard around a different
 * write, not two decisions.
 */
async function didWriteEligibleRun(
  db: CoreDb,
  run: { userId: string; runId: string },
  isEligible: (row: RunRow) => boolean,
  write: () => Promise<void>,
): Promise<boolean> {
  const found = await getRun(db, run.userId, run.runId);
  if (found === undefined || !isEligible(found)) return false;
  await write();
  return true;
}

/**
 * R2b's "Try again": the weather gave up on this run, and the runner asks
 * once more. Only for a run with a place to ask about (`canRetryWeather`);
 * false otherwise. Each
 * try is one of the day's `MANUAL_RUNS_PER_DAY`; past it, a
 * `ControlRefusal`, and the run stays as it was.
 */
export async function didRetryRunWeather(
  db: CoreDb,
  weather: Pick<WeatherWrites, "attach">,
  userId: string,
  runId: string,
): Promise<boolean> {
  return didWriteEligibleRun(
    db,
    { userId, runId },
    canRetryWeather,
    async () => {
      await spendManualRun(db, userId, MANUAL_RUN_REFUSALS.retry);
      await refetchWeather(db, weather, runId);
    },
  );
}

/**
 * R2b's "Set conditions": the runner picks a band, and the run is dated
 * into it with `source='manual'` — excluded from every aggregate, never a
 * number anyone typed (D-24, round 22). A run with no place takes one too
 * (Round 62 · 354). False for a run R2b may not be offered for, which
 * includes one whose weather has since arrived.
 */
export async function didSetRunConditions(
  db: CoreDb,
  weather: Pick<WeatherWrites, "record">,
  userId: string,
  runId: string,
  pick: { bandFloorC: number; sky: ManualSky },
): Promise<boolean> {
  return didWriteEligibleRun(db, { userId, runId }, canSetConditions, () =>
    weather.record(
      ulidSchema.parse(runId),
      bandMiddleC(pick.bandFloorC),
      pick.sky,
    ),
  );
}

/**
 * What A1's correction did: the run moved; the weather for the new time
 * could not be had, so nothing moved; or the request was refused (not this
 * runner's run, or another day).
 */
export type RetimeOutcome = "moved" | "no-weather" | "refused";

/**
 * Whether a correction keeps its new start: the weather for it is in (or
 * set by the runner), or it is owed rather than refused — `awaiting-hours`,
 * an hour too recent to fetch yet (D-156), which the hourly cron fills
 * once it settles. Undoing that move would refuse every correction to a
 * run that just ended, and say the weather failed when nothing was asked.
 * `skipped-resolved` is another call for the same start, or the cron,
 * having settled the run first (#2248).
 */
const MOVE_KEEPING_OUTCOMES: ReadonlySet<string> = new Set([
  "attached",
  "manual",
  "awaiting-hours",
  "skipped-resolved",
]);

function isMoveKept(outcome: string): boolean {
  return MOVE_KEEPING_OUTCOMES.has(outcome);
}

/**
 * A1's one correction (round 20; round 26, item 1): the run started at
 * another time **on the same day** — the date is fixed, and it is checked
 * here, in the zone the card read the time in, not only drawn fixed. The
 * start becomes `startedAt`, and a run with a place to look the weather up
 * at has it asked for again at the new hour. Weather itself is never
 * edited.
 *
 * **A run never carries a time whose weather we lack** (round 26). If the
 * provider cannot answer for the new hour, the start and the status go
 * back to what they were — the old hour's observation is still in the
 * cache, so the old conditions come back with them — and the answer says
 * so, for the runner to try again. The revert only applies while the run
 * is still at the new start and unsettled, so it never undoes a retry of
 * the same correction that got its weather in the meantime. An hour too
 * recent to fetch is not weather we lack but weather not yet asked for
 * (D-156): the move stands and the run stays `pending` for the cron.
 *
 * The revert is a second write, and the two cannot be one batch: the
 * attach between them is another database (law 8c). If the worker dies in
 * between, the run is left `pending` at the new time, which the hourly
 * weather retry re-drives — the reconciliation marker doing its job.
 *
 * **Absolute, so a retry is harmless** (law 8b). A start already where it
 * was asked to be is the first call having landed. If that call is still
 * getting its weather, this one asks too — and answers with what it got
 * rather than "moved", so a retry cannot report a move the first call is
 * about to undo.
 *
 * **Held to the start the card showed** (#1832): a run at neither that
 * start nor the one asked for has been corrected since, so a late
 * duplicate is refused and leaves it. The write itself asks, so a
 * correction that lands after the read is left too.
 */
export async function retimeRun(
  db: PrimaryCoreDb,
  weather: Pick<WeatherWrites, "attach">,
  userId: string,
  request: { runId: string; startedAt: number; shownStartedAt: number },
): Promise<RetimeOutcome> {
  const { runId, startedAt, shownStartedAt } = request;
  const run = await getRun(db, userId, runId);
  if (run === undefined) return "refused";
  const asShownOrMoved = and(
    eq(runs.id, runId),
    inArray(runs.startedAt, [shownStartedAt, startedAt]),
  );
  // The day is the one the run is drawn on: its conditions' zone, else
  // the runner's home zone, else UTC, read as run detail reads it, from
  // the weather primary: it decides the write.
  const summaries = await summariesOf(db, userId, [run]);
  const [zone] = summaries.map((summary) => summary.clockZone);
  if (calendarDay(startedAt, zone) !== calendarDay(run.startedAt, zone)) {
    return "refused";
  }
  const isLocated = run.lat !== null && run.lng !== null;
  if (!isLocated) {
    const moved = await db
      .update(runs)
      .set({ startedAt })
      .where(asShownOrMoved)
      .returning({ id: runs.id });
    return moved.length > 0 ? "moved" : "refused";
  }
  if (startedAt === run.startedAt && run.weatherStatus !== "pending") {
    return "moved";
  }
  // One write: the new start and the marker that says its weather is owed.
  const asked = await db
    .update(runs)
    .set({ startedAt, weatherStatus: "pending" })
    .where(asShownOrMoved)
    .returning({ id: runs.id });
  if (asked.length === 0) return "refused";
  if (isMoveKept(await weather.attach(ulidSchema.parse(runId)))) {
    return "moved";
  }
  // Put it back, unless a retry settled it meanwhile. For a call that did
  // not move the run, this writes back what was already there.
  const putBack = await db
    .update(runs)
    .set({ startedAt: run.startedAt, weatherStatus: run.weatherStatus })
    .where(
      and(
        eq(runs.id, runId),
        eq(runs.startedAt, startedAt),
        notInArray(runs.weatherStatus, ["attached", "manual"]),
      ),
    )
    .returning({ id: runs.id });
  if (putBack.length > 0) return "no-weather";
  // Nothing to put back: a retry settled it at the new start, so the move
  // stood, unless another correction has moved the run since.
  const now = await getRun(db, userId, runId);
  return now?.startedAt === startedAt ? "moved" : "no-weather";
}
