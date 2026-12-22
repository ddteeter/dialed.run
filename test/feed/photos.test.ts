import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  ForbiddenError,
  getEntryDetail,
} from "../../src/modules/feed/entries/entries";
import { NotFoundError } from "../../src/lib/errors";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import {
  entryPhotos,
  idempotencyKeys,
  outfitEntries,
  rateLimits,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import {
  entryPhotoIdOf,
  entryPhotoKeyFor,
  entryPhotoPrefix,
} from "../../src/lib/entry-photo-key";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  PHOTO_LIMIT_REACHED,
  PHOTO_UPLOADS_PER_DAY,
  PHOTOS_HELD_AT_ONCE,
  PHOTOS_STILL_HELD,
} from "../../src/lib/photo-constraints";
import { countedKeys, countRow } from "../rate-limit-rows";
import { heldGarmentPhotos } from "../held-photo-rows";
import { imageDimensions } from "../../src/lib/photo-pipeline";
import {
  InvalidPhotoError,
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_ENTRY,
  getPhotoObject,
  isPhotoVisible,
  photoResponse,
  photoUploadFrom,
  storeRow,
  uploadPhoto,
  uploadPhotoAnswer,
} from "../../src/modules/feed/entries/photos";
import { type Classify } from "../../src/modules/safety/screening";
import {
  imageCategories,
  type CategoryScores,
} from "../../src/modules/safety/screening/classifier/moderation";

import {
  keyRowsOf,
  makeEntry,
  makeRun,
  makeUser,
  resetTables,
} from "./helpers";
import {
  deleteEntryPhoto,
  retractEntry,
} from "../../src/modules/feed/entries/retract";
import { purgePublicPages } from "../operator-purge";
import { primaryCoreDb } from "../../src/env";
import { tinyJpeg } from "./photos-fixture";
import type { Audience } from "../../src/lib/contracts";
import { Counted } from "../../src/modules/ops/limits/rate-limit";
import { withoutClassifierKey } from "../without-classifier-key";
import { afterPhotoPut } from "../after-photo-put";

// A real JPEG: every stored photo is decoded and re-encoded (task 128 ·
// SAF-1), so three made-up bytes would be refused before they reached R2.
const JPEG_BYTES = new Uint8Array(await tinyJpeg()).buffer;
// Earlier the same day: inside the day's upload count.
const TWO_HOURS_S = 2 * 60 * 60;

withoutClassifierKey();

describe("entry photos", () => {
  beforeEach(resetTables);

  it("uploads a photo under the entries/{userId}/{entryId}/{photoId} key convention", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });

    const key = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    expect(key.startsWith(`entries/${userId}/${entryId}/`)).toBe(true);
    const detail = await getEntryDetail(entryId, userId);
    expect(detail?.photoKeys).toEqual([key]);
  });

  it("writes a key the drainer's reading of it finds the row by", async () => {
    // The upload writes with `lib/entry-photo-key` and the outbox drainer
    // reads with it (`ops/outbox/storage-handlers.ts`): one spelling, so the id
    // the reader takes from the key is the row the writer made.
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });

    const key = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    const photoId = entryPhotoIdOf(key);
    expect(key).toBe(entryPhotoKeyFor(userId, entryId, photoId));
    expect(key.startsWith(entryPhotoPrefix(userId, entryId))).toBe(true);
    const rows = await drizzle(env.DIALED_CORE)
      .select({ entryId: entryPhotos.entryId, photoKey: entryPhotos.photoKey })
      .from(entryPhotos)
      .where(eq(entryPhotos.id, photoId));
    expect(rows).toEqual([{ entryId, photoKey: key }]);
  });

  it("refuses to add a photo to another user's entry, and says so", async () => {
    const owner = await makeUser();
    const attacker = await makeUser();
    const runId = await makeRun({ userId: owner });
    const entryId = await makeEntry({ userId: owner, runId });

    const attempt = uploadPhoto({
      idempotencyKey: newUlid(),
      userId: attacker,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });
    await expect(attempt).rejects.toBeInstanceOf(ForbiddenError);
    await expect(attempt).rejects.toThrow(/another user's entry/);
  });

  it("rejects an unsupported content type", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/gif",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toBeInstanceOf(InvalidPhotoError);
  });

  it(`caps photos at ${String(MAX_PHOTOS_PER_ENTRY)} per entry`, async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });

    for (let index = 0; index < MAX_PHOTOS_PER_ENTRY; index += 1) {
      await uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      });
    }

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toBeInstanceOf(InvalidPhotoError);
    // A full kit refuses before the day's count: only the four stored count.
    const [counted] = await drizzle(env.DIALED_CORE)
      .select({ count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.subject, userId));
    expect(counted?.count).toBe(MAX_PHOTOS_PER_ENTRY);
  });

  it("keeps a private entry's photo invisible to a stranger, visible to its owner", async () => {
    const owner = await makeUser();
    const stranger = await makeUser();
    const runId = await makeRun({ userId: owner });
    const entryId = await makeEntry({
      userId: owner,
      runId,
      audience: "private",
    });
    const key = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId: owner,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    expect(await isPhotoVisible(key, stranger)).toBe(false);
    expect(await isPhotoVisible(key, owner)).toBe(true);
    expect(await isPhotoVisible(key, undefined)).toBe(false);
    // A made-up key under the same convention that was never actually
    // uploaded is never visible either.
    expect(
      await isPhotoVisible(
        entryPhotoKeyFor(owner, entryId, "nonexistent"),
        owner,
      ),
    ).toBe(false);
  });
});

