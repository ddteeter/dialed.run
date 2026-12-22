/**
 * The run-facing half of the module: attach conditions to a run (from the
 * import/manual-entry pipelines), the manual-temp fallback (D-24), and the
 * hourly retry cron. All three funnel through `resolveAndAttach`, which is
 * the idempotent unit — re-invoking it on an already-resolved run is a
 * no-op (CLAUDE.md resilience law 1).
 */
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { gaveUpClear, gaveUpUpsert } from "../ops/gave-up";
import { gaveUp, idempotencyKeys, imports, runs } from "../../db/schema-core";
import { primaryCoreDb } from "../../env";
import { pinPrimary } from "../../lib/sql/d1-session";
import type { ManualSky } from "../../lib/contracts";
import { ulidSchema, type Ulid } from "../../lib/ids";
import { isWeatherBudgetSpent, runnerWeatherBudget } from "./budget";
import type { SpendWeatherCall } from "./budget";
import { weatherProvider } from "./provider";
import {
  clearWeatherHalves,
  weatherHalfStatements,
} from "./run-conditions-copy";
import {
  runHourKeys,
  lastSampledHourBucket,
  cacheKeyFor,
  findManualBand,
  findObservationRow,
  upsertManualBand,
  upsertRealObservation,
  type CacheKey,
} from "./store";

import { nowSeconds } from "../../lib/now";
type WeatherStatus = (typeof runs.$inferSelect)["weatherStatus"];

const RETRY_BATCH_SIZE = 50;
const HOUR_SECONDS = 60 * 60;
const FAIL_AFTER_SECONDS = 5 * HOUR_SECONDS;

/**
 * How long after an hour ends its weather is final enough to cache (D-156).
 *
 * The cache is shared — every runner in the cell that hour reads the same
 * row — and it is never refreshed, so whatever the first fetch got is that
 * hour's weather for good, and the training signal the Call will learn
 * from. Visual Crossing answers for the current or just-finished hour with
 * a value that can still be partly forecast, blended in until its station
 * observations arrive. Two hours is the margin the owner accepted for
 * those to settle; a run saved sooner attaches the hours already settled
 * and the hourly retry cron fills the rest.
 */
const SETTLE_MARGIN_SECONDS = 2 * HOUR_SECONDS;

/**
 * When an hour's weather may be fetched: the hour's end, plus the margin.
 */
function settlesAt(hourBucket: number): number {
  return (hourBucket + 1) * HOUR_SECONDS + SETTLE_MARGIN_SECONDS;
}

/**
 * Why a run's conditions gave up, for its Gave up row. The cron keeps no
 * error — a provider failure is logged and the run left `pending` — so
 * what it can say is how long it tried; the logs have the rest.
 */
const WEATHER_GAVE_UP_REASON =
  "No weather came back for this run in five hours of hourly tries.";

/**
 * The same, for a run the cron fails on its first pass already past the
 * window: an operator's Retry (which puts it back to `pending`), or a run
 * logged by hand so long after it ran that its window had already closed.
 * Either way it had one
 * try, and saying "five hours of hourly tries" again would be untrue.
 */
const WEATHER_LATE_TRY_REASON =
  "No weather came back for this run on its latest try, made after its five-hour window had closed.";

/**
 * What a give-up says and counts, by how long the run's window has been
 * open (`windowOpensAt`) when the cron fails it.
 *
 * The cron fails a run on its first pass at or past five hours, so a run
 * that was pending all along is failed before its window is six hours
 * old, having had about five hourly goes. One failed later than that was not pending
 * all along — it came back after a give-up, or entered late — and had the
 * one go this pass made. A run already listed adds that to its tries
 * (`gaveUpUpsert`), so a retried run counts one more, not five.
 */
function giveUpFact(age: number): { reason: string; tries: number } {
  return age < FAIL_AFTER_SECONDS + HOUR_SECONDS
    ? {
        reason: WEATHER_GAVE_UP_REASON,
        tries: FAIL_AFTER_SECONDS / HOUR_SECONDS,
      }
    : { reason: WEATHER_LATE_TRY_REASON, tries: 1 };
}

/**
 * Resolved means "this run's conditions are settled" — a real observation
 * or a temperature a human typed. Both callers below need the same answer
 * and it was written out twice; the two copies are what would let a third
 * status join one of them and not the other.
 */
function isResolved(status: WeatherStatus): boolean {
  return status === "attached" || status === "manual";
}

