import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  entryPhotos,
  idempotencyKeys,
  moderationActions,
  notifications,
  outfitEntries,
  removedFingerprints,
  reports,
  reviewQueue,
  takedownRequests,
  userProfiles,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { entryPhotoIdOf } from "../../src/lib/entry-photo-key";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { FINGERPRINT_HOLDS_PER_HOUR } from "../../src/modules/safety/limits/breakers";
import { moderateContent } from "../../src/modules/feed/moderation/moderation";
import { storeRow, uploadPhoto } from "../../src/modules/feed/entries/photos";
import { entryPhotoKeyFor } from "../../src/lib/entry-photo-key";
import { PHOTOS_HELD_AT_ONCE } from "../../src/lib/photo-constraints";
import { heldGarmentPhotos } from "../held-photo-rows";
import {
  deleteEntryPhoto,
  deleteRuns,
  retractEntries,
} from "../../src/modules/feed/entries/retract";
import { fileReport } from "../../src/modules/safety/reports/reports";
import { flaggedAtOf } from "../../src/modules/safety/runners/account-flags";
import { oweInCore } from "../queue-fakes";
import type { Classify } from "../../src/modules/safety/screening";
import {
  isHeldAsRemovedCopy,
  removedMatchOf,
  removedMatchesOf,
} from "../../src/modules/safety/review/removed-fingerprints";
import { pendingReviewQueue } from "../../src/modules/safety/review/review";
import type { RemovalReason } from "../../src/modules/safety/rules/contracts";
import { SCREENING_HIDDEN_NOTICE } from "../../src/modules/safety/notices/notice-copy";
import {
  copyOf,
  fingerprintOfBytes,
  flatJpeg,
  quiet,
  sceneJpeg,
  withBitsSet,
} from "../fixtures/scenes";

import { queriesDuring } from "../d1-spy";
import {
  keyRowsOf,
  makeEntry,
  makeRun,
  makeUser,
  resetTables,
} from "../feed/helpers";
import { noPurge } from "../purge-spy";
import { firstBatchAfter, opened } from "./helpers";
import { emailSpy } from "../email-spy";

/**
 * D-147 (design 152): a photo removed as an intimate image keeps its
 * fingerprint, and a later kit photo within the match distance of it is
 * held for review instead of screened and published.
 */

const core = () => primaryCoreDb();

/**
 * A fingerprint the distances are measured from: 32 bits set, so it and
 * everything a few bits from it are distinctive (design 164).
 */
const BASE = "00000000ffffffff";
const byText = (a: string, b: string) => a.localeCompare(b);

/**
A classifier that is never reached for an answer: screening is not what is under test.
*/
const unscreened: Classify = () => Promise.reject(new Error("not screened"));

async function aKit() {
  const userId = await makeUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId });
  return { userId, entryId };
}

async function posted(
  bytes: Uint8Array,
  kit?: { userId: string; entryId: string },
  classify: Classify = unscreened,
) {
  const { userId, entryId } = kit ?? (await aKit());
  const key = await uploadPhoto(
    {
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: new Uint8Array(bytes).buffer,
    },
    { classify },
  );
  return { userId, entryId, photoId: entryPhotoIdOf(key) };
}

async function removed(
  subjectType: "photo" | "entry",
  subjectId: string,
  overrides: Partial<{
    reason: RemovalReason;
    action: "remove" | "takedown" | "quarantine";
  }> = {},
) {
  await moderateContent(
    core(),
    {
      actorId: await makeUser(),
      action: overrides.action ?? "remove",
      subjectType,
      subjectId,
      reason: overrides.reason ?? "intimate",
    },
    quiet,
  );
}

async function keptRows() {
  return core()
    .select({
      fingerprint: removedFingerprints.fingerprint,
      photoId: removedFingerprints.photoId,
      moderationActionId: removedFingerprints.moderationActionId,
    })
    .from(removedFingerprints);
}

async function photoRow(photoId: string) {
  const [row] = await core()
    .select({ screenStatus: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId));
  return row;
}

async function queueRows() {
  return core()
    .select({
      subjectType: reviewQueue.subjectType,
      subjectId: reviewQueue.subjectId,
      source: reviewQueue.source,
      status: reviewQueue.status,
    })
    .from(reviewQueue);
}

