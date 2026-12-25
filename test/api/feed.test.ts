import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { user } from "../../src/db/schema-auth";
import {
  entryPhotos,
  entryTags,
  follows,
  outfitEntries,
  userProfiles,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { runCursorOf } from "../../src/lib/contracts/api-v1/runs";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { signedIn } from "../auth/app-sessions";
import {
  makeEntry,
  makeForecast,
  makeItem,
  makeRun,
  makeObservation,
  NOW,
  resetTables,
  syncRunConditions,
} from "../feed/helpers";
import { answeredBy, bodyOf, call, responseOf } from "./helpers";

/**
 * The feed's reads and a kit's photo (design 383 §D), through the real
 * frame. Every runner here signed up, so their id is Better Auth's own
 * and not a ULID (#2144).
 */
const db = primaryCoreDb();

beforeEach(resetTables);

/**
A runner who signed up and confirmed, with a profile.
*/
async function runner(place?: { lat: number; lng: number }) {
  const signed = await signedIn();
  await db
    .update(user)
    .set({ emailVerified: true })
    .where(eq(user.id, signed.userId));
  const profile = { username: `r${newUlid().slice(-9).toLowerCase()}` };
  await db
    .insert(userProfiles)
    .values({ userId: signed.userId, ...profile, ...place })
    .onConflictDoUpdate({
      target: userProfiles.userId,
      set: { ...profile, ...place },
    });
  return { ...signed, ...profile };
}

async function follow(followerId: string, followeeId: string) {
  await db.insert(follows).values({ followerId, followeeId, createdAt: NOW });
}

async function photoOn(
  kitId: string,
  userId: string,
  status: "pass" | "flagged",
) {
  const id = newUlid();
  const photoKey = `entries/${userId}/${kitId}/${id}`;
  await env.MEDIA.put(photoKey, new Uint8Array([1, 2, 3]), {
    httpMetadata: { contentType: "image/jpeg" },
  });
  await db.insert(entryPhotos).values({
    id,
    entryId: kitId,
    photoKey,
    position: 0,
    screenStatus: status,
  });
  return `/v1/kits/${kitId}/photos/${id}`;
}

describe("GET /v1/feed", () => {
  it("is the kits of the runners followed and the viewer's own, newest first", async () => {
    const viewer = await runner();
    const friend = await runner();
    const stranger = await runner();
    await follow(viewer.userId, friend.userId);
    await makeObservation({
      lat: 64.84,
      lng: -147.72,
      startedAt: NOW,
      tempC: 5,
      feelsLikeC: 3,
      timeZone: "America/Anchorage",
    });
    const tee = await makeItem({ userId: friend.userId, name: "Capilene" });
    const runId = await makeRun({
      userId: friend.userId,
      lat: 64.84,
      lng: -147.72,
      durationS: 60,
    });
    const kitId = await makeEntry({
      userId: friend.userId,
      runId,
      itemIds: [tee],
      verdict: 0,
      createdAt: NOW + 2,
    });
    await db.insert(entryTags).values([
      { entryId: kitId, tag: "chafed" },
      { entryId: kitId, tag: "from_another_version" },
    ]);
    const photo = await photoOn(kitId, friend.userId, "pass");
    const own = await makeEntry({
      userId: viewer.userId,
      runId: await makeRun({ userId: viewer.userId, lat: 3, lng: 3 }),
      createdAt: NOW + 1,
    });
    await makeEntry({
      userId: stranger.userId,
      runId: await makeRun({ userId: stranger.userId }),
    });
    await makeEntry({
      userId: friend.userId,
      runId: await makeRun({ userId: friend.userId }),
      audience: "private",
    });

    const body = await bodyOf("/v1/feed", viewer.bearer);
    expect(body).toMatchObject({
      data: [{ id: kitId }, { id: own, own: true, pieceNames: [] }],
      following: 1,
    });
    expect(body).not.toHaveProperty("next");
    expect(body).toHaveProperty(["data", 0], {
      id: kitId,
      runId,
      runner: { id: friend.userId, handle: friend.username },
      own: false,
      createdAt: new Date((NOW + 2) * 1000).toISOString(),
      startedAt: "2025-09-04T07:33:20-08:00",
      timeZone: "America/Anchorage",
      distanceM: 5000,
      durationS: 60,
      indoor: false,
      conditions: {
        tempC: 5,
        feelsLikeC: 3,
        precipMm: 0,
        windKph: 10,
        condition: "clear",
        source: "visualcrossing",
        span: { minTempC: 5, maxTempC: 5, minFeelsLikeC: 3, maxFeelsLikeC: 3 },
      },
      verdict: "dialed",
      tags: ["chafed"],
      photos: [photo],
      usefulCount: 0,
      markedUseful: false,
      underReview: false,
      pieceNames: ["Capilene"],
    });
  });

  it("hands over a cursor while there is more, and reads on from it", async () => {
    const { userId, bearer } = await runner();
    const kits: string[] = [];
    for (let at = 0; at < 21; at += 1) {
      const runId = await makeRun({ userId, startedAt: NOW + at });
      kits.unshift(await makeEntry({ userId, runId, createdAt: NOW + at }));
    }
    const first = await bodyOf("/v1/feed", bearer);
    const cursor = runCursorOf(NOW + 1, kits[19] ?? "");
    expect(first).toMatchObject({
      data: kits.slice(0, 20).map((id) => ({ id })),
      next: cursor,
      following: 0,
    });
    const last = await bodyOf(`/v1/feed?cursor=${cursor}`, bearer);
    expect(last).toMatchObject({ data: [{ id: kits[20] }] });
    expect(last).not.toHaveProperty("next");
  });

  it("refuses a cursor it did not make", async () => {
    const { bearer } = await signedIn();
    for (const cursor of ["1", "a".repeat(50)]) {
      const answer = await call(`/v1/feed?cursor=${cursor}`, bearer);
      expect(answer.status, cursor).toBe(400);
    }
  });
});

describe("GET /v1/feed/place", () => {
  it("is the profile's place and city, and neither before they are said", async () => {
    const { userId, bearer } = await runner({ lat: 41.88, lng: -87.63 });
    await db
      .update(userProfiles)
      .set({ cityLabel: "Chicago" })
      .where(eq(userProfiles.userId, userId));
    expect(await bodyOf("/v1/feed/place", bearer)).toStrictEqual({
      data: { place: { lat: 41.88, lng: -87.63 }, city: "Chicago" },
    });
    const fresh = await runner();
    expect(await bodyOf("/v1/feed/place", fresh.bearer)).toStrictEqual({
      data: {},
    });
  });
});

describe("what runners wore in the conditions now", () => {
  const place = { lat: 64.84, lng: -147.72 };
  const HERE = "/v1/feed/conditions?lat=64.84&lng=-147.72";
  const SAVED = "/v1/feed/conditions/saved";
  const band = {
    feelsLikeC: 7,
    minFeelsLikeC: 4,
    maxFeelsLikeC: 10,
    precip: "dry",
  };

  /**
  `count` runners who logged these conditions just now, each dialed in a tee.
  */
  async function runnersHere(count: number) {
    const startedAt = nowSeconds() - 3 * 3600;
    const reading = { ...place, tempC: 8, feelsLikeC: 7 };
    await makeForecast({ ...reading, at: nowSeconds() });
    await makeObservation({ ...reading, startedAt });
    for (let made = 0; made < count; made += 1) {
      const { userId } = await runner();
      const tee = await makeItem({ userId, category: "top", type: "tee" });
      const runId = await makeRun({
        userId,
        ...place,
        startedAt,
        durationS: 60,
      });
      await makeEntry({
        userId,
        runId,
        itemIds: [tee],
        verdict: 0,
        createdAt: startedAt,
      });
    }
    await syncRunConditions();
  }

  it("says how many matched, each group's share, and the sentence, at a place and at the saved one", async () => {
    const viewer = await runner(place);
    await runnersHere(5);
    const matched = {
      data: {
        conditions: {
          ...band,
          windowDays: 3,
          matched: {
            runners: 5,
            groups: [{ group: "tops", runners: 5, share: "all" }],
            summary: "Of the 5 who got it right, all wore tee.",
          },
        },
      },
    };
    expect(await bodyOf(HERE, viewer.bearer)).toStrictEqual(matched);
    expect(await bodyOf(SAVED, viewer.bearer)).toStrictEqual(matched);
  });

  it("says only the conditions and the window with too few, and nothing on the saved line", async () => {
    const viewer = await runner(place);
    await runnersHere(4);
    expect(await bodyOf(HERE, viewer.bearer)).toStrictEqual({
      data: { conditions: { ...band, windowDays: 14 } },
    });
    expect(await bodyOf(SAVED, viewer.bearer)).toStrictEqual({ data: {} });
  });

  it("says nothing when the reading for now is not known", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(() =>
      Promise.resolve(new Response("down", { status: 503 })),
    );
    const { bearer } = await runner();
    expect(await bodyOf(HERE, bearer)).toStrictEqual({ data: {} });
  });

  it("refuses a place finer than two decimals, off the globe, or half given", async () => {
    const { bearer } = await signedIn();
    for (const query of [
      "lat=64.841&lng=-147.72",
      "lat=91&lng=0",
      "lat=0&lng=181",
      "lat=64.84",
      "lat=1e1&lng=0",
      "lat=%201&lng=0",
      "",
    ]) {
      const answer = await call(`/v1/feed/conditions?${query}`, bearer);
      expect(answer.status, query).toBe(400);
    }
  });
});

