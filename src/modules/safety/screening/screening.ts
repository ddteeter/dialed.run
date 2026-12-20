/**
 * Photo screening (packet §1): classify a photo before strangers see it.
 *
 * **Fail open for the owner, closed for the public**, and that is a column
 * rather than a branch. `screen_status` starts at `pending`; the owner's
 * own reads ignore it, every public read requires `pass`. So a classifier
 * outage degrades to "nobody else sees it yet" and never to a wrong answer
 * and never to a failed save (law 5). Lane 107 retired a whole
 * deterministic path over exactly this: degradation that produces a WRONG
 * answer is worse than degradation that produces none.
 *
 * **The retry is reconciliation, not a queue** (law 8c). `pending` is
 * already the durable "not finished" marker, and the `screening-retry`
 * cron re-drives anything still wearing it — so a half-completed screening
 * heals itself, exactly as the weather path does. An outbox here would be
 * the over-engineered version.
 *
 * The classifier is injected rather than imported. Not for testability as
 * such — for the fact that the eval and production must run the same
 * decision, and that a test must be able to make the upstream fail on
 * demand, which is the path least likely to be exercised in real life and
 * most important to get right.
 */
import { and, eq, exists, inArray, isNotNull, sql } from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { drizzle } from "drizzle-orm/d1";
import type {
  SQLiteColumn,
  SQLiteTable,
  SQLiteUpdateSetSource,
} from "drizzle-orm/sqlite-core";

import {
  entryPhotos,
  photoScreenings,
  wardrobeItems,
} from "../../../db/schema-core";
import { coreDb, primaryCoreDb } from "../../../env";
import {
  garmentOriginalKey,
  garmentVersionId,
} from "../../../lib/garment-photo-key";
import { newUlid, ulidSeconds } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";

import {
  decide,
  MODERATION_MODEL,
  ModerationShapeError,
  type CategoryScores,
  type ScreenDecision,
} from "./classifier/moderation";
import type { Receipt } from "../../ops/limits";
import { captureException } from "../../ops/sentry";
import { ceilingReading } from "../limits";
import { screeningNotice } from "../notices";
import { enqueueForReview, settleOpenReviews, stuckSources } from "../review";
import { moderationThresholds, photoThresholds } from "./thresholds";

function db() {
  return coreDb();
}

/**
Whether the classifier breaker is at its ceiling this hour (design 164).
*/
async function isClassifierOver(now: number): Promise<boolean> {
  const reading = await ceilingReading(primaryCoreDb(), "classifier", now);
  return reading.isOver;
}

/** Which table the photo hangs off. Entry photos and garment photos are
 * screened by the same path but live in different rows. */
export type PhotoScope = "entry" | "garment";

export interface PhotoToScreen {
  scope: PhotoScope;
  /**
  `entry_photos.id`, or `wardrobe_items.id` for a garment photo.
  */
  photoId: string;
  /**
   * A garment's `photo_key`, the version `bytes` are of. A garment keeps
   * its id when its runner replaces the photo, so the verdict is held to
   * this version: one that lands after a replace writes nothing.
   */
  photoKey?: string | undefined;
  bytes: Uint8Array;
  contentType: string;
}

/**
 * What a classifier must provide. Narrower than the OpenAI client on
 * purpose: this is the whole contract, so a fake in a test is a function
 * and not a mock framework.
 */
export type Classify = (
  receipt: PhotoReceipt,
  params: {
    bytes: Uint8Array;
    contentType: string;
  },
) => Promise<{ flagged: boolean; scores: CategoryScores }>;

/**
 * What one classifier call takes: a count of the runner's day's photo
 * uploads, or the reason the retry sweep needs none.
 */
export type PhotoReceipt = Receipt<"photo-runner">;

/**
 * `held_back`: a flag over the classifier breaker's ceiling (design 164),
 * left `pending` with nothing written, as an outage leaves it.
 */
export type ScreenOutcome =
  "pass" | "review" | "flagged" | "held_back" | "deferred";

function configuredHolds(): CategoryScores | undefined {
  return photoThresholds(moderationThresholds());
}

