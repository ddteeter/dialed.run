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
  outfitEntries,
  photoScreenings,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { tinyJpeg } from "../feed/photos-fixture";
import { uploadItemPhoto } from "../../src/modules/closet/photos";
import { getEntryDetail } from "../../src/modules/feed/entries/entries";
import { followingFeed } from "../../src/modules/feed/following/feed";
import { follow } from "../../src/modules/feed/following/follows";
import {
  photoResponse,
  reviewerPhotoResponse,
  uploadPhoto,
} from "../../src/modules/feed/entries/photos";
import { putSnapshot } from "../../src/modules/enrichment/snapshot";
import { type Classify } from "../../src/modules/safety/screening";
import {
  imageCategories,
  type CategoryScores,
} from "../../src/modules/safety/screening/classifier/moderation";
import {
  pendingEntryPhotos,
  pendingGarmentPhotos,
  type Report,
} from "../../src/modules/safety/screening/screening";

import {
  makeEntry,
  makeItem,
  makeRun,
  makeUser,
  makeVerifiedUser,
  resetSafetyTables,
} from "./helpers";
import { newUlid } from "../../src/lib/ids";

// A real JPEG: stored photos are re-encoded (task 128 · SAF-1).
const PHOTO_BYTES = new Uint8Array(await tinyJpeg()).buffer;

/**
 * That the upload paths screen at all is the thing worth testing here.
 * `screening.ts` is covered on its own; what these assert is the wiring,
 * which is exactly the sort of thing that silently does not happen — a
 * photo uploaded without a screening call looks completely normal until a
 * stranger sees something they should not.
 */

function core() {
  return primaryCoreDb();
}

function scores(overrides: Partial<CategoryScores> = {}): CategoryScores {
  const zeroes = Object.fromEntries(
    imageCategories.map((category) => [category, 0]),
  ) as CategoryScores;
  return { ...zeroes, ...overrides };
}

/**
What the photo route answers a given viewer.
*/
async function statusFor(
  key: string,
  viewerId: string | undefined,
): Promise<number> {
  const response = await photoResponse(key, viewerId);
  return response.status;
}

const clean: Classify = () =>
  Promise.resolve({ flagged: false, scores: scores() });
const explicit: Classify = () =>
  Promise.resolve({ flagged: true, scores: scores({ sexual: 0.99 }) });
const unavailable: Classify = () => Promise.reject(new Error("503"));

/**
A one-pixel PNG, so the closet path's real decode/resize can run.
*/
const PNG_PIXEL = Uint8Array.from(
  atob(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  ),
  (character) => character.codePointAt(0) ?? 0,
);

async function anEntry(): Promise<string> {
  const userId = await makeUser();
  const runId = await makeRun({ userId });
  return makeEntry({ userId, runId, audience: "runners" });
}

/**
The entry's author, which `makeEntry` knows and does not return.
*/
async function userOf(entryId: string): Promise<string> {
  const [row] = await core()
    .select({ userId: outfitEntries.userId })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId))
    .limit(1);
  if (!row) throw new Error("entry vanished");
  return row.userId;
}

