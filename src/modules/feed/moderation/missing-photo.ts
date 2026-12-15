/**
 * The Desk's **Clear photo** (D-157, design 167; owner, 2026-10-31): a
 * photo still pending a day after upload whose file is not in storage
 * comes off its kit or garment, and its owner is asked to add it again.
 *
 * **Not a moderation verdict.** Nothing was wrong with the photo; there
 * is no photo. So it cites no rule and writes no `moderation_actions` row
 * — that table is what a runner's run reads back as "removed by a
 * moderator" (R-140) — and the queue row, settled by the reviewer, is the
 * record of who cleared it.
 *
 * **D1 first, the bytes owed (law 8c).** One batch takes the photo off,
 * settles its review, deletes its screenings and raises the owner's bell
 * row, with an outbox debt owing storage a reconcile in the same batch.
 * The fast path then settles the debt, and a storage failure there is
 * reported, not thrown (law 5): the clear has happened, and the drainer
 * finishes it. There is usually nothing in storage to delete; the
 * reconcile is owed anyway, because a part of the upload may have landed.
 */
import type { PrimaryCoreDb } from "../../../env";
import { and, eq, type SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { entryPhotos, wardrobeItems } from "../../../db/schema-core";
import { garmentVersionId } from "../../../lib/garment-photo-key";
import { ulidSeconds } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { guarded } from "../../../lib/sql/batch-guard";
import { notificationRaise } from "../../notifications";
import { clearedPhoto } from "../../closet";
import { oweOutbox } from "../../ops/outbox";
import { captureException } from "../../ops/sentry";
import type { ReviewActionValues } from "../../safety";
import {
  openRow as openReviewRow,
  type ResolveOutcome,
  reviewResolution,
  type ReviewSubjectType,
} from "../../safety/review";
import { garmentPhotoForgotten, isStuck } from "../../safety/screening";

import {
  commit,
  entryPhotoWhere,
  mediaDebts,
  photoDeletion,
  type Report,
} from "../entries";

type Db = ReturnType<typeof drizzle<Record<string, never>>>;

/**
 * What the owner is told, by what the photo was on, in round 45 #100's
 * words: in the bell only, with no email. It names no rule and no
 * moderator, because neither had a part in it: the file never arrived.
 */
export const MISSING_PHOTO_NOTICE = {
  photo:
    "We couldn't find the file for a photo on your run, so we took it off. Add it again if you'd like it there.",
  garment:
    "We couldn't find the file for the photo of one of your garments, so we took it off. Add it again from your Closet if you'd like it there.",
} as const;

type ClearedSubject = keyof typeof MISSING_PHOTO_NOTICE;

interface Clearing {
  db: PrimaryCoreDb;
  reviewerId: string;
  subjectId: string;
  /**
   * The row settled by this reviewer, first in the batch, while it is
   * still open as the page showed it; a miss rolls the batch back.
   */
  claim: ReturnType<typeof guarded>;
  report: Report;
  now: number;
}

/**
The label of the claim on the row, so a miss answers as settled.
*/
const ROW_SETTLED = "missing-photo-row";

/**
 * Clears the photo a `missing_file` row is about. `resolved` when it came
 * off now; `not_found` when the row is about something else or the photo
 * is no longer the stuck one (screened since, or a garment's photo
 * replaced within the day), and safety's answer for a row already settled
 * or gone.
 *
 * Held to the row the page showed (`shown`): a row settled and opened
 * again since is about another photo, and is answered as settled.
 */
export async function clearMissingPhoto(
  db: PrimaryCoreDb,
  reviewerId: string,
  queueId: string,
  shown: ReviewActionValues["shown"],
  report: Report = captureException,
  now: number = nowSeconds(),
): Promise<ResolveOutcome> {
  const row = await openReviewRow(queueId, shown);
  if (typeof row === "string") return row;
  const clear = clearers[row.subjectType];
  if (clear === undefined || row.source !== "missing_file") return "not_found";
  const claim = reviewResolution(
    db,
    queueId,
    reviewerId,
    "removed",
    row.unchanged,
    now,
  );
  return clear({
    db,
    reviewerId,
    subjectId: row.subjectId,
    claim: guarded(db, claim, ROW_SETTLED),
    report,
    now,
  });
}

/**
 * The answer to a clear: `resolved` when its batch landed; settled when
 * the row was decided or opened again before it ran; otherwise the photo
 * is not the stuck one the row is about.
 */
function outcomeOf(landed: Landed): ResolveOutcome {
  if (landed.ok) return "resolved";
  return landed.missed === ROW_SETTLED ? "already_resolved" : "not_found";
}

/**
What a clearer's batch did: landed, or which guard stopped it.
*/
type Landed =
  { readonly ok: true } | { readonly ok: false; readonly missed?: string };

/**
 * The owner's bell row, raised rather than inserted: a garment can lose a
 * second photo the same way, and is told again.
 */
function reuploadNotice(
  db: Db,
  userId: string,
  subject: ClearedSubject,
  subjectId: string,
) {
  return notificationRaise(db, {
    userId,
    kind: "photo_missing",
    subjectId,
    body: MISSING_PHOTO_NOTICE[subject],
  });
}

/**
 * A kit's photo: its row and the entry it is on, while it is still
 * pending — a photo screened since is no longer the one the row is about,
 * whether the screening lands before the read or before the batch.
 */
async function clearEntryPhoto({
  db,
  reviewerId,
  subjectId,
  claim,
  report,
}: Clearing): Promise<ResolveOutcome> {
  const stillPending: SQL = eq(entryPhotos.screenStatus, "pending");
  const photo = await entryPhotoWhere(
    db,
    and(eq(entryPhotos.id, subjectId), stillPending),
  );
  if (photo === undefined) return "not_found";
  const landed = await commit(
    db,
    [
      ...claim,
      ...photoDeletion(db, subjectId, reviewerId, {
        where: stillPending,
        label: "missing-photo-pending",
      }),
      reuploadNotice(db, photo.ownerId, "photo", subjectId),
    ],
    mediaDebts(photo.ownerId, [photo.entryId]),
    report,
  );
  return outcomeOf(landed);
}

/**
 * A garment's photo, while it is pending and its version is a day old: a
 * version uploaded within the day is the owner adding it again, which the
 * row is not about and this must not take off.
 */
async function clearGarmentPhoto({
  db,
  reviewerId,
  subjectId,
  claim,
  report,
  now,
}: Clearing): Promise<ResolveOutcome> {
  const [item] = await db
    .select({ userId: wardrobeItems.userId, photoKey: wardrobeItems.photoKey })
    .from(wardrobeItems)
    .where(
      and(
        eq(wardrobeItems.id, subjectId),
        eq(wardrobeItems.visibility, "pending"),
      ),
    )
    .limit(1);
  if (item?.photoKey == undefined) return "not_found";
  const { userId, photoKey } = item;
  if (!isStuck(ulidSeconds(garmentVersionId(photoKey)), now)) {
    return "not_found";
  }
  const landed = await commit(
    db,
    [
      ...claim,
      // Held to the photo still being the version read: on a miss nothing
      // here is written, and the answer is that it is not the stuck one.
      ...guarded(
        db,
        clearedPhoto(db, { itemId: subjectId, photoKey }),
        "stuck-photo-version",
      ),
      ...garmentPhotoForgotten(db, reviewerId, subjectId),
      reuploadNotice(db, userId, "garment", subjectId),
    ],
    [
      oweOutbox({
        kind: "photo_delete",
        payload: { userId, itemId: subjectId },
      }),
    ],
    report,
  );
  return outcomeOf(landed);
}

/**
 * Which subjects have a photo to clear, by the queue's subject type: a
 * kit's photo and a garment's. Anything else has none.
 */
const clearers: Partial<
  Record<ReviewSubjectType, (clearing: Clearing) => Promise<ResolveOutcome>>
> = {
  photo: clearEntryPhoto,
  garment: clearGarmentPhoto,
};
