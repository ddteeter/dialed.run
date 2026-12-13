import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import { z } from "zod";

import {
  entryPhotos,
  notifications,
  photoScreenings,
  reviewQueue,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  moderationThresholds,
  screenPhoto,
  type Classify,
} from "../../src/modules/safety/screening";
import {
  pendingGarmentFrom,
  pendingEntryPhotos,
  type Report,
} from "../../src/modules/safety/screening/screening";
import {
  imageCategories,
  ModerationError,
  ModerationShapeError,
  reviewFloorsOf,
  type CategoryScores,
} from "../../src/modules/safety/screening/classifier/moderation";
import { isQueuedForReview } from "../../src/modules/safety/reports/reports";
import { pendingReviewQueue } from "../../src/modules/safety/review/review";
import { photoThresholds } from "../../src/modules/safety/screening/thresholds";

/**
 * The test config's invented hold scores (design 183), read back as the
 * Worker reads them, never production's. Read when a test runs, not
 * while the file is collected (#1844).
 */
function thresholds() {
  const holds = photoThresholds(moderationThresholds());
  if (holds === undefined)
    throw new Error("the test config sets no thresholds");
  return holds;
}

function reviewFloors() {
  return reviewFloorsOf(thresholds());
}

import {
  makeEntry,
  makeRun,
  makeUser,
  resetSafetyTables,
  screened,
} from "./helpers";
import { nowSeconds } from "../../src/lib/now";
import { beforeNextWriteBatch } from "../before-write-batch";
import { Uncounted } from "../../src/modules/ops/limits";

/**
A receipt for a screen the test asks outside any count.
Built on each use, never at module scope, where Stryker would count the
receipt's own code as static (design 283).
*/
function uncounted(): Uncounted<"free"> {
  return new Uncounted("free");
}

function core() {
  return drizzle(env.DIALED_CORE);
}

function scores(overrides: Partial<CategoryScores> = {}): CategoryScores {
  const zeroes = Object.fromEntries(
    imageCategories.map((category) => [category, 0]),
  ) as CategoryScores;
  return { ...zeroes, ...overrides };
}

/**
A classifier that answers, so a test can say what it answers.
*/
function answering(result: {
  flagged: boolean;
  scores: CategoryScores;
}): Classify {
  return () => Promise.resolve(result);
}

/**
 * A classifier answering with a score that lands in the review band.
 *
 * Named because the literal it replaces nests four calls deep, which the
 * lint rules reject and which is genuinely harder to read than the thing
 * it describes.
 */
function borderline(overrides: Partial<CategoryScores>): Classify {
  return answering({ flagged: false, scores: scores(overrides) });
}

/**
A classifier answering with a score over the block threshold.
*/
function flagging(overrides: Partial<CategoryScores>): Classify {
  return answering({ flagged: true, scores: scores(overrides) });
}

/**
A classifier that is down — the path this lane most needs to get right.
*/
const unavailable: Classify = () =>
  Promise.reject(new ModerationError("moderation 503"));

async function entryPhotoRow(): Promise<string> {
  const userId = await makeUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId, audience: "runners" });
  const photoId = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id: photoId,
      entryId,
      photoKey: `entries/${userId}/${entryId}/${photoId}`,
      position: 0,
    });
  return photoId;
}

async function screenStatusOf(photoId: string): Promise<string> {
  const [row] = await core()
    .select({ status: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId))
    .limit(1);
  if (!row) throw new Error("photo vanished");
  return row.status;
}

describe("a photo starts invisible to the public", () => {
  beforeEach(resetSafetyTables);

  it("is pending the moment it exists, before anything classifies it", async () => {
    const photoId = await entryPhotoRow();
    // The column's default, not something the upload path remembers to
    // set. A photo that were visible-by-default would be public for
    // however long the classifier took.
    expect(await screenStatusOf(photoId)).toBe("pending");
  });
});

