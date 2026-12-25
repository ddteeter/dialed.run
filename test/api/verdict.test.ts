import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { user } from "../../src/db/schema-auth";
import {
  entryPhotos,
  entryTags,
  moderationActions,
  outfitEntries,
  outfitEntryItems,
  reactions,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { audienceWord } from "../../src/lib/contracts/audience";
import { verdictScale } from "../../src/lib/contracts";
import { kitVisibilities } from "../../src/lib/contracts/api-v1/kits";
import {
  verdictValues,
  verdictWords,
} from "../../src/lib/contracts/api-v1/runs";
import { newUlid } from "../../src/lib/ids";
import { verdictWordOf } from "../../src/modules/api/kits";
import { signedIn } from "../auth/app-sessions";
import {
  makeEntry,
  makeItem,
  makeObservation,
  makeRun,
  NOW,
  resetTables,
} from "../feed/helpers";
import { bodyOf, call } from "./helpers";

/**
 * A kit's verdict, the kit as it is read, and the runner's own record in
 * a band (design 383 §B and §C), through the real frame.
 */
const db = primaryCoreDb();

// One reading per place and hour: each test puts its own there.
beforeEach(resetTables);

/**
A place no other test's observation is at, and its band's floor.
*/
const place = { lat: 64.84, lng: -147.72 };
const BAND = 0;

/**
A signed-in runner whose address is confirmed, so they may share and count.
*/
async function confirmed() {
  const signed = await signedIn();
  await db
    .update(user)
    .set({ emailVerified: true })
    .where(eq(user.id, signed.userId));
  return signed;
}

async function bandedKit(
  userId: string,
  itemIds: string[],
  verdict?: number,
  startedAt = NOW,
) {
  await makeObservation({ ...place, startedAt, tempC: 5, feelsLikeC: 3 });
  const runId = await makeRun({ userId, ...place, startedAt, durationS: 60 });
  const kitId = await makeEntry({
    userId,
    runId,
    itemIds,
    ...(verdict !== undefined && { verdict }),
  });
  return { runId, kitId };
}

function saved(kitId: string) {
  return db
    .select({
      verdict: outfitEntries.verdict,
      audience: outfitEntries.audience,
      revision: outfitEntries.revision,
    })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, kitId));
}

function verdictBody(overrides: Record<string, unknown> = {}) {
  return {
    verdict: "a_bit_cold",
    visibility: "private",
    tags: ["hands_cold"],
    flags: [],
    revision: 0,
    ...overrides,
  };
}

describe("the wire's words", () => {
  it("reads each verdict word back as the value it stands for", () => {
    for (const { value } of verdictScale) {
      expect(verdictValues()[verdictWords()[value]]).toBe(value);
      expect(verdictWordOf(value)).toBe(verdictWords()[value]);
    }
    expect(() => verdictWordOf(3)).toThrow(
      new Error("a verdict off the scale"),
    );
  });
});

