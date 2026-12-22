import { and, eq, inArray, like } from "drizzle-orm";

import { user } from "../../../src/db/schema-auth";
import { follows, userProfiles } from "../../../src/db/schema-core";
import { seeded, seedPhoto } from "../../conformance/feed-support";
import { withLocalDb } from "../local-db";
import { putSamplePhotos } from "../media";
import type { RunnerSession } from "../seed-accounts";
import {
  parseBody,
  runnerSchema,
  type Scenario,
  type SeedWorld,
} from "./scenario";
import { addPiece, earlierToday, logJudgedRun, made, onboard } from "./steps";
import { seedForecast } from "./weather";

const FEED = "src/modules/feed/functions.ts";
const ONBOARDING = "src/modules/onboarding/functions.ts";

const HOUR_S = 3600;

/**
How the addresses of the runners Your conditions counts start.
*/
const CROWD = "seed-crowd";

/**
Their verdicts: five runners, four of them dialed.
*/
const CROWD_VERDICTS = [0, 0, 0, 0, -1] as const;

/**
A run in one piece, shared with runners.
*/
async function shareRun(
  runner: RunnerSession,
  {
    name,
    startedAt,
    verdict,
  }: { name: string; startedAt: number; verdict: number },
): Promise<string> {
  await onboard(runner, { atHome: true });
  const top = await addPiece(runner, { category: "top", type: "tee", name });
  const { entryId } = await logJudgedRun(runner, {
    startedAt,
    itemIds: [top],
    verdict,
    audience: "runners",
  });
  return entryId;
}

/**
 * Another runner's shared run, out of the anonymous totals, so it is never
 * one of the runners Your conditions counts.
 */
function newRunnerToFollow(world: SeedWorld, name: string, startedAt: number) {
  return world.asNewRunner("seed-followed", async (runner) => {
    const entryId = await shareRun(runner, { name, startedAt, verdict: 0 });
    await runner.act(ONBOARDING, "setCountInTotalsFn", {
      countInTotals: false,
      seenRevision: 0,
    });
    await made(
      "leaving the totals",
      userProfiles,
      userProfiles.userId,
      and(
        eq(userProfiles.userId, runner.userId),
        eq(userProfiles.countInTotals, false),
      ),
    );
    return { userId: runner.userId, entryId };
  });
}

/**
 * The runner follows two others, each with a shared run. The newer one has
 * a photo. The photo is a row and a file, not an upload: other runners see
 * one only once the screening has passed it, and that is not there locally.
 */
const followingFeed: Scenario = async (world, body) => {
  const { userId } = parseBody(runnerSchema, body);
  return world.asRunner(userId, async (runner) => {
    await onboard(runner, { atHome: true });
    const startedAt = earlierToday();
    const newer = await newRunnerToFollow(world, "Race tee", startedAt);
    const older = await newRunnerToFollow(
      world,
      "Trail tee",
      startedAt - HOUR_S,
    );
    await putSamplePhotos([await seedPhoto(seeded(), newer.entryId)]);
    for (const followed of [newer, older]) {
      await runner.act(FEED, "followAction", { userId: followed.userId });
      await made(
        "following a runner",
        follows,
        follows.followeeId,
        and(
          eq(follows.followerId, userId),
          eq(follows.followeeId, followed.userId),
        ),
      );
    }
    return {
      photoRunnerId: newer.userId,
      photoEntryId: newer.entryId,
      otherRunnerId: older.userId,
      otherEntryId: older.entryId,
    };
  });
};

/**
 * Takes the crowds of earlier calls out of the totals, so each journey
 * counts five runners, not five more than the last.
 */
async function dismissEarlierCrowds(): Promise<void> {
  await withLocalDb(async ({ core }) => {
    const crowd = core
      .select({ id: user.id })
      .from(user)
      .where(like(user.email, `${CROWD}-%`));
    await core
      .update(userProfiles)
      .set({ countInTotals: false })
      .where(inArray(userProfiles.userId, crowd));
  });
}

/**
 * The runner has a saved city, its weather now, and five others who shared
 * a run in that weather. The Call at home counts the same five.
 */
const yourConditions: Scenario = async (world, body) => {
  const { userId } = parseBody(runnerSchema, body);
  await world.asRunner(userId, (runner) => onboard(runner, { atHome: true }));
  await seedForecast();
  await dismissEarlierCrowds();
  for (const [index, verdict] of CROWD_VERDICTS.entries()) {
    await world.asNewRunner(CROWD, (runner) =>
      shareRun(runner, {
        name: "Race tee",
        startedAt: earlierToday() - index * HOUR_S,
        verdict,
      }),
    );
  }
  return {};
};

export const feedScenarios = [
  ["following-feed", followingFeed],
  ["your-conditions", yourConditions],
] as const satisfies readonly (readonly [string, Scenario])[];