describe("uploading an entry photo", () => {
  beforeEach(resetSafetyTables);

  it("screens it, so a clean photo is public straight away", async () => {
    const entryId = await anEntry();
    const userId = await userOf(entryId);
    const key = await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: clean },
    );

    expect(key).toContain(entryId);
    const [row] = await core()
      .select({ status: entryPhotos.screenStatus })
      .from(entryPhotos)
      .where(eq(entryPhotos.photoKey, key));
    expect(row?.status).toBe("pass");
  });

  it("hides a flagged photo from everyone but its owner", async () => {
    const entryId = await anEntry();
    const userId = await userOf(entryId);

    const key = await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: explicit },
    );

    const [row] = await core()
      .select({ status: entryPhotos.screenStatus })
      .from(entryPhotos)
      .where(eq(entryPhotos.photoKey, key));
    expect(row?.status).toBe("hidden_pending_review");

    // **The half this test used to leave out, and the reason the gate did
    // not exist.** It asserted the column and stopped, so it passed for
    // months while `isPhotoVisible` asked only about the ENTRY — and a
    // photo the model called explicit was served to strangers with HTTP
    // 200 on any public entry. A test named for a behaviour has to ask
    // about the behaviour.
    const stranger = await makeUser();
    expect(await statusFor(key, stranger)).toBe(404);
    expect(await statusFor(key, undefined)).toBe(404);
    // And the owner still sees their own, which is the other half of the
    // rule: fail open for the owner, closed for the public.
    expect(await statusFor(key, userId)).toBe(200);
  });

  it("hides an unscreened photo too, which is what an outage leaves behind", async () => {
    const entryId = await anEntry();
    const userId = await userOf(entryId);

    const key = await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: unavailable },
    );

    // `pending` is not a verdict, it is the absence of one — and with no
    // OPENAI_API_KEY every photo in the app is in this state. Publishing
    // it would make the classifier's outage indistinguishable from its
    // approval.
    const stranger = await makeUser();
    expect(await statusFor(key, stranger)).toBe(404);
    expect(await statusFor(key, userId)).toBe(200);
  });

  it("serves a photo the classifier passed", async () => {
    const entryId = await anEntry();
    const userId = await userOf(entryId);

    const key = await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: clean },
    );

    // The other direction, without which "hidden" is satisfied by a route
    // that hides everything.
    expect(await statusFor(key, await makeUser())).toBe(200);
  });

  it("still saves the photo when the classifier is down", async () => {
    const entryId = await anEntry();
    const userId = await userOf(entryId);

    // The packet's "a classifier outage must not block anyone's own
    // logging". The upload resolves; the row lands; only public visibility
    // waits.
    const key = await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: unavailable },
    );

    expect(key).toContain(entryId);
    const [row] = await core()
      .select({ status: entryPhotos.screenStatus })
      .from(entryPhotos)
      .where(eq(entryPhotos.photoKey, key));
    expect(row?.status).toBe("pending");
    const pending = await pendingEntryPhotos();
    expect(pending.map((photo) => photo.objectKey)).toContain(key);
  });

  it("still saves the photo when its verdict cannot be written (#1190)", async () => {
    const entryId = await anEntry();
    const userId = await userOf(entryId);
    await refuseScreenings();
    // The report goes to Sentry, which with no DSN is a console line.
    const logged = vi.spyOn(console, "error").mockImplementation(nothing);
    onTestFinished(() => {
      logged.mockRestore();
    });

    const key = await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: clean },
    );

    expect(key).toContain(entryId);
    const pending = await pendingEntryPhotos();
    expect(pending.map((photo) => photo.objectKey)).toEqual([key]);
  });
});

/**
A console stand-in that says nothing.
*/
function nothing(): void {
  /*
   * The point is to do nothing.
   */
}

/**
 * Every screening's batch refused, until the test ends: a database write
 * that fails after the photo is saved (#1190).
 */
async function refuseScreenings(): Promise<void> {
  await core().run(
    sql`CREATE TRIGGER refuse_screenings BEFORE INSERT ON photo_screenings BEGIN SELECT RAISE(ABORT, 'screening refused'); END`,
  );
  onTestFinished(async () => {
    await core().run(sql`DROP TRIGGER IF EXISTS refuse_screenings`);
  });
}

describe("uploading a garment photo", () => {
  beforeEach(resetSafetyTables);

  it("marks it pending and screens it", async () => {
    const userId = await makeUser();
    const itemId = await makeItem({ userId });

    await uploadItemPhoto(
      core(),
      userId,
      itemId,
      PNG_PIXEL,
      "image/png",
      clean,
    );

    const [row] = await core()
      .select({ visibility: wardrobeItems.visibility })
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, itemId));
    expect(row?.visibility).toBe("pass");

    // Recorded as a garment, not as an entry photo. The scope is what a
    // re-tune reads these rows by, and what tells two ids apart — an
    // item id and an entry-photo id are both ULIDs.
    const [screening] = await core()
      .select({ scope: photoScreenings.photoScope })
      .from(photoScreenings)
      .where(eq(photoScreenings.photoId, itemId));
    expect(screening?.scope).toBe("garment");
  });

  it("leaves it pending when the classifier is down", async () => {
    const userId = await makeUser();
    const itemId = await makeItem({ userId });

    await uploadItemPhoto(
      core(),
      userId,
      itemId,
      PNG_PIXEL,
      "image/png",
      unavailable,
    );

    const [row] = await core()
      .select({ visibility: wardrobeItems.visibility })
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, itemId));
    expect(row?.visibility).toBe("pending");
    const pending = await pendingGarmentPhotos();
    expect(pending.map((photo) => photo.photoId)).toContain(itemId);
  });

  it("answers the saved photo when its verdict cannot be written, and reports it (#1190)", async () => {
    const userId = await makeUser();
    const itemId = await makeItem({ userId });
    await refuseScreenings();
    const report = vi.fn<Report>();

    const result = await uploadItemPhoto(
      core(),
      userId,
      itemId,
      PNG_PIXEL,
      "image/png",
      clean,
      report,
    );

    expect(result.photoKey).toContain(itemId);
    const [row] = await core()
      .select({
        photoKey: wardrobeItems.photoKey,
        visibility: wardrobeItems.visibility,
      })
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, itemId));
    expect(row).toEqual({ photoKey: result.photoKey, visibility: "pending" });
    expect(report.mock.calls.map(([, context]) => context)).toEqual([
      { surface: "photo-screening", scope: "garment", photoId: itemId },
    ]);
  });

  it("leaves a garment with no photo alone", async () => {
    const userId = await makeUser();
    const itemId = await makeItem({ userId });

    const [row] = await core()
      .select({ visibility: wardrobeItems.visibility })
      .from(wardrobeItems)
      .where(eq(wardrobeItems.id, itemId));
    // `ok` means "never screened", which is right: most of a closet has no
    // photo, and queueing those would give the sweep nothing to fetch.
    expect(row?.visibility).toBe("ok");
    expect(await pendingGarmentPhotos()).toEqual([]);
  });
});

