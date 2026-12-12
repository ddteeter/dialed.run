/**
 * The 3-year sweep (D-131, plan C7, design 150): takedown requests,
 * reports, the records of moderation decisions, the Desk's records of who
 * opened a review's reporters, the fingerprints a Remove kept (D-147) and
 * the blocks on `/takedown` (design 137) are kept for 3 years after the
 * decision, then deleted. Quarantined material keeps its own
 * clock (`retain_until`, `quarantine.ts`), which this never touches.
 *
 * Run by the daily firing (`dispatch/scheduled.ts`), beside the other sweeps.
 */
import {
  and,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  notExists,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import {
  copyrightHolds,
  heldTakeDowns,
  moderationActions,
  quarantinedContent,
  removedFingerprints,
  reports,
  reviewAudit,
  reviewQueue,
  takedownBlocks,
  takedownRequests,
} from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { nowSeconds } from "../../../lib/now";

import { reportsOnQueueRow } from "./reports";

type Db = ReturnType<typeof drizzle>;

/**
 * Three years, as 3 × 365 days and one more, so that no record goes before
 * three calendar years have passed, whichever of them holds a leap day.
 * D-131's reason is the DMCA's three-year limitations period: a day short
 * is a day the record might be wanted and gone.
 */
export const MODERATION_RECORD_KEPT_SECONDS = (3 * 365 + 1) * 24 * 60 * 60;

/**
 * "No row of `table` matches `where`", as a `NOT EXISTS`: each delete
 * below keeps a row that something else still names or still needs.
 */
function noRow(db: Db, table: SQLiteTable, where: SQL | undefined) {
  return notExists(
    db
      .select({ one: sql`1` })
      .from(table)
      .where(where),
  );
}

/**
 * "The subject's review is open, or was decided at or after `cutoff`": the
 * review row that still makes a report on the subject worth keeping. An
 * open row (pending or reviewing) has no `resolved_at`; every decision
 * writes one, and re-opening clears it (`enqueueForReview`).
 */
function reviewStillCounts(cutoff: number) {
  const open = isNull(reviewQueue.resolvedAt);
  return or(open, gte(reviewQueue.resolvedAt, cutoff));
}

/**
 * A report's clock is the later of its filing and its subject's decision.
 * One that never reached a person runs from its filing.
 */
function expiredReports(db: Db, cutoff: number) {
  const keptByReview = and(reportsOnQueueRow(), reviewStillCounts(cutoff));
  const filedBefore = lt(reports.createdAt, cutoff);
  return and(filedBefore, noRow(db, reviewQueue, keptByReview));
}

/**
 * A review row is the only record of an Approve. It stays while any report
 * is left on its subject: without it, three reports and no row is what
 * `reconcileUnhiddenReports` hides and queues again.
 */
function expiredReviews(db: Db, cutoff: number) {
  const decidedBefore = lt(reviewQueue.resolvedAt, cutoff);
  return and(decidedBefore, noRow(db, reports, reportsOnQueueRow()));
}

/**
 * Only a settled hold. A `hidden` one is live: inside its 30 days, waiting
 * on a counter-notice's restore, or held for a court case (D-146), and it
 * has no `settled_at` until the Desk ends the case. A `purging` one carries
 * the purge's lease in `settled_at`, not a decision. Neither is ever swept,
 * however old.
 */
function expiredHolds(cutoff: number) {
  const settled = inArray(copyrightHolds.status, ["restored", "purged"]);
  return and(settled, lt(copyrightHolds.settledAt, cutoff));
}

/**
 * What keeps an audit row: each column of another record that names one.
 * The hold reads its notice and actor, and the quarantine its preserved
 * object, so the row goes with its hold, or after the quarantine's purge.
 * A take-down of held material keeps it too while its record waits for
 * the hold to end, since the delete it is owed reads its actor.
 *
 * Exported so a test can hold the schema to it: a column that names an
 * audit row is here, or says why the row may go first
 * (`test/account/purge-coverage.test.ts`). Built on call.
 */
export function actionKeepers() {
  return [
    copyrightHolds.moderationActionId,
    quarantinedContent.moderationActionId,
    heldTakeDowns.actionId,
  ] as const;
}

/**
An audit row past the cutoff that none of its keepers names.
*/
function expiredActions(db: Db, cutoff: number) {
  return and(
    lt(moderationActions.createdAt, cutoff),
    ...actionKeepers().map((keeper) =>
      noRow(db, keeper.table, eq(keeper, moderationActions.id)),
    ),
  );
}

/**
 * Every row of `table` whose `clock` is before `cutoff`: a record with no
 * other row keeping it.
 */
function deletedBefore(
  db: Db,
  table: SQLiteTable,
  clock: SQLiteColumn,
  cutoff: number,
) {
  // batch-unguarded -- a sweep by one clock: a table with no row past
  // its cutoff has nothing to delete, and no delete beside it waits on
  // this one having found any
  return db.delete(table).where(lt(clock, cutoff));
}

/**
 * The eight deletes, in the order they must run, for one batch. Exported
 * so each plan can be asked of SQLite (D1 bills rows scanned).
 *
 * Order matters twice: the review rows go only once their subject has no
 * report left, so the reports go first; and an audit row goes only once no
 * hold names it, so the holds go first. In one batch, each statement sees
 * what the ones before it deleted. The last two read nothing the others
 * write.
 */
export function moderationRecordDeletes(db: Db, cutoff: number) {
  return [
    // A request's decision is its `resolved_at`, written only by Remove or
    // Decline; a pending one has none and is never swept.
    deletedBefore(db, takedownRequests, takedownRequests.resolvedAt, cutoff),
    // batch-unguarded -- a sweep: with no report past its clock there is
    // nothing to delete; the deletes after it read what is left for themselves,
    // so a report that stays keeps its review row
    db.delete(reports).where(expiredReports(db, cutoff)),
    // batch-unguarded -- a sweep: a review row goes only once its subject has
    // no report left, which it asks for itself after the delete before it; with
    // none decided that long ago there is nothing to delete
    db.delete(reviewQueue).where(expiredReviews(db, cutoff)),
    // batch-unguarded -- a sweep: with no hold settled past the cutoff there is
    // nothing to delete, and a hold that stays keeps its audit row, which the
    // delete below asks for itself
    db.delete(copyrightHolds).where(expiredHolds(cutoff)),
    // A removed image's kept fingerprint (D-147, design 152), on its
    // Remove's clock: kept and swept with the audit row that names it.
    deletedBefore(
      db,
      removedFingerprints,
      removedFingerprints.createdAt,
      cutoff,
    ),
    // batch-unguarded -- a sweep: an audit row goes only once no hold,
    // quarantine record or held take-down names it, which it asks for itself;
    // with none that old there is nothing to delete
    db.delete(moderationActions).where(expiredActions(db, cutoff)),
    // The Desk's record of an operator opening a review's reporters, on
    // its own clock: it is the record whether or not its review is kept.
    deletedBefore(db, reviewAudit, reviewAudit.createdAt, cutoff),
    // A block on `/takedown` lapses 3 years after it was made. A block of
    // a key already blocked writes nothing, so its first day is its clock.
    // The table is written by hand on the Desk, one row a block, so this
    // one reads it whole rather than through an index.
    deletedBefore(db, takedownBlocks, takedownBlocks.createdAt, cutoff),
  ] as const;
}

/**
 * Delete what D-131's 3 years have run out on. One batch, because two of
 * its statements read what earlier ones left. Re-runnable (law 1): it
 * deletes past a fixed line, so a second pass finds nothing. A row exactly
 * on the line is kept: three years is not more than three years.
 */
export async function sweepModerationRecords(
  db: Db = coreDb(),
  now = nowSeconds(),
): Promise<void> {
  await db.batch(
    moderationRecordDeletes(db, now - MODERATION_RECORD_KEPT_SECONDS),
  );
}