describe("screening a photo", () => {
  beforeEach(resetSafetyTables);

  it("passes a clean photo and records the scores", async () => {
    const photoId = await entryPhotoRow();

    const outcome = await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      answering({ flagged: false, scores: scores({ sexual: 0.01 }) }),
    );

    expect(outcome).toBe("pass");
    expect(await screenStatusOf(photoId)).toBe("pass");

    const [record] = await core()
      .select()
      .from(photoScreenings)
      .where(eq(photoScreenings.photoId, photoId));
    expect(record?.decision).toBe("pass");
    // The raw scores are kept so a threshold can be re-tuned later against
    // real numbers without re-classifying anything.
    expect(JSON.parse(record?.scores ?? "{}")).toMatchObject({ sexual: 0.01 });
    // In seconds, bounded both ways: a re-tune reads these rows by date,
    // and a millisecond value is still "recent" to a one-sided check.
    const now = nowSeconds();
    expect(record?.createdAt).toBeGreaterThanOrEqual(now - 5);
    expect(record?.createdAt).toBeLessThanOrEqual(now + 5);
  });

  it("hides a photo that crosses a threshold", async () => {
    const photoId = await entryPhotoRow();

    const outcome = await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      answering({ flagged: true, scores: scores({ sexual: 0.99 }) }),
    );

    expect(outcome).toBe("flagged");
    // hidden_pending_review, not "flagged": the state every reader cares
    // about is "not public, a person will look", and a second name for it
    // is a value some query eventually forgets to check.
    expect(await screenStatusOf(photoId)).toBe("hidden_pending_review");
  });

  it("ignores the model's own boolean and uses the scores", async () => {
    const halfFloor = reviewFloors().sexual / 2;
    const photoId = await entryPhotoRow();

    // The model says flagged; every score is far below our thresholds.
    // This is the sports-bra case the packet is about, and the whole
    // reason `decide` exists.
    const outcome = await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      answering({
        flagged: true,
        scores: scores({ sexual: halfFloor }),
      }),
    );

    expect(outcome).toBe("pass");
    expect(await screenStatusOf(photoId)).toBe("pass");
  });

  it("flags exactly at the threshold, not only above it", async () => {
    const threshold = thresholds().sexual;
    const photoId = await entryPhotoRow();
    const outcome = await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      answering({
        flagged: false,
        scores: scores({ sexual: threshold }),
      }),
    );
    expect(outcome).toBe("flagged");
  });
});

/**
Screens one photo with `classify`, after `flags` flags in 20 screenings this hour.
*/
async function afterAnHourOf(flags: number, classify: Classify) {
  await screened("pass", 20 - flags, nowSeconds());
  await screened("flag", flags, nowSeconds());
  const photoId = await entryPhotoRow();
  const outcome = await screenPhoto(
    {
      scope: "entry",
      photoId,
      bytes: new Uint8Array([1]),
      contentType: "image/jpeg",
    },
    uncounted(),
    classify,
  );
  return { photoId, outcome };
}

describe("the classifier breaker (design 164)", () => {
  beforeEach(resetSafetyTables);

  it("still hides a flag under its ceiling", async () => {
    const { photoId, outcome } = await afterAnHourOf(
      2,
      flagging({ sexual: 0.99 }),
    );

    expect(outcome).toBe("flagged");
    expect(await screenStatusOf(photoId)).toBe("hidden_pending_review");
  });

  it("holds a flag back at its ceiling: pending, recorded as held, unqueued", async () => {
    const { photoId, outcome } = await afterAnHourOf(
      3,
      flagging({ sexual: 0.99 }),
    );

    expect(outcome).toBe("held_back");
    expect(await screenStatusOf(photoId)).toBe("pending");
    const records = await core()
      .select({ decision: photoScreenings.decision })
      .from(photoScreenings)
      .where(eq(photoScreenings.photoId, photoId));
    // What tells the stuck sweep the screener did answer (D-157).
    expect(records).toStrictEqual([{ decision: "held_back" }]);
    expect(await isQueuedForReview("photo", photoId)).toBe(false);
  });

  it("leaves the middle band alone, which hides nothing", async () => {
    const { photoId, outcome } = await afterAnHourOf(
      3,
      borderline({ sexual: reviewFloors().sexual }),
    );

    expect(outcome).toBe("review");
    expect(await screenStatusOf(photoId)).toBe("pass");
  });
});

describe("when there is no classifier at all", () => {
  beforeEach(resetSafetyTables);

  it("defers, exactly as a broken one does", async () => {
    const photoId = await entryPhotoRow();

    // No OPENAI_API_KEY is the state the app runs in until the owner
    // adds one, and it must be the safe one: the photo stays pending, so
    // its owner sees it and nobody else does, and the sweep screens it on
    // the first firing after the key exists.
    expect(
      await screenPhoto(
        {
          scope: "entry",
          photoId,
          bytes: new Uint8Array([1]),
          contentType: "image/jpeg",
        },
        uncounted(),
        undefined,
      ),
    ).toBe("deferred");
    expect(await screenStatusOf(photoId)).toBe("pending");
  });
});