/**
 * Write a run's weather status. A run that resolves — fetched, or a band
 * its runner typed — is off the Desk's Gave up in the same batch (R-119),
 * whichever path resolved it: the hourly cron, an operator's Retry, R2b.
 *
 * The same batch writes weather's half of the run's copy in core
 * (`run_conditions`, D-175), so a settled run and its copy are one fact.
 * Both callers pinned the weather primary first, so the derivation reads
 * the observation they just wrote.
 */
async function setStatus(
  runId: Ulid,
  status: WeatherStatus,
  sampled?: SampledTimes,
): Promise<void> {
  const db = primaryCoreDb();
  // batch-unguarded -- a run retimed while its hours were fetched stays
  // `pending` (design 278): the hourly cron settles it for the hours it now
  // has, and rewrites the copy this batch leaves
  const update = db
    .update(runs)
    .set({ weatherStatus: status })
    .where(
      and(
        eq(runs.id, runId),
        stillAt(sampled),
        isResolved(status) ? undefined : stillOwed(),
      ),
    );
  if (!isResolved(status)) {
    await update;
    return;
  }
  const copy = await weatherHalfStatements(db, runId);
  await db.batch([update, gaveUpClear(db, "weather", runId), ...copy]);
}

/**
 * Whether the run's conditions are still owed as the status write runs. Two
 * attempts can be out at once (a repeat of the save asks again), and one
 * that failed must not put back to `pending` a run the other, or its
 * runner's own band, has settled since.
 */
function stillOwed(): SQL | undefined {
  return and(
    ne(runs.weatherStatus, "attached"),
    ne(runs.weatherStatus, "manual"),
  );
}

/**
The start and length of a run that an attach fetched hours for.
*/
type SampledTimes = Readonly<{ startedAt: number; durationS: number }>;

/**
 * Whether the run is still at the times its hours were fetched for, read
 * when the status write runs (design 278). A retime while the provider
 * answered sets the run back to `pending` for its new hours, and the
 * attempt that fetched the old ones must not settle it over that: its
 * write misses, and the hourly cron settles the run for the hours it now
 * has. Nothing to hold to when nothing was fetched.
 */
function stillAt(sampled: SampledTimes | undefined): SQL | undefined {
  return sampled === undefined
    ? undefined
    : and(
        eq(runs.startedAt, sampled.startedAt),
        eq(runs.durationS, sampled.durationS),
      );
}

/**
 * What an attach attempt did. Returned rather than swallowed: three of the
 * seven outcomes are degradations (law 5 — a weather failure never fails the
 * run), and a caller that cannot tell "attached" from "pending" has no way
 * to report or count them. The retry cron counts on these, and the strings
 * are what a tail log shows.
 */
type AttachOutcome =
  | "attached"
  | "manual"
  | "pending"
  // Pending because its runner's day's budget is spent, not because the
  // provider failed: the cron fails it at the window's end without
  // listing it on the Desk's Gave up.
  | "budget-spent"
  // Every settled hour is in, and at least one hour has not settled yet
  // (D-156): the run stays `pending` for the cron, which is not a failure.
  | "awaiting-hours"
  | "skipped-no-location"
  | "skipped-resolved"
  | "skipped-not-found";

/**
 * Core idempotent unit. Returns what happened rather than throwing on a
 * degraded path — only genuinely unexpected errors (e.g. a DB failure)
 * propagate; a weather-provider outage never does (law 5).
 */
