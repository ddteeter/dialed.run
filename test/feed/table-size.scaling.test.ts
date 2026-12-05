import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { user } from "../../src/db/schema-auth";
import {
  entryPhotos,
  entryTags,
  publicPhotos,
  follows,
  outfitEntries,
  outfitEntryItems,
  reactions,
  runConditions,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { compactConditions } from "../../src/modules/feed/consensus/compact-conditions";
import { consensusAt } from "../../src/modules/feed/consensus/consensus";
import { followingFeed } from "../../src/modules/feed/following/feed";
import { follow } from "../../src/modules/feed/following/follows";
import { publicProfileRead } from "../../src/modules/feed/public-web/public-profile";
import { newUlid } from "../../src/lib/ids";
import {
  ownProfile,
  profileAtHandle,
} from "../../src/modules/feed/following/profiles";
import { searchRunners } from "../../src/modules/feed/following/search";
import { MIN_RUNNERS } from "../../src/lib/contracts";
import { locatedEntry } from "./feed-scaling";
import {
  makeEntry,
  makeForecast,
  makeItem,
  makeRun,
  makeUser,
  makeVerifiedUser,
  NOW,
  syncRunConditions,
} from "./helpers";
import {
  FEELS_LIKE_C,
  PLACE,
  seedEntry,
  seedObservation,
} from "./scaling-fixture";
import {
  aloneThenBeside,
  expectUnmoved,
  resetForTableSize,
  seedOtherRunners,
} from "./table-size";

/**
 * Design 334 part 2 (#565): each page's shared-table read, alone and then
 * beside a thousand other runners' kits, runs, garments, photos, tags,
 * Usefuls, follows and judged conditions (`seedOtherRunners`). Each test
 * names the indexes it rides on; each was checked once with each of them
 * dropped, and failed.
 *
 * The public profile (`publicProfileRead`, /@handle) rides on
 * `entry_photos_entry_status`, which #565 added: before it, the photo
 * read (`landedCopies`) sought `entry_photos_screen_status` and read
 * every passed photo on the site.
 */

function core() {
  return drizzle(env.DIALED_CORE);
}

beforeEach(resetForTableSize);

/**
A runner with `kits` shared kits at `PLACE`, each wearing one garment.
*/
async function runnerWithKits(
  kits: number,
): Promise<{ userId: string; handle: string }> {
  const userId = await makeVerifiedUser();
  const itemId = await makeItem({ userId });
  for (let index = 0; index < kits; index += 1) {
    await locatedEntry({ userId, index, itemIds: [itemId] });
  }
  const [profile] = await core()
    .select({ handle: userProfiles.username })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId));
  return { userId, handle: profile?.handle ?? "" };
}

describe("the Following feed beside a thousand strangers", () => {
  it("followingFeed reads the same rows (entries_user_shared_created, follows_pk)", async () => {
    const viewer = await makeVerifiedUser();
    const followee = await runnerWithKits(2);
    await follow(viewer, followee.userId);
    await seedObservation();
    await locatedEntry({ userId: viewer, index: 5 });

    const measured = await aloneThenBeside(async () => followingFeed(viewer));

    expect(measured.alone.result.items).toHaveLength(3);
    expectUnmoved(measured);
  });
});

describe("runner search beside a thousand other handles", () => {
  it("searchRunners reads the same rows (user_profiles_username_nocase)", async () => {
    const viewer = await makeVerifiedUser();
    await runnerWithKits(1);
    await makeVerifiedUser({ username: "pacer_00" });
    await makeVerifiedUser({ username: "pacer_01" });

    const measured = await aloneThenBeside(async () =>
      searchRunners(viewer, "pacer"),
    );

    expect(measured.alone.result).toHaveLength(2);
    expectUnmoved(measured);
  });
});

/**
 * Writes the runner's profile row again, unchanged, so it is the newest in
 * the table: the handle lookup stops at its first match, so a scan for a
 * row written before every other runner's would read none of theirs.
 */
async function profileToTheEnd(userId: string): Promise<void> {
  const [profile] = await core()
    .select()
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId));
  if (profile === undefined) throw new Error("no profile to move");
  await core().batch([
    core().delete(userProfiles).where(eq(userProfiles.userId, userId)),
    core().insert(userProfiles).values(profile),
  ]);
}