async function ownEntry(): Promise<{ userId: string; entryId: string }> {
  const userId = await makeUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId });
  return { userId, entryId };
}

describe("entry photos: the rules, and what they say", () => {
  beforeEach(resetTables);

  it("names the rule that was broken", async () => {
    // Each of these reaches the runner as the reason their upload failed.
    const { userId, entryId } = await ownEntry();

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/gif",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toThrow(/unsupported photo type/);

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId: newUlid(),
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toThrow(/entry not found/);
  });

  it("refuses a file over ten megabytes, and takes one of exactly ten", async () => {
    // `>`, not `>=`: ten megabytes is the cap, not one byte under it.
    const { userId, entryId } = await ownEntry();

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: new ArrayBuffer(MAX_PHOTO_BYTES + 1),
      }),
    ).rejects.toThrow(/too large/);

    // A real JPEG, padded out after its end marker to exactly the cap: the
    // bytes must decode now that every photo is re-encoded.
    const exactlyTen = new Uint8Array(MAX_PHOTO_BYTES);
    exactlyTen.set(new Uint8Array(JPEG_BYTES));
    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: exactlyTen.buffer,
      }),
    ).resolves.toBeTruthy();
  });

  it("says how many photos an entry may hold", async () => {
    const { userId, entryId } = await ownEntry();
    for (let index = 0; index < MAX_PHOTOS_PER_ENTRY; index += 1) {
      await uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      });
    }

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toThrow(
      new RegExp(`at most ${String(MAX_PHOTOS_PER_ENTRY)} photos`),
    );
  });

  it("stores every photo as a JPEG, whatever type it was uploaded as", async () => {
    // Served straight back on the GET route; without the metadata the
    // browser is handed `application/octet-stream` and offers a download.
    // It is always JPEG now, because it is always re-encoded (SAF-1).
    const { userId, entryId } = await ownEntry();

    const key = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/webp",
      bytes: JPEG_BYTES,
    });

    const object = await env.MEDIA.get(key);
    expect(object?.httpMetadata?.contentType).toBe("image/jpeg");
  });

  it("screens the re-encoded jpeg, labelled as jpeg, whatever the upload's own type was", async () => {
    const { userId, entryId } = await ownEntry();
    const seen: string[] = [];
    const classify: Classify = (receipt, { contentType }) => {
      seen.push(
        receipt instanceof Counted ? receipt.kind : receipt.reason,
        contentType,
      );
      return Promise.resolve({
        flagged: false,
        scores: Object.fromEntries(
          imageCategories.map((category) => [category, 0]),
        ) as CategoryScores,
      });
    };

    await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/webp",
        bytes: JPEG_BYTES,
      },
      { classify },
    );

    expect(seen).toStrictEqual(["photo-runner", "image/jpeg"]);
  });

  it("asks the public photo reconcile about the kit once the photo is screened", async () => {
    const { userId, entryId } = await ownEntry();
    const publish = vi.fn();
    const classify: Classify = () => {
      // Screened before the reconcile is asked, never after.
      expect(publish).not.toHaveBeenCalled();
      return Promise.resolve({
        flagged: false,
        scores: Object.fromEntries(
          imageCategories.map((category) => [category, 0]),
        ) as CategoryScores,
      });
    };

    await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      },
      { classify, publish },
    );

    expect(publish.mock.calls).toStrictEqual([
      [{ entryIds: [entryId], runnerIds: [] }],
    ]);
  });

  it("returns the same key for a resubmitted upload, without storing it twice", async () => {
    // Law 8b: a retried submission carries the key it was minted with, and
    // a repeat must not burn one of the four slots on the same image.
    const { userId, entryId } = await ownEntry();
    const idempotencyKey = newUlid();

    const first = await uploadPhoto({
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
      idempotencyKey,
    });
    const second = await uploadPhoto({
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
      idempotencyKey,
    });

    expect(second).toBe(first);
    const detail = await getEntryDetail(entryId, userId);
    expect(detail?.photoKeys).toStrictEqual([first]);
  });

  it("treats an upload with no key as a new photo every time", async () => {
    const { userId, entryId } = await ownEntry();

    const first = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });
    const second = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    expect(second).not.toBe(first);
  });

  it("says a photo on an entry that does not exist is not visible", async () => {
    const viewer = await makeUser();
    expect(await isPhotoVisible(newUlid(), viewer)).toBe(false);
  });

  it("says a photo whose entry has since gone is not visible", async () => {
    // The photo row outlives the entry only if a delete went half-done,
    // and "visible by default" is the wrong way to be wrong about it.
    const { userId, entryId } = await ownEntry();
    const key = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });
    await drizzle(env.DIALED_CORE)
      .delete(outfitEntries)
      .where(eq(outfitEntries.id, entryId));

    expect(await isPhotoVisible(key, userId)).toBe(false);
  });

  it("hands back the stored object for a key it wrote", async () => {
    const { userId, entryId } = await ownEntry();
    const key = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    const object = await getPhotoObject(key);

    expect(object).not.toBeNull();
    // Re-encoded, so not the same bytes — the same picture.
    const stored = new Uint8Array(
      (await object?.arrayBuffer()) ?? new ArrayBuffer(0),
    );
    expect(imageDimensions(stored)).toStrictEqual({ width: 64, height: 48 });
  });

  it("hands back nothing for a key it never wrote", async () => {
    expect(await getPhotoObject("entries/nobody/nothing/none")).toBeNull();
  });

  it("caps a photo at ten mebibytes", () => {
    // The number a runner is shown ("10 MB") and the number enforced are
    // the same number, and nothing tied them together.
    expect(MAX_PHOTO_BYTES).toBe(10 * 1024 * 1024);
  });
});

