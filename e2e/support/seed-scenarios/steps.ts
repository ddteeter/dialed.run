import { and, eq } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import {
  outfitEntries,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../../src/db/schema-core";
import type { Garment, WritableAudience } from "../../../src/lib/contracts";
import { newUlid } from "../../../src/lib/ids";
import { nowSeconds } from "../../../src/lib/now";
import { firstColumnWhere } from "../../../src/lib/sql/keyed-read";
import { placeStamps } from "../../../src/modules/onboarding/place-stamp";
import { devVar } from "../dev-vars";
import { withLocalDb } from "../local-db";
import type { RunnerSession } from "../seed-accounts";
import { SEED_HOME, seedPastWeather } from "./weather";

/**
 * What a runner does on the website, one step each, through the server
 * function its page calls. A server function that refuses still answers
 * 200, so each step ends by reading the row it was for, and throws when it
 * is not there.
 */

const CLOSET = "src/modules/closet/functions.ts";
const FEED = "src/modules/feed/functions.ts";
const ONBOARDING = "src/modules/onboarding/functions.ts";
const RUNS = "src/modules/runs/functions.ts";

const HOUR_S = 3600;
const RUN_S = 45 * 60;

/**
How long a run's weather may take to attach, after the save has answered.
*/
const ATTACH_MS = 20_000;
const ATTACH_POLL_MS = 200;

/**
One column of the row a step made, or a throw naming the step.
*/
export async function made<TColumn extends SQLiteColumn>(
  step: string,
  table: SQLiteTable,
  column: TColumn,
  where: SQL | undefined,
): Promise<NonNullable<TColumn["_"]["data"]>> {
  const value = await withLocalDb(({ core }) =>
    firstColumnWhere(core, table, column, where),
  );
  if (value == undefined) {
    throw new Error(`${step}: the Worker answered, and no row was written`);
  }
  return value;
}

/**
 * Onboarding, answered and finished, so no gate stands before the app. A
 * runner `atHome` has a saved city, which is what gives a typed run its
 * weather.
 */
export async function onboard(
  runner: RunnerSession,
  { atHome }: Readonly<{ atHome: boolean }>,
): Promise<void> {
  const { address, lat, lng, timeZone } = SEED_HOME;
  // Find's own stamp, as `answerFind` makes it: only a stamped city is saved.
  const stamp = await placeStamps(devVar("BETTER_AUTH_SECRET")).stamp({
    address,
    lat,
    lng,
  });
  await runner.act(ONBOARDING, "saveCalibrationFn", {
    thermalLevel: 0,
    tempUnit: "f",
    distanceUnit: "mi",
    ...(atHome && { cityLabel: address, lat, lng, stamp }),
  });
  await runner.act(ONBOARDING, "completeOnboardingFn", {});
  const mine = eq(userProfiles.userId, runner.userId);
  await made(
    "onboarding",
    userProfiles,
    userProfiles.userId,
    and(mine, eq(userProfiles.onboardingComplete, true)),
  );
  if (!atHome) return;
  await made("the saved city", userProfiles, userProfiles.lat, mine);
  // The city's zone comes from the weather provider, which is not there.
  await withLocalDb(({ core }) =>
    core.update(userProfiles).set({ timeZone }).where(mine),
  );
}

/**
A piece added by hand; its id.
*/
export async function addPiece(
  runner: RunnerSession,
  garment: Garment,
): Promise<string> {
  const idempotencyKey = newUlid();
  await runner.act(CLOSET, "createItemFn", { garment, idempotencyKey });
  return made(
    `adding ${garment.name}`,
    wardrobeItems,
    wardrobeItems.id,
    and(
      eq(wardrobeItems.userId, runner.userId),
      eq(wardrobeItems.idempotencyKey, idempotencyKey),
    ),
  );
}

export async function retirePiece(
  runner: RunnerSession,
  itemId: string,
): Promise<void> {
  await runner.act(CLOSET, "retireItemFn", { itemId });
  await made(
    "retiring a piece",
    wardrobeItems,
    wardrobeItems.retiredAt,
    eq(wardrobeItems.id, itemId),
  );
}

/**
 * A start long enough ago that every hour of the run has settled, so its
 * weather attaches at once.
 */
export function earlierToday(): number {
  return nowSeconds() - 6 * HOUR_S;
}

async function weatherAttached(runId: string): Promise<void> {
  const deadline = Date.now() + ATTACH_MS;
  for (;;) {
    const status = await made(
      "a run's weather",
      runs,
      runs.weatherStatus,
      eq(runs.id, runId),
    );
    if (status === "attached") return;
    if (Date.now() > deadline) {
      throw new Error(`run ${runId} is still ${status}, not attached`);
    }
    await new Promise((resolve) => setTimeout(resolve, ATTACH_POLL_MS));
  }
}

/**
 * A run typed in: five miles in 45 minutes, at the runner's home. With no
 * saved home it has no place, and so no conditions.
 */
export async function logRun(
  runner: RunnerSession,
  { startedAt, atHome }: Readonly<{ startedAt: number; atHome: boolean }>,
): Promise<string> {
  if (atHome) await seedPastWeather(startedAt, startedAt + RUN_S);
  const idempotencyKey = newUlid();
  await runner.act(RUNS, "submitManualRun", {
    title: "Lakewalk loop",
    startedAt,
    durationS: RUN_S,
    distanceM: 8047,
    indoor: false,
    idempotencyKey,
  });
  const runId = await made(
    "logging a run",
    runs,
    runs.id,
    and(
      eq(runs.userId, runner.userId),
      eq(runs.idempotencyKey, idempotencyKey),
    ),
  );
  if (atHome) await weatherAttached(runId);
  return runId;
}

/**
The kit worn on a run; the entry's id.
*/
export async function attachKit(
  runner: RunnerSession,
  runId: string,
  itemIds: readonly string[],
): Promise<string> {
  await runner.act(FEED, "attachKitAction", {
    runId,
    itemIds,
    idempotencyKey: newUlid(),
  });
  return made(
    "attaching a kit",
    outfitEntries,
    outfitEntries.id,
    eq(outfitEntries.runId, runId),
  );
}

export interface Judged {
  /**
  −2 to +2, and 0 is dialed.
  */
  readonly verdict: number;
  readonly audience: WritableAudience;
}

async function judge(
  runner: RunnerSession,
  entryId: string,
  { verdict, audience }: Judged,
): Promise<void> {
  const judged = eq(outfitEntries.id, entryId);
  await runner.act(FEED, "submitVerdictAction", {
    entryId,
    verdict,
    audience,
    tags: [],
    itemFlags: [],
    seenRevision: await made(
      "reading a kit",
      outfitEntries,
      outfitEntries.revision,
      judged,
    ),
  });
  await made(
    "saving a verdict",
    outfitEntries,
    outfitEntries.id,
    and(
      judged,
      eq(outfitEntries.verdict, verdict),
      eq(outfitEntries.audience, audience),
    ),
  );
}

/**
A whole logged run: its weather, its kit and its verdict.
*/
export async function logJudgedRun(
  runner: RunnerSession,
  {
    startedAt,
    itemIds,
    ...judged
  }: Judged & Readonly<{ startedAt: number; itemIds: readonly string[] }>,
): Promise<{ runId: string; entryId: string }> {
  const runId = await logRun(runner, { startedAt, atHome: true });
  const entryId = await attachKit(runner, runId, itemIds);
  await judge(runner, entryId, judged);
  return { runId, entryId };
}
