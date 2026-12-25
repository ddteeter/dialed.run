import { eq, sql } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

// A 4000x3000 (12 MP) synthetic JPEG, named `.bin` so wrangler/vite's
// default module rules load it as raw bytes (an ArrayBuffer) rather than
// trying to parse it as source — there is no `.jpg` rule, `.bin` is the
// built-in "Data" module type. Generated once via sharp (see git history);
// not a real photo, but real enough to decode/resize/encode for real.
import samplePhotoBytes from "../fixtures/sample-photo.bin";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  createItem,
  deleteItem,
  getOwnedItem,
  NotFoundError,
} from "../../src/modules/closet/service";
import {
  idempotencyKeys,
  outbox,
  rateLimits,
  wardrobeItems,
} from "../../src/db/schema-core";
import {
  PHOTO_LIMIT_REACHED,
  PHOTO_UPLOADS_PER_DAY,
  PHOTOS_HELD_AT_ONCE,
  PHOTOS_STILL_HELD,
  maxPhotoBytes,
} from "../../src/lib/photo-constraints";
import {
  garmentSizeKey,
  photoKeyFor,
  photoSizes,
} from "../../src/lib/garment-photo-key";
import { countedKeys, countRow } from "../rate-limit-rows";
import { heldGarmentPhotos } from "../held-photo-rows";
import {
  isHeldPhotosRefusal,
  isPhotoSize,
  photoConditions,
  PhotoValidationError,
  reasonFrom,
  removeItemPhoto,
  uploadItemPhoto,
  uploadPhotoFromForm,
  validatePhoto,
} from "../../src/modules/closet/photos";
import { getItemPhotoObject } from "../../src/modules/closet/ops/photo";
import { nowSeconds } from "../../src/lib/now";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  drainOutbox,
  OUTBOX_FAST_PATH_GRACE_S,
} from "../../src/modules/ops/outbox/outbox";
import { fitWithin, withReleased } from "../../src/lib/photo-pipeline";
import { type Classify } from "../../src/modules/safety/screening";
import {
  imageCategories,
  type CategoryScores,
} from "../../src/modules/safety/screening/classifier/moderation";
import { outboxHandlers as registryWith } from "../../src/modules/dispatch/outbox-handlers";
import { beforeNextWriteBatch } from "../before-write-batch";
import { keyRowsOf } from "../feed/helpers";
import { Counted } from "../../src/modules/ops/limits/rate-limit";
import { withoutClassifierKey } from "../without-classifier-key";
import { afterPhotoPut } from "../after-photo-put";
import { storedByAPress } from "../stored-by-a-press";

/**
 * The drains' registry, as production assembles it (no linker). Built when
 * a test runs, not while the file is collected (#1844).
 */
function outboxHandlers() {
  return registryWith(undefined);
}

// `beforeNextWriteBatch` spies on the binding; each test starts clean.
afterEach(() => {
  vi.restoreAllMocks();
});

withoutClassifierKey();

function db() {
  return primaryCoreDb();
}

const byText = (a: string, b: string) => a.localeCompare(b);

describe("photo validation", () => {
  it("rejects an unsupported content type", () => {
    expect(() => {
      validatePhoto("image/gif", 1000);
    }).toThrow(PhotoValidationError);
  });

  it("rejects a file over 10 MB", () => {
    expect(() => {
      validatePhoto("image/jpeg", 11 * 1024 * 1024);
    }).toThrow(PhotoValidationError);
  });

  it("accepts a jpeg under the size cap", () => {
    expect(() => {
      validatePhoto("image/jpeg", 1000);
    }).not.toThrow();
  });
});

describe("photo pipeline: store + retrieve + benchmark", () => {
  // No timeout of its own: vitest.config.ts gives 20s under `npm test` and
  // 60s under Stryker's serial dry run, where this encode has run past 20s
  // and failed a mutation shard's initial test run (PR #571).
  it("stores the original and all 3 derived sizes, retrievable owner-scoped", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Photo test shirt",
    });
    const bytes = new Uint8Array(samplePhotoBytes);

    // Compile the photon wasm before the clock starts. `uploadItemPhoto`
    // reaches it through a dynamic import, so the first call in an isolate
    // pays a one-time compile that has nothing to do with image work — and
    // that cost grows with the worker bundle, so it crept up as lanes
    // landed and pushed this assertion over its budget on a merge that
    // touched no image code. Workers compiles wasm once per deployment
    // too; timing it here measured the harness, not the pipeline.
    await import("@cf-wasm/photon/workerd");

    const started = performance.now();
    const result = await uploadItemPhoto(
      client,
      userId,
      item.id,
      bytes,
      "image/jpeg",
    );
    const elapsedMs = performance.now() - started;

    // Benchmark (packet §5): decode + resize + encode 3 sizes of a 12 MP
    // JPEG. This is a smoke bound against a catastrophic regression — say,
    // resizing from the original at every size instead of chaining down —
    // not an SLA. It has to be loose, because vitest runs 26 test files in
    // parallel and this is the only CPU-bound one in the suite: the same
    // work measured 6s alone and 11s while the rest of the suite competed
    // for cores. 10s was under 2x the solo number and failed two runs in
    // three on a loaded laptop. Anything that trips 30s is a real bug.
    expect(elapsedMs).toBeLessThan(30_000);

    // A new version under the item's own prefix, per upload.
    expect(result.photoKey).toMatch(
      new RegExp(`^items/${userId}/${item.id}/[0-9A-Z]{26}$`, "u"),
    );

    const updated = await getOwnedItem(client, userId, item.id);
    expect(updated.photoKey).toBe(result.photoKey);

    for (const size of photoSizes) {
      // No if-none-match, so R2 always returns a body.
      const object = await getItemPhotoObject(client, userId, item.id, size);
      expect(object).toBeDefined();
      if (object === undefined || !("body" in object)) {
        throw new Error(`expected a body for ${size}`);
      }
      const derivedBytes = await object.arrayBuffer();
      expect(derivedBytes.byteLength).toBeGreaterThan(0);
    }

    // A matching etag comes back without a body, so the bytes are never
    // read out of storage — that is what makes serving these through the
    // Worker cheap on repeat views.
    const first = await getItemPhotoObject(client, userId, item.id, "thumb");
    if (first === undefined) throw new Error("expected an object");
    const conditional = await getItemPhotoObject(
      client,
      userId,
      item.id,
      "thumb",
      first.httpEtag,
    );
    expect(conditional).toBeDefined();
    expect(conditional !== undefined && "body" in conditional).toBe(false);

    const original = await env.MEDIA.get(`${result.photoKey}/original.jpg`);
    expect(original).not.toBeNull();
  });

  it("degrades independently of the item: a photo failure never touches the saved item", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Untouched by photo failure",
    });

    await expect(
      uploadItemPhoto(
        client,
        userId,
        item.id,
        new Uint8Array([1, 2, 3]),
        "image/jpeg",
      ),
    ).rejects.toThrow();

    const stillSaved = await getOwnedItem(client, userId, item.id);
    expect(stillSaved.name).toBe("Untouched by photo failure");
    expect(stillSaved.photoKey).toBeNull();
  });

  it("returns undefined for a photo request on an item with no photo", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "accessory",
      name: "No photo yet",
    });
    const object = await getItemPhotoObject(client, userId, item.id, "card");
    expect(object).toBeUndefined();
  });
});