beforeEach(resetTables);
beforeEach(async () => {
  await core().delete(takedownRequests);
  await core().delete(removedFingerprints);
  await core().delete(reviewQueue);
  await core().delete(moderationActions);
  emailSpy().mockRejectedValue(new Error("sender down"));
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("a Remove for `intimate` keeps the fingerprints (D-147)", () => {
  it("keeps the removed photo's fingerprint, naming its audit row", async () => {
    const bytes = await sceneJpeg(1);
    const { photoId } = await posted(bytes);

    await removed("photo", photoId, { action: "takedown" });

    const [action] = await core()
      .select({ id: moderationActions.id })
      .from(moderationActions);
    expect(await keptRows()).toStrictEqual([
      {
        fingerprint: await fingerprintOfBytes(bytes),
        photoId,
        moderationActionId: action?.id,
      },
    ]);
  });

  it("keeps every photo's on a removed kit, and nothing for one without a fingerprint", async () => {
    const kit = await aKit();
    const one = await sceneJpeg(1);
    const two = await sceneJpeg(2);
    const first = await posted(one, kit);
    const second = await posted(two, kit);
    // A photo uploaded before fingerprints.
    await core().insert(entryPhotos).values({
      id: newUlid(),
      entryId: kit.entryId,
      photoKey: "entries/old",
      position: 2,
    });

    await removed("entry", kit.entryId);

    const rows = await keptRows();
    expect(rows.map((row) => row.fingerprint).toSorted(byText)).toStrictEqual(
      [await fingerprintOfBytes(one), await fingerprintOfBytes(two)].toSorted(
        byText,
      ),
    );
    // Each under its own photo's id, not the kit's (round 41 #84).
    expect(rows.map((row) => row.photoId ?? "").toSorted(byText)).toStrictEqual(
      [first.photoId, second.photoId].toSorted(byText),
    );
  });

  it("keeps only the photo removed, not the rest of its kit", async () => {
    const kit = await aKit();
    const { photoId } = await posted(await sceneJpeg(1), kit);
    await posted(await sceneJpeg(2), kit);

    await removed("photo", photoId);

    expect(await keptRows()).toHaveLength(1);
  });

  it("keeps nothing for any other reason", async () => {
    const { photoId } = await posted(await sceneJpeg(1));

    await removed("photo", photoId, { reason: "explicit" });

    expect(await keptRows()).toStrictEqual([]);
  });

  it("keeps nothing for a picture too plain to tell from others (design 164)", async () => {
    const { photoId } = await posted(await flatJpeg());

    await removed("photo", photoId);

    expect(await keptRows()).toStrictEqual([]);
  });

  it("keeps the band's edges and nothing a bit past either (design 164)", async () => {
    const kit = await aKit();
    const prints = [7, 8, 56, 57].map((bits) => withBitsSet(bits));
    for (const [position, fingerprint] of prints.entries()) {
      await core()
        .insert(entryPhotos)
        .values({
          id: newUlid(),
          entryId: kit.entryId,
          photoKey: `entries/${String(position)}`,
          position,
          fingerprint,
        });
    }

    await removed("entry", kit.entryId);

    const rows = await keptRows();
    expect(rows.map((row) => row.fingerprint).toSorted(byText)).toStrictEqual(
      [withBitsSet(8), withBitsSet(56)].toSorted(byText),
    );
  });

  it("keeps nothing for a quarantine, which keeps its own snapshot", async () => {
    const { photoId } = await posted(await sceneJpeg(1));

    await removed("photo", photoId, { action: "quarantine" });

    expect(await keptRows()).toStrictEqual([]);
  });
});

describe("a copy of a removed image is held for review (D-147)", () => {
  it("is stored hidden, queued as a fingerprint row, and never screened", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    const classify = vi.fn<Classify>(unscreened);

    const again = await posted(await copyOf(bytes), undefined, classify);

    expect(await photoRow(again.photoId)).toStrictEqual({
      screenStatus: "hidden_pending_review",
    });
    expect(await queueRows()).toContainEqual({
      subjectType: "photo",
      subjectId: again.photoId,
      source: "fingerprint",
      status: "pending",
    });
    expect(classify).not.toHaveBeenCalled();
  });

  it("tells its uploader it is hidden, in the screening words (D-162)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);

    const again = await posted(await copyOf(bytes));

    const told = await core()
      .select({
        kind: notifications.kind,
        subjectId: notifications.subjectId,
        body: notifications.body,
      })
      .from(notifications)
      .where(eq(notifications.userId, again.userId));
    expect(told).toStrictEqual([
      {
        kind: "content_hidden",
        subjectId: again.photoId,
        body: SCREENING_HIDDEN_NOTICE,
      },
    ]);
  });

  it("holds a kit to four held copies when they race, taking back the rest's Review rows and notices (SA-M14)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    const kit = await aKit();
    const copy = await copyOf(bytes);

    const attempts = await Promise.allSettled(
      Array.from({ length: 6 }, () => posted(copy, kit)),
    );

    const rows = await core()
      .select({ id: entryPhotos.id })
      .from(entryPhotos)
      .where(eq(entryPhotos.entryId, kit.entryId));
    expect(rows).toHaveLength(4);
    expect(attempts.filter((a) => a.status === "fulfilled")).toHaveLength(4);
    const kept = rows.map((row) => row.id).toSorted(byText);
    // Every copy was held; the two refused took their rows back.
    const allQueued = await queueRows();
    const queued = allQueued
      .map((row) => row.subjectId)
      .filter((id) => id !== first.photoId);
    expect(queued.toSorted(byText)).toStrictEqual(kept);
    const told = await core()
      .select({ subjectId: notifications.subjectId })
      .from(notifications)
      .where(eq(notifications.userId, kit.userId));
    expect(
      told.map((row) => row.subjectId ?? "").toSorted(byText),
    ).toStrictEqual(kept);
    // A held copy's key is written beside its row, and a refused one's is
    // not, so its retry can still store (design 321, #1404).
    const keyed = await keyRowsOf(kit.userId);
    expect(
      keyed.map((row) => entryPhotoIdOf(row.targetId)).toSorted(byText),
    ).toStrictEqual(kept);
    expect(keyed.every((row) => row.kind === "entry_photo")).toBe(true);
  });

  it("writes no held copy, and takes back its Review row and notice, when the runner's held photos have no room", async () => {
    const first = await posted(await sceneJpeg(4));
    await removed("photo", first.photoId);
    const [kept] = await keptRows();
    if (kept === undefined) throw new Error("nothing kept");
    const kit = await aKit();
    await heldGarmentPhotos(kit.userId, PHOTOS_HELD_AT_ONCE);
    const id = newUlid();

    const outcome = await storeRow(core(), kit.userId, {
      id,
      entryId: kit.entryId,
      photoKey: entryPhotoKeyFor(kit.userId, kit.entryId, id),
      idempotencyKey: newUlid(),
      fingerprint: kept.fingerprint,
    });

    expect(outcome).toBe("still-held");
    expect(await photoRow(id)).toBeUndefined();
    expect(await keyRowsOf(kit.userId)).toStrictEqual([]);
    const queued = await queueRows();
    expect(queued.filter((row) => row.subjectId === id)).toStrictEqual([]);
    expect(
      await core()
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.subjectId, id)),
    ).toStrictEqual([]);
  });

  it("answers the key a copy stored first, and writes no held row, Review row or notice (design 321)", async () => {
    const first = await posted(await sceneJpeg(4));
    await removed("photo", first.photoId);
    const [kept] = await keptRows();
    if (kept === undefined) throw new Error("nothing kept");
    const kit = await aKit();
    const idempotencyKey = newUlid();
    const stored = entryPhotoKeyFor(kit.userId, kit.entryId, newUlid());
    await core().insert(idempotencyKeys).values({
      userId: kit.userId,
      kind: "entry_photo",
      idempotencyKey,
      targetId: stored,
      createdAt: nowSeconds(),
    });
    const id = newUlid();

    const outcome = await storeRow(core(), kit.userId, {
      id,
      entryId: kit.entryId,
      photoKey: entryPhotoKeyFor(kit.userId, kit.entryId, id),
      idempotencyKey,
      fingerprint: kept.fingerprint,
    });

    expect(outcome).toStrictEqual({ already: stored });
    expect(await photoRow(id)).toBeUndefined();
    const queued = await queueRows();
    expect(queued.filter((row) => row.subjectId === id)).toStrictEqual([]);
    expect(
      await core()
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.subjectId, id)),
    ).toStrictEqual([]);
  });

  it("tells nobody when nothing is held", async () => {
    const kit = await posted(await sceneJpeg(4));

    const told = await core()
      .select({ id: notifications.id })
      .from(notifications)
      .where(eq(notifications.userId, kit.userId));
    expect(told).toStrictEqual([]);
  });

  it("holds one under the fingerprint breaker's ceiling (design 164)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    await opened("fingerprint", FINGERPRINT_HOLDS_PER_HOUR - 1, nowSeconds());

    const again = await posted(await copyOf(bytes));

    expect(await photoRow(again.photoId)).toStrictEqual({
      screenStatus: "hidden_pending_review",
    });
  });

  it("screens one past the ceiling instead, queuing nothing (design 164)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    await opened(
      "fingerprint",
      FINGERPRINT_HOLDS_PER_HOUR,
      nowSeconds(),
      "photo",
      undefined,
      "each",
    );
    const classify = vi.fn<Classify>(unscreened);

    const again = await posted(await copyOf(bytes), undefined, classify);

    expect(await photoRow(again.photoId)).toStrictEqual({
      screenStatus: "pending",
    });
    expect(classify).toHaveBeenCalledOnce();
    const queued = await queueRows();
    expect(queued.map((row) => row.subjectId)).not.toContain(again.photoId);
  });

  it("counts runners, not holds: one runner's five copies leave room for the next runner's (design 232)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    // Four photos a kit, so the fifth copy goes on the runner's second kit.
    const runner = await aKit();
    const secondKit = {
      userId: runner.userId,
      entryId: await makeEntry({
        userId: runner.userId,
        runId: await makeRun({ userId: runner.userId }),
      }),
    };
    for (let n = 0; n < FINGERPRINT_HOLDS_PER_HOUR; n += 1) {
      await posted(await copyOf(bytes), n < 4 ? runner : secondKit);
    }

    const another = await posted(await copyOf(bytes));

    expect(await photoRow(another.photoId)).toStrictEqual({
      screenStatus: "hidden_pending_review",
    });
  });

  it("still holds the runner who filled the hour, past the ceiling (design 232)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    const runner = await aKit();
    await posted(await copyOf(bytes), runner);
    await opened(
      "fingerprint",
      FINGERPRINT_HOLDS_PER_HOUR,
      nowSeconds(),
      "photo",
      undefined,
      "each",
    );

    const again = await posted(await copyOf(bytes), runner);

    expect(await photoRow(again.photoId)).toStrictEqual({
      screenStatus: "hidden_pending_review",
    });
  });

  it("still holds a runner whose held copy they deleted this hour (design 232)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    const runner = await aKit();
    const held = await posted(await copyOf(bytes), runner);
    await deleteEntryPhoto(core(), runner.userId, held.photoId, quiet, noPurge);
    await opened(
      "fingerprint",
      FINGERPRINT_HOLDS_PER_HOUR - 1,
      nowSeconds(),
      "photo",
      undefined,
      "each",
    );

    const again = await posted(await copyOf(bytes), runner);

    expect(await photoRow(again.photoId)).toStrictEqual({
      screenStatus: "hidden_pending_review",
    });
  });

  it("does not hold a runner for another runner's hold this hour (design 232)", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    await posted(await copyOf(bytes));
    await opened(
      "fingerprint",
      FINGERPRINT_HOLDS_PER_HOUR - 1,
      nowSeconds(),
      "photo",
      undefined,
      "each",
    );

    const again = await posted(await copyOf(bytes), undefined, unscreened);

    expect(await photoRow(again.photoId)).toStrictEqual({
      screenStatus: "pending",
    });
  });

  it("never holds a plain picture, whatever was kept (design 164)", async () => {
    await aKept("0000000000000000", 100);

    const { photoId } = await posted(await flatJpeg());

    expect(await photoRow(photoId)).toStrictEqual({ screenStatus: "pending" });
    expect(await queueRows()).toStrictEqual([]);
  });

  it("leaves a different picture to the classifier, with nothing queued", async () => {
    const first = await posted(await sceneJpeg(1));
    await removed("photo", first.photoId);
    const classify = vi.fn<Classify>(unscreened);

    const other = await posted(await sceneJpeg(2), undefined, classify);

    expect(await photoRow(other.photoId)).toStrictEqual({
      screenStatus: "pending",
    });
    expect(await queueRows()).toStrictEqual([]);
    expect(classify).toHaveBeenCalledOnce();
  });

  it("shows on Review what it matched, beside the search for other copies", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    const again = await posted(bytes);

    const rows = await pendingReviewQueue();

    const row = rows.find((r) => r.subjectId === again.photoId);
    expect(row?.source).toBe("fingerprint");
    const [handle] = await core()
      .select({ username: userProfiles.username })
      .from(userProfiles)
      .where(eq(userProfiles.userId, first.userId));
    expect(row?.removedMatches).toMatchObject([
      {
        id: first.photoId,
        kind: "kit",
        handle: handle?.username,
        distance: 0,
      },
    ]);
    expect(row?.removedMatches?.[0]?.removedAt).toBeGreaterThan(0);
    expect(row?.photoMatches?.fingerprinted).toBe(true);
    expect(row?.otherPhotos).toBeDefined();
  });

  it("says nothing of a removed image on a row anything else started", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    const again = await posted(bytes);
    // The same photo, now on Review for the classifier instead.
    await core()
      .update(reviewQueue)
      .set({ source: "classifier" })
      .where(eq(reviewQueue.subjectId, again.photoId));

    const rows = await pendingReviewQueue();

    const row = rows.find((r) => r.subjectId === again.photoId);
    expect(row?.source).toBe("classifier");
    expect(row?.removedMatches).toBeUndefined();
  });
});