/**
Sentry's `captureException`, or a test's stand-in.
*/
export type Report = typeof captureException;

/**
 * What a screening's report says of its photo: the scope and the id, never
 * its key or its bytes (law 7).
 */
function reportContext(
  photo: Readonly<{ scope: PhotoScope; photoId: string }>,
) {
  return {
    surface: "photo-screening",
    scope: photo.scope,
    photoId: photo.photoId,
  };
}

/**
 * One photo's `attempt`, or `failed` when it throws (#1190): a storage
 * read or a database write that fails leaves the photo `pending`, which
 * is the marker the hourly sweep reads, and is reported with the photo's
 * scope and id (law 7: never its key or its bytes). Nothing is left half
 * written, since the verdict is one batch and a held-back flag one insert.
 * `failed` is the caller's word for it: an upload's `deferred`, or the
 * sweep's own, which says nothing about whether the file is there.
 */
export async function deferOnFailure<T, const F>(
  photo: Readonly<{ scope: PhotoScope; photoId: string }>,
  attempt: () => Promise<T>,
  report: Report,
  failed: F,
): Promise<T | F> {
  try {
    return await attempt();
  } catch (error: unknown) {
    report(error, reportContext(photo));
    return failed;
  }
}

/**
 * Screens one photo and records the verdict.
 *
 * Returns `deferred` when there is no classifier, or when it could not
 * answer — the row stays `pending`, the owner keeps seeing their photo,
 * and the cron will try again. **This never throws** (law 5): the callers
 * are the uploads, whose photo is already saved, and a runner's save must
 * not fail for a reason that has nothing to do with them. A failure that
 * is not the classifier's is reported (`deferOnFailure`).
 */
export async function screenPhoto(
  photo: PhotoToScreen,
  receipt: PhotoReceipt,
  classify: Classify | undefined,
  holdsOf: () => CategoryScores | undefined = configuredHolds,
  report: Report = captureException,
): Promise<ScreenOutcome> {
  return deferOnFailure(
    photo,
    () => screenAndRecord(photo, receipt, classify, holdsOf, report),
    report,
    "deferred",
  );
}

/**
`screenPhoto`'s work, which may throw on a database write.
*/
async function screenAndRecord(
  photo: PhotoToScreen,
  receipt: PhotoReceipt,
  classify: Classify | undefined,
  holdsOf: () => CategoryScores | undefined,
  report: Report,
): Promise<ScreenOutcome> {
  // **No classifier is a state, not a stand-in.** Both upload paths used
  // to pass a fake that rejected with a message nothing read — two copies
  // of one idea, and a mutant could empty the message without any test
  // noticing. An absent classifier answers the same way a broken one
  // does, and says so here once.
  if (!classify) return "deferred";
  // No thresholds is the same state (`../thresholds`): nothing to decide
  // against, so the photo waits, and the hourly sweep screens it once the
  // config is right. Asked before the classifier, so nothing is spent.
  const holds = holdsOf();
  if (holds === undefined) return "deferred";

  // The call is made OUTSIDE the try and only the await is inside, and the
  // narrowness is the point: a try around the call would also swallow the
  // guard above going wrong, which made that guard a branch no test could
  // distinguish — skipping it called `undefined(…)` in the same try and
  // produced the same `deferred`. A classifier that throws synchronously
  // rather than rejecting is a bug in this repo, not an upstream outage,
  // and surfaces as one: in Sentry, through `screenPhoto`'s report.
  const answer = classify(receipt, {
    bytes: photo.bytes,
    contentType: photo.contentType,
  });
  let result: { flagged: boolean; scores: CategoryScores };
  try {
    result = await answer;
  } catch (error: unknown) {
    // The photo stays `pending`, which is both the safe visibility and the
    // marker the retry sweep reads. An outage is swallowed: it passes on
    // its own, and the row already says the photo waits. An answer whose
    // shape changed does not pass, and every photo would wait a day for
    // the Desk with nothing naming why, so that refusal is reported, on
    // each photo it holds (law 6).
    if (error instanceof ModerationShapeError) {
      report(error, reportContext(photo));
    }
    return "deferred";
  }

  const decision = decide(result.scores, holds);
  const now = nowSeconds();

  // A flag hides a runner's photo, so it is the one answer the breaker
  // (design 164) bounds: past the ceiling the photo stays `pending` — its
  // owner sees it and nobody else does, exactly as in an outage — for the
  // hourly sweep to screen again. Only the screening is written, as
  // `held_back`, so a photo still waiting a day on goes to Review as the
  // classifier's, not as one it never answered for (D-157).
  if (decision === "flag" && (await isClassifierOver(now))) {
    await screeningInsert(photo, result.scores, "held_back", now);
    return "held_back";
  }

  // One batch: the verdict, the visibility it implies, and the row that
  // puts it in front of a person are one fact. A gap between them leaves a
  // photo screened-but-still-pending (harmless, the sweep redoes it),
  // visible-but-unrecorded (not harmless, because nothing would remember
  // why), or — the one this lane shipped and had to come back for —
  // hidden with nobody told.
  // A flag that hides a kit photo tells its author (D-162), read before
  // the batch that hides it.
  // The Review row and the notice are held to the photo still being
  // there, as the screening row is (design 278): a runner can delete the
  // photo while the classifier answers, and nobody is asked about, or
  // told of, a photo that has gone.
  const told = await holdNoticeFor(photo, decision);
  await db().batch([
    // batch-unguarded -- it writes nothing for a photo deleted while the
    // classifier answered, and each statement after it holds to the photo
    screeningInsert(photo, result.scores, decision, now),
    // batch-unguarded -- only over `pending`: a photo a report or a removal
    // request hid while the classifier answered stays as they left it (C6), and
    // one deleted since has no row; the screening, the Review row and the
    // notice beside it each hold to the photo for themselves (design 278)
    visibilityWrite(photo, decision),
    ...queueWritesFor(photo, decision),
    ...told,
  ]);

  return outcomeOf[decision];
}