// fallow-ignore-next-line code-duplication -- the same one-line run read with different failure handling: one warns and skips, the other throws
async function resolveAndAttach(runId: Ulid): Promise<AttachOutcome> {
  // The cache read decides whether to fetch and what the run links to, so
  // it reads the primary (D-123, design 143); outside a request it is
  // the primary anyway.
  pinPrimary("weather");
  const [run] = await primaryCoreDb()
    .select()
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);
  if (!run) {
    console.warn("[weather] attach: run not found", { runId });
    return "skipped-not-found";
  }
  if (isResolved(run.weatherStatus)) {
    return "skipped-resolved";
  }
  if (run.indoor || run.lat === null || run.lng === null) {
    console.warn("[weather] attach: no-op (indoor or no location)", {
      runId,
      indoor: run.indoor,
    });
    return "skipped-no-location";
  }

  // The run's own band, if its runner set one, is its conditions — the
  // same answer every reader gives. Checked here as well so a run with a
  // band that is re-driven (a retime, a status write that was lost after
  // the band landed) settles as `manual` rather than fetching over it.
  if ((await findManualBand(runId)) !== undefined) {
    await setStatus(runId, "manual");
    return "manual";
  }

  // Only the hours that have settled (D-156). They are a prefix of the
  // walk — a later hour ends later — so the indexes below are still each
  // hour's offset from the start. What is left over stays owed: the run
  // keeps `pending`, and the hourly cron asks again once it settles.
  const keys = runHourKeys(run.lat, run.lng, run.startedAt, run.durationS);
  const now = nowSeconds();
  const settled = keys.filter((key) => settlesAt(key.hourBucket) <= now);
  let outcome: AttachOutcome =
    settled.length === keys.length ? "attached" : "awaiting-hours";
  try {
    // Sample every hour the run spans, not just its start.
    //
    // A 9-11am run resolved only at 09:00 is remembered as a 4 degree run
    // even if it finished at 12. The verdict covers the whole run, so the
    // model would learn that 4 degrees means overdressed — which poisons
    // the signal the call epic is built on rather than merely displaying a
    // stale number. People also judge an outfit by the extremes, not the
    // mean, which is why entry_tags already has cold_first_mile and
    // overheated_late.
    //
    // No schema change: observations are already cached per rounded
    // hour, so "the conditions across a run" is derivable at read time
    // from started_at + duration_s. What was missing was resolving the
    // later hours at all. The run still links to its starting hour, so
    // every existing reader is unaffected.
    await sampleRunHours(
      settled,
      { lat: run.lat, lng: run.lng, startedAt: run.startedAt },
      runnerWeatherBudget(run.userId),
    );
  } catch (error) {
    console.warn("[weather] attach: provider call failed, marking pending", {
      runId,
      error: error instanceof Error ? error.message : String(error),
    });
    outcome = isWeatherBudgetSpent(error) ? "budget-spent" : "pending";
  }
  await setStatus(runId, outcome === "attached" ? "attached" : "pending", run);
  return outcome;
}

/**
 * Fetch each hour not cached yet. Each fetch is counted against the run's
 * runner's day's budget first (SA-M13), whether the runner or the hourly
 * retry asks; a spent budget throws, and the run stays `pending` as it
 * does when the provider is down.
 */
async function sampleRunHours(
  keys: readonly CacheKey[],
  run: Readonly<{ lat: number; lng: number; startedAt: number }>,
  spend: SpendWeatherCall,
): Promise<void> {
  const provider = weatherProvider();
  for (const [index, hourKey] of keys.entries()) {
    // An hour already cached — by this run's earlier attempt, or by
    // someone else's run at the same place — needs no upstream call.
    if ((await findObservationRow(hourKey)) !== undefined) continue;
    const at = new Date((run.startedAt + index * HOUR_SECONDS) * 1000);
    const observation = await provider.observation(
      await spend(),
      run.lat,
      run.lng,
      at,
    );
    // No hour names the run (C1): the row is a shared cache cell, found
    // by place and hour, and a run id on it would outlive the run.
    await upsertRealObservation(hourKey, observation);
  }
}

/**
 * Public API: attach conditions to a run. No-op with a structured log when
 * the run is indoor/has no location/is already resolved; degrades to
 * `weather_pending` on provider failure — never throws (law 5).
 */
export async function attachObservation(runId: Ulid): Promise<AttachOutcome> {
  return resolveAndAttach(runId);
}

/**
 * Public API: R2b's band (D-24). The band is written against the run in
 * `manual_conditions`, never into the shared cache cell — a cell answers
 * for everyone who ran there that hour, and a band answers for one run
 * (B1). If a real observation already occupies this run's cache cell, that
 * wins and the run links to it instead of the guess.
 */
export async function recordManualObservation(
  runId: Ulid,
  tempC: number,
  // R2b's sky (task 127, STR-12); optional, so the write stays additive.
  sky?: ManualSky,
): Promise<void> {
  // A stale miss here would record a manual band beside a real
  // observation (D-123, design 143). The run is read on the primary too:
  // whether it is resolved decides the write.
  pinPrimary("weather");
  const [run] = await primaryCoreDb()
    .select()
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);
  if (!run) {
    throw new Error(`recordManualObservation: run ${runId} not found`);
  }
  if (isResolved(run.weatherStatus)) {
    return;
  }
  // A run with no place (Round 62 · 354) has no cache cell a real reading
  // could be in, so its band is the only answer: the band is keyed by the
  // run, never by a place. Half a place is no place: rounding the missing
  // half to 0 would look up somewhere else on Earth.
  if (run.lat !== null && run.lng !== null) {
    const key = cacheKeyFor(run.lat, run.lng, new Date(run.startedAt * 1000));
    if ((await findObservationRow(key)) !== undefined) {
      await setStatus(runId, "attached");
      return;
    }
  }
  // Two databases: the band goes to DIALED_WEATHER, the status to
  // DIALED_CORE, and batch() does not span them (law 8c). No outbox: a
  // failure between the two throws to the runner, whose run is still the
  // `failed` one R2b is offered for, so saving again lands the same row and
  // then the status. And `resolveAndAttach` reads the band first, so any
  // re-drive of the run settles it as `manual` too.
  await upsertManualBand(runId, tempC, sky);
  await setStatus(runId, "manual");
}