describe("removedMatchesOf", () => {
  it("answers each fingerprinted photo, and skips one without a fingerprint or gone", async () => {
    const kit = await aKit();
    const near = await posted(await sceneJpeg(1), kit);
    const far = await posted(await sceneJpeg(2), kit);
    const unprinted = newUlid();
    await core().insert(entryPhotos).values({
      id: unprinted,
      entryId: kit.entryId,
      photoKey: "entries/old",
      position: 2,
    });
    const [nearRow] = await core()
      .select({ fingerprint: entryPhotos.fingerprint })
      .from(entryPhotos)
      .where(eq(entryPhotos.id, near.photoId));
    await aKept(nearRow?.fingerprint ?? "", 100, { photoId: "ph-gone" });

    const found = await removedMatchesOf(core(), [
      near.photoId,
      far.photoId,
      unprinted,
      newUlid(),
    ]);

    expect(found.size).toBe(2);
    expect(found.get(near.photoId)).toMatchObject([
      { id: "ph-gone", distance: 0, removedAt: 100 },
    ]);
    expect(found.get(far.photoId)).toStrictEqual([]);
  });

  it("lists every removal in range, nearest first and the earliest of equals, and none past the hold's 5 bits", async () => {
    const { photoId } = await printed(BASE);
    await aKept("00000000fffffff0", 300, { photoId: "ph-4" });
    await aKept("00000000fffffffc", 200, { photoId: "ph-2b" });
    await aKept("00000000fffffffc", 100, { photoId: "ph-2a" });
    await aKept("00000000fffffe00", 50, { photoId: "ph-9" });

    const found = await removedMatchesOf(core(), [photoId]);

    expect(found.get(photoId)?.map((image) => image.id)).toStrictEqual([
      "ph-2a",
      "ph-2b",
      "ph-4",
    ]);
    expect(found.get(photoId)?.map((image) => image.distance)).toStrictEqual([
      2, 2, 4,
    ]);
  });

  it("lists nothing for a held photo too plain to match by, searching for nothing (design 164)", async () => {
    const { photoId } = await printed("0000000000000000");
    await aKept("0000000000000000", 100);

    let found = new Map<string, unknown>();
    const { prepared } = await queriesDuring(async () => {
      found = await removedMatchesOf(core(), [photoId]);
    });

    expect(found).toStrictEqual(new Map([[photoId, []]]));
    // The two fingerprint reads, and no search after them.
    expect(prepared).toHaveLength(2);
  });

  it("names a garment as one, and whose it was", async () => {
    const { photoId } = await printed(BASE);
    const ownerId = await makeUser({ username: "j_runs" });
    await aKept(BASE, 100, {
      photoId: "g-1",
      subjectType: "garment",
      ownerId,
    });

    const found = await removedMatchesOf(core(), [photoId]);
    const [image] = found.get(photoId) ?? [];

    expect(image).toMatchObject({
      id: "g-1",
      kind: "garment",
      handle: "j_runs",
    });
  });

  it("falls back to the Remove's subject for a row kept before the photo's id, with no handle for an owner without one", async () => {
    const { photoId } = await printed(BASE);
    await aKept(BASE, 100, {
      isLegacy: true,
      subjectId: "ph-old",
      ownerId: newUlid(),
    });

    const found = await removedMatchesOf(core(), [photoId]);
    const [image] = found.get(photoId) ?? [];

    expect(image).toMatchObject({ id: "ph-old", kind: "kit" });
    expect(image?.handle).toBeUndefined();
    expect(image?.keptId).toEqual(expect.any(String));
  });
});