describe("when the classifier is down", () => {
  beforeEach(resetSafetyTables);

  it("does not throw, so the runner's own save still succeeds", async () => {
    const photoId = await entryPhotoRow();

    // Law 5 and the packet's "fail open for the owner": a Workers-AI-shaped
    // outage must never block someone logging their own run.
    const outcome = await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      unavailable,
    );

    expect(outcome).toBe("deferred");
  });

  it("leaves the photo pending — invisible to the public, not passed", async () => {
    const photoId = await entryPhotoRow();
    await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      unavailable,
    );

    // The important half. Degrading to `pass` would publish an
    // unclassified photo, which is a WRONG answer rather than no answer —
    // the distinction lane 107 retired a whole code path over.
    expect(await screenStatusOf(photoId)).toBe("pending");
  });

  it("records no verdict it does not have", async () => {
    const photoId = await entryPhotoRow();
    await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      unavailable,
    );

    const records = await core()
      .select()
      .from(photoScreenings)
      .where(eq(photoScreenings.photoId, photoId));
    expect(records).toEqual([]);
  });

  it("stays in the retry sweep's queue", async () => {
    const photoId = await entryPhotoRow();
    await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      unavailable,
    );

    // The row IS the retry record — no queue, no outbox, just the marker
    // the cron reconciles against (law 8c).
    const pending = await pendingEntryPhotos();
    expect(pending.map((photo) => photo.photoId)).toContain(photoId);
  });
});

/**
One screening of a fresh kit photo, with its reports caught.
*/
async function screenedWith(
  classify: Classify | undefined,
  holdsOf?: () => CategoryScores | undefined,
) {
  const photoId = await entryPhotoRow();
  const report = vi.fn<Report>();
  const outcome = await screenPhoto(
    {
      scope: "entry",
      photoId,
      bytes: new Uint8Array([1]),
      contentType: "image/jpeg",
    },
    uncounted(),
    classify,
    holdsOf,
    report,
  );
  return { photoId, outcome, report };
}

/**
The holds a config with no thresholds gives: none.
*/
function noHolds(): CategoryScores | undefined {
  return photoThresholds(undefined);
}

describe("what a screening reports (#1190)", () => {
  beforeEach(resetSafetyTables);

  it("reports nothing for a state the photo is meant to wait in", async () => {
    const waits = [
      await screenedWith(undefined),
      await screenedWith(
        answering({ flagged: false, scores: scores() }),
        noHolds,
      ),
      await screenedWith(unavailable),
    ];

    expect(waits.map(({ outcome }) => outcome)).toEqual([
      "deferred",
      "deferred",
      "deferred",
    ]);
    for (const { report } of waits) expect(report).not.toHaveBeenCalled();
  });

  it("defers and reports a verdict its batch could not write, and leaves the photo pending", async () => {
    await core().run(
      sql`CREATE TRIGGER refuse_screenings BEFORE INSERT ON photo_screenings BEGIN SELECT RAISE(ABORT, 'screening refused'); END`,
    );
    onTestFinished(async () => {
      await core().run(sql`DROP TRIGGER IF EXISTS refuse_screenings`);
    });

    const { photoId, outcome, report } = await screenedWith(
      answering({ flagged: false, scores: scores() }),
    );

    expect(outcome).toBe("deferred");
    expect(await screenStatusOf(photoId)).toBe("pending");
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(String(report.mock.calls[0]?.[0])).toContain("screening refused");
    expect(report.mock.calls[0]?.[1]).toEqual({
      surface: "photo-screening",
      scope: "entry",
      photoId,
    });
  });

  it("defers and reports an answer missing a category, once for each photo it holds", async () => {
    const lacks = new ModerationShapeError("moderation answer lacks: sexual");
    const reshaped: Classify = () => Promise.reject(lacks);

    const first = await screenedWith(reshaped);
    const second = await screenedWith(reshaped);

    for (const { photoId, outcome, report } of [first, second]) {
      expect(outcome).toBe("deferred");
      expect(await screenStatusOf(photoId)).toBe("pending");
      expect(report.mock.calls).toEqual([
        [lacks, { surface: "photo-screening", scope: "entry", photoId }],
      ]);
    }
  });

  it("defers and reports a classifier that throws rather than rejecting", async () => {
    const bug = new Error("not a rejection");
    const { photoId, outcome, report } = await screenedWith(() => {
      throw bug;
    });

    expect(outcome).toBe("deferred");
    expect(await screenStatusOf(photoId)).toBe("pending");
    expect(report.mock.calls).toEqual([
      [bug, { surface: "photo-screening", scope: "entry", photoId }],
    ]);
  });
});