/**
 * When a pending run's five hours of tries start: when it entered the
 * system (`imports.created_at` for a file import, the Health run's own key
 * row for one the app sent, else `started_at`), or
 * when its last sampled hour settles (D-156), whichever is later.
 *
 * Counting from entry alone would give up on a long run before its last
 * hour could be asked for: a three-hour run's last hour settles five
 * hours after it started, which was the whole window. So the tries that
 * count are the ones made once every hour is fetchable, and a give-up
 * still means five hourly tries at a complete run. A run that entered
 * late (a file uploaded days after, a workout a phone synced the next day)
 * is already settled, and its window opens on arrival.
 */
function windowOpensAt(run: {
  startedAt: number;
  durationS: number;
  importCreatedAt: number | null;
  sentAt: number | null;
}): number {
  const entered = run.importCreatedAt ?? run.sentAt ?? run.startedAt;
  return Math.max(
    entered,
    settlesAt(lastSampledHourBucket(run.startedAt, run.durationS)),
  );
}

interface RetryCronResult {
  claimed: number;
  attached: number;
  failed: number;
}

/**
 * Sentry's `captureException`, handed in by the cron's entry: `ops`
 * imports this module, so this module cannot import `ops`.
 */
type Report = (error: unknown, context: Record<string, string>) => void;

interface AttachedEach {
  readonly attached: number;
  /**
  The runs only their runner's spent budget held back.
  */
  readonly budgetHeld: ReadonlySet<string>;
}

/**
 * One attach for each candidate: how many settled, and which only a
 * spent budget held back.
 *
 * **The `try` is inside the loop on purpose and must stay there** (#892).
 * A provider failure never reaches it: the attach absorbs that and leaves
 * the run `pending`. What does is anything else, a write that fails for
 * one run. Reported with the run's id and skipped, it costs that run its
 * turn; thrown, it ended the pass for every run that started later and
 * skipped the give-up, and did so again each hour, because the order is
 * the same each hour.
 */
async function attachEach(
  runIds: readonly string[],
  report: Report,
): Promise<AttachedEach> {
  let attached = 0;
  const budgetHeld = new Set<string>();
  for (const runId of runIds) {
    try {
      const outcome = await resolveAndAttach(ulidSchema.parse(runId));
      if (outcome === "attached" || outcome === "manual") {
        attached += 1;
      } else if (outcome === "budget-spent") {
        budgetHeld.add(runId);
      }
    } catch (error) {
      report(error, { surface: "weather-retry", runId });
    }
  }
  return { attached, budgetHeld };
}

/**
 * The hourly retry cron body (docs/tasks/103-weather.md requirement 4/5).
 * `weather_status` has no `processing` state, so there is no literal
 * claim-then-work UPDATE here; overlap safety instead comes from
 * `resolveAndAttach`'s idempotency plus the cache's UNIQUE key (worst case
 * on a genuinely overlapping run is a duplicate provider call, never a
 * duplicate row or a lost update: the closing status write is held to the
 * times its hours were fetched for, `stillAt`, design 278, and a failure's
 * to the run still being owed, `stillOwed`) — documented
 * deviation from law 2's literal shape, flagged in the design doc.
 *
 * The packet's "5 attempts" cap is approximated with a 5-hour window
 * instead of a persisted per-run counter — no schema change needed, at the
 * cost of exact-5 counting (docs/designs/103-weather.md open questions;
 * reviewer may veto for a `runs.weather_attempts` column). See
 * `windowOpensAt` for when the five hours start.
 */