/**
 * The pure parts of the pipeline, which the end-to-end test above cannot
 * reach: it uploads one 4000x3000 JPEG and asserts three objects exist, so
 * every boundary and every message inside was free.
 */

describe("validatePhoto says which rule was broken", () => {
  it("names the allowed types", () => {
    expect(() => {
      validatePhoto("image/gif", 1000);
    }).toThrow(/JPEG, PNG, or WEBP/);
  });

  it("distinguishes an empty file from an oversized one", () => {
    // Two different fixes for the user: pick another file, versus this
    // file is too big. One message for both is no message.
    expect(() => {
      validatePhoto("image/jpeg", 0);
    }).toThrow(/empty/);
    expect(() => {
      validatePhoto("image/jpeg", maxPhotoBytes + 1);
    }).toThrow(/10 MB or smaller/);
  });

  it("accepts a file of exactly the cap", () => {
    // `>` rather than `>=`: 10 MB is allowed, 10 MB and one byte is not.
    expect(() => {
      validatePhoto("image/jpeg", maxPhotoBytes);
    }).not.toThrow();
  });
});

describe("fitWithin", () => {
  it("leaves an image already inside the box alone", () => {
    expect(fitWithin(100, 80, 200)).toStrictEqual({ width: 100, height: 80 });
  });

  it("leaves an image exactly the size of the box alone", () => {
    // `<=`, not `<`: resizing 200x200 into 200 is work that changes nothing
    // and re-encodes the image for no reason.
    expect(fitWithin(200, 200, 200)).toStrictEqual({ width: 200, height: 200 });
  });

  it("scales by the longer side, so neither side escapes the box", () => {
    // The `&&` matters in both directions: an image inside the box on one
    // axis and outside on the other still has to be scaled, whichever axis
    // that is.
    expect(fitWithin(4000, 3000, 200)).toStrictEqual({
      width: 200,
      height: 150,
    });
    expect(fitWithin(3000, 4000, 200)).toStrictEqual({
      width: 150,
      height: 200,
    });
    expect(fitWithin(100, 400, 200)).toStrictEqual({ width: 50, height: 200 });
    expect(fitWithin(400, 100, 200)).toStrictEqual({ width: 200, height: 50 });
  });

  it("never scales a side to nothing", () => {
    // A panorama scaled to a thumbnail rounds its short side to 0, and a
    // zero-width resize is a decode error rather than a small image.
    expect(fitWithin(10_000, 20, 200)).toStrictEqual({ width: 200, height: 1 });
  });
});

describe("photoConditions", () => {
  it("hands R2 the request's If-None-Match as it came", () => {
    expect(photoConditions('W/"a", "b"').get("if-none-match")).toBe(
      'W/"a", "b"',
    );
  });

  it("hands R2 no condition for a request that sent none", () => {
    // Both absences: the app's row has `undefined`, and the web's route
    // `headers.get(...)`, which answers null.
    const unsent = new Headers().get("if-none-match");
    for (const absent of [undefined, unsent]) {
      expect(photoConditions(absent).has("if-none-match"), String(absent)).toBe(
        false,
      );
    }
  });
});

describe("isPhotoSize", () => {
  it("admits the three stored sizes and nothing else", () => {
    for (const size of photoSizes) expect(isPhotoSize(size)).toBe(true);
    expect(isPhotoSize("original")).toBe(false);
    expect(isPhotoSize("")).toBe(false);
  });
});

async function itemWithPhoto(): Promise<{
  client: ReturnType<typeof db>;
  userId: string;
  itemId: string;
  photoKey: string;
}> {
  const client = db();
  const userId = newUlid();
  const item = await createItem(client, userId, {
    category: "top",
    name: "Metadata test shirt",
  });
  await import("@cf-wasm/photon/workerd");
  const { photoKey } = await uploadItemPhoto(
    client,
    userId,
    item.id,
    new Uint8Array(samplePhotoBytes),
    "image/jpeg",
  );
  return { client, userId, itemId: item.id, photoKey };
}