/**
 * The author's notice a flag owes (D-162): only a flag hides, and only a
 * kit photo is seen by anyone but its owner. A garment photo is its
 * owner's alone, so holding it restricts nothing and tells nobody:
 * `screeningNotice` reads only a kit photo's row, so a garment's id finds
 * no author. It reads the author only while the photo is still `pending`,
 * the state this flag hides it from.
 */
function holdNoticeFor(
  photo: PhotoToScreen,
  decision: ScreenDecision,
): Promise<BatchItem<"sqlite">[]> | BatchItem<"sqlite">[] {
  return decision === "flag"
    ? screeningNotice(db(), photo.photoId, "hidden", photoStillThere(photo))
    : [];
}

/**
 * The verdict's row, written only while the photo it describes still
 * exists (design 157): an `INSERT … SELECT` from the photo's own row, so a
 * classifier answer that lands after its runner deleted the photo writes
 * nothing, and no screening outlives its photo. Every delete of a photo
 * takes its screenings in the same batch (`screeningDeletes`); in D1's
 * serialised batches the two cannot interleave.
 *
 * `scores` are the raw ones, kept so a threshold can be re-tuned against
 * real numbers after launch without re-classifying anything.
 */
function screeningInsert(
  photo: PhotoToScreen,
  scores: CategoryScores,
  decision: ScreenDecision | "held_back",
  now: number,
) {
  // Each field is named for the column it fills, read from the table.
  const into = photoScreenings;
  const row = {
    id: sql<string>`${newUlid()}`.as(into.id.name),
    photoScope: sql<PhotoScope>`${photo.scope}`.as(into.photoScope.name),
    photoId: sql<string>`${photo.photoId}`.as(into.photoId.name),
    model: sql<string>`${MODERATION_MODEL}`.as(into.model.name),
    scores: sql<string>`${JSON.stringify(scores)}`.as(into.scores.name),
    decision: sql<ScreenDecision | "held_back">`${decision}`.as(
      into.decision.name,
    ),
    createdAt: sql<number>`${now}`.as(into.createdAt.name),
  };
  const { table, where } = photoRow(photo.scope, photo.photoId, {
    photoKey: photo.photoKey,
  });
  return db()
    .insert(photoScreenings)
    .select(db().select(row).from(table).where(where));
}

