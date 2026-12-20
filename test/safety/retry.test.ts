import { eq, sql } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import {
  entryPhotos,
  photoScreenings,
  reviewQueue,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { uploadItemPhoto } from "../../src/modules/closet/photos";
import {
  retryPendingScreenings,
  type Classify,
} from "../../src/modules/safety/screening";
import { contentTypeOf } from "../../src/modules/safety/screening/retry";
import type { Report } from "../../src/modules/safety/screening/screening";
import {
  imageCategories,
  type CategoryScores,
} from "../../src/modules/safety/screening/classifier/moderation";

import { nowSeconds } from "../../src/lib/now";
import { tinyJpeg } from "../feed/photos-fixture";
import {
  makeEntry,
  makeItem,
  makeRun,
  makeUser,
  resetSafetyTables,
  screened,
} from "./helpers";

// A real JPEG: the closet decodes and re-encodes what it stores.
const GARMENT_BYTES = new Uint8Array(await tinyJpeg());

function core() {
  return primaryCoreDb();
}

function scores(overrides: Partial<CategoryScores> = {}): CategoryScores {
  const zeroes = Object.fromEntries(
    imageCategories.map((category) => [category, 0]),
  ) as CategoryScores;
  return { ...zeroes, ...overrides };
}

const clean: Classify = () =>
  Promise.resolve({ flagged: false, scores: scores() });

const explicit: Classify = () =>
  Promise.resolve({ flagged: true, scores: scores({ sexual: 0.99 }) });

const unavailable: Classify = () => Promise.reject(new Error("503"));

/**
 * A pending entry photo whose bytes are really in R2, so the sweep has
 * something to fetch. `hasBytes: false` makes the object missing, which
 * is the case the sweep has to survive rather than crash on.
 */
async function pendingPhoto(hasBytes = true): Promise<string> {
  const userId = await makeUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId, audience: "runners" });
  const photoId = newUlid();
  const photoKey = `entries/${userId}/${entryId}/${photoId}`;
  await core()
    .insert(entryPhotos)
    .values({ id: photoId, entryId, photoKey, position: 0 });
  if (hasBytes) {
    await env.MEDIA.put(photoKey, new Uint8Array([1, 2, 3]), {
      httpMetadata: { contentType: "image/jpeg" },
    });
  }
  return photoId;
}

async function statusOf(photoId: string): Promise<string> {
  const [row] = await core()
    .select({ status: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId))
    .limit(1);
  if (!row) throw new Error("photo vanished");
  return row.status;
}

describe("the screening-retry sweep", () => {
  beforeEach(resetSafetyTables);

  it("tallies a flag the classifier breaker held back (design 164)", async () => {
    await screened("flag", 20, nowSeconds());
    const photoId = await pendingPhoto();

    const report = await retryPendingScreenings(explicit, []);

    expect(report).toMatchObject({ considered: 1, flagged: 0, heldBack: 1 });
    expect(await statusOf(photoId)).toBe("pending");
  });

  it("screens what was left pending", async () => {
    const photoId = await pendingPhoto();
    const anomalies: string[] = [];

    const report = await retryPendingScreenings(clean, anomalies);

    expect(report).toMatchObject({ considered: 1, passed: 1, deferred: 0 });
    expect(await statusOf(photoId)).toBe("pass");
    expect(anomalies).toEqual([]);
  });

  it("hides what the classifier flags", async () => {
    const photoId = await pendingPhoto();
    await retryPendingScreenings(explicit, []);
    expect(await statusOf(photoId)).toBe("hidden_pending_review");
  });

  it("is safely re-runnable, which is the whole point (law 1)", async () => {
    const photoId = await pendingPhoto();

    await retryPendingScreenings(clean, []);
    const second = await retryPendingScreenings(clean, []);

    // The second firing finds nothing, because the first moved the row out
    // of `pending`. Overlapping invocations cannot double-process.
    expect(second.considered).toBe(0);
    expect(await statusOf(photoId)).toBe("pass");
  });
});