describe("what the pipeline stores and refuses", () => {
  it("labels the original with the type it was uploaded as", async () => {
    // Served straight back on the download path. Without the metadata R2
    // answers `application/octet-stream` and the browser offers to save a
    // file instead of showing a photo.
    const { photoKey } = await itemWithPhoto();
    const original = await env.MEDIA.get(`${photoKey}/original.jpg`);
    expect(original?.httpMetadata?.contentType).toBe("image/jpeg");
  });

  it("labels every derived size as webp, whatever went in", async () => {
    const { photoKey } = await itemWithPhoto();
    for (const size of photoSizes) {
      const object = await env.MEDIA.get(`${photoKey}/${size}.webp`);
      expect(object?.httpMetadata?.contentType, size).toBe("image/webp");
    }
  });

  it("screens the re-encoded jpeg, labelled as jpeg, whatever the upload's own type was", async () => {
    // The original is always re-encoded to JPEG before it is stored (SAF-1),
    // and it is that re-encoded copy — not the upload's own bytes or type —
    // that the classifier is asked about.
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Screened as jpeg",
    });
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

    await uploadItemPhoto(
      client,
      userId,
      item.id,
      PNG_1X1,
      "image/png",
      classify,
    );

    expect(seen).toStrictEqual(["photo-runner", "image/jpeg"]);
  });

  it("refuses an empty file before it reaches the decoder", async () => {
    // The one case only `validatePhoto` catches: an empty JPEG has a type
    // `extensionFor` accepts, so without the validation call the failure
    // comes from photon as a decode error rather than as a sentence the
    // form can show.
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Empty upload",
    });

    await expect(
      uploadItemPhoto(client, userId, item.id, new Uint8Array(0), "image/jpeg"),
    ).rejects.toThrow(/empty/);
  });

  it("refuses a file it cannot store before writing anything", async () => {
    // The validation is the first line of the function on purpose: an
    // unsupported type must not leave an original in R2 that no derived
    // size will ever accompany.
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Rejected upload",
    });

    await expect(
      uploadItemPhoto(
        client,
        userId,
        item.id,
        new Uint8Array(samplePhotoBytes),
        "image/gif",
      ),
    ).rejects.toThrow(PhotoValidationError);

    const stored = await env.MEDIA.list({
      prefix: `items/${userId}/${item.id}/`,
    });
    expect(stored.objects).toHaveLength(0);
    const unchanged = await getOwnedItem(client, userId, item.id);
    expect(unchanged.photoKey).toBeNull();
  });

  it("answers nothing for a size it never stored", async () => {
    // `original` exists in R2 but is not a servable size; a route that
    // handed it out would stream a 12 MP JPEG to a grid thumbnail.
    const { client, userId, itemId } = await itemWithPhoto();
    expect(
      await getItemPhotoObject(client, userId, itemId, "original"),
    ).toBeUndefined();
  });

  it("reads If-None-Match as HTTP does: a list, a wildcard, a weak tag", async () => {
    const { client, userId, itemId } = await itemWithPhoto();
    const ask = (ifNoneMatch?: string | null) =>
      getItemPhotoObject(client, userId, itemId, "thumb", ifNoneMatch);
    const first = await ask();
    if (first === undefined) throw new Error("expected an object");
    const hasBody = (object: Awaited<ReturnType<typeof ask>>) =>
      object !== undefined && "body" in object;
    // None, or tags that are not this photo's: the bytes.
    expect(hasBody(first)).toBe(true);
    expect(hasBody(await ask('"a", "b"'))).toBe(true);
    // The photo's own tag, however it is sent: no bytes read.
    for (const header of [
      first.httpEtag,
      `W/${first.httpEtag}`,
      `"a", ${first.httpEtag}`,
      "*",
    ]) {
      expect(hasBody(await ask(header)), header).toBe(false);
    }
  });
});

/**
 * The one thing in this file that nothing can observe from outside: a WASM
 * image whose memory is never handed back. It is written down once so it
 * can be asserted once.
 */
function fakeImage() {
  let freed = 0;
  return {
    free: () => {
      freed += 1;
    },
    timesFreed: () => freed,
  };
}

describe("withReleased", () => {
  it("releases after the work succeeds, and returns its result", async () => {
    const image = fakeImage();
    const result = await withReleased(image, () => Promise.resolve("done"));
    expect(result).toBe("done");
    expect(image.timesFreed()).toBe(1);
  });

  it("releases when the work throws, and lets the failure through", async () => {
    // An upload that fails halfway must not also leak the decoded source.
    const image = fakeImage();
    await expect(
      withReleased(image, () => Promise.reject(new Error("resize failed"))),
    ).rejects.toThrow("resize failed");
    expect(image.timesFreed()).toBe(1);
  });
});

describe("keys are built from real values, never from a null", () => {
  it("does not serve an object parked where a null photo key would point", async () => {
    // `${null}` is the string "null", so skipping the guard does not throw
    // — it looks somewhere real. Planting an object there is what turns a
    // silent wrong answer into a failing test.
    await env.MEDIA.put("null/thumb.webp", new Uint8Array([1, 2, 3]));
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "No photo yet",
    });

    expect(
      await getItemPhotoObject(client, userId, item.id, "thumb"),
    ).toBeUndefined();
  });

  it("does not serve a size it never derived, even if bytes sit at that key", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Original guard",
    });
    await import("@cf-wasm/photon/workerd");
    const { photoKey } = await uploadItemPhoto(
      client,
      userId,
      item.id,
      new Uint8Array(samplePhotoBytes),
      "image/jpeg",
    );
    await env.MEDIA.put(`${photoKey}/original.webp`, new Uint8Array([1, 2, 3]));

    expect(
      await getItemPhotoObject(client, userId, item.id, "original"),
    ).toBeUndefined();
  });

  it("serves nothing for a size whose bytes are gone from storage", async () => {
    // The row still names the photo, but the object was removed, as a
    // cleanup between two deploys can leave it.
    const { client, userId, itemId, photoKey } = await itemWithPhoto();
    await env.MEDIA.delete(garmentSizeKey(photoKey, "card"));
    expect(
      await getItemPhotoObject(client, userId, itemId, "card"),
    ).toBeUndefined();
  });

  it("serves nothing for a piece with no photo, even if bytes sit where its key would name", async () => {
    // A key built from no version reads `null/card.webp`; a read that
    // took the missing photo for one would find these.
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Never photographed",
    });
    for (const size of photoSizes) {
      await env.MEDIA.put(`null/${size}.webp`, new Uint8Array([1, 2, 3]));
    }
    for (const size of photoSizes) {
      expect(
        await getItemPhotoObject(client, userId, item.id, size),
        size,
      ).toBeUndefined();
    }
  });
});

/**
 * Every object an upload leaves under a version: the three derived sizes,
 * and an original under each extension a runner could have sent — so a
 * cleanup that named only one extension would leave the others behind.
 */
function everyObjectUnder(photoKey: string): string[] {
  return [
    ...photoSizes.map((size) => `${photoKey}/${size}.webp`),
    ...["jpg", "png", "webp"].map((ext) => `${photoKey}/original.${ext}`),
  ];
}

/**
 * A garment with a stored photo, without running photon: the row carries
 * the key and the objects sit where an upload would have put them. The
 * pipeline is tested above; what is under test here is the undoing of it.
 */