function formWith(fields: {
  entryId?: string;
  photo?: File;
  idempotencyKey?: string;
}): FormData {
  const form = new FormData();
  if (fields.entryId !== undefined) form.set("entryId", fields.entryId);
  if (fields.photo !== undefined) form.set("photo", fields.photo);
  if (fields.idempotencyKey !== undefined) {
    form.set("idempotencyKey", fields.idempotencyKey);
  }
  return form;
}

function jpeg(bytes = 10): File {
  return new File([new Uint8Array(bytes)], "photo.jpg", {
    type: "image/jpeg",
  });
}

describe("photoUploadFrom", () => {
  it("pulls the entry, the type and the file out of a multipart body", () => {
    const entryId = newUlid();
    const idempotencyKey = newUlid();

    const upload = photoUploadFrom(
      formWith({ entryId, photo: jpeg(), idempotencyKey }),
    );

    expect(upload.entryId).toBe(entryId);
    expect(upload.contentType).toBe("image/jpeg");
    expect(upload.idempotencyKey).toBe(idempotencyKey);
    expect(upload.file.size).toBe(10);
  });

  it("refuses an upload with no idempotency key (design 321, #1404)", () => {
    // Required now: its row outlives the photo, so a late duplicate after
    // Delete photo finds it and puts nothing back. A body without one
    // could not be told from a new upload.
    expect(() =>
      photoUploadFrom(formWith({ entryId: newUlid(), photo: jpeg() })),
    ).toThrow(/idempotencyKey/);
  });

  it("refuses a body that is not multipart", () => {
    expect(() => photoUploadFrom({ entryId: newUlid() })).toThrow(
      /multipart form data/,
    );
  });

  it("refuses a submission with no file in it", () => {
    expect(() => photoUploadFrom(formWith({ entryId: newUlid() }))).toThrow(
      /no photo in upload/,
    );
  });

  it("refuses an oversized file before its bytes are read", () => {
    // The declared size, not the buffered one: an oversized upload is
    // refused without being allocated in the isolate. And `>`, not `>=` —
    // ten megabytes is the cap, not one byte under it.
    expect(() =>
      photoUploadFrom(
        formWith({ entryId: newUlid(), photo: jpeg(MAX_PHOTO_BYTES + 1) }),
      ),
    ).toThrow(/too large/);
    expect(() =>
      photoUploadFrom(
        formWith({
          entryId: newUlid(),
          photo: jpeg(MAX_PHOTO_BYTES),
          idempotencyKey: newUlid(),
        }),
      ),
    ).not.toThrow();
  });

  it("refuses a type the pipeline cannot store", () => {
    const gif = new File([new Uint8Array(10)], "photo.gif", {
      type: "image/gif",
    });
    expect(() =>
      photoUploadFrom(formWith({ entryId: newUlid(), photo: gif })),
    ).toThrow();
  });

  it("refuses an entry id that is not a ULID", () => {
    expect(() =>
      photoUploadFrom(formWith({ entryId: "nope", photo: jpeg() })),
    ).toThrow();
  });
});