/**
 * A photo's own row, as the table that holds it and the condition that
 * picks it out: an entry photo's row, or a garment that still has a photo
 * — with `photoKey`, still that version of it. With `whilePending`, only
 * while that row still waits on its screening.
 * The one place both conditions are written, for every statement held to
 * the photo still being there (designs 157, 278).
 */
function photoRow(
  scope: PhotoScope,
  photoId: string,
  {
    whilePending = false,
    photoKey,
  }: { whilePending?: boolean; photoKey?: string | undefined } = {},
): {
  table: typeof entryPhotos | typeof wardrobeItems;
  where: SQL | undefined;
} {
  if (scope === "entry") {
    return {
      table: entryPhotos,
      where: and(
        eq(entryPhotos.id, photoId),
        whilePending ? eq(entryPhotos.screenStatus, "pending") : undefined,
      ),
    };
  }
  return {
    table: wardrobeItems,
    where: and(
      eq(wardrobeItems.id, photoId),
      photoKey === undefined
        ? isNotNull(wardrobeItems.photoKey)
        : eq(wardrobeItems.photoKey, photoKey),
      whilePending ? eq(wardrobeItems.visibility, "pending") : undefined,
    ),
  };
}

/**
 * Whether the photo is still there when the statement runs (design 278),
 * and, with `whilePending`, still waiting on its screening: a condition
 * for a write in a batch decided before it, so a photo deleted meanwhile
 * gets no Review row and no notice.
 */
export function photoStillThere(
  photo: Readonly<{
    scope: PhotoScope;
    photoId: string;
    photoKey?: string | undefined;
  }>,
  options?: { whilePending?: boolean },
): SQL {
  const { table, where } = photoRow(photo.scope, photo.photoId, {
    ...options,
    photoKey: photo.photoKey,
  });
  return exists(
    db()
      .select({ one: sql`1` })
      .from(table)
      .where(where),
  );
}

/**
 * What goes when a garment's photo does — replaced, removed by its owner,
 * or the garment deleted (design 157): what the screener said of it, and
 * any review still open on it, settled as removed by its owner, as a kit
 * photo's is when its runner deletes it. Statements for the caller's
 * batch, ahead of the write that takes the photo.
 */
export function garmentPhotoForgotten(
  database: ReturnType<typeof drizzle>,
  ownerId: string,
  itemId: string,
) {
  return [
    screeningDeletes(database, "garment", [itemId]),
    settleOpenReviews(database, "garment", [itemId], ownerId),
  ] as const;
}

/**
 * What the screener said about these photos, deleted — a statement for
 * the batch that deletes the photos themselves (design 157), placed before
 * that delete when `photoIds` is a subquery over the photos. `photoIds` are
 * `entry_photos` ids, or garment ids for a garment's photo.
 */
export function screeningDeletes(
  database: ReturnType<typeof drizzle>,
  scope: PhotoScope,
  photoIds: SQLWrapper | readonly string[],
) {
  // batch-unguarded -- a photo that was never screened has no verdict to
  // delete, and the delete of the photo beside it does not read one
  return database
    .delete(photoScreenings)
    .where(
      and(
        eq(photoScreenings.photoScope, scope),
        inArray(photoScreenings.photoId, photoIds),
      ),
    );
}

/**
 * What the reviewer is asked to look at, which is not the same set as what
 * gets hidden.
 *
 * **`flag` and `review` both queue; only `flag` hides.** That was R-65:
 * `review_queue.source` has carried a `"classifier"` variant since this
 * table existed and nothing ever wrote one, so a photo the model hid was
 * hidden with no one told — the same write-only shape as the `screen_status`
 * bug this lane already fixed, one table over. Queueing both bands is what
 * makes the middle band worth having: a reviewer disagreeing with a
 * borderline score is the only calibration signal that comes from real
 * photos rather than from ones we picked for the eval.
 *
 * **Garment photos too** (design 157, reversing R-69's first shape). A
 * garment photo nobody but its owner sees still has to reach a person: a
 * flagged one otherwise stayed hidden for good with nobody deciding, and
 * suspected CSAM in a closet must be quarantinable like any other. It
 * queues by the garment's id, as a `garment` subject.
 */