async function garmentWithPhoto(userId: string) {
  const client = db();
  const item = await createItem(client, userId, {
    category: "top",
    name: "Photographed",
  });
  // A versioned key, as every upload now writes one.
  const photoKey = `${photoKeyFor(userId, item.id)}/01V1`;
  await client
    .update(wardrobeItems)
    .set({ photoKey, visibility: "hidden_pending_review" })
    .where(eq(wardrobeItems.id, item.id));
  for (const key of everyObjectUnder(photoKey)) {
    await env.MEDIA.put(key, new Uint8Array([1, 2, 3]));
  }
  await storedByAPress(userId, "garment_photo", photoKey);
  return { item, photoKey };
}

async function storedKeys(prefix: string): Promise<string[]> {
  const listed = await env.MEDIA.list({ prefix });
  return listed.objects.map((object) => object.key);
}

/**
The outbox rows owed for one garment, whatever their state.
*/
async function owedFor(userId: string, itemId: string) {
  return db()
    .select()
    .from(outbox)
    .where(eq(outbox.dedupeKey, `${userId}:${itemId}`));
}

/**
 * The daily drain, run as if the fast path's grace has passed — which is
 * what makes a row the fast path left behind due.
 */
async function drainLater(): Promise<string[]> {
  const anomalies: string[] = [];
  await drainOutbox(db(), anomalies, {
    handlers: outboxHandlers(),
    now: nowSeconds() + OUTBOX_FAST_PATH_GRACE_S,
  });
  return anomalies;
}

function r2DeleteFailsOnce() {
  return vi
    .spyOn(env.MEDIA, "delete")
    .mockRejectedValueOnce(new Error("R2 down"));
}

describe("Remove photo, held to the photo shown (#1407, design 325)", () => {
  it("takes off the photo the page showed", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);

    await removeItemPhoto(db(), userId, item.id, vi.fn(), photoKey);

    expect(await photoOf(item.id)).toBeNull();
  });

  it("is done for a repeat after the photo is gone, and owes nothing again", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    await removeItemPhoto(db(), userId, item.id, vi.fn(), photoKey);
    const owed = await owedFor(userId, item.id);

    await removeItemPhoto(db(), userId, item.id, vi.fn(), photoKey);

    expect(await owedFor(userId, item.id)).toStrictEqual(owed);
  });

  it("refuses a late copy after a Replace, and keeps the new photo", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const replaced = `${photoKeyFor(userId, item.id)}/01V2`;
    await db()
      .update(wardrobeItems)
      .set({ photoKey: replaced })
      .where(eq(wardrobeItems.id, item.id));

    await expect(
      removeItemPhoto(db(), userId, item.id, vi.fn(), photoKey),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await photoOf(item.id)).toBe(replaced);
  });

  it("refuses, and writes nothing, when a Replace lands while it is on its way", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const replaced = `${photoKeyFor(userId, item.id)}/01V2`;
    const window = beforeNextWriteBatch(() =>
      db()
        .update(wardrobeItems)
        .set({ photoKey: replaced })
        .where(eq(wardrobeItems.id, item.id)),
    );

    await expect(
      removeItemPhoto(db(), userId, item.id, vi.fn(), photoKey),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(window.fired()).toBe(true);
    expect(await photoOf(item.id)).toBe(replaced);
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });

  it("is done when another Remove lands while it is on its way", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const window = beforeNextWriteBatch(() =>
      db()
        .update(wardrobeItems)
        .set({ photoKey: sql`NULL` })
        .where(eq(wardrobeItems.id, item.id)),
    );

    await removeItemPhoto(db(), userId, item.id, vi.fn(), photoKey);

    expect(window.fired()).toBe(true);
    expect(await photoOf(item.id)).toBeNull();
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });
});

describe("removeItemPhoto (round 22, the well's Remove)", () => {
  it("clears the key, puts the no-photo visibility back, and empties storage", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);

    await removeItemPhoto(db(), userId, item.id);

    const row = await getOwnedItem(db(), userId, item.id);
    expect(row.photoKey).toBeNull();
    // A garment with no photo wears `ok`; a photo that is gone cannot be
    // pending a screen or hidden from anyone.
    expect(row.visibility).toBe("ok");
    expect(await storedKeys(photoKey)).toStrictEqual([]);
    // The fast path settled, so nothing is left owed.
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });

  it("leaves a no-photo row alone, but still clears anything stored under the item", async () => {
    // A second Remove, or one after an earlier cleanup failed: the row was
    // already cleared, and bytes may still be there.
    const userId = newUlid();
    const client = db();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Row already cleared",
    });
    await client
      .update(wardrobeItems)
      .set({ visibility: "pass" })
      .where(eq(wardrobeItems.id, item.id));
    const prefix = photoKeyFor(userId, item.id);
    await env.MEDIA.put(`${prefix}/01OLD/card.webp`, new Uint8Array([1]));
    await storedByAPress(userId, "garment_photo", `${prefix}/01OLD`);

    await removeItemPhoto(client, userId, item.id);

    const row = await getOwnedItem(client, userId, item.id);
    expect(row.visibility).toBe("pass");
    expect(await storedKeys(prefix)).toStrictEqual([]);
  });

  it("succeeds when R2 fails, owes the bytes, and the drainer deletes them", async () => {
    // Law 8c: the D1 write and the debt commit together; R2 is the fast
    // path. A failed delete is not the runner's failure (law 5), and the
    // bytes (possibly a face) must not depend on them pressing anything.
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const failing = r2DeleteFailsOnce();
    const report = vi.fn();

    await removeItemPhoto(db(), userId, item.id, report);
    failing.mockRestore();

    const cleared = await getOwnedItem(db(), userId, item.id);
    expect(cleared.photoKey).toBeNull();
    expect(await storedKeys(photoKey)).toHaveLength(6);
    const [owed] = await owedFor(userId, item.id);
    expect(owed?.kind).toBe("photo_delete");
    expect(report).toHaveBeenCalledWith(expect.any(Error), {
      surface: "outbox-fast-path",
      kind: "photo_delete",
      outboxId: owed?.id,
      userId,
      itemId: item.id,
    });

    expect(await drainLater()).toStrictEqual([
      "1 photo_delete outbox row(s) were owed; 1 settled",
    ]);

    expect(await storedKeys(photoKeyFor(userId, item.id))).toStrictEqual([]);
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });

  it("owes nothing and touches nothing when the D1 batch fails", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const client = db();
    vi.spyOn(client, "batch").mockRejectedValueOnce(new Error("D1 down"));

    await expect(removeItemPhoto(client, userId, item.id)).rejects.toThrow(
      "D1 down",
    );

    const untouched = await getOwnedItem(db(), userId, item.id);
    expect(untouched.photoKey).toBe(photoKey);
    expect(await storedKeys(photoKey)).toHaveLength(6);
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });

  it("keeps a photo uploaded after the Remove the drainer is still owed", async () => {
    // The debt is "the prefix holds more than the row names", not "delete
    // the prefix": a runner who removed, then chose a new photo before the
    // drain, keeps the new one.
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const failing = r2DeleteFailsOnce();
    await removeItemPhoto(db(), userId, item.id, vi.fn());
    failing.mockRestore();
    const fresh = `${photoKeyFor(userId, item.id)}/01V2`;
    await env.MEDIA.put(`${fresh}/card.webp`, new Uint8Array([1]));
    await db()
      .update(wardrobeItems)
      .set({ photoKey: fresh })
      .where(eq(wardrobeItems.id, item.id));

    await drainLater();

    expect(await storedKeys(`${photoKey}/`)).toStrictEqual([]);
    expect(await storedKeys(`${fresh}/`)).toStrictEqual([`${fresh}/card.webp`]);
  });

  it("refuses another runner's garment and touches none of it", async () => {
    const owner = newUlid();
    const { item, photoKey } = await garmentWithPhoto(owner);

    await expect(
      removeItemPhoto(db(), newUlid(), item.id),
    ).rejects.toBeInstanceOf(NotFoundError);

    const row = await getOwnedItem(db(), owner, item.id);
    expect(row.photoKey).toBe(photoKey);
    expect(await storedKeys(photoKey)).toHaveLength(6);
  });
});