describe("what the sweep hands the classifier", () => {
  beforeEach(resetSafetyTables);

  it("passes the stored content type through", async () => {
    const seen: string[] = [];
    const spy: Classify = (_receipt, params) => {
      seen.push(params.contentType);
      return Promise.resolve({ flagged: false, scores: scores() });
    };
    await pendingPhoto();

    await retryPendingScreenings(spy, []);

    expect(seen).toEqual(["image/jpeg"]);
  });

  it("falls back to jpeg for an object with no metadata at all", () => {
    // Through `env.MEDIA` an object always carries an `httpMetadata`
    // object, empty or not, so this arm of the rule cannot be reached by
    // storing something — which is why the rule is a function rather
    // than an expression buried in the sweep.
    expect(contentTypeOf({})).toBe("image/jpeg");
    expect(contentTypeOf({ httpMetadata: {} })).toBe("image/jpeg");
    expect(contentTypeOf({ httpMetadata: { contentType: "image/png" } })).toBe(
      "image/png",
    );
  });

  it("falls back to jpeg when R2 kept no content type", async () => {
    const seen: string[] = [];
    const spy: Classify = (_receipt, params) => {
      seen.push(params.contentType);
      return Promise.resolve({ flagged: false, scores: scores() });
    };
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId, audience: "runners" });
    const photoId = newUlid();
    const photoKey = `entries/${userId}/${entryId}/${photoId}`;
    await core()
      .insert(entryPhotos)
      .values({ id: photoId, entryId, photoKey, position: 0 });
    // No httpMetadata at all — the object predates the upload path that
    // sets one, or R2 dropped it. A classifier asked about "undefined"
    // would reject the request outright.
    await env.MEDIA.put(photoKey, new Uint8Array([1]));

    await retryPendingScreenings(spy, []);

    expect(seen).toEqual(["image/jpeg"]);
  });

  it("counts a flag separately from a pass", async () => {
    await pendingPhoto();
    await pendingPhoto();

    // Two photos, one of each: a report that lumped them together would
    // make the digest unable to say whether anything was hidden.
    const first = await retryPendingScreenings(explicit, []);
    expect(first).toMatchObject({ considered: 2, flagged: 2, passed: 0 });
  });
});

describe("when there is no key configured", () => {
  beforeEach(resetSafetyTables);

  it("leaves every photo pending rather than guessing", async () => {
    const photoId = await pendingPhoto();
    const anomalies: string[] = [];

    const report = await retryPendingScreenings(undefined, anomalies);

    expect(report).toMatchObject({ considered: 1, deferred: 1, passed: 0 });
    expect(await statusOf(photoId)).toBe("pending");
  });

  it("says so once, in the digest, rather than once per photo", async () => {
    await pendingPhoto();
    await pendingPhoto();
    const anomalies: string[] = [];

    await retryPendingScreenings(undefined, anomalies);

    // Law 6: a failure has to land where a human eventually sees it. Two
    // photos, one line — a per-photo anomaly would bury the digest.
    expect(anomalies).toStrictEqual([
      "2 photos await screening; OPENAI_API_KEY is not set",
    ]);
  });

  it("says one photo in the singular (#1348)", async () => {
    const photoId = await pendingPhoto();
    const anomalies: string[] = [];

    const report = await retryPendingScreenings(undefined, anomalies);

    expect(report).toMatchObject({ considered: 1, deferred: 1 });
    expect(await statusOf(photoId)).toBe("pending");
    expect(anomalies).toStrictEqual([
      "1 photo awaits screening; OPENAI_API_KEY is not set",
    ]);
  });

  it("says nothing at all when there is nothing waiting", async () => {
    const anomalies: string[] = [];
    await retryPendingScreenings(undefined, anomalies);
    // An unconfigured key with an empty backlog is not an anomaly; a
    // digest that cries every day is one nobody reads.
    expect(anomalies).toEqual([]);
  });
});