describe("a runner's profile beside a thousand other runners", () => {
  it("profileAtHandle reads the same rows (user_profiles_username_nocase, entries_user_shared_created)", async () => {
    const viewer = await makeVerifiedUser();
    const runner = await runnerWithKits(3);
    await seedObservation();

    const measured = await aloneThenBeside(
      async () => profileAtHandle(viewer, runner.handle),
      async (count) => {
        await seedOtherRunners(count);
        await profileToTheEnd(runner.userId);
      },
    );

    expect(measured.alone.result).toMatchObject({ kind: "runner" });
    expectUnmoved(measured);
  });

  it("publicProfileRead reads the same rows (user_profiles_username_nocase, entry_photos_entry_status)", async () => {
    const runner = await runnerWithKits(0);
    await core()
      .update(userProfiles)
      .set({ publicProfile: true })
      .where(eq(userProfiles.userId, runner.userId));
    // Three PUBLIC kits, each with a published photo: the photo read asks
    // for several entries at once, which is when the status index won.
    for (let index = 0; index < 3; index += 1) {
      const runId = await makeRun({ userId: runner.userId, ...PLACE });
      const entryId = await makeEntry({
        userId: runner.userId,
        runId,
        audience: "world",
        createdAt: NOW - index,
      });
      const photoId = newUlid();
      await core()
        .insert(entryPhotos)
        .values({
          id: photoId,
          entryId,
          photoKey: `entries/${runner.userId}/${entryId}/${photoId}`,
          position: 0,
          screenStatus: "pass",
        });
      await core()
        .insert(publicPhotos)
        .values({
          key: `public/${photoId}`,
          photoId,
          entryId,
          userId: runner.userId,
          createdAt: NOW,
          publishedAt: NOW,
        });
    }

    const measured = await aloneThenBeside(
      async () => publicProfileRead(runner.handle, false),
      async (count) => {
        await seedOtherRunners(count);
        await profileToTheEnd(runner.userId);
      },
    );

    expect(measured.alone.result?.profile.kitCount).toBe(3);
    expectUnmoved(measured);
  });

  it("ownProfile reads the same rows (entries_user_created, follows_followee)", async () => {
    const runner = await runnerWithKits(3);
    await seedObservation();

    const measured = await aloneThenBeside(async () =>
      ownProfile(runner.userId),
    );

    expectUnmoved(measured);
  });
});

/**
 * `MIN_RUNNERS` runners in the viewer's band at `PLACE` an hour ago, so
 * the consensus matches in its first window and reads its whole path:
 * the band, the kits, the garments.
 */
async function aBandOfRunners(): Promise<void> {
  await seedObservation();
  for (let index = 0; index < MIN_RUNNERS; index += 1) {
    const userId = await makeUser();
    const itemId = await makeItem({ userId });
    await seedEntry({ userId, itemIds: [itemId] });
  }
  await syncRunConditions();
}

/**
The viewer's reading at `PLACE` now (design 306's forecast cache).
*/
async function viewerReading(): Promise<void> {
  await makeForecast({ ...PLACE, at: NOW, tempC: 8, feelsLikeC: FEELS_LIKE_C });
}

describe("the conditions consensus beside a thousand runs in another band", () => {
  // The other runners' judged conditions are in the same window and the
  // same precipitation, 23° warmer: only `run_conditions_band`'s bucket
  // keeps them out of the read.
  it("consensusAt reads the same rows (run_conditions_band)", async () => {
    const viewer = await makeVerifiedUser();
    await aBandOfRunners();
    await viewerReading();

    const measured = await aloneThenBeside(async () =>
      consensusAt(PLACE.lat, PLACE.lng, NOW, viewer),
    );

    expect(measured.alone.result).toMatchObject({
      status: "matched",
      runners: MIN_RUNNERS,
    });
    expectUnmoved(measured);
  });

  it("compactConditions reads the same rows (run_conditions_band)", async () => {
    const viewer = await makeVerifiedUser();
    await core()
      .update(userProfiles)
      .set(PLACE)
      .where(eq(userProfiles.userId, viewer));
    await aBandOfRunners();
    await viewerReading();

    const measured = await aloneThenBeside(async () =>
      compactConditions(viewer, NOW),
    );

    expect(measured.alone.result).toMatchObject({ runners: MIN_RUNNERS });
    expectUnmoved(measured);
  });
});

describe("seedOtherRunners", () => {
  // The guard on the guard: a seed that wrote nowhere would leave every
  // read above unmoved, and pass.
  it("writes a row a runner into every table it names", async () => {
    const tables = [
      user,
      userProfiles,
      wardrobeItems,
      runs,
      outfitEntries,
      outfitEntryItems,
      runConditions,
      entryTags,
      entryPhotos,
      reactions,
      follows,
    ];
    const before = await Promise.all(tables.map(async (t) => core().$count(t)));

    await seedOtherRunners(3);

    const after = await Promise.all(tables.map(async (t) => core().$count(t)));
    expect(after).toStrictEqual(before.map((count) => count + 3));
  });
});