/**
A kit photo with a fingerprint written straight in, for the distances.
*/
async function printed(fingerprint: string) {
  const kit = await aKit();
  const photoId = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id: photoId,
      entryId: kit.entryId,
      photoKey: `entries/${photoId}`,
      position: 0,
      fingerprint,
    });
  return { photoId };
}

/**
 * A kept fingerprint and the Remove that kept it, as one batch writes
 * them: Review reads the Remove for whose it was.
 */
async function aKept(
  fingerprint: string,
  createdAt: number,
  of: Partial<{
    photoId: string;
    /**
    Kept before the photo's id was: the column holds NULL.
    */
    isLegacy: boolean;
    subjectType: "photo" | "garment";
    subjectId: string;
    ownerId: string;
  }> = {},
) {
  const actionId = newUlid();
  await core()
    .insert(moderationActions)
    .values({
      id: actionId,
      actorId: "rev",
      action: "remove",
      subjectType: of.subjectType ?? "photo",
      subjectId: of.subjectId ?? newUlid(),
      subjectOwnerId: of.ownerId,
      reason: "intimate",
      createdAt,
    });
  await core()
    .insert(removedFingerprints)
    .values({
      id: newUlid(),
      fingerprint,
      photoId: of.isLegacy === true ? undefined : (of.photoId ?? newUlid()),
      moderationActionId: actionId,
      createdAt,
    });
}