describe("hard-deleting a garment takes its photo with it", () => {
  it("clears storage when the garment is deleted, and owes nothing", async () => {
    const userId = newUlid();
    const deleted = await garmentWithPhoto(userId);

    await deleteItem(db(), userId, deleted.item.id);

    expect(
      await storedKeys(photoKeyFor(userId, deleted.item.id)),
    ).toStrictEqual([]);
    expect(await owedFor(userId, deleted.item.id)).toStrictEqual([]);
  });

  it("deletes the garment even when R2 fails, and the drainer finishes the photo", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const failing = r2DeleteFailsOnce();

    await deleteItem(db(), userId, item.id);
    failing.mockRestore();

    // The garment and its debt landed together; the bytes are still there.
    await expect(getOwnedItem(db(), userId, item.id)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    expect(await owedFor(userId, item.id)).toHaveLength(1);
    expect(await storedKeys(photoKey)).toHaveLength(6);

    await drainLater();

    expect(await storedKeys(photoKeyFor(userId, item.id))).toStrictEqual([]);
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });

  it("never leaves a garment with its photo gone: a failed batch touches no bytes", async () => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const client = db();
    vi.spyOn(client, "batch").mockRejectedValueOnce(new Error("D1 down"));

    await expect(deleteItem(client, userId, item.id)).rejects.toThrow(
      "D1 down",
    );

    const untouched = await getOwnedItem(db(), userId, item.id);
    expect(untouched.photoKey).toBe(photoKey);
    expect(await storedKeys(photoKey)).toHaveLength(6);
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });
});

/**
A decodable 1x1 PNG, so a replace test pays for photon on one pixel.
*/
const PNG_1X1 = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (char) => char.codePointAt(0) ?? 0,
);

describe("a photo whose header reads and whose pixels do not", () => {
  it("is refused as a photo is, storing nothing, so nothing reports it", async () => {
    const userId = newUlid();
    const client = db();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Damaged",
    });
    // The PNG's signature and its header, and none of its picture.
    const damaged = PNG_1X1.slice(0, 33);

    const upload = uploadItemPhoto(
      client,
      userId,
      item.id,
      damaged,
      "image/png",
    );

    await expect(upload).rejects.toThrow(PhotoValidationError);
    await expect(upload).rejects.toThrow("Photo upload failed.");
    expect(await storedKeys(photoKeyFor(userId, item.id))).toStrictEqual([]);
  });
});

describe("replacing a photo", () => {
  it("writes a new version, and the replaced one leaves storage", async () => {
    const userId = newUlid();
    const client = db();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Replaced",
    });
    // A first photo has nothing to replace, and nothing outside the
    // garment's own prefix is ever touched — not even at a key a null
    // photo key would have spelled.
    await env.MEDIA.put("null/full.webp", new Uint8Array([1]));

    const first = await uploadItemPhoto(
      client,
      userId,
      item.id,
      PNG_1X1,
      "image/png",
      undefined,
      vi.fn(),
      newUlid(),
    );
    const second = await uploadItemPhoto(
      client,
      userId,
      item.id,
      PNG_1X1,
      "image/png",
    );

    expect(await storedKeys("null/full.webp")).toStrictEqual([
      "null/full.webp",
    ]);
    expect(second.photoKey).not.toBe(first.photoKey);
    expect(second.photoKey.startsWith(`${photoKeyFor(userId, item.id)}/`)).toBe(
      true,
    );
    expect(await storedKeys(`${first.photoKey}/`)).toStrictEqual([]);
    expect(await storedKeys(`${second.photoKey}/`)).toHaveLength(4);
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });

  it("clears the replaced original whatever type it arrived as", async () => {
    // The old version holds a JPEG original (and, planted, every other
    // extension); the new upload is a PNG. Nothing of the old one stays,
    // and the new original is re-encoded as a JPEG (task 128 · SAF-1).
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);

    const replaced = await uploadItemPhoto(
      db(),
      userId,
      item.id,
      PNG_1X1,
      "image/png",
    );

    expect(await storedKeys(`${photoKey}/`)).toStrictEqual([]);
    expect(await storedKeys(`${replaced.photoKey}/`)).toContain(
      `${replaced.photoKey}/original.jpg`,
    );
  });

  it("keeps the new photo when clearing the old one fails, and the drainer clears it", async () => {
    // Law 5: the photo the runner asked for is saved; the leftover is
    // owed, reported, and drained later.
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    const failing = r2DeleteFailsOnce();

    const report = vi.fn();
    const second = await uploadItemPhoto(
      db(),
      userId,
      item.id,
      PNG_1X1,
      "image/png",
      undefined,
      report,
    );
    failing.mockRestore();

    const [owed] = await owedFor(userId, item.id);
    expect(report).toHaveBeenCalledWith(expect.any(Error), {
      surface: "outbox-fast-path",
      kind: "photo_delete",
      outboxId: owed?.id,
      userId,
      itemId: item.id,
    });
    const row = await getOwnedItem(db(), userId, item.id);
    expect(row.photoKey).toBe(second.photoKey);
    expect(await storedKeys(`${photoKey}/`)).toHaveLength(6);

    await drainLater();

    expect(await storedKeys(`${photoKey}/`)).toStrictEqual([]);
    expect(await storedKeys(`${second.photoKey}/`)).toHaveLength(4);
    expect(await owedFor(userId, item.id)).toStrictEqual([]);
  });
});