describe("what the screening verdict keeps off a stranger's screen", () => {
  beforeEach(resetSafetyTables);

  it("drops a flagged photo from the feed list but leaves the entry", async () => {
    const author = await makeVerifiedUser();
    const runId = await makeRun({ userId: author });
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId: author,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: explicit },
    );
    const follower = await makeUser();
    await follow(follower, author);

    const seen = await followingFeed(follower);

    // The entry is the runner's own post and stays; only the photo the
    // classifier objected to goes. Dropping the entry would be moderating
    // a kit over a picture, and leaving the photo in the list gives the
    // page an `<img>` the photo route then refuses — a broken image
    // rather than a post without a picture.
    const item = seen.items.find((row) => row.entryId === entryId);
    expect(item).toBeDefined();
    expect(item?.photoKeys).toEqual([]);
  });

  it("leaves it in the author's own feed", async () => {
    const author = await makeUser();
    const runId = await makeRun({ userId: author });
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId: author,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: explicit },
    );

    const own = await followingFeed(author);

    // Fail open for the owner. A runner whose photo is under review still
    // sees their own post as they posted it.
    const item = own.items.find((row) => row.entryId === entryId);
    expect(item?.photoKeys).toHaveLength(1);
  });

  it("drops it from entry detail for a stranger and keeps it for the author", async () => {
    const author = await makeUser();
    const runId = await makeRun({ userId: author });
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    await uploadPhoto(
      {
        idempotencyKey: newUlid(),
        userId: author,
        entryId,
        contentType: "image/jpeg",
        bytes: PHOTO_BYTES,
      },
      { classify: explicit },
    );

    const asStranger = await getEntryDetail(entryId, await makeUser());
    const asAuthor = await getEntryDetail(entryId, author);

    expect(asStranger?.photoKeys).toEqual([]);
    expect(asAuthor?.photoKeys).toHaveLength(1);
  });
});

/**
 * A flagged photo on a public entry: hidden from everyone by the
 * ordinary rule, which is exactly the state a reviewer has to see it in.
 */
async function flaggedPhoto(): Promise<{ key: string; owner: string }> {
  const entryId = await anEntry();
  const owner = await userOf(entryId);
  const key = await uploadPhoto(
    {
      idempotencyKey: newUlid(),
      userId: owner,
      entryId,
      contentType: "image/jpeg",
      bytes: PHOTO_BYTES,
    },
    { classify: explicit },
  );
  return { key, owner };
}