/**
 * A screened-clean photo, because these tests are about ENTRY visibility.
 *
 * The screening verdict is a second gate on the same route (a photo the
 * classifier flagged is not public even on a public entry), so a fixture
 * that left it unscreened would make every case below fail for the wrong
 * reason. `test/safety/upload-screening.test.ts` owns the other gate.
 */
const CLEAN: Classify = () =>
  Promise.resolve({
    flagged: false,
    scores: Object.fromEntries(
      imageCategories.map((category) => [category, 0]),
    ) as CategoryScores,
  });

async function ownedPhoto(audience: Audience = "runners") {
  const userId = await makeUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId, audience });
  const key = await uploadPhoto(
    {
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    },
    { classify: CLEAN },
  );
  return { userId, key };
}

describe("photoResponse: the whole cached GET, in one function", () => {
  /**
   * This was the body of `routes/feed/photo.$.tsx` — the one kind of file
   * no test can import. Three refusals and a set of headers, all of them
   * enforcing that a private entry's photos are never fetchable by anyone
   * but its owner.
   */
  beforeEach(resetTables);

  it("serves the bytes, with the etag and a private cache", async () => {
    const { userId, key } = await ownedPhoto();

    const response = await photoResponse(key, userId);

    expect(response.status).toBe(200);
    expect(response.headers.get("etag")).not.toBeNull();
    // `writeHttpMetadata` is what carries the stored content type across;
    // without it the browser sniffs an untyped body.
    expect(response.headers.get("content-type")).toBe("image/jpeg");
    // `private`, because the photo is only ever visible to people the
    // entry is shared with — a shared cache must not hold it.
    expect(response.headers.get("cache-control")).toBe("private, max-age=3600");
    const served = new Uint8Array(await response.arrayBuffer());
    expect(imageDimensions(served)).toStrictEqual({ width: 64, height: 48 });
  });

  it("says not found — never forbidden — for a photo the viewer may not see", async () => {
    // A 403 tells a stranger the photo exists, which is most of what they
    // wanted to know.
    const { key } = await ownedPhoto("private");
    const stranger = await makeUser();

    const response = await photoResponse(key, stranger);

    expect(response.status).toBe(404);
    expect(await response.text()).toBe("not found");
  });

  it("says not found for a signed-out viewer of a private entry", async () => {
    const { key } = await ownedPhoto("private");
    const refused = await photoResponse(key, undefined);
    expect(refused.status).toBe(404);
  });

  it("refuses a signed-out viewer even a public entry's photo (SAF-14)", async () => {
    // R-109: the pages that show these photos require a session, so the
    // bytes do too. A signed-in stranger still gets the same photo.
    const { key } = await ownedPhoto("runners");
    const refused = await photoResponse(key, undefined);
    expect(refused.status).toBe(404);
    const served = await photoResponse(key, await makeUser());
    expect(served.status).toBe(200);
  });

  it("says not found when there is no key at all", async () => {
    // The key is a splat, so an empty one is a request for the directory.
    const noKey = await photoResponse(undefined, undefined);
    const emptyKey = await photoResponse("", undefined);
    expect(noKey.status).toBe(404);
    expect(emptyKey.status).toBe(404);
  });

  it("says not found for no key even for a viewer who could otherwise see something", async () => {
    // With a signed-out viewer, `isPhotoVisible` already answers false on
    // its own guard, so a no-key request would answer 404 either way — a
    // coincidence that would hide the `!key` guard going missing. A real,
    // owning viewer removes that coincidence: without the guard, an absent
    // key reaches `isPhotoVisible` and is used as a real photo id.
    const { userId } = await ownedPhoto();
    const noKey = await photoResponse(undefined, userId);
    expect(noKey.status).toBe(404);
  });

  it("says not found when the row allows it but the object has gone", async () => {
    // R2 and D1 are two systems, so a photo row can outlive its object.
    // The visibility check passes and there is still nothing to serve.
    const { userId, key } = await ownedPhoto();
    await env.MEDIA.delete(key);

    const gone = await photoResponse(key, userId);
    expect(gone.status).toBe(404);
  });
});