describe("POST /v1/kits/{kitId}/verdict", () => {
  it("saves the verdict whole, and answers a repeat as saved", async () => {
    const { userId, bearer } = await signedIn();
    const tee = await makeItem({ userId });
    const { runId, kitId } = await bandedKit(userId, [tee]);
    const body = verdictBody({
      flags: [{ pieceId: tee, flag: "not_enough" }],
      effort: "race",
    });
    const path = `/v1/kits/${kitId}/verdict`;
    for (const attempt of ["first", "repeat"]) {
      const answer = await call(path, bearer, { body });
      expect(answer.status, attempt).toBe(200);
      expect(answer.body).toStrictEqual({ data: { id: kitId } });
    }
    expect(await saved(kitId)).toStrictEqual([
      { verdict: -1, audience: "private", revision: 1 },
    ]);
    const [run] = await db.select().from(runs).where(eq(runs.id, runId));
    expect(run?.effort).toBe("race");
    const flags = await db
      .select({ flag: outfitEntryItems.flag })
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, kitId));
    expect(flags).toStrictEqual([{ flag: "not_enough" }]);
    const tags = await db
      .select({ tag: entryTags.tag })
      .from(entryTags)
      .where(eq(entryTags.entryId, kitId));
    expect(tags).toStrictEqual([{ tag: "hands_cold" }]);
  });

  it("saves a tag sent twice once", async () => {
    const { userId, bearer } = await signedIn();
    const { kitId } = await bandedKit(userId, []);
    const body = verdictBody({ tags: ["hands_cold", "chafed", "hands_cold"] });
    const answer = await call(`/v1/kits/${kitId}/verdict`, bearer, { body });
    expect(answer.status).toBe(200);
    const stored = await db
      .select({ tag: entryTags.tag })
      .from(entryTags)
      .where(eq(entryTags.entryId, kitId))
      .orderBy(entryTags.tag);
    expect(stored).toStrictEqual([{ tag: "chafed" }, { tag: "hands_cold" }]);
  });

  it("stores the audience each visibility stands for, and reads it back", async () => {
    const { userId, bearer } = await confirmed();
    const { kitId } = await bandedKit(userId, []);
    let revision = 0;
    for (const visibility of kitVisibilities) {
      const body = verdictBody({ visibility, revision });
      await call(`/v1/kits/${kitId}/verdict`, bearer, { body });
      revision += 1;
      const [row] = await saved(kitId);
      expect(audienceWord[row?.audience ?? "groups"]).toBe(visibility);
      expect(await bodyOf(`/v1/kits/${kitId}`, bearer)).toMatchObject({
        data: { visibility, revision },
      });
    }
  });

  it("refuses a save on a kit changed since, and changes nothing", async () => {
    const { userId, bearer } = await signedIn();
    const { kitId } = await bandedKit(userId, []);
    const path = `/v1/kits/${kitId}/verdict`;
    await call(path, bearer, { body: verdictBody() });
    const stale = await call(path, bearer, {
      body: verdictBody({ verdict: "way_warm" }),
    });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: "CONFLICT" });
    expect(await saved(kitId)).toMatchObject([{ verdict: -1, revision: 1 }]);
  });

  it("answers another runner's kit as one that is not there", async () => {
    const { bearer } = await signedIn();
    const other = await signedIn();
    const { kitId } = await bandedKit(other.userId, []);
    for (const id of [kitId, newUlid()]) {
      const refused = await call(`/v1/kits/${id}/verdict`, bearer, {
        body: verdictBody(),
      });
      expect(refused.status).toBe(404);
      expect(refused.body).toMatchObject({ code: "NOT_FOUND" });
    }
    expect(await saved(kitId)).toMatchObject([{ revision: 0 }]);
  });
});

/**
A kit with everything on it, and how another runner reads it.
*/
async function wornKit() {
  const author = await signedIn();
  const { userId } = author;
  await db
    .insert(userProfiles)
    .values({
      userId,
      username: `r${userId.slice(-8).toLowerCase()}`,
      timeZone: "America/Chicago",
    })
    .onConflictDoUpdate({
      target: userProfiles.userId,
      set: { timeZone: "America/Chicago" },
    });
  const [profile] = await db
    .select({ username: userProfiles.username })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId));
  const shell = await makeItem({ userId, layer: "outer", type: "jacket" });
  const { runId, kitId } = await bandedKit(userId, [shell], 1);
  await db
    .update(wardrobeItems)
    .set({ brand: "Patagonia" })
    .where(eq(wardrobeItems.id, shell));
  await db
    .update(outfitEntryItems)
    .set({ flag: "too_much" })
    .where(eq(outfitEntryItems.entryId, kitId));
  await db
    .update(runs)
    .set({
      effort: "workout",
      effortSource: "watch",
      rpe: 7,
      deviceName: "Garmin Fenix",
    })
    .where(eq(runs.id, runId));
  await db.insert(entryTags).values({ entryId: kitId, tag: "chafed" });
  const photoId = newUlid();
  await db.insert(entryPhotos).values({
    id: photoId,
    entryId: kitId,
    photoKey: `entries/${userId}/${kitId}/${photoId}`,
    position: 0,
    screenStatus: "pass",
  });
  const piece = {
    id: shell,
    name: "Test garment",
    brand: "Patagonia",
    category: "top",
    layer: "outer",
    kind: "Jacket",
  };
  const shown = {
    id: kitId,
    runId,
    runner: { id: userId, handle: profile?.username },
    own: false,
    visibility: "shared",
    createdAt: new Date(NOW * 1000).toISOString(),
    startedAt: "2025-09-04T10:33:20-05:00",
    timeZone: "America/Chicago",
    distanceM: 5000,
    durationS: 60,
    indoor: false,
    device: "Garmin Fenix",
    conditions: {
      tempC: 5,
      feelsLikeC: 3,
      precipMm: 0,
      windKph: 10,
      condition: "clear",
      source: "visualcrossing",
      span: { minTempC: 5, maxTempC: 5, minFeelsLikeC: 3, maxFeelsLikeC: 3 },
    },
    verdict: "a_bit_warm",
    pieces: [piece],
    tags: ["chafed"],
    photos: [`/v1/kits/${kitId}/photos/${photoId}`],
    usefulCount: 0,
    markedUseful: false,
    underReview: false,
  };
  return { author, kitId, shown, piece };
}