function formFor(
  itemId: string,
  photo?: File,
  idempotencyKey = newUlid(),
): { form: FormData; itemId: string; idempotencyKey: string } {
  const form = new FormData();
  form.set("itemId", itemId);
  form.set("idempotencyKey", idempotencyKey);
  if (photo !== undefined) form.set("photo", photo);
  return { form, itemId, idempotencyKey };
}

function photoFile(type = "image/jpeg"): File {
  return new File([samplePhotoBytes], "photo.jpg", { type });
}

/**
`PNG_1X1` as a form's photo: the pipeline's whole path, on one pixel.
*/
function pixelFile(): File {
  return new File([PNG_1X1], "pixel.png", { type: "image/png" });
}

async function pieceFor(userId: string) {
  await import("@cf-wasm/photon/workerd");
  return createItem(db(), userId, { category: "top", name: "Keyed shirt" });
}

async function storedUnder(userId: string, itemId: string) {
  const listed = await env.MEDIA.list({
    prefix: `${photoKeyFor(userId, itemId)}/`,
  });
  return listed.objects.map((object) => object.key);
}

async function photoOf(itemId: string) {
  const [row] = await db()
    .select({ photoKey: wardrobeItems.photoKey })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.id, itemId));
  return row?.photoKey;
}

async function uploadsCounted(userId: string) {
  const rows = await db()
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(eq(rateLimits.subject, userId));
  return rows.map((row) => row.count);
}

describe("a garment photo's key (#1407, design 325)", () => {
  it("keeps the press's key, of kind garment_photo, naming the version stored", async () => {
    const userId = newUlid();
    const item = await pieceFor(userId);
    const press = formFor(item.id, photoFile());

    const result = await uploadPhotoFromForm(db(), userId, press);

    expect(result.ok).toBe(true);
    expect(await keyRowsOf(userId)).toStrictEqual([
      {
        kind: "garment_photo",
        key: press.idempotencyKey,
        targetId: result.ok ? result.result.photoKey : "",
      },
    ]);
  });

  it("answers a repeat with the version the first stored, storing and counting nothing", async () => {
    const userId = newUlid();
    const item = await pieceFor(userId);
    const press = formFor(item.id, photoFile());
    const first = await uploadPhotoFromForm(db(), userId, press);
    const stored = await storedUnder(userId, item.id);

    const again = await uploadPhotoFromForm(db(), userId, press);

    expect(again).toStrictEqual(first);
    expect(await storedUnder(userId, item.id)).toStrictEqual(stored);
    expect(await uploadsCounted(userId)).toStrictEqual([1]);
  });

  it("puts nothing back for a late copy after Remove, and answers as the first did", async () => {
    const userId = newUlid();
    const item = await pieceFor(userId);
    const press = formFor(item.id, photoFile());
    const first = await uploadPhotoFromForm(db(), userId, press);
    await removeItemPhoto(db(), userId, item.id, vi.fn());

    const late = await uploadPhotoFromForm(db(), userId, press);

    expect(late).toStrictEqual(first);
    expect(await photoOf(item.id)).toBeNull();
    expect(await storedUnder(userId, item.id)).toStrictEqual([]);
  });

  it("answers with the twin's version when a copy of the press stored first, and keeps none of its own", async () => {
    const userId = newUlid();
    const item = await pieceFor(userId);
    const press = formFor(item.id, photoFile());
    const twin = `${photoKeyFor(userId, item.id)}/${newUlid()}`;
    const window = beforeNextWriteBatch(() =>
      db().insert(idempotencyKeys).values({
        userId,
        kind: "garment_photo",
        idempotencyKey: press.idempotencyKey,
        targetId: twin,
        createdAt: nowSeconds(),
      }),
    );

    const result = await uploadPhotoFromForm(db(), userId, press);

    expect(window.fired()).toBe(true);
    expect(result).toStrictEqual({ ok: true, result: { photoKey: twin } });
    expect(await photoOf(item.id)).toBeNull();
    expect(await storedUnder(userId, item.id)).toStrictEqual([]);
  });

  it("keeps a key to its runner", async () => {
    const userId = newUlid();
    const other = newUlid();
    const mine = await pieceFor(userId);
    const theirs = await pieceFor(other);
    const idempotencyKey = newUlid();
    // One pixel each: what is checked is whose key the second upload is
    // stored under, not the photo, and two 12 MP pipelines sat near the
    // local test timeout under load (#1516).

    await uploadPhotoFromForm(
      db(),
      userId,
      formFor(mine.id, pixelFile(), idempotencyKey),
    );
    const result = await uploadPhotoFromForm(
      db(),
      other,
      formFor(theirs.id, pixelFile(), idempotencyKey),
    );

    expect(result.ok && result.result.photoKey).toMatch(
      new RegExp(`^items/${other}/${theirs.id}/`, "u"),
    );
  });
});