describe("bounds on what one runner stores (SA-M14)", () => {
  it("holds a kit to four photos when uploads race, and keeps no object without a row", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });

    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        uploadPhoto({
          idempotencyKey: newUlid(),
          userId,
          entryId,
          contentType: "image/jpeg",
          bytes: JPEG_BYTES,
        }),
      ),
    );

    const rows = await drizzle(env.DIALED_CORE)
      .select({ position: entryPhotos.position })
      .from(entryPhotos)
      .where(eq(entryPhotos.entryId, entryId));
    expect(rows).toHaveLength(MAX_PHOTOS_PER_ENTRY);
    expect(
      rows.map((row) => row.position).toSorted((a, b) => a - b),
    ).toStrictEqual([0, 1, 2, 3]);
    const refused = attempts.filter((a) => a.status === "rejected");
    expect(refused).toHaveLength(8 - MAX_PHOTOS_PER_ENTRY);
    for (const attempt of refused) {
      expect(attempt.reason).toBeInstanceOf(InvalidPhotoError);
      expect(String(attempt.reason)).toContain("at most 4 photos per entry");
    }
    const listed = await env.MEDIA.list({
      prefix: entryPhotoPrefix(userId, entryId),
    });
    expect(listed.objects).toHaveLength(MAX_PHOTOS_PER_ENTRY);
  });

  it("refuses a runner's photo past the day's uploads, before storing anything", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    await drizzle(env.DIALED_CORE)
      .insert(rateLimits)
      .values(
        countRow(
          "photo-runner",
          userId,
          PHOTO_UPLOADS_PER_DAY,
          nowSeconds() - TWO_HOURS_S,
        ),
      );

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toThrow(new InvalidPhotoError(PHOTO_LIMIT_REACHED));
    const listed = await env.MEDIA.list({
      prefix: entryPhotoPrefix(userId, entryId),
    });
    expect(listed.objects).toHaveLength(0);
  });

  it("refuses a photo while the runner's held photos are at the limit, storing and counting nothing", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE);

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toThrow(new InvalidPhotoError(PHOTOS_STILL_HELD));
    const listed = await env.MEDIA.list({
      prefix: entryPhotoPrefix(userId, entryId),
    });
    expect(listed.objects).toHaveLength(0);
    const stored = await drizzle(env.DIALED_CORE)
      .select({ id: entryPhotos.id })
      .from(entryPhotos)
      .where(eq(entryPhotos.entryId, entryId));
    expect(stored).toStrictEqual([]);
    expect(await countedKeys(drizzle(env.DIALED_CORE))).not.toContain(
      `photo-runner:${userId}`,
    );
  });

  it("takes a photo while the runner's held photos are one short of the limit", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE - 1);

    const key = await uploadPhoto({
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    expect(key.startsWith(entryPhotoPrefix(userId, entryId))).toBe(true);
  });

  it("counts an earlier upload still waiting on its screening against the limit", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE - 1);
    const upload = {
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    };

    // No classifier answers here, so the first stays waiting to be screened.
    await uploadPhoto({ ...upload, idempotencyKey: newUlid() });
    await expect(
      uploadPhoto({ ...upload, idempotencyKey: newUlid() }),
    ).rejects.toThrow(new InvalidPhotoError(PHOTOS_STILL_HELD));
  });

  it("takes one of two uploads sent at once for the runner's last held place, and keeps no object for the other", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE - 1);
    const upload = {
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    };

    const attempts = await Promise.allSettled([
      uploadPhoto({ ...upload, idempotencyKey: newUlid() }),
      uploadPhoto({ ...upload, idempotencyKey: newUlid() }),
    ]);

    const taken = attempts.filter((a) => a.status === "fulfilled");
    const refused = attempts.filter((a) => a.status === "rejected");
    expect(taken).toHaveLength(1);
    expect(refused).toHaveLength(1);
    expect(refused[0]?.reason).toStrictEqual(
      new InvalidPhotoError(PHOTOS_STILL_HELD),
    );
    const rows = await drizzle(env.DIALED_CORE)
      .select({ key: entryPhotos.photoKey })
      .from(entryPhotos)
      .where(eq(entryPhotos.entryId, entryId));
    expect(rows).toStrictEqual([{ key: taken[0]?.value }]);
    const listed = await env.MEDIA.list({
      prefix: entryPhotoPrefix(userId, entryId),
    });
    expect(listed.objects.map((object) => object.key)).toStrictEqual([
      taken[0]?.value,
    ]);
  });

  it("writes no row and says the held photos had no room when the insert finds them at the limit", async () => {
    const userId = await makeUser();
    const entryId = await makeEntry({
      userId,
      runId: await makeRun({ userId }),
    });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE);
    const id = newUlid();

    const outcome = await storeRow(primaryCoreDb(), userId, {
      id,
      entryId,
      photoKey: entryPhotoKeyFor(userId, entryId, id),
      idempotencyKey: newUlid(),
      fingerprint: "0000000000000000",
    });

    expect(outcome).toBe("still-held");
    expect(await keyRowsOf(userId)).toStrictEqual([]);
    expect(
      await drizzle(env.DIALED_CORE)
        .select({ id: entryPhotos.id })
        .from(entryPhotos)
        .where(eq(entryPhotos.entryId, entryId)),
    ).toStrictEqual([]);
  });

  it("says the kit was full when the held photos had room", async () => {
    const userId = await makeUser();
    const entryId = await makeEntry({
      userId,
      runId: await makeRun({ userId }),
    });
    const upload = {
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    };
    for (let index = 0; index < MAX_PHOTOS_PER_ENTRY; index += 1) {
      await uploadPhoto({ ...upload, idempotencyKey: newUlid() });
    }
    const id = newUlid();
    const idempotencyKey = newUlid();

    const outcome = await storeRow(primaryCoreDb(), userId, {
      id,
      entryId,
      photoKey: entryPhotoKeyFor(userId, entryId, id),
      idempotencyKey,
      fingerprint: "0000000000000000",
    });

    expect(outcome).toBe("full");
    // Its key's row is written only beside the photo's (design 321).
    const keyed = await keyRowsOf(userId);
    expect(keyed).toHaveLength(MAX_PHOTOS_PER_ENTRY);
    expect(keyed.map((row) => row.key)).not.toContain(idempotencyKey);
  });

  it("counts each upload once, and a repeat of one submission not again", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    const upload = {
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
      idempotencyKey: newUlid(),
    };
    await uploadPhoto(upload);
    await uploadPhoto(upload);

    const [row] = await drizzle(env.DIALED_CORE)
      .select({ kind: rateLimits.kind, count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.subject, userId));
    expect(row).toStrictEqual({ kind: "photo-runner", count: 1 });
  });

  it("answers the attach screen with the day's sentence, and the key otherwise", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    const upload = {
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    };
    const first = await uploadPhotoAnswer({
      ...upload,
      idempotencyKey: newUlid(),
    });
    expect("key" in first && first.key.includes(entryId)).toBe(true);

    await drizzle(env.DIALED_CORE)
      .update(rateLimits)
      .set({ count: PHOTO_UPLOADS_PER_DAY })
      .where(eq(rateLimits.subject, userId));
    expect(
      await uploadPhotoAnswer({ ...upload, idempotencyKey: newUlid() }),
    ).toStrictEqual({
      refusal: "That's 50 photos today. You can add more tomorrow.",
    });
  });

  it("answers the attach screen with the held photos' sentence at their limit", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const entryId = await makeEntry({ userId, runId });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE);

    expect(
      await uploadPhotoAnswer({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).toStrictEqual({
      refusal:
        "Your last 10 photos are still being checked. You can add more once they're through.",
    });
  });

  it("still throws any other refusal", async () => {
    const userId = await makeUser();
    await expect(
      uploadPhotoAnswer({
        idempotencyKey: newUlid(),
        userId,
        entryId: newUlid(),
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toThrow("entry not found");
    await expect(
      uploadPhotoAnswer({
        idempotencyKey: newUlid(),
        userId,
        entryId: newUlid(),
        contentType: "image/gif",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toBeInstanceOf(InvalidPhotoError);
  });
});

function quiet(): void {
  /*
   * Delete photo reports what it could not reach; nothing here is.
   */
}

async function aKit() {
  const userId = await makeUser();
  const entryId = await makeEntry({
    userId,
    runId: await makeRun({ userId }),
  });
  return { userId, entryId };
}

function photosOn(entryId: string) {
  return drizzle(env.DIALED_CORE)
    .select({ key: entryPhotos.photoKey })
    .from(entryPhotos)
    .where(eq(entryPhotos.entryId, entryId));
}

describe("a photo's key outlives the photo (design 321, #1404)", () => {
  beforeEach(resetTables);

  it("writes the key's row, of kind entry_photo, naming the stored key", async () => {
    const { userId, entryId } = await aKit();
    const idempotencyKey = newUlid();

    const key = await uploadPhoto({
      idempotencyKey,
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "entry_photo", key: idempotencyKey, targetId: key },
    ]);
  });

  it("stores nothing when it repeats after Delete photo, and answers the first key", async () => {
    const { userId, entryId } = await aKit();
    const upload = {
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    };
    const key = await uploadPhoto(upload);
    await deleteEntryPhoto(
      primaryCoreDb(),
      userId,
      entryPhotoIdOf(key),
      quiet,
      purgePublicPages,
    );
    expect(await photosOn(entryId)).toStrictEqual([]);
    const put = vi.spyOn(env.MEDIA, "put");

    const again = await uploadPhoto(upload);

    expect(again).toBe(key);
    expect(await photosOn(entryId)).toStrictEqual([]);
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
  });

  it("leaves no key row for an upload the full kit refused, so its retry can still store", async () => {
    const { userId, entryId } = await aKit();
    const keys: string[] = [];
    for (let index = 0; index < MAX_PHOTOS_PER_ENTRY; index += 1) {
      keys.push(
        await uploadPhoto({
          idempotencyKey: newUlid(),
          userId,
          entryId,
          contentType: "image/jpeg",
          bytes: JPEG_BYTES,
        }),
      );
    }
    const refused = {
      idempotencyKey: newUlid(),
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    };

    await expect(uploadPhoto(refused)).rejects.toBeInstanceOf(
      InvalidPhotoError,
    );
    const keyed = await keyRowsOf(userId);
    expect(keyed.map((row) => row.key)).not.toContain(refused.idempotencyKey);

    await deleteEntryPhoto(
      primaryCoreDb(),
      userId,
      entryPhotoIdOf(keys[0] ?? ""),
      quiet,
      purgePublicPages,
    );
    const stored = await uploadPhoto(refused);

    expect(keys).not.toContain(stored);
    expect(await photosOn(entryId)).toContainEqual({ key: stored });
  });

  it("stores no photo for a copy still encoding when the first was stored and deleted, answers the first key, and drops its own object", async () => {
    const { userId, entryId } = await aKit();
    const idempotencyKey = newUlid();
    const first = entryPhotoKeyFor(userId, entryId, newUlid());
    // The first copy's whole life lands between this copy's read of the
    // key and its row: stored, then deleted, its key's row left behind.
    const put = env.MEDIA.put.bind(env.MEDIA);
    const puts = vi
      .spyOn(env.MEDIA, "put")
      .mockImplementation(async (...args) => {
        await drizzle(env.DIALED_CORE).insert(idempotencyKeys).values({
          userId,
          kind: "entry_photo",
          idempotencyKey,
          targetId: first,
          createdAt: nowSeconds(),
        });
        return put(...args);
      });
    const deletes = vi.spyOn(env.MEDIA, "delete");

    const answered = await uploadPhoto({
      idempotencyKey,
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    expect(answered).toBe(first);
    expect(await photosOn(entryId)).toStrictEqual([]);
    const own = puts.mock.calls[0]?.[0];
    expect(own?.startsWith(entryPhotoPrefix(userId, entryId))).toBe(true);
    expect(deletes).toHaveBeenCalledExactlyOnceWith(own);
    const listed = await env.MEDIA.list({
      prefix: entryPhotoPrefix(userId, entryId),
    });
    expect(listed.objects).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "entry_photo", key: idempotencyKey, targetId: first },
    ]);
    puts.mockRestore();
    deletes.mockRestore();
  });

  it("answers a racing copy's stored photo, keeps one row, and drops its own object", async () => {
    const { userId, entryId } = await aKit();
    const idempotencyKey = newUlid();
    const racerId = newUlid();
    const first = entryPhotoKeyFor(userId, entryId, racerId);
    // A copy of this upload, sent at once, stores its photo and its key
    // while this one is being encoded: the kit had room for both.
    const put = env.MEDIA.put.bind(env.MEDIA);
    const puts = vi
      .spyOn(env.MEDIA, "put")
      .mockImplementation(async (...args) => {
        const core = drizzle(env.DIALED_CORE);
        await core.insert(entryPhotos).values({
          id: racerId,
          entryId,
          photoKey: first,
          position: 0,
          idempotencyKey,
        });
        await core.insert(idempotencyKeys).values({
          userId,
          kind: "entry_photo",
          idempotencyKey,
          targetId: first,
          createdAt: nowSeconds(),
        });
        return put(...args);
      });
    const deletes = vi.spyOn(env.MEDIA, "delete");

    const answered = await uploadPhoto({
      idempotencyKey,
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });

    expect(answered).toBe(first);
    expect(await photosOn(entryId)).toStrictEqual([{ key: first }]);
    expect(deletes).toHaveBeenCalledExactlyOnceWith(puts.mock.calls[0]?.[0]);
    puts.mockRestore();
    deletes.mockRestore();
  });

  it("stores nothing on a kit retracted while the upload was encoded, says so, and drops its object (predates design 321)", async () => {
    const { userId, entryId } = await aKit();
    const put = env.MEDIA.put.bind(env.MEDIA);
    const puts = vi
      .spyOn(env.MEDIA, "put")
      .mockImplementation(async (...args) => {
        await drizzle(env.DIALED_CORE)
          .delete(outfitEntries)
          .where(eq(outfitEntries.id, entryId));
        return put(...args);
      });
    const deletes = vi.spyOn(env.MEDIA, "delete");

    await expect(
      uploadPhoto({
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: JPEG_BYTES,
      }),
    ).rejects.toThrow(new NotFoundError("entry not found"));

    expect(await photosOn(entryId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
    expect(deletes).toHaveBeenCalledExactlyOnceWith(puts.mock.calls[0]?.[0]);
    puts.mockRestore();
    deletes.mockRestore();
  });

  it("keeps the key of a photo the Worker before 0005 stored as the photo is deleted, so its late copy stores nothing", async () => {
    const { userId, entryId } = await aKit();
    const idempotencyKey = newUlid();
    const photoId = newUlid();
    const key = entryPhotoKeyFor(userId, entryId, photoId);
    // Its key on the photo's row only, as the old Worker wrote it.
    await drizzle(env.DIALED_CORE).insert(entryPhotos).values({
      id: photoId,
      entryId,
      photoKey: key,
      position: 0,
      idempotencyKey,
    });

    await deleteEntryPhoto(
      primaryCoreDb(),
      userId,
      photoId,
      quiet,
      purgePublicPages,
    );

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "entry_photo", key: idempotencyKey, targetId: key },
    ]);
    const put = vi.spyOn(env.MEDIA, "put");
    const again = await uploadPhoto({
      idempotencyKey,
      userId,
      entryId,
      contentType: "image/jpeg",
      bytes: JPEG_BYTES,
    });
    expect(again).toBe(key);
    expect(await photosOn(entryId)).toStrictEqual([]);
    expect(put).not.toHaveBeenCalled();
    put.mockRestore();
  });

  it("keeps no key for a deleted photo that had none", async () => {
    const { userId, entryId } = await aKit();
    const photoId = newUlid();
    await drizzle(env.DIALED_CORE)
      .insert(entryPhotos)
      .values({
        id: photoId,
        entryId,
        photoKey: entryPhotoKeyFor(userId, entryId, photoId),
        position: 0,
      });

    await deleteEntryPhoto(
      primaryCoreDb(),
      userId,
      photoId,
      quiet,
      purgePublicPages,
    );

    expect(await photosOn(entryId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("answers the stored key, and writes no row, when the key's row is there before the row is stored", async () => {
    const { userId, entryId } = await aKit();
    const idempotencyKey = newUlid();
    const first = entryPhotoKeyFor(userId, entryId, newUlid());
    await drizzle(env.DIALED_CORE).insert(idempotencyKeys).values({
      userId,
      kind: "entry_photo",
      idempotencyKey,
      targetId: first,
      createdAt: nowSeconds(),
    });
    const id = newUlid();

    const outcome = await storeRow(primaryCoreDb(), userId, {
      id,
      entryId,
      photoKey: entryPhotoKeyFor(userId, entryId, id),
      idempotencyKey,
      fingerprint: "0000000000000000",
    });

    expect(outcome).toStrictEqual({ already: first });
    expect(await photosOn(entryId)).toStrictEqual([]);
  });
});

async function photoOn(userId: string, entryId: string): Promise<string> {
  return uploadPhoto({
    idempotencyKey: newUlid(),
    userId,
    entryId,
    contentType: "image/jpeg",
    bytes: JPEG_BYTES,
  });
}

describe("a photo still uploading when another is taken off its kit (#2161)", () => {
  beforeEach(resetTables);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps its file, and the one taken off goes at once", async () => {
    const { userId, entryId } = await aKit();
    const first = await photoOn(userId, entryId);
    afterPhotoPut(1, () =>
      deleteEntryPhoto(
        primaryCoreDb(),
        userId,
        entryPhotoIdOf(first),
        quiet,
        purgePublicPages,
      ),
    );

    const second = await photoOn(userId, entryId);

    expect(await env.MEDIA.head(second)).not.toBeNull();
    expect(await env.MEDIA.head(first)).toBeNull();
    expect(await photosOn(entryId)).toHaveLength(1);
  });

  it("leaves no file when the kit itself went", async () => {
    const { userId, entryId } = await aKit();
    afterPhotoPut(1, () =>
      retractEntry(primaryCoreDb(), userId, entryId, quiet, purgePublicPages),
    );

    await expect(photoOn(userId, entryId)).rejects.toThrow("entry not found");

    const left = await env.MEDIA.list({
      prefix: entryPhotoPrefix(userId, entryId),
    });
    expect(left.objects).toStrictEqual([]);
  });
});