describe("GET /v1/kits/{kitId}", () => {
  it("shows its own runner the flags, the effort and the revision", async () => {
    const { author, kitId, shown, piece } = await wornKit();
    expect(await bodyOf(`/v1/kits/${kitId}`, author.bearer)).toStrictEqual({
      data: {
        ...shown,
        own: true,
        pieces: [{ ...piece, flag: "too_much" }],
        effort: { chosen: "workout", watchRpe: 7 },
        revision: 0,
      },
    });
  });

  it("shows another runner none of the three, and whether they found it useful", async () => {
    const { kitId, shown } = await wornKit();
    const reader = await confirmed();
    const path = `/v1/kits/${kitId}`;
    expect(await bodyOf(path, reader.bearer)).toStrictEqual({ data: shown });
    await db.insert(userProfiles).values({ userId: reader.userId });
    await db
      .insert(reactions)
      .values({ entryId: kitId, userId: reader.userId, createdAt: NOW });
    expect(await bodyOf(path, reader.bearer)).toMatchObject({
      data: { usefulCount: 1, markedUseful: true },
    });
  });

  it("answers a private kit to a stranger, and no kit, as one that is not there", async () => {
    const { userId } = await signedIn();
    const stranger = await signedIn();
    const runId = await makeRun({ userId });
    const kitId = await makeEntry({ userId, runId, audience: "private" });
    for (const id of [kitId, newUlid()]) {
      const { status, body } = await call(`/v1/kits/${id}`, stranger.bearer);
      expect(status).toBe(404);
      expect(body).toMatchObject({ code: "NOT_FOUND" });
    }
  });

  it("leaves out what a kit with nothing on it does not have", async () => {
    const { userId, bearer } = await signedIn();
    const runId = await makeRun({ userId, lat: 3, lng: 3 });
    const kitId = await makeEntry({ userId, runId, audience: "groups" });
    const body = await bodyOf(`/v1/kits/${kitId}`, bearer);
    expect(body).toMatchObject({
      data: {
        visibility: "private",
        startedAt: "2025-09-04T15:33:20Z",
        pieces: [],
        photos: [],
        effort: {},
      },
    });
    for (const absent of ["verdict", "conditions", "device", "timeZone"]) {
      expect(body).not.toHaveProperty(["data", absent]);
    }
  });
});

/**
A band's verdicts with one "way cold" and `dialed` dialed.
*/
function countsOf(dialed: number) {
  return {
    data: [
      { verdict: "way_cold", count: 1 },
      { verdict: "a_bit_cold", count: 0 },
      { verdict: "dialed", count: dialed },
      { verdict: "a_bit_warm", count: 0 },
      { verdict: "way_warm", count: 0 },
    ],
  };
}