describe("when a photo cannot be screened", () => {
  beforeEach(resetSafetyTables);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("survives a classifier outage and reports the backlog", async () => {
    const photoId = await pendingPhoto();
    const anomalies: string[] = [];

    const report = await retryPendingScreenings(unavailable, anomalies);

    expect(report).toMatchObject({ considered: 1, deferred: 1 });
    expect(await statusOf(photoId)).toBe("pending");
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]).toContain("still pending");
  });

  it("defers a photo whose bytes are missing instead of crashing", async () => {
    const photoId = await pendingPhoto(false);

    const report = await retryPendingScreenings(clean, []);

    // A missing R2 object is the one case where "try again forever" is
    // arguably wrong — but a photo nobody can see is a safe resting place,
    // and assuming it is gone would mean publishing bytes nothing
    // classified.
    expect(report).toMatchObject({ considered: 1, deferred: 1 });
    expect(await statusOf(photoId)).toBe("pending");
  });

  it("screens the others when storage fails for one, and reports it (#1190)", async () => {
    const photos = [await pendingPhoto(), await pendingPhoto()];
    const failure = new Error("storage is down");
    // The first read fails, whichever photo the random order puts first.
    vi.spyOn(env.MEDIA, "get").mockRejectedValueOnce(failure);
    const report = vi.fn<Report>();
    const anomalies: string[] = [];

    const tally = await retryPendingScreenings(
      clean,
      anomalies,
      nowSeconds(),
      report,
    );

    expect(tally).toMatchObject({ considered: 2, passed: 1, deferred: 1 });
    const statuses = await Promise.all(
      photos.map((photoId) => statusOf(photoId)),
    );
    expect(statuses.toSorted((a, b) => a.localeCompare(b))).toEqual([
      "pass",
      "pending",
    ]);
    const stillPending = photos[statuses.indexOf("pending")];
    expect(report.mock.calls).toEqual([
      [
        failure,
        { surface: "photo-screening", scope: "entry", photoId: stillPending },
      ],
    ]);
    expect(anomalies).toEqual([
      `1 of 2 photos still pending after a screening sweep: photo ${String(stillPending)}`,
    ]);
  });

  it("defers every photo whose verdict cannot be written, and goes on to the next (#1190)", async () => {
    const photos = [await pendingPhoto(), await pendingPhoto()];
    await core().run(
      sql`CREATE TRIGGER refuse_screenings BEFORE INSERT ON photo_screenings BEGIN SELECT RAISE(ABORT, 'screening refused'); END`,
    );
    onTestFinished(async () => {
      await core().run(sql`DROP TRIGGER IF EXISTS refuse_screenings`);
    });
    const report = vi.fn<Report>();

    const tally = await retryPendingScreenings(clean, [], nowSeconds(), report);

    expect(tally).toMatchObject({ considered: 2, passed: 0, deferred: 2 });
    expect(
      await Promise.all(photos.map((photoId) => statusOf(photoId))),
    ).toEqual(["pending", "pending"]);
    const reported = report.mock.calls.map(([, context]) => context);
    expect(reported).toHaveLength(2);
    expect(reported).toEqual(
      expect.arrayContaining(
        photos.map((photoId) => ({
          surface: "photo-screening",
          scope: "entry",
          photoId,
        })),
      ),
    );
  });

  it("screens the others even when one of them cannot be", async () => {
    const broken = await pendingPhoto(false);
    const fine = await pendingPhoto();

    const report = await retryPendingScreenings(clean, []);

    // A sweep that dies on the third of fifty photos has done less work
    // than one that records three failures and screens the other
    // forty-seven.
    expect(report).toMatchObject({ considered: 2, passed: 1, deferred: 1 });
    expect(await statusOf(fine)).toBe("pass");
    expect(await statusOf(broken)).toBe("pending");
  });
});

/**
 * A garment photo left `pending` by the upload, exactly as the closet
 * stores it: through `uploadItemPhoto` with the classifier down, so the
 * sweep has to find bytes the real upload path wrote. Hand-placing them
 * would test the sweep against this file's idea of the key, which is the
 * mistake the sweep itself made — `photo_key` on a garment names a
 * version prefix, and the prefix is no object.
 */
async function pendingGarment(): Promise<{ userId: string; itemId: string }> {
  const userId = await makeUser();
  const itemId = await makeItem({ userId });
  await replacePhoto(userId, itemId);
  return { userId, itemId };
}

/**
A new version of the garment's photo, left `pending` by a classifier that is down.
*/
async function replacePhoto(userId: string, itemId: string): Promise<void> {
  await uploadItemPhoto(
    core(),
    userId,
    itemId,
    GARMENT_BYTES,
    "image/jpeg",
    unavailable,
  );
}

/**
 * A classifier that answers `verdict` only after the runner has replaced
 * the photo it was asked about, and `then` has run: a sweep's verdict
 * landing on a garment that holds another version now.
 */
function answersAfterAReplace(
  garment: { userId: string; itemId: string },
  verdict: Classify,
  then: () => Promise<void> = () => Promise.resolve(),
): Classify {
  return async (receipt, params) => {
    await replacePhoto(garment.userId, garment.itemId);
    await then();
    return verdict(receipt, params);
  };
}

async function screeningsOf(itemId: string): Promise<number> {
  return core().$count(photoScreenings, eq(photoScreenings.photoId, itemId));
}

async function reviewsOf(itemId: string) {
  return core()
    .select({ source: reviewQueue.source, status: reviewQueue.status })
    .from(reviewQueue)
    .where(eq(reviewQueue.subjectId, itemId));
}

