import { and, eq, inArray, ne } from "drizzle-orm";

import {
  follows,
  outfitEntries,
  userProfiles,
} from "../../../src/db/schema-core";
import { seeded, seedPhoto } from "../../conformance/feed-support";
import { withLocalDb } from "../local-db";
import { putRoadPhoto, putSamplePhotos } from "../media";
import type { RunnerSession } from "../seed-accounts";
import {
  parseBody,
  runnerSchema,
  type Scenario,
  type SeedWorld,
} from "./scenario";
import {
  addPiece,
  atHomeScenario,
  earlierToday,
  logJudgedRun,
  made,
  onboard,
} from "./steps";
import { seedForecast } from "./weather";

const FEED = "src/modules/feed/functions.ts";
const ONBOARDING = "src/modules/onboarding/functions.ts";

const HOUR_S = 3600;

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

async function follow(runner: RunnerSession, userId: string): Promise<void> {
  await runner.act(FEED, "followAction", { userId });
  await made(
    "following a runner",
    follows,
    follows.followeeId,
    and(eq(follows.followerId, runner.userId), eq(follows.followeeId, userId)),
  );
}

/**
 * The runner follows two others, each with a shared run. The newer one has
 * a photo. The photo is a row and a file, not an upload: other runners see
 * one only once the screening has passed it, and that is not there locally.
 */
const followingFeed = atHomeScenario(async (runner, world) => {
  const startedAt = earlierToday();
  const newer = await newRunnerToFollow(world, "Race tee", startedAt);
  const older = await newRunnerToFollow(world, "Trail tee", startedAt - HOUR_S);
  await putSamplePhotos([await seedPhoto(seeded(), newer.entryId)]);
  for (const followed of [newer, older]) {
    await follow(runner, followed.userId);
  }
  return {
    photoRunnerId: newer.userId,
    photoEntryId: newer.entryId,
    otherRunnerId: older.userId,
    otherEntryId: older.entryId,
  };
});

/**
One more runner to follow, with one shared run and no photo.
*/
const followedRun = atHomeScenario(async (runner, world) => {
  const followed = await newRunnerToFollow(world, "Trail tee", earlierToday());
  await follow(runner, followed.userId);
  return { runnerId: followed.userId, entryId: followed.entryId };
});

/**
 * The runner follows four others. The first three in the feed have a photo
 * each, one bright, one dark and one busy, and the last one has none, so
 * the feed scrolls every photo past what floats over it.
 */
const photoFeed = atHomeScenario(async (runner, world) => {
  const share = async (name: string): Promise<string> => {
    const followed = await newRunnerToFollow(world, name, earlierToday());
    await follow(runner, followed.userId);
    return followed.entryId;
  };
  // The one shared last comes first.
  await share("Plain tee");
  const busy = await share("Busy tee");
  const dark = await share("Dark tee");
  const bright = await share("Bright tee");
  await putSamplePhotos([await seedPhoto(seeded(), busy)]);
  await putRoadPhoto(await seedPhoto(seeded(), dark), 0);
  await putRoadPhoto(await seedPhoto(seeded(), bright), 1);
  return { brightEntryId: bright, darkEntryId: dark, busyEntryId: busy };
});

/**
 * Takes everyone who has shared a run so far out of the totals. A crowd of
 * an earlier call counts, and so does the runner of any journey that saved
 * a kit, because a kit is shared by default.
 */
async function dismissEarlierRunners(): Promise<void> {
  await withLocalDb(async ({ core }) => {
    const shared = core
      .select({ id: outfitEntries.userId })
      .from(outfitEntries)
      .where(ne(outfitEntries.audience, "private"));
    await core
      .update(userProfiles)
      .set({ countInTotals: false })
      .where(inArray(userProfiles.userId, shared));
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
  await dismissEarlierRunners();
  for (const [index, verdict] of CROWD_VERDICTS.entries()) {
    await world.asNewRunner("seed-crowd", (runner) =>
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
  ["followed-run", followedRun],
  ["photo-feed", photoFeed],
  ["your-conditions", yourConditions],
] as const satisfies readonly (readonly [string, Scenario])[];