describe("the runner's record in a band", () => {
  it("reads the last runs, the verdicts, the signals and the wear", async () => {
    const { userId, bearer } = await signedIn();
    const tee = await makeItem({ userId, name: "Tee" });
    const before = await bandedKit(userId, [tee], -2, NOW - 86_400);
    await db
      .insert(entryTags)
      .values({ entryId: before.kitId, tag: "hands_cold" });
    const { kitId } = await bandedKit(userId, [tee], 0);
    const band = `bandFloorC=${String(BAND)}`;
    const others = `${band}&excludeKitId=${kitId}`;

    expect(await bodyOf(`/v1/band-runs?${others}`, bearer)).toStrictEqual({
      data: [
        {
          kitId: before.kitId,
          runId: before.runId,
          day: "Sep 3",
          verdict: "way_cold",
          conditions: {
            tempC: 5,
            feelsLikeC: 3,
            precipMm: 0,
            windKph: 10,
            condition: "clear",
            source: "visualcrossing",
            span: {
              minTempC: 5,
              maxTempC: 5,
              minFeelsLikeC: 3,
              maxFeelsLikeC: 3,
            },
          },
          pieces: [{ id: tee, name: "Tee" }],
        },
      ],
    });
    expect(await bodyOf(`/v1/band-verdicts?${band}`, bearer)).toStrictEqual(
      countsOf(1),
    );
    expect(await bodyOf(`/v1/band-verdicts?${others}`, bearer)).toStrictEqual(
      countsOf(0),
    );
    const signals = `/v1/kits/${kitId}/signals?${band}`;
    expect(await bodyOf(signals, bearer)).toStrictEqual({
      data: {
        pieces: [{ pieceId: tee, total: 1, dialed: 0, colder: 1, warmer: 0 }],
        tags: [{ tag: "hands_cold", uses: 1 }],
      },
    });
    const wear = `/v1/closet/pieces/${tee}/wear?${band}`;
    expect(await bodyOf(wear, bearer)).toStrictEqual({
      data: { worn: 2, total: 2 },
    });

    const other = await signedIn();
    expect(await bodyOf(signals, other.bearer)).toStrictEqual({
      data: { pieces: [], tags: [] },
    });
    expect(await bodyOf(wear, other.bearer)).toStrictEqual({
      data: { worn: 0, total: 0 },
    });
  });

  it("asks for the band", async () => {
    const { bearer } = await signedIn();
    const { status, body } = await call("/v1/band-runs", bearer);
    expect(status).toBe(400);
    expect(body).toMatchObject({ issues: [{ path: ["bandFloorC"] }] });
  });
});

describe("GET /v1/runs/{runId}/removals", () => {
  it("says what the Desk took off the runner's run, since when it is asked", async () => {
    const { userId, bearer } = await signedIn();
    const runId = await makeRun({ userId });
    const [photo, kit] = [newUlid(), newUlid()];
    const row = {
      actorId: "desk",
      subjectId: newUlid(),
      subjectOwnerId: userId,
      runId,
    };
    await db.insert(moderationActions).values([
      {
        ...row,
        id: photo,
        action: "remove",
        subjectType: "photo",
        reason: "it shows where someone lives",
        createdAt: NOW,
      },
      {
        ...row,
        id: kit,
        action: "takedown",
        subjectType: "entry",
        reason: "it uses someone else's work",
        createdAt: NOW - 100,
      },
    ]);
    const path = `/v1/runs/${runId}/removals`;
    const removedPhoto = {
      id: photo,
      removed: "photo",
      sentence:
        "A moderator removed a photo from your run: it shows where someone lives.",
    };
    expect(await bodyOf(path, bearer)).toStrictEqual({
      data: [
        removedPhoto,
        {
          id: kit,
          removed: "kit",
          sentence:
            "We removed this entry from the feed after a copyright notice.",
        },
      ],
    });
    const since = new Date(NOW * 1000).toISOString();
    expect(await bodyOf(`${path}?since=${since}`, bearer)).toStrictEqual({
      data: [removedPhoto],
    });
    const other = await signedIn();
    expect(await bodyOf(path, other.bearer)).toStrictEqual({ data: [] });
  });
});

describe("GET /v1/account/totals", () => {
  it("says whether the runner's runs count, and the switch's revision", async () => {
    const { userId, bearer } = await signedIn();
    await db
      .insert(userProfiles)
      .values({ userId, countInTotals: false, countInTotalsRevision: 3 })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { countInTotals: false, countInTotalsRevision: 3 },
      });
    expect(await bodyOf("/v1/account/totals", bearer)).toStrictEqual({
      countInTotals: false,
      revision: 3,
    });
  });
});