describe("uploadPhotoFromForm", () => {
  /**
   * The multipart path, which used to live in `functions.ts` where nothing
   * could reach it. Every line of it is a decision about what a runner is
   * told when their photo does not go up — and requirement 8 says the item
   * they just saved stays saved either way.
   */
  it("uploads a real photo and reports the key it stored it under", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Form upload shirt",
    });
    await import("@cf-wasm/photon/workerd");

    const form = formFor(item.id, photoFile());
    const result = await uploadPhotoFromForm(client, userId, form);

    expect(result.ok).toBe(true);
    expect(result.ok && result.result.photoKey).toMatch(
      new RegExp(`^items/${userId}/${item.id}/[0-9A-Z]{26}$`, "u"),
    );
  });

  it("says so when no file was attached", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "No file shirt",
    });

    const result = await uploadPhotoFromForm(client, userId, formFor(item.id));
    expect(result).toStrictEqual({
      ok: false,
      error: "No photo file provided.",
    });
  });

  it("reports a rejected file with the reason the runner can act on", async () => {
    // Not a thrown error: the item is already saved, so this is a
    // photo-specific retry rather than a failed save.
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Bad type shirt",
    });

    const form = formFor(item.id, photoFile("image/gif"));
    const report = vi.fn();
    const result = await uploadPhotoFromForm(client, userId, form, report);

    expect(result).toStrictEqual({
      ok: false,
      error: "Photo must be JPEG, PNG, or WEBP.",
    });
    // A rule the runner broke is not a failure of ours.
    expect(report).not.toHaveBeenCalled();
  });

  it("says the piece is not found, and reports nothing, when it is not the runner's", async () => {
    const client = db();
    const item = await createItem(client, newUlid(), {
      category: "top",
      name: "Someone else's shirt",
    });
    const report = vi.fn();

    const result = await uploadPhotoFromForm(
      client,
      newUlid(),
      formFor(item.id, photoFile()),
      report,
    );

    expect(result).toStrictEqual({ ok: false, error: "Item not found." });
    expect(report).not.toHaveBeenCalled();
  });

  it("answers a failure nobody wrote a sentence for with the written one, and reports it", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Write fails form shirt",
    });
    await import("@cf-wasm/photon/workerd");
    const failure = new Error("D1_ERROR: database is locked: SQLITE_BUSY");
    vi.spyOn(client, "batch").mockRejectedValueOnce(failure);
    const report = vi.fn();

    const result = await uploadPhotoFromForm(
      client,
      userId,
      formFor(item.id, photoFile()),
      report,
    );

    expect(result).toStrictEqual({ ok: false, error: "Photo upload failed." });
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(failure, {
      userId,
      itemId: item.id,
      surface: "closet-photo-upload",
    });
  });

  it("names the empty-file rule, not whatever the decoder says", async () => {
    // The one case only `validatePhoto` catches: an empty file has a type
    // the pipeline accepts, so without that call the runner is shown a
    // photon decode error instead of "Photo file is empty."
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Empty form upload",
    });
    const form = formFor(
      item.id,
      new File([], "photo.jpg", { type: "image/jpeg" }),
    );

    const result = await uploadPhotoFromForm(client, userId, form);

    expect(result).toStrictEqual({ ok: false, error: "Photo file is empty." });
  });
});

describe("reasonFrom", () => {
  it("shows the runner what the rule was", () => {
    // Everything this file throws is a PhotoValidationError, and every one
    // of those says what to do about it.
    expect(reasonFrom(new PhotoValidationError("Photo file is empty."))).toBe(
      "Photo file is empty.",
    );
  });

  it("passes on the not-found sentence", () => {
    expect(reasonFrom(new NotFoundError("Item not found."))).toBe(
      "Item not found.",
    );
  });

  it("keeps an error written for a developer from the runner", () => {
    expect(reasonFrom(new Error("D1_ERROR: SQLITE_BUSY"))).toBe(
      "Photo upload failed.",
    );
  });

  it("has something to say when the failure is not an Error", () => {
    // A `catch` catches anything. An upload that failed with no reason at
    // all is the one message a runner cannot act on.
    expect(reasonFrom("decoder exploded")).toBe("Photo upload failed.");
    expect(reasonFrom(undefined)).toBe("Photo upload failed.");
  });
});