function queueWritesFor(photo: PhotoToScreen, decision: ScreenDecision) {
  // A pass that lands after the photo went to the Desk as stuck (D-157)
  // settles that row: the reason it was opened has gone. Only that row —
  // one reports opened is a person's question, not the screener's. A
  // `review` or `flag` re-points it to `classifier` below instead.
  if (decision === "pass") {
    return [
      settleOpenReviews(
        db(),
        queueSubjectOf[photo.scope],
        stillScreened(photo),
        "screening",
        { as: "approved", onlyFrom: stuckSources },
      ),
    ];
  }
  return [
    enqueueForReview(
      db(),
      {
        subjectType: queueSubjectOf[photo.scope],
        subjectId: photo.photoId,
        source: "classifier",
      },
      { onlyIf: photoStillThere(photo) },
    ),
  ];
}

/**
 * The photo's id while it is still the photo screened: for a garment,
 * while it holds the version the bytes are of. What a pass settles, so a
 * late one leaves alone the stuck row of a photo it never saw.
 */
function stillScreened(photo: PhotoToScreen) {
  const { table, where } = photoRow(photo.scope, photo.photoId, {
    photoKey: photo.photoKey,
  });
  return db().select({ id: table.id }).from(table).where(where);
}

/**
Which queue subject a photo of each scope is.
*/
export const queueSubjectOf = {
  entry: "photo",
  garment: "garment",
} as const satisfies Record<PhotoScope, string>;

/**
Which outcome each decision reports to the caller.
*/
const outcomeOf: Record<ScreenDecision, ScreenOutcome> = {
  pass: "pass",
  review: "review",
  flag: "flagged",
};

/**
 * The visibility half of the verdict, for whichever table owns the photo.
 *
 * A flagged photo becomes `hidden_pending_review` rather than `flagged`:
 * the state that matters to every reader is "not public, a person will
 * look", and a separate `flagged` value would be a second name for it that
 * some query would eventually forget to check.
 */
function visibilityWrite(photo: PhotoToScreen, decision: ScreenDecision) {
  // `review` publishes. That is the band's whole point: the runner is not
  // charged for our uncertainty, and the reviewer looks at a photo that is
  // already live rather than at one being held for them.
  const status = decision === "flag" ? "hidden_pending_review" : "pass";
  return photo.scope === "entry"
    ? entryVisibilityWrite(photo.photoId, status)
    : garmentVisibilityWrite(photo, status);
}

/**
 * Only over `pending`, the state a verdict is owed for. A report or a
 * removal request can hide a photo while the classifier is still
 * answering, and a `pass` landing after it would put the photo back with
 * nobody having decided (C6: a removal is never undone by itself). Hidden
 * already, a `flag` has nothing left to hide.
 */
function entryVisibilityWrite(
  photoId: string,
  status: "hidden_pending_review" | "pass",
) {
  return updateWhilePending(
    entryPhotos,
    { screenStatus: status },
    [entryPhotos.id, entryPhotos.screenStatus],
    photoId,
  );
}

/**
Applies `values` to the row `photoId` names, but only while its status column
is still `pending`. The one place that guard is written, for both photo tables.
*/
function updateWhilePending<TTable extends SQLiteTable>(
  table: TTable,
  values: SQLiteUpdateSetSource<TTable>,
  [idColumn, statusColumn]: [SQLiteColumn, SQLiteColumn],
  photoId: string,
  andAlso?: SQL,
) {
  return db()
    .update(table)
    .set(values)
    .where(and(eq(idColumn, photoId), eq(statusColumn, "pending"), andAlso));
}

/**
 * Over `pending` only, as for an entry photo (design 157): a garment photo
 * held as a copy of a removed image (D-147) waits for a person, and a
 * verdict landing late must not clear it. And only while the garment
 * holds the version screened: a verdict on the photo a runner replaced
 * says nothing of the new one, which waits for its own.
 */