describe("the pending sweep's reading list", () => {
  beforeEach(resetSafetyTables);

  it("does not return photos already decided", async () => {
    const decided = await entryPhotoRow();
    const waiting = await entryPhotoRow();
    await screenPhoto(
      {
        scope: "entry",
        photoId: decided,
        bytes: new Uint8Array([1]),
        contentType: "image/jpeg",
      },
      uncounted(),
      answering({ flagged: false, scores: scores() }),
    );

    const pending = await pendingEntryPhotos();
    const ids = pending.map((photo) => photo.photoId);
    expect(ids).toContain(waiting);
    expect(ids).not.toContain(decided);
  });

  it("is bounded, so one firing cannot run away", async () => {
    for (let n = 0; n < 4; n += 1) await entryPhotoRow();
    // A backlog drains over several firings rather than one firing timing
    // out and achieving nothing.
    expect(await pendingEntryPhotos(2)).toHaveLength(2);
  });

  it("carries the R2 key the sweep needs to fetch the bytes", async () => {
    await entryPhotoRow();
    const [photo] = await pendingEntryPhotos();
    expect(photo?.objectKey).toMatch(/^entries\//);
    expect(photo?.scope).toBe("entry");
  });
});

describe("a garment row with nothing to screen", () => {
  it("is the one the sweep drops", () => {
    // The garment sweep's WHERE already excludes a null photo_key, so
    // this rule is unreachable through the query that uses it — which is
    // exactly why it is a named function rather than a ternary inside
    // the mapping. A closet is mostly garments without photos, and
    // whichever side of this is wrong the sweep either screens nothing
    // or tries to fetch an R2 object at key `null`.
    const missing = z.null().parse(JSON.parse("null"));
    expect(pendingGarmentFrom({ id: "g-1", photoKey: missing })).toEqual([]);
    expect(pendingGarmentFrom({ id: "g-1", photoKey: "garments/u/g" })).toEqual(
      // The object, not the row's key: a garment's key names a version.
      [
        {
          scope: "garment",
          photoId: "g-1",
          objectKey: "garments/u/g/original.jpg",
          // And the version, which its verdict is held to.
          photoKey: "garments/u/g",
        },
      ],
    );
  });
});

describe("what the classifier puts in front of a person (R-65)", () => {
  it("queues a flagged photo instead of hiding it silently", async () => {
    // The bug this closes: `review_queue.source` has carried a
    // `"classifier"` variant since the table existed and nothing wrote
    // one, so a photo the model hid was hidden with nobody told — a
    // column written by one path and read by none, which is the same
    // shape as the `screen_status` bug this lane already fixed.
    const photoId = await entryPhotoRow();

    expect(
      await screenPhoto(
        {
          scope: "entry",
          photoId,
          bytes: new Uint8Array([1]),
          contentType: "image/webp",
        },
        uncounted(),
        flagging({ sexual: 1 }),
      ),
    ).toBe("flagged");

    expect(await isQueuedForReview("photo", photoId)).toBe(true);
    const [queued] = await pendingReviewQueue();
    expect(queued?.source).toBe("classifier");
  });

  it("queues a borderline photo and leaves it visible", async () => {
    const floor = reviewFloors().sexual;
    // The middle band's whole point: the runner is not charged for our
    // uncertainty. A reviewer looks at a photo that is already live.
    const photoId = await entryPhotoRow();

    expect(
      await screenPhoto(
        {
          scope: "entry",
          photoId,
          bytes: new Uint8Array([1]),
          contentType: "image/webp",
        },
        uncounted(),
        borderline({ sexual: floor }),
      ),
    ).toBe("review");

    expect(await isQueuedForReview("photo", photoId)).toBe(true);
    const [row] = await core()
      .select({ status: entryPhotos.screenStatus })
      .from(entryPhotos)
      .where(eq(entryPhotos.id, photoId));
    expect(row?.status).toBe("pass");
  });

  it("queues nothing for a photo that passes", async () => {
    const photoId = await entryPhotoRow();
    await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/webp",
      },
      uncounted(),
      answering({ flagged: false, scores: scores() }),
    );
    expect(await isQueuedForReview("photo", photoId)).toBe(false);
  });

  it("records which band the decision was, not just pass or flag", async () => {
    // The stored score is what a threshold gets re-tuned against later,
    // and a `review` collapsed into `pass` on write would erase exactly
    // the rows worth re-reading.
    const photoId = await entryPhotoRow();
    await screenPhoto(
      {
        scope: "entry",
        photoId,
        bytes: new Uint8Array([1]),
        contentType: "image/webp",
      },
      uncounted(),
      borderline({ violence: reviewFloors().violence }),
    );
    const [screening] = await core()
      .select({ decision: photoScreenings.decision })
      .from(photoScreenings)
      .where(eq(photoScreenings.photoId, photoId));
    expect(screening?.decision).toBe("review");
  });

  it("does not queue a garment photo, which nobody but its owner can see", async () => {
    // A closet is private. Queueing one would put a private photo in front
    // of an operator to settle a question nobody asked — see R-69.
    const userId = await makeUser();
    const itemId = newUlid();
    await core()
      .insert(wardrobeItems)
      .values({
        id: itemId,
        userId,
        category: "top",
        type: "tee",
        name: "Tee",
        photoKey: `items/${userId}/${itemId}/original`,
        origin: "manual",
        createdAt: 1,
      });

    await screenPhoto(
      {
        scope: "garment",
        photoId: itemId,
        bytes: new Uint8Array([1]),
        contentType: "image/webp",
      },
      uncounted(),
      flagging({ sexual: 1 }),
    );

    expect(await isQueuedForReview("photo", itemId)).toBe(false);
  });
});