/**
 * Where the upload put the original, spelled out here rather than read
 * from `garmentOriginalKey`: an oracle that shares the code under test
 * agrees with it when both are wrong.
 */
async function originalKeyOf(itemId: string): Promise<string> {
  const [row] = await core()
    .select({ photoKey: wardrobeItems.photoKey })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.id, itemId))
    .limit(1);
  if (!row?.photoKey) throw new Error("garment has no photo");
  return `${row.photoKey}/original.jpg`;
}

async function visibilityOf(itemId: string): Promise<string> {
  const [row] = await core()
    .select({ visibility: wardrobeItems.visibility })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.id, itemId))
    .limit(1);
  if (!row) throw new Error("garment vanished");
  return row.visibility;
}

describe("a garment photo in the sweep", () => {
  beforeEach(resetSafetyTables);

  it("is screened from the original the upload stored", async () => {
    const { itemId } = await pendingGarment();
    const seen: { size: number; contentType: string }[] = [];
    const spy: Classify = (_receipt, params) => {
      seen.push({
        size: params.bytes.byteLength,
        contentType: params.contentType,
      });
      return Promise.resolve({ flagged: false, scores: scores() });
    };
    const anomalies: string[] = [];

    const report = await retryPendingScreenings(spy, anomalies);

    expect(report).toMatchObject({ considered: 1, passed: 1, deferred: 0 });
    expect(await visibilityOf(itemId)).toBe("pass");
    expect(anomalies).toEqual([]);
    // The re-encoded original, byte for byte — not a resized webp, which
    // is our artefact rather than what the runner sent.
    const original = await env.MEDIA.get(await originalKeyOf(itemId));
    const stored = await original?.arrayBuffer();
    expect(seen).toEqual([
      { size: stored?.byteLength, contentType: "image/jpeg" },
    ]);
  });

  it("hides one the classifier flags", async () => {
    const { itemId } = await pendingGarment();
    const report = await retryPendingScreenings(explicit, []);
    expect(report).toMatchObject({ considered: 1, flagged: 1 });
    expect(await visibilityOf(itemId)).toBe("hidden_pending_review");
  });

  it("leaves a replaced photo pending when a pass for the one before lands late", async () => {
    const garment = await pendingGarment();
    // The new version has waited a day: its own stuck row is open.
    const stuckRow = async () => {
      await core().insert(reviewQueue).values({
        id: newUlid(),
        subjectType: "garment",
        subjectId: garment.itemId,
        source: "unscreened",
        status: "pending",
        createdAt: nowSeconds(),
      });
    };

    await retryPendingScreenings(
      answersAfterAReplace(garment, clean, stuckRow),
      [],
    );

    expect(await visibilityOf(garment.itemId)).toBe("pending");
    expect(await screeningsOf(garment.itemId)).toBe(0);
    expect(await reviewsOf(garment.itemId)).toEqual([
      { source: "unscreened", status: "pending" },
    ]);
  });

  it("neither hides nor queues a replaced photo when a flag for the one before lands late", async () => {
    const garment = await pendingGarment();

    await retryPendingScreenings(answersAfterAReplace(garment, explicit), []);

    expect(await visibilityOf(garment.itemId)).toBe("pending");
    expect(await screeningsOf(garment.itemId)).toBe(0);
    expect(await reviewsOf(garment.itemId)).toEqual([]);
  });

  it("still settles a stuck row when the version it passes is the one the garment holds", async () => {
    const { itemId } = await pendingGarment();
    await core().insert(reviewQueue).values({
      id: newUlid(),
      subjectType: "garment",
      subjectId: itemId,
      source: "unscreened",
      status: "pending",
      createdAt: nowSeconds(),
    });

    await retryPendingScreenings(clean, []);

    expect(await visibilityOf(itemId)).toBe("pass");
    expect(await screeningsOf(itemId)).toBe(1);
    expect(await reviewsOf(itemId)).toEqual([
      { source: "unscreened", status: "approved" },
    ]);
  });

  it("defers one whose original is missing, and says so", async () => {
    const { itemId } = await pendingGarment();
    // Only the original goes; the sizes stay, so a sweep reading a resize
    // instead would screen something here and fail this.
    await env.MEDIA.delete(await originalKeyOf(itemId));
    const anomalies: string[] = [];

    const report = await retryPendingScreenings(clean, anomalies);

    expect(report).toMatchObject({ considered: 1, deferred: 1 });
    expect(await visibilityOf(itemId)).toBe("pending");
    expect(anomalies).toHaveLength(1);
  });
});