function garmentVisibilityWrite(
  photo: PhotoToScreen,
  status: "hidden_pending_review" | "pass",
) {
  return updateWhilePending(
    wardrobeItems,
    { visibility: status },
    [wardrobeItems.id, wardrobeItems.visibility],
    photo.photoId,
    photo.photoKey === undefined
      ? undefined
      : eq(wardrobeItems.photoKey, photo.photoKey),
  );
}

export interface PendingPhoto {
  scope: PhotoScope;
  photoId: string;
  /**
   * The R2 object holding the bytes to screen. Not always the row's
   * `photo_key`: an entry photo's key is its object, but a garment's is
   * the prefix of a version (`garmentOriginalKey`).
   */
  objectKey: string;
  /**
  A garment's `photo_key` as read: the version `objectKey` is of.
  */
  photoKey?: string;
  /**
   * When it was uploaded, in unix seconds, read from the ULID the upload
   * minted (D-157): an entry photo's id, a garment photo's version. No
   * column records it; the id already does.
   */
  uploadedAt: number | undefined;
}

/**
 * Entry photos still waiting on a verdict, in random order — what the
 * `screening-retry` sweep works through. Random (design 232, as the
 * time-zone fill reads), so photos that never get an answer cannot hold
 * every firing's read and leave the newer ones unscreened.
 *
 * Bounded, because a cron firing should do a bounded amount of work and
 * the next one is fifteen minutes away. A backlog drains over several
 * firings rather than one firing timing out and achieving nothing, which
 * is the failure mode an unbounded sweep has.
 */
export async function pendingEntryPhotos(limit = 50): Promise<PendingPhoto[]> {
  const rows = await db()
    .select({ id: entryPhotos.id, photoKey: entryPhotos.photoKey })
    .from(entryPhotos)
    .where(eq(entryPhotos.screenStatus, "pending"))
    .orderBy(sql`random()`)
    .limit(limit);
  return rows.map((row) => ({
    scope: "entry" as const,
    photoId: row.id,
    objectKey: row.photoKey,
    uploadedAt: ulidSeconds(row.id),
  }));
}

/**
 * Garment photos still waiting, in random order for the same reason.
 * Separate from the entry read rather than
 * unioned: they are different tables, and `wardrobe_items` rows without a
 * photo at all must not be swept.
 */
export async function pendingGarmentPhotos(
  limit = 50,
): Promise<PendingPhoto[]> {
  const rows = await db()
    .select({ id: wardrobeItems.id, photoKey: wardrobeItems.photoKey })
    .from(wardrobeItems)
    .where(
      and(
        eq(wardrobeItems.visibility, "pending"),
        // A garment with no photo has nothing to screen. In SQL rather
        // than filtered afterwards: a closet is mostly garments without
        // photos, so this is the difference between scanning the marked
        // ones and scanning all of them.
        isNotNull(wardrobeItems.photoKey),
      ),
    )
    .orderBy(sql`random()`)
    .limit(limit);
  // The WHERE already excludes a null photo_key; the mapping below
  // narrows the type rather than re-deciding it.
  return rows.flatMap((row) => pendingGarmentFrom(row));
}

/**
 * One garment row as the sweep's reading list sees it, or nothing.
 *
 * Exported and returning a list rather than written inline as a ternary,
 * because the empty half is unreachable through the query that calls it —
 * `isNotNull` lives in the WHERE, since a closet is mostly garments
 * without photos and scanning the marked ones instead of all of them is
 * the difference D1 bills for. A named function can be asked the question
 * directly; an unreachable branch inside a `.map` cannot be asked
 * anything.
 */
export function pendingGarmentFrom(row: {
  id: string;
  photoKey: string | null;
}): PendingPhoto[] {
  return row.photoKey === null
    ? []
    : [
        {
          scope: "garment",
          photoId: row.id,
          // The original the runner sent, as the upload screens it: the
          // row names a version, and a version is a prefix, not an object.
          objectKey: garmentOriginalKey(row.photoKey),
          photoKey: row.photoKey,
          // A replaced photo is a new version, so its day starts again.
          uploadedAt: ulidSeconds(garmentVersionId(row.photoKey)),
        },
      ];
}