describe("removedMatchOf", () => {
  it("matches at 5 bits and not at 6 (design 164)", async () => {
    await aKept(BASE, 100);

    expect(
      await removedMatchOf(core(), "00000000ffffffe0", "anyone"),
    ).toStrictEqual({
      distance: 5,
      removedAt: 100,
    });
    expect(
      await removedMatchOf(core(), "00000000ffffffc0", "anyone"),
    ).toBeUndefined();
  });

  it("answers with the nearest, and the earliest of equals", async () => {
    await aKept("00000000fffffff0", 300);
    await aKept("00000000fffffffc", 200);
    await aKept("00000000fffffffc", 100);

    expect(await removedMatchOf(core(), BASE, "anyone")).toStrictEqual({
      distance: 2,
      removedAt: 100,
    });
  });

  it("matches nothing by a fingerprint too plain to tell from others (design 164)", async () => {
    await aKept("0000000000000000", 100);

    expect(
      await removedMatchOf(core(), "0000000000000000", "anyone"),
    ).toBeUndefined();
  });

  it("refuses a value that is not a fingerprint, rather than spell it into SQL", async () => {
    await expect(
      removedMatchOf(core(), "'; drop table x", "anyone"),
    ).rejects.toThrow();
  });
});

/**
The audit rows an owner's delete wrote, as action and subject.
*/
async function withdrawals() {
  const rows = await core()
    .select({
      action: moderationActions.action,
      actorId: moderationActions.actorId,
      subjectType: moderationActions.subjectType,
      subjectId: moderationActions.subjectId,
      subjectOwnerId: moderationActions.subjectOwnerId,
    })
    .from(moderationActions)
    .where(eq(moderationActions.action, "withdrawn"));
  return rows;
}

async function reportedAs(
  reason: "intimate" | "spam",
  subjectType: "photo" | "entry",
  subjectId: string,
): Promise<void> {
  await fileReport(
    { reporterId: await makeUser(), subjectType, subjectId, reason },
    oweInCore,
    noPurge,
  );
}