async function reviewRowsFor(subjectId: string) {
  return core()
    .select({ id: reviewQueue.id })
    .from(reviewQueue)
    .where(eq(reviewQueue.subjectId, subjectId));
}

async function noticesFor(subjectId: string) {
  return core()
    .select({ kind: notifications.kind })
    .from(notifications)
    .where(eq(notifications.subjectId, subjectId));
}

function entryPhoto(photoId: string) {
  return {
    scope: "entry" as const,
    photoId,
    bytes: new Uint8Array([1]),
    contentType: "image/webp",
  };
}

describe("a verdict on a photo deleted while it was classified (design 278)", () => {
  beforeEach(resetSafetyTables);
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("asks nobody about, and tells nobody of, a flagged kit photo that has gone", async () => {
    const photoId = await entryPhotoRow();
    const gap = beforeNextWriteBatch(() =>
      core().delete(entryPhotos).where(eq(entryPhotos.id, photoId)),
    );

    await screenPhoto(
      entryPhoto(photoId),
      uncounted(),
      flagging({ sexual: 1 }),
    );

    expect(gap.fired()).toBe(true);
    expect(await reviewRowsFor(photoId)).toStrictEqual([]);
    expect(await noticesFor(photoId)).toStrictEqual([]);
  });

  it("asks nobody about a borderline kit photo that has gone", async () => {
    const photoId = await entryPhotoRow();
    beforeNextWriteBatch(() =>
      core().delete(entryPhotos).where(eq(entryPhotos.id, photoId)),
    );

    await screenPhoto(
      entryPhoto(photoId),
      uncounted(),
      borderline({ sexual: reviewFloors().sexual }),
    );

    expect(await reviewRowsFor(photoId)).toStrictEqual([]);
  });

  it("still asks about, and tells of, a flagged kit photo that stayed", async () => {
    const photoId = await entryPhotoRow();
    const gap = beforeNextWriteBatch(() => Promise.resolve());

    await screenPhoto(
      entryPhoto(photoId),
      uncounted(),
      flagging({ sexual: 1 }),
    );

    expect(gap.fired()).toBe(true);
    expect(await reviewRowsFor(photoId)).toHaveLength(1);
    expect(await noticesFor(photoId)).toStrictEqual([
      { kind: "content_hidden" },
    ]);
  });

  it("asks nobody about a garment photo its owner removed", async () => {
    const userId = await makeUser();
    const itemId = newUlid();
    await core()
      .insert(wardrobeItems)
      .values({
        id: itemId,
        userId,
        category: "top",
        type: "tee",
        name: "Tee",
        photoKey: `items/${userId}/${itemId}/original`,
        origin: "manual",
        createdAt: 1,
      });
    beforeNextWriteBatch(() =>
      core()
        .update(wardrobeItems)
        .set({ photoKey: sql`null` })
        .where(eq(wardrobeItems.id, itemId)),
    );

    await screenPhoto(
      {
        scope: "garment",
        photoId: itemId,
        bytes: new Uint8Array([1]),
        contentType: "image/webp",
      },
      uncounted(),
      flagging({ sexual: 1 }),
    );

    expect(await reviewRowsFor(itemId)).toStrictEqual([]);
  });
});
