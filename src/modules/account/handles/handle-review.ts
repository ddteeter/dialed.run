/**
 * The Desk's answer to a handle the re-ask flagged (owner, D-97): the
 * review row offers **Rename** — the moderator's force-rename, with its
 * reasons list and the runner's O0 "USERNAME CHANGED BY A MODERATOR" — or
 * **Keep**, which says the handle is fine and clears the flag. A flagged
 * handle is never offered Remove: removing a person is a ban, and a name
 * is not a reason to close an account.
 *
 * Here, in `account`, because both halves are account's writes (the
 * handle and its verdict) settled beside safety's queue row: account may
 * import safety's barrel, and safety may not import account's.
 */
import { and, eq, inArray, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { reviewQueue, userProfiles } from "../../../db/schema-core";
import type { PrimaryCoreDb } from "../../../env";
import { nowSeconds } from "../../../lib/now";
import { type HandleReviewValues } from "../../safety";
import { reporterNotices } from "../../safety/notices";
import {
  openRow as openReviewRow,
  reviewResolution,
  settledHere,
} from "../../safety/review";
import { placeholderHandle, renameRecord } from "../../safety/runners";
import { forceRename } from "./username";

/**
 * The row a decision here is on: its id, the runner it is about, and the
 * row as the page showed it.
 */
type HandleRow = Readonly<{
  queueId: string;
  userId: string;
  /**
  The row still as the page showed it, which the settle holds to.
  */
  unchanged: SQL;
  /**
  When the server read the page that showed it.
  */
  readAt: number;
}>;

/**
 * Keep: the verdict becomes `clear`, over the flag it answers only — a
 * runner who renamed since holds a new verdict that is not this one's to
 * change — and the row is approved, in one batch, held to the row as
 * shown. Anyone who reported the runner is told it stayed up, as an
 * Approve tells them.
 */
async function keep(db: PrimaryCoreDb, row: HandleRow, reviewerId: string) {
  const { queueId, userId } = row;
  const settled = { reviewerId, status: "approved", at: nowSeconds() } as const;
  const here = settledHere(queueId, settled);
  const told: BatchItem<"sqlite">[] = await reporterNotices(
    db,
    "profile",
    userId,
    "kept",
    here,
    queueId,
  );
  // The settle first, and the verdict only if it landed (SA-L11): a Keep
  // racing another decision on the row clears nothing once it lost.
  // batch-unguarded -- the verdict is cleared only where the settle before it
  // landed (`here`), and a handle no longer flagged has nothing to clear
  const cleared = db
    .update(userProfiles)
    .set({ usernameScreen: "clear", usernameScreenedAt: settled.at })
    .where(
      and(
        eq(userProfiles.userId, userId),
        eq(userProfiles.usernameScreen, "flagged"),
        here,
      ),
    );
  const [settle] = await db.batch([
    // The report count restarts from the moment the page was read.
    // batch-unguarded -- a row another decision settled first is not settled
    // again (SA-L11): the verdict and the notices after it are each held to
    // this settle having landed (`here`), and the answer reads
    // `already_resolved`
    reviewResolution(
      db,
      queueId,
      reviewerId,
      settled.status,
      row.unchanged,
      settled.at,
      row.readAt,
    ).returning({ id: reviewQueue.id }),
    cleared,
    ...told,
  ]);
  return {
    outcome: settle.length === 0 ? "already_resolved" : "resolved",
  } as const;
}

/**
 * Rename: the moderator's force-rename of the handle the row showed, its
 * audit row and the queue row settled as removed, held to the row as
 * shown, in `forceRename`'s one batch.
 *
 * Every write in that batch — the handle's lock, the record, the
 * placeholder — holds to the row too (`while`): open as shown, or settled
 * by this Rename earlier in the batch. A Keep or another decision that
 * settled the row first leaves the handle as it is, and the answer is
 * `already_resolved`.
 */
async function rename(
  db: PrimaryCoreDb,
  row: HandleRow,
  input: Readonly<{
    reviewerId: string;
    decision: Extract<HandleReviewValues, { action: "rename" }>;
  }>,
) {
  const { nameReason } = input.decision;
  const settled = {
    reviewerId: input.reviewerId,
    status: "removed",
    at: nowSeconds(),
  } as const;
  const renamed = await forceRename(db, {
    userId: row.userId,
    shown: input.decision.handle,
    typed: placeholderHandle(),
    reason: nameReason,
    recordedAs: renameRecord(db, {
      userId: row.userId,
      actorId: input.reviewerId,
      reason: nameReason,
    }),
    also: (onlyIf) => [
      // batch-unguarded -- settles the row only where the rename in the same
      // batch landed (`onlyIf`) and the row is as it was read: a rename that
      // lost its race settles nothing (R-121), and nothing in the batch reads
      // this settle
      reviewResolution(
        db,
        row.queueId,
        input.reviewerId,
        "removed",
        and(onlyIf, row.unchanged),
        settled.at,
      ),
    ],
    while: sql`(${openAsShown(row)} OR ${settledHere(row.queueId, settled)})`,
  });
  if (renamed.kind !== "moved")
    return { outcome: RENAMED[renamed.kind] } as const;
  // Still the handle shown: the row stopped it, as a decision settled it
  // first. Another handle: a rename that lost the race names the handle it
  // lost to (round 38 #60).
  return renamed.username === input.decision.handle
    ? ({ outcome: "already_resolved" } as const)
    : ({ outcome: "moved", username: renamed.username } as const);
}

/**
The review row still open, and as the page showed it.
*/
function openAsShown(row: HandleRow): SQL {
  return sql`EXISTS (SELECT 1 FROM ${reviewQueue} WHERE ${and(
    eq(reviewQueue.id, row.queueId),
    inArray(reviewQueue.status, ["pending", "reviewing"]),
    row.unchanged,
  )})`;
}

const RENAMED = {
  renamed: "resolved",
  taken: "taken",
  not_found: "not_found",
} as const;

/**
 * Keep or Rename on a review row. Only a row still open, about a runner,
 * is acted on. A row already settled, or gone, is answered as the queue
 * answers it (`already_resolved`, `not_found`), writing nothing; a row
 * about anything but a runner has no handle to keep or rename.
 *
 * The answer's type is inferred, not named here: safety's `HandleReview`
 * is the one statement of it, and the Review page's `reviewHandle` prop,
 * which the route hands this function's server function, holds the two
 * together.
 */
export async function reviewFlaggedHandle(
  db: PrimaryCoreDb,
  reviewerId: string,
  decision: HandleReviewValues,
) {
  const { queueId, shown } = decision;
  const subject = await openReviewRow(queueId, shown);
  if (typeof subject === "string") return { outcome: subject } as const;
  if (subject.subjectType !== "profile") {
    return { outcome: "not_found" } as const;
  }
  const row = {
    queueId,
    userId: subject.subjectId,
    unchanged: subject.unchanged,
    readAt: shown.readAt,
  };
  return decision.action === "keep"
    ? keep(db, row, reviewerId)
    : rename(db, row, { reviewerId, decision });
}