describe("an owner's delete under review (design 232)", () => {
  it("keeps the fingerprint of a photo reported as intimate, writes its record and flags the account", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await reportedAs("intimate", "photo", first.photoId);

    await deleteEntryPhoto(core(), first.userId, first.photoId, quiet, noPurge);

    expect(await keptRows()).toMatchObject([{ photoId: first.photoId }]);
    expect(await withdrawals()).toStrictEqual([
      {
        action: "withdrawn",
        actorId: first.userId,
        subjectType: "photo",
        subjectId: first.photoId,
        subjectOwnerId: first.userId,
      },
    ]);
    const flagged = await flaggedAtOf(core(), [first.userId]);
    expect(flagged.has(first.userId)).toBe(true);
    const again = await posted(await copyOf(bytes), first);
    expect(await photoRow(again.photoId)).toStrictEqual({
      screenStatus: "hidden_pending_review",
    });
  });

  it("keeps every photo's when the owner deletes a kit an intimate report hid", async () => {
    const first = await posted(await sceneJpeg(4));
    await reportedAs("intimate", "entry", first.entryId);

    await retractEntries(core(), first.userId, [first.entryId], quiet, noPurge);

    expect(await keptRows()).toMatchObject([{ photoId: first.photoId }]);
    expect(await withdrawals()).toHaveLength(1);
  });

  it("keeps it when the owner deletes the run", async () => {
    const first = await posted(await sceneJpeg(4));
    await reportedAs("intimate", "photo", first.photoId);
    const [entry] = await core()
      .select({ runId: outfitEntries.runId })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, first.entryId));
    if (entry === undefined) throw new Error("no kit");

    await deleteRuns(core(), first.userId, [entry.runId], quiet, noPurge);

    expect(await keptRows()).toMatchObject([{ photoId: first.photoId }]);
  });

  it("keeps a held copy's when its owner deletes it", async () => {
    const bytes = await sceneJpeg(4);
    const first = await posted(bytes);
    await removed("photo", first.photoId);
    const held = await posted(await copyOf(bytes));
    await core().delete(moderationActions);

    await deleteEntryPhoto(core(), held.userId, held.photoId, quiet, noPurge);

    expect(await withdrawals()).toMatchObject([{ subjectId: held.photoId }]);
  });

  it("keeps it under a pending removal request, which opens no Review row", async () => {
    const first = await posted(await sceneJpeg(4));
    await core()
      .insert(takedownRequests)
      .values({
        id: newUlid(),
        requesterEmail: "sam@example.com",
        signature: "Sam",
        location: "https://dialed.run/x",
        subjectType: "photo",
        subjectId: first.photoId,
        dueAt: nowSeconds() + 3600,
        createdAt: nowSeconds(),
        idempotencyKey: newUlid(),
        holdState: "held",
        heldAt: nowSeconds(),
      });

    await deleteEntryPhoto(core(), first.userId, first.photoId, quiet, noPurge);

    expect(await withdrawals()).toMatchObject([{ subjectId: first.photoId }]);
  });

  it.each(["confirm", "valve", "blocked"] as const)(
    "keeps nothing under a pending removal request in %s, which holds nothing",
    async (holdState) => {
      const first = await posted(await sceneJpeg(4));
      await core()
        .insert(takedownRequests)
        .values({
          id: newUlid(),
          requesterEmail: "sam@example.com",
          signature: "Sam",
          location: "https://dialed.run/x",
          subjectType: "photo",
          subjectId: first.photoId,
          dueAt: nowSeconds() + 3600,
          createdAt: nowSeconds(),
          idempotencyKey: newUlid(),
          holdState,
        });

      await deleteEntryPhoto(
        core(),
        first.userId,
        first.photoId,
        quiet,
        noPurge,
      );

      expect(await withdrawals()).toStrictEqual([]);
      expect(await keptRows()).toStrictEqual([]);
    },
  );

  it("keeps nothing for an ordinary delete, or one under a review no removal clock opened", async () => {
    const plain = await posted(await sceneJpeg(4));
    const spammed = await posted(await sceneJpeg(3));
    await reportedAs("spam", "photo", spammed.photoId);
    await reportedAs("spam", "photo", spammed.photoId);

    await deleteEntryPhoto(core(), plain.userId, plain.photoId, quiet, noPurge);
    await deleteEntryPhoto(
      core(),
      spammed.userId,
      spammed.photoId,
      quiet,
      noPurge,
    );

    expect(await keptRows()).toStrictEqual([]);
    expect(await withdrawals()).toStrictEqual([]);
  });

  it("keeps nothing when a person approved the intimate report and ordinary reports reopened it (#1466)", async () => {
    const first = await posted(await sceneJpeg(4));
    await reportedAs("intimate", "photo", first.photoId);
    // Approved a minute after that report, then reopened.
    await core()
      .update(reports)
      .set({ createdAt: nowSeconds() - 120 })
      .where(eq(reports.subjectId, first.photoId));
    await core()
      .update(reviewQueue)
      .set({ approvedAt: nowSeconds() - 60, openedAt: nowSeconds() })
      .where(eq(reviewQueue.subjectId, first.photoId));

    await deleteEntryPhoto(core(), first.userId, first.photoId, quiet, noPurge);

    expect(await withdrawals()).toStrictEqual([]);
    expect(await keptRows()).toStrictEqual([]);
  });

  it("keeps it while an operator has the review open", async () => {
    const first = await posted(await sceneJpeg(4));
    await reportedAs("intimate", "photo", first.photoId);
    await core()
      .update(reviewQueue)
      .set({ status: "reviewing" })
      .where(eq(reviewQueue.subjectId, first.photoId));

    await deleteEntryPhoto(core(), first.userId, first.photoId, quiet, noPurge);

    expect(await withdrawals()).toMatchObject([{ subjectId: first.photoId }]);
  });

  it("keeps nothing when the review is decided before the delete's write", async () => {
    const first = await posted(await sceneJpeg(4));
    await reportedAs("intimate", "photo", first.photoId);
    // A moderator's Approve commits after the delete began, just before
    // its batch.
    const landing = firstBatchAfter(() =>
      core()
        .update(reviewQueue)
        .set({ status: "approved" })
        .where(eq(reviewQueue.subjectId, first.photoId)),
    );

    await deleteEntryPhoto(
      landing,
      first.userId,
      first.photoId,
      quiet,
      noPurge,
    );

    expect(await withdrawals()).toStrictEqual([]);
    expect(await keptRows()).toStrictEqual([]);
    expect(await photoRow(first.photoId)).toBeUndefined();
  });

  it("keeps a photo another runner's report hides before the delete's write", async () => {
    const first = await posted(await sceneJpeg(4));
    // The report commits after the kit's delete began, just before its
    // batch.
    const landing = firstBatchAfter(() =>
      reportedAs("intimate", "photo", first.photoId),
    );

    await retractEntries(
      landing,
      first.userId,
      [first.entryId],
      quiet,
      noPurge,
    );

    expect(await withdrawals()).toMatchObject([
      { actorId: first.userId, subjectId: first.photoId },
    ]);
    expect(await keptRows()).toMatchObject([{ photoId: first.photoId }]);
  });

  it("keeps a held copy the owner uploads to the kit before the run's delete writes", async () => {
    const bytes = await sceneJpeg(4);
    const original = await posted(bytes);
    await removed("photo", original.photoId);
    const kit = await posted(await sceneJpeg(3));
    const [entry] = await core()
      .select({ runId: outfitEntries.runId })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, kit.entryId));
    if (entry === undefined) throw new Error("no kit");
    // The owner's own upload of a copy of the removed image, held for a
    // person, lands after the run's delete began, just before its batch.
    const copy: { photoId?: string } = {};
    const landing = firstBatchAfter(async () => {
      const held = await posted(await copyOf(bytes), kit);
      copy.photoId = held.photoId;
    });

    await deleteRuns(landing, kit.userId, [entry.runId], quiet, noPurge);

    expect(copy.photoId).toBeDefined();
    expect(await withdrawals()).toMatchObject([
      { actorId: kit.userId, subjectId: copy.photoId },
    ]);
  });

  it.each([
    [
      "a photo",
      /^SEARCH entry_photos USING INDEX sqlite_autoindex_entry_photos_1 \(id=\?\)$/u,
      (kit: Awaited<ReturnType<typeof posted>>) =>
        deleteEntryPhoto(core(), kit.userId, kit.photoId, quiet, noPurge),
    ],
    [
      "a kit",
      // Any index that leads with entry_id: the idempotency key's, or the
      // entry and status one (#565). The planner may take either.
      /^SEARCH entry_photos USING INDEX entry_photos_(idempotency|entry_status) \(entry_id=\?\)$/u,
      (kit: Awaited<ReturnType<typeof posted>>) =>
        retractEntries(core(), kit.userId, [kit.entryId], quiet, noPurge),
    ],
  ])(
    "keeps the fingerprints of %s by seeking its photos, never a scan of every photo",
    async (_what, seek, work) => {
      const kit = await posted(await sceneJpeg(4));
      const { prepared } = await queriesDuring(() => work(kit));
      const keep = prepared.find((query) =>
        query.includes('insert into "removed_fingerprints"'),
      );
      if (keep === undefined) throw new Error("no fingerprint keep");
      const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${keep}`)
        .bind(...Array.from(keep.matchAll(/\?/g), () => 0))
        .all<{ detail: string }>();
      const details = plan.results.map((row) => row.detail);

      expect(details).toContainEqual(expect.stringMatching(seek));
      expect(details).not.toContain("SCAN entry_photos");
    },
  );

  it("keeps each photo under review under its own record, and nothing more", async () => {
    const first = await posted(await sceneJpeg(4));
    const second = await posted(await sceneJpeg(3), first);
    await posted(await sceneJpeg(2), first);
    const theirs = await posted(await sceneJpeg(1));
    for (const photo of [first, second, theirs]) {
      await reportedAs("intimate", "photo", photo.photoId);
    }

    await retractEntries(core(), first.userId, [first.entryId], quiet, noPurge);

    const records = await core()
      .select({
        id: moderationActions.id,
        subjectId: moderationActions.subjectId,
      })
      .from(moderationActions)
      .where(eq(moderationActions.action, "withdrawn"));
    expect(new Set(records.map((row) => row.id)).size).toBe(2);
    expect(
      byPhoto(records.map((row) => [row.subjectId, row.id])),
    ).toMatchObject(
      byPhoto([
        [first.photoId, expect.any(String)],
        [second.photoId, expect.any(String)],
      ]),
    );
    const kept = await keptRows();
    expect(
      byPhoto(kept.map((row) => [row.photoId ?? "", row.moderationActionId])),
    ).toStrictEqual(byPhoto(records.map((row) => [row.subjectId, row.id])));
  });

  it("keeps nothing once the review is decided", async () => {
    const first = await posted(await sceneJpeg(4));
    await reportedAs("intimate", "photo", first.photoId);
    await core()
      .update(reviewQueue)
      .set({ status: "approved" })
      .where(eq(reviewQueue.subjectId, first.photoId));

    await deleteEntryPhoto(core(), first.userId, first.photoId, quiet, noPurge);

    expect(await withdrawals()).toStrictEqual([]);
  });
});

/**
`[photo, record]` pairs in photo order, so two lists of them compare.
*/
function byPhoto(pairs: readonly (readonly [string, unknown])[]) {
  return pairs.toSorted(([one], [other]) => one.localeCompare(other));
}

/**
The fingerprint an owner's delete kept, the only one kept.
*/
async function theKept(): Promise<string> {
  const [row] = await keptRows();
  if (row === undefined) throw new Error("nothing kept");
  return row.fingerprint;
}

/**
An operator's Close account on `ownerId`, as its audit row, at `createdAt`.
*/
async function closed(ownerId: string, createdAt: number): Promise<void> {
  await core().insert(moderationActions).values({
    id: newUlid(),
    actorId: "op",
    action: "ban",
    subjectType: "profile",
    subjectId: ownerId,
    subjectOwnerId: ownerId,
    reason: "closed",
    createdAt,
  });
}

async function withdrawnAt(): Promise<number> {
  const [row] = await core()
    .select({ at: moderationActions.createdAt })
    .from(moderationActions)
    .where(eq(moderationActions.action, "withdrawn"));
  if (row === undefined) throw new Error("no withdrawn row");
  return row.at;
}

/**
A photo reported as an intimate image, on itself or its kit, and then deleted by its owner.
*/
async function withdrawnUnderReport(subject: "photo" | "entry") {
  const first = await posted(await sceneJpeg(4));
  await reportedAs(
    "intimate",
    subject,
    subject === "photo" ? first.photoId : first.entryId,
  );
  await deleteEntryPhoto(core(), first.userId, first.photoId, quiet, noPurge);
  return { ...first, print: await theKept() };
}

describe("a fingerprint an owner's own delete kept", () => {
  it("holds that owner's own re-upload", async () => {
    const kept = await withdrawnUnderReport("photo");

    expect(
      await isHeldAsRemovedCopy(core(), kept.print, kept.userId, nowSeconds()),
    ).toBe(true);
  });

  it("holds no other runner's upload while the account stands", async () => {
    const kept = await withdrawnUnderReport("photo");
    const other = await makeUser();

    expect(await removedMatchOf(core(), kept.print, other)).toBeUndefined();
    expect(
      await isHeldAsRemovedCopy(core(), kept.print, other, nowSeconds()),
    ).toBe(false);
  });

  it("holds nobody else after repeated deletes on one reported kit", async () => {
    const kept = await withdrawnUnderReport("entry");
    const second = await posted(await sceneJpeg(3), kept);
    await deleteEntryPhoto(core(), kept.userId, second.photoId, quiet, noPurge);
    const rows = await keptRows();
    const prints = rows.map((row) => row.fingerprint);
    expect(prints).toHaveLength(2);
    const other = await makeUser();

    for (const print of prints) {
      expect(await removedMatchOf(core(), print, other)).toBeUndefined();
    }
  });

  it("holds everyone once the account is closed at or after it", async () => {
    const kept = await withdrawnUnderReport("photo");
    await closed(kept.userId, await withdrawnAt());
    const other = await makeUser();

    expect(await removedMatchOf(core(), kept.print, other)).toMatchObject({
      distance: 0,
    });
  });

  it("is not opened to everyone by a close from before it", async () => {
    const kept = await withdrawnUnderReport("photo");
    await closed(kept.userId, (await withdrawnAt()) - 1);
    const other = await makeUser();

    expect(await removedMatchOf(core(), kept.print, other)).toBeUndefined();
  });

  it("is not opened to everyone by another account's close", async () => {
    const kept = await withdrawnUnderReport("photo");
    const other = await makeUser();
    await closed(other, (await withdrawnAt()) + 1);

    expect(await removedMatchOf(core(), kept.print, other)).toBeUndefined();
  });

  it("leaves a person's Remove holding everyone", async () => {
    const first = await posted(await sceneJpeg(4));
    await removed("photo", first.photoId);

    expect(
      await removedMatchOf(core(), await theKept(), await makeUser()),
    ).toMatchObject({ distance: 0 });
  });

  it("looks the owner's Close account up through moderation_actions_subject, as account_close", async () => {
    const kept = await withdrawnUnderReport("photo");
    const { prepared } = await queriesDuring(async () => {
      await removedMatchOf(core(), kept.print, await makeUser());
    });
    const read = prepared.find((query) => query.includes("account_close"));
    if (read === undefined) throw new Error("no read names account_close");
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${read}`)
      .bind(...Array.from(read.matchAll(/\?/g), () => 0))
      .all<{ detail: string }>();

    expect(plan.results.map((row) => row.detail)).toContain(
      "SEARCH account_close USING INDEX moderation_actions_subject (subject_type=? AND subject_id=?)",
    );
  });
});
