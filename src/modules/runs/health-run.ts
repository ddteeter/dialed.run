/**
 * A run from Apple Health (D-256, design 379): saved once, however many
 * times or devices send it. The app names the run by the ULID it sends as
 * its `Idempotency-Key`, so a repeat is known by that id, the workout by
 * its Health identifier, and one activity recorded twice by its overlap.
 */
import { notExists, eq, or, sql } from "drizzle-orm";

import { runs } from "../../db/schema-core";
import type { PrimaryCoreDb } from "../../env";
import { effortFromWatch } from "../../lib/contracts";
import { changedSinceLoaded } from "../../lib/seen-revision";
import { guarded, runGuarded } from "../../lib/sql/batch-guard";
import { rowWhere } from "../../lib/sql/row-where";
import { answeredRow, keyRow, keyedRow, keyedTarget } from "../ops/create-keys";
import { claimRateLimit } from "../ops/limits";
import { overlappingRunWhere } from "./overlap";
import {
  askForWeather,
  initialWeatherStatus,
  storedStart,
  withSavedPlace,
  type CreatedRun,
  type RunRow,
  type WeatherOnSave,
} from "./service";

/**
 * How many Health runs one runner may send in a day, on a count of their
 * own, so they never use up what the runner may type (owner, 2026-12-21).
 */
export const HEALTH_RUNS_PER_DAY = 30;

const DAY_S = 24 * 60 * 60;

/**
Health gives a run no name; a file with none is stored under the same words.
*/
const TITLE = "Imported run";

/**
What the app sends of a workout, parsed: `HEALTH_RUN_FIELDS`, in seconds.
*/
export interface HealthRunDraft {
  readonly startedAt: number;
  readonly durationS: number;
  readonly distanceM: number;
  readonly indoor: boolean;
  readonly rpe?: number | undefined;
  readonly lat?: number | undefined;
  readonly lng?: number | undefined;
  readonly externalId: string;
}

/**
The run now in the log, and whether another id than the one sent names it.
*/
export interface SavedHealthRun extends CreatedRun {
  readonly deduplicated: boolean;
}

export type HealthRunSave =
  | { readonly state: "saved"; readonly run: SavedHealthRun }
  | {
      readonly state: "over-limit";
      readonly until: number;
      readonly limit: number;
    };

function savedAs(
  run: Pick<RunRow, "id" | "weatherStatus">,
  sentId: string,
): HealthRunSave {
  const { id, weatherStatus } = run;
  return {
    state: "saved",
    run: { id, weatherStatus, deduplicated: id !== sentId },
  };
}

/**
 * The run this workout already is: the one it was first answered with,
 * else one of any source it overlaps. Refused when the runner has deleted
 * that run, which stays deleted (owner, 2026-12-21 and 2026-12-22).
 * `sentId` and the workout are recorded against the run found, so a repeat
 * of either answers the same, wherever the runner moves the run since.
 */
async function runAlreadyThere(
  db: PrimaryCoreDb,
  userId: string,
  draft: HealthRunDraft,
  sentId: string,
): Promise<HealthRunSave | undefined> {
  const made = await keyedTarget(db, {
    userId,
    kind: "health_workout",
    key: draft.externalId,
  });
  const [run] =
    made === undefined
      ? await db
          .select()
          .from(runs)
          .where(overlappingRunWhere(userId, draft))
          .orderBy(runs.startedAt)
          .limit(1)
      : [await answeredRow(db, runs, userId, made)];
  if (run === undefined) return undefined;
  const answered = { userId, targetId: run.id, while: sql`1` };
  await db.batch([
    // batch-unguarded -- a key already recorded names what its first send
    // was answered, and stands
    keyRow(db, { ...answered, kind: "run", key: sentId }),
    // batch-unguarded -- as the line above: the workout's first answer stands
    keyRow(db, { ...answered, kind: "health_workout", key: draft.externalId }),
  ]);
  return savedAs(run, sentId);
}

async function createHealthRun(
  db: PrimaryCoreDb,
  userId: string,
  draft: HealthRunDraft,
  runId: string,
): Promise<HealthRunSave> {
  const press = { userId, kind: "run", key: runId } as const;
  const repeated = await keyedRow(db, runs, press);
  if (repeated !== undefined) return savedAs(repeated, runId);
  // After the repeat's read, so a resent run is not counted twice.
  const claim = await claimRateLimit(
    db,
    "health-run-runner",
    userId,
    HEALTH_RUNS_PER_DAY,
    DAY_S,
  );
  if (!claim.isAllowed) {
    return {
      state: "over-limit",
      until: claim.until,
      limit: HEALTH_RUNS_PER_DAY,
    };
  }
  const there = await runAlreadyThere(db, userId, draft, runId);
  if (there !== undefined) return there;

  const placed = await withSavedPlace(db, userId, draft);
  const weatherStatus = initialWeatherStatus(placed);
  const row: typeof runs.$inferInsert = {
    id: runId,
    userId,
    source: "health",
    externalId: draft.externalId,
    startedAt: draft.startedAt,
    durationS: draft.durationS,
    distanceM: draft.distanceM,
    ...storedStart(placed),
    indoor: draft.indoor,
    title: TITLE,
    weatherStatus,
    ...effortFromWatch(draft.rpe),
  };
  // Held, as the batch runs, to no run having this id, whoever's it is, and
  // none of the runner's being the same activity: two devices sending one
  // workout at once make one run.
  const taken = db
    .select({ one: sql`1` })
    .from(runs)
    .where(or(eq(runs.id, runId), overlappingRunWhere(userId, draft)));
  const unlessTaken = rowWhere(runs, row, notExists(taken));
  const made = await runGuarded(db, [
    ...guarded(
      db,
      keyRow(db, { ...press, targetId: runId, while: sql`1` }),
      "run-key",
    ),
    ...guarded(
      db,
      keyRow(db, {
        userId,
        kind: "health_workout",
        key: draft.externalId,
        targetId: runId,
        while: sql`1`,
      }),
      "workout-key",
    ),
    ...guarded(db, db.insert(runs).select(unlessTaken), "health-run"),
  ]);
  if (made.ok) return savedAs({ id: runId, weatherStatus }, runId);
  // Something landed since the reads: this same send, this workout, or a
  // run it overlaps. None of them means the id is another run's.
  const landed = await keyedRow(db, runs, press);
  if (landed !== undefined) return savedAs(landed, runId);
  const now = await runAlreadyThere(db, userId, draft, runId);
  if (now === undefined) throw changedSinceLoaded();
  return now;
}

/**
A Health run saved, or found, and its weather asked for after the answer.
*/
// fallow-ignore-next-line code-duplication -- a parameter list: saveHealthRun rhymes with closet's claimSharedRows only in taking a database, a runner's id and three more values
export async function saveHealthRun(
  db: PrimaryCoreDb,
  userId: string,
  draft: HealthRunDraft,
  runId: string,
  weather: WeatherOnSave,
): Promise<HealthRunSave> {
  const saved = await createHealthRun(db, userId, draft, runId);
  if (saved.state === "saved") askForWeather(saved.run, userId, weather);
  return saved;
}