async function kitOf(userId: string, audience: "private" | "runners") {
  const runId = await makeRun({ userId });
  return makeEntry({ userId, runId, audience });
}

describe("GET /v1/kits/{kitId}/photos/{photoId}", () => {
  it("serves the bytes to a runner who may see the kit, one copy per bearer", async () => {
    const author = await runner();
    const reader = await runner();
    const kitId = await kitOf(author.userId, "runners");
    const path = await photoOn(kitId, author.userId, "pass");
    const response = await responseOf(path, reader.bearer);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    expect(response.headers.get("vary")).toBe("Authorization");
    expect(response.headers.get("cache-control")).toBe("private, max-age=3600");
    expect(new Uint8Array(await response.arrayBuffer())).toStrictEqual(
      new Uint8Array([1, 2, 3]),
    );
  });

  it("is served by its row, from a table of its own", async () => {
    const { userId } = await runner();
    const kitId = await kitOf(userId, "private");
    const path = await photoOn(kitId, userId, "pass");
    const served = await answeredBy("kitPhoto", userId, {
      params: { kitId, photoId: path.slice(-26) },
    });
    expect(served?.answer).toBe("served");
  });

  it("answers its author alone for a private kit or a photo that did not pass", async () => {
    const author = await runner();
    const reader = await runner();
    const hidden = await kitOf(author.userId, "private");
    const shared = await kitOf(author.userId, "runners");
    for (const path of [
      await photoOn(hidden, author.userId, "pass"),
      await photoOn(shared, author.userId, "flagged"),
    ]) {
      const own = await responseOf(path, author.bearer);
      expect(own.status).toBe(200);
      await own.arrayBuffer();
      expect(await call(path, reader.bearer)).toMatchObject({
        status: 404,
        body: { code: "NOT_FOUND" },
      });
    }
  });

  it("answers no photo, another kit's photo and lost bytes as not there", async () => {
    const { userId, bearer } = await runner();
    const kitId = await kitOf(userId, "runners");
    const other = await kitOf(userId, "runners");
    const elsewhere = await photoOn(other, userId, "pass");
    const photoId = elsewhere.slice(-26);
    const lost = await photoOn(kitId, userId, "pass");
    await env.MEDIA.delete(`entries/${userId}/${kitId}/${lost.slice(-26)}`);
    for (const path of [
      `/v1/kits/${kitId}/photos/${newUlid()}`,
      `/v1/kits/${kitId}/photos/${photoId}`,
      lost,
    ]) {
      const { status, body } = await call(path, bearer);
      expect(status, path).toBe(404);
      expect(body).toMatchObject({ code: "NOT_FOUND" });
    }
    expect(
      await db.$count(outfitEntries, eq(outfitEntries.userId, userId)),
    ).toBe(2);
  });
});