export async function retryPendingWeather(
  report: Report,
): Promise<RetryCronResult> {
  const db = primaryCoreDb();
  // Each runner's pending runs are numbered oldest first, and the pass
  // reads by that number before the start, so every runner with a run
  // waiting has one tried before any runner has a second.
  const placeInRunnersQueue = sql`row_number() over (partition by ${runs.userId} order by ${runs.startedAt}, ${runs.id})`;
  // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; retryPendingWeather reads the runs still waiting for weather with when their import arrived
  const candidates = await db
    .select({
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; retryPendingWeather reads the runs still waiting for weather with when their import arrived
      id: runs.id,
      startedAt: runs.startedAt,
      durationS: runs.durationS,
      importCreatedAt: imports.createdAt,
      sentAt: idempotencyKeys.createdAt,
    })
    .from(runs)
    // Only the import that made the run (#1199): a duplicate upload points
    // at the run it matched as well, and joined it would make the run two
    // rows of the pass, tried twice and dated by the later upload.
    .leftJoin(
      imports,
      and(eq(imports.runId, runs.id), eq(imports.status, "done")),
    )
    // The key a Health run was sent under is the run's own id (design 379),
    // so at most one row, and none for a run made any other way.
    .leftJoin(
      idempotencyKeys,
      and(
        eq(idempotencyKeys.userId, runs.userId),
        eq(idempotencyKeys.kind, "run"),
        eq(idempotencyKeys.idempotencyKey, runs.id),
      ),
    )
    .where(eq(runs.weatherStatus, "pending"))
    .orderBy(placeInRunnersQueue, asc(runs.startedAt), asc(runs.id))
    .limit(RETRY_BATCH_SIZE);

  // The copy's repair (law 8c): a run owed weather again keeps no half
  // until it settles, and settling it below writes a fresh one.
  const runIds = candidates.map((candidate) => candidate.id);
  await clearWeatherHalves(db, runIds);
  const { attached, budgetHeld } = await attachEach(runIds, report);

  const now = nowSeconds();
  const toFail = candidates
    .map((c) => ({ id: c.id, age: now - windowOpensAt(c) }))
    .filter((c) => c.age >= FAIL_AFTER_SECONDS);
  // Equivalent mutant: skipping this return changes nothing an assertion
  // can see — an empty `inArray` matches nothing, so the batch below fails
  // nothing, lists nothing and returns the same zero. What it saves is the
  // batch, on a cron that fires every hour.
  // Stryker disable next-line ConditionalExpression,EqualityOperator,BlockStatement
  if (toFail.length === 0) {
    return { claimed: candidates.length, attached, failed: 0 };
  }

  // Failed and on the Desk's Gave up together (R-119), and only what is
  // still `pending`: a run this pass attached, or one its runner saved a
  // band for since, is settled and must not be overwritten — nor listed,
  // so a row this batch wrote for a run it did not fail is taken back in
  // the same batch. What the update returns is what failed. A run only its
  // runner's spent budget held back is failed and not listed: it is the
  // runner's to set or try again, not the system's give-up.
  const toFailIds = toFail.map((c) => c.id);
  const stillPending = and(
    inArray(runs.id, toFailIds),
    eq(runs.weatherStatus, "pending"),
  );
  const notFailed = db
    .select({ id: runs.id })
    .from(runs)
    .where(and(inArray(runs.id, toFailIds), ne(runs.weatherStatus, "failed")));
  const listedButNotFailed = and(
    eq(gaveUp.kind, "weather"),
    inArray(gaveUp.subjectId, notFailed),
  );
  const [failed] = await db.batch([
    // batch-unguarded -- a run that settled since the read is not failed, and
    // the last statement takes back the Gave-up row listed for it
    db
      .update(runs)
      .set({ weatherStatus: "failed" })
      .where(stillPending)
      .returning({ id: runs.id }),
    ...toFail
      .filter((c) => !budgetHeld.has(c.id))
      .map((c) =>
        gaveUpUpsert(
          db,
          { kind: "weather", subjectId: c.id, ...giveUpFact(c.age) },
          now,
          // Only while its run is there: a run deleted since the read has
          // had its row cleared in the batch that deleted it, and a row
          // written after that would name nothing.
          sql`EXISTS (SELECT 1 FROM ${runs} WHERE ${runs.id} = ${c.id})`,
        ),
      ),
    // batch-unguarded -- the take-back for runs that settled since the read:
    // when every listed run did fail there is nothing to take back
    db.delete(gaveUp).where(listedButNotFailed),
  ]);
  const failedIds = failed.map((row) => row.id);
  if (failedIds.length > 0) {
    console.warn("[weather] retry cron: exhausted, marking failed", {
      runIds: failedIds,
    });
  }
  return { claimed: candidates.length, attached, failed: failedIds.length };
}