describe("the runner's day's photo uploads (SA-M14)", () => {
  it("refuses a garment photo past the day's uploads, storing nothing", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Limit test shirt",
    });
    await client
      .insert(rateLimits)
      .values(
        countRow("photo-runner", userId, PHOTO_UPLOADS_PER_DAY, nowSeconds()),
      );

    await expect(
      uploadItemPhoto(
        client,
        userId,
        item.id,
        new Uint8Array(samplePhotoBytes),
        "image/jpeg",
      ),
    ).rejects.toThrow(new PhotoValidationError(PHOTO_LIMIT_REACHED));
    expect(await storedKeys(photoKeyFor(userId, item.id))).toStrictEqual([]);
  });

  it("refuses a garment photo while the runner's held photos are at the limit, storing and counting nothing", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Held limit shirt",
    });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE);

    await expect(
      uploadItemPhoto(
        client,
        userId,
        item.id,
        new Uint8Array(samplePhotoBytes),
        "image/jpeg",
      ),
    ).rejects.toThrow(new PhotoValidationError(PHOTOS_STILL_HELD));
    expect(await storedKeys(photoKeyFor(userId, item.id))).toStrictEqual([]);
    const [row] = await client
      .select({ photoKey: wardrobeItems.photoKey })
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, item.id));
    expect(row?.photoKey).toBeNull();
    expect(await countedKeys(client)).not.toContain(`photo-runner:${userId}`);
  });

  it("takes a garment photo while the runner's held photos are one short of the limit", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Nearly held shirt",
    });
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE - 1);
    await import("@cf-wasm/photon/workerd");

    const { photoKey } = await uploadItemPhoto(
      client,
      userId,
      item.id,
      new Uint8Array(samplePhotoBytes),
      "image/jpeg",
    );

    expect(photoKey.startsWith(photoKeyFor(userId, item.id))).toBe(true);
  });

  it("takes one of two garment photos sent at once for the runner's last held place, and keeps no object for the other", async () => {
    const client = db();
    const userId = newUlid();
    const items = await Promise.all(
      ["First racing shirt", "Second racing shirt"].map((name) =>
        createItem(client, userId, { category: "top", name }),
      ),
    );
    await heldGarmentPhotos(userId, PHOTOS_HELD_AT_ONCE - 1);
    await import("@cf-wasm/photon/workerd");

    const attempts = await Promise.allSettled(
      items.map((item) =>
        uploadItemPhoto(
          client,
          userId,
          item.id,
          new Uint8Array(samplePhotoBytes),
          "image/jpeg",
        ),
      ),
    );

    const outcomes = attempts.map((a) => a.status);
    expect(outcomes.toSorted(byText)).toStrictEqual(["fulfilled", "rejected"]);
    const refusedAt = outcomes.indexOf("rejected");
    const refused = attempts[refusedAt];
    expect(refused?.status === "rejected" && refused.reason).toStrictEqual(
      new PhotoValidationError(PHOTOS_STILL_HELD),
    );
    const refusedItem = items[refusedAt]?.id ?? "";
    expect(await storedKeys(photoKeyFor(userId, refusedItem))).toStrictEqual(
      [],
    );
    const rows = await client
      .select({ id: wardrobeItems.id, photoKey: wardrobeItems.photoKey })
      .from(wardrobeItems)
      .where(eq(wardrobeItems.userId, userId));
    const refusedRow = rows.find((row) => row.id === refusedItem);
    expect(refusedRow?.photoKey).toBeNull();
    const takenItem = items[1 - refusedAt]?.id ?? "";
    const takenKeys = await storedKeys(photoKeyFor(userId, takenItem));
    expect(takenKeys).toHaveLength(photoSizes.length + 1);
  });

  it("lets a garment photo's write fail with its own error when the held photos are not why", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Write fails shirt",
    });
    await import("@cf-wasm/photon/workerd");
    const failure = new Error("D1 down");
    const batch = vi.spyOn(client, "batch").mockRejectedValueOnce(failure);

    const uploading = uploadItemPhoto(
      client,
      userId,
      item.id,
      new Uint8Array(samplePhotoBytes),
      "image/jpeg",
    );

    // The very error the batch failed with, not the held photos' refusal.
    await expect(uploading).rejects.toBe(failure);
    expect(batch).toHaveBeenCalledTimes(1);
    const [row] = await db()
      .select({ photoKey: wardrobeItems.photoKey })
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, item.id));
    expect(row?.photoKey).toBeNull();
  });

  it("counts a garment photo against the runner's day", async () => {
    const { client, userId } = await itemWithPhoto();
    const [row] = await client
      .select({ kind: rateLimits.kind, count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.subject, userId));
    expect(row).toStrictEqual({ kind: "photo-runner", count: 1 });
  });

  it("tells the garment's screen the day's sentence", async () => {
    const client = db();
    const userId = newUlid();
    const item = await createItem(client, userId, {
      category: "top",
      name: "Sentence test shirt",
    });
    await client
      .insert(rateLimits)
      .values(
        countRow("photo-runner", userId, PHOTO_UPLOADS_PER_DAY, nowSeconds()),
      );
    const form = formFor(
      item.id,
      new File([new Uint8Array(samplePhotoBytes)], "a.jpg", {
        type: "image/jpeg",
      }),
    );

    expect(await uploadPhotoFromForm(client, userId, form)).toStrictEqual({
      ok: false,
      error: "That's 50 photos today. You can add more tomorrow.",
    });
  });
});

describe("isHeldPhotosRefusal", () => {
  it("knows the held photos' refusal, as workerd's D1 words it", () => {
    expect(
      isHeldPhotosRefusal(
        new Error(
          "NOT NULL constraint failed: wardrobe_items.visibility: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_NOTNULL)",
        ),
      ),
    ).toBe(true);
  });

  it("knows it wrapped, wherever the words sit", () => {
    expect(
      isHeldPhotosRefusal(
        new Error(
          "D1_ERROR: NOT NULL constraint failed: wardrobe_items.visibility: SQLITE_CONSTRAINT",
        ),
      ),
    ).toBe(true);
    expect(
      isHeldPhotosRefusal(
        "wardrobe_items.visibility may not be NULL (NOT NULL)",
      ),
    ).toBe(true);
  });

  it("does not take another column's or another constraint's failure for it", () => {
    expect(
      isHeldPhotosRefusal(
        new Error("NOT NULL constraint failed: wardrobe_items.name"),
      ),
    ).toBe(false);
    expect(
      isHeldPhotosRefusal(
        new Error("CHECK constraint failed: wardrobe_items.visibility"),
      ),
    ).toBe(false);
    expect(isHeldPhotosRefusal(new Error("D1 is down"))).toBe(false);
  });
});

async function send(userId: string, itemId: string): Promise<string> {
  const { photoKey } = await uploadItemPhoto(
    db(),
    userId,
    itemId,
    new Uint8Array(samplePhotoBytes),
    "image/jpeg",
    undefined,
    vi.fn(),
    newUlid(),
  );
  return photoKey;
}

describe("a piece's photo still uploading when its last one goes (#2161)", () => {
  // The original and each size.
  const FILES = 1 + photoSizes.length;

  it.each([
    ["between its files", 2],
    ["after its last file", FILES],
  ])("keeps every file when a Remove lands %s", async (_when, count) => {
    const userId = newUlid();
    const { item, photoKey } = await garmentWithPhoto(userId);
    afterPhotoPut(count, () =>
      removeItemPhoto(db(), userId, item.id, vi.fn(), photoKey),
    );

    const sent = await send(userId, item.id);

    expect(await storedKeys(`${sent}/`)).toHaveLength(FILES);
    expect(await storedKeys(`${photoKey}/`)).toStrictEqual([]);
  });

  it("keeps the later of two uploads whole, and clears the one it replaced", async () => {
    const userId = newUlid();
    const item = await createItem(db(), userId, {
      category: "top",
      name: "Sent from two phones",
    });
    const sent: string[] = [];
    afterPhotoPut(FILES, async () => {
      sent.push(await send(userId, item.id));
    });

    const last = await send(userId, item.id);

    const [replaced = ""] = sent;
    expect(await storedKeys(`${last}/`)).toHaveLength(FILES);
    expect(await storedKeys(`${replaced}/`)).toStrictEqual([]);
  });
});