describe("the bytes behind a reported photo", () => {
  beforeEach(resetSafetyTables);

  const ADMINS = env.ADMIN_USER_IDS;
  afterEach(() => {
    if (ADMINS === undefined) Reflect.deleteProperty(env, "ADMIN_USER_IDS");
    else Reflect.set(env, "ADMIN_USER_IDS", ADMINS);
  });

  it("serves it to an admin, which the ordinary route never would", async () => {
    const { key, owner } = await flaggedPhoto();
    const reviewer = await makeUser();
    Reflect.set(env, "ADMIN_USER_IDS", reviewer);
    const served = await reviewerPhotoResponse(key, reviewer);
    expect(served.status).toBe(200);
    // Design 157: material under review is cached nowhere, the operator's
    // own browser included — not the hour a runner's photo is kept.
    expect(served.headers.get("cache-control")).toBe("private, no-store");
    expect(served.headers.get("content-type")).toBe("image/jpeg");
    expect(served.headers.get("content-security-policy")).toBe(
      "sandbox; default-src 'none'",
    );

    // The point of the separate route: `photoResponse` refuses this photo
    // to everyone but its owner, and being reported is what hid it. A
    // review queue that cannot show the subject is not a review queue.
    expect(await statusFor(key, reviewer)).toBe(404);
    expect(await statusFor(key, owner)).toBe(200);
  });

  it("says not found to a signed-in stranger", async () => {
    const { key } = await flaggedPhoto();
    const stranger = await makeUser();
    Reflect.set(env, "ADMIN_USER_IDS", await makeUser());

    // 404 rather than 403: a 403 tells them the photo exists, which is
    // most of what they wanted to know. And rather than a thrown
    // AdminRequiredError, which on a media URL is a 500 saying the same
    // thing louder.
    const refused = await reviewerPhotoResponse(key, stranger);
    expect(refused.status).toBe(404);
  });

  it("says not found to somebody signed out", async () => {
    const { key } = await flaggedPhoto();
    Reflect.set(env, "ADMIN_USER_IDS", await makeUser());

    // `""` is what the route hands over for a signed-out viewer, and it is
    // never in the admin list.
    const refused = await reviewerPhotoResponse(key, "");
    expect(refused.status).toBe(404);
  });

  /**
   * What an admin is served when the object at a key is whatever it is,
   * put straight in the bucket so the type is the test's to choose.
   */
  async function servedAt(key: string, contentType?: string) {
    const reviewer = await makeUser();
    Reflect.set(env, "ADMIN_USER_IDS", reviewer);
    await env.MEDIA.put(
      key,
      PHOTO_BYTES,
      contentType === undefined ? {} : { httpMetadata: { contentType } },
    );
    try {
      const response = await reviewerPhotoResponse(key, reviewer);
      return {
        status: response.status,
        type: response.headers.get("content-type"),
        text: await response.text(),
      };
    } finally {
      await env.MEDIA.delete(key);
    }
  }

  it("serves a garment photo's WebP and a quarantined copy (SA-M7)", async () => {
    await expect(
      servedAt("items/u/i/v.webp", "image/webp"),
    ).resolves.toMatchObject({
      status: 200,
      type: "image/webp",
    });
    await expect(
      servedAt("quarantine/entries/u/e/p", "image/jpeg"),
    ).resolves.toMatchObject({ status: 200, type: "image/jpeg" });
  });

  it("says not found for a key outside the photo roots (SA-M7)", async () => {
    await expect(
      servedAt("products/p/snapshot-1.jpg", "image/jpeg"),
    ).resolves.toMatchObject({ status: 404 });
  });

  it("says not found for an object not stored as a photo (SA-M7)", async () => {
    await expect(
      servedAt("entries/u/e/page", "text/html"),
    ).resolves.toMatchObject({ status: 404 });
    await expect(
      servedAt("entries/u/e/plain", "text/plain"),
    ).resolves.toMatchObject({ status: 404 });
    await expect(servedAt("entries/u/e/untyped")).resolves.toMatchObject({
      status: 404,
      text: "not found",
    });
  });

  it("says not found for a stored product page (SA-M7)", async () => {
    const key = await putSnapshot(
      "01JAAAAAAAAAAAAAAAAAAAAAAA",
      "<!doctype html><p>a page</p>",
      1_700_000_000_000,
    );
    const reviewer = await makeUser();
    Reflect.set(env, "ADMIN_USER_IDS", reviewer);
    try {
      const response = await reviewerPhotoResponse(key, reviewer);
      expect(response.status).toBe(404);
    } finally {
      await env.MEDIA.delete(key);
    }
  });

  it("says not found for a key that is not a photo", async () => {
    const reviewer = await makeUser();
    Reflect.set(env, "ADMIN_USER_IDS", reviewer);

    // The splat is `""` for the bare route, and an empty key misses in R2
    // the same way a key for a deleted photo does — so the route needs no
    // guard of its own, and this is what says so.
    const blank = await reviewerPhotoResponse("", reviewer);
    expect(blank.status).toBe(404);
  });
});
