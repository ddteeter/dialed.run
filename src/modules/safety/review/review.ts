/**
 * The review queue: one row per thing awaiting a person, and the guards
 * that keep two open tabs from both resolving it (SA-L11).
 *
 * The packet asks for "zero standing moderation workload", which is a claim
 * about volume, not about rigour — everything that lands here waits for a
 * human, and the daily digest reports how deep it is so an empty queue is a
 * fact rather than an assumption.
 */
import {
  and,
  asc,
  count,
  eq,
  inArray,
  isNotNull,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";
import type { SQLiteUpdateSetSource } from "drizzle-orm/sqlite-core/query-builders/update";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { drizzle } from "drizzle-orm/d1";

import {
  entryPhotos,
  outfitEntries,
  products,
  reports,
  reviewQueue,
  takedownRequests,
  userProfiles,
  wardrobeItems,
} from "../../../db/schema-core";
import { coreDb, primaryCoreDb } from "../../../env";
import {
  columnWhere,
  firstRowWhere,
  hasRowWhere,
} from "../../../lib/sql/keyed-read";
import { garmentCategoryLabels } from "../../../lib/contracts";
import { garmentSizeSuffix } from "../../../lib/garment-photo-key";
import type { GarmentCategory } from "../../../lib/contracts/garment-fields";
import { garmentLabel } from "../../../lib/garment-label";
import { inJsonList } from "../../../lib/sql/json-list";
import { qualified } from "../../../lib/sql/qualified";
import { rowWhere } from "../../../lib/sql/row-where";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";

import {
  REMOVAL_DUE_SECONDS,
  reasonsOnTheClock,
  removalDueLabel,
  reportReasonSchema,
} from "../rules";
import type { ReportReason, ReportSubjectType } from "../rules";
import { keptNotice, reporterNotices, screeningNotice } from "../notices";
import { otherPhotosOf, type OtherPhotos } from "./other-photos";
import { photoMatchesOf, type PhotoMatches } from "./photo-matches";
import { removedMatchesOf, type RemovedImage } from "./removed-fingerprints";
import { heldPhotoStatus, publicPhotoStatus } from "../rules";
import { inThisOpening, reportHidingAtOnce } from "./at-once";
import { requestHolds } from "./request-holds";

function db() {
  return coreDb();
}

/**
Why a row is in the queue, read from the column so a new source is one edit.
*/
export type ReviewSource = (typeof reviewQueue.$inferSelect)["source"];

/**
 * What a queue row can be about, read from the column: everything a runner
 * can report, and a garment's photo, which nobody but its owner sees and
 * so only a check puts here (design 157).
 */
export type ReviewSubjectType =
  (typeof reviewQueue.$inferSelect)["subjectType"];

/**
What a queue row is about and why, read from the table's own columns.
*/
export type EnqueueInput = Pick<
  typeof reviewQueue.$inferInsert,
  "subjectType" | "subjectId" | "source" | "hid"
>;

/**
 * Builds the queue write **without executing it**, so a caller can put it
 * in the same `db.batch()` as the hide it accompanies.
 *
 * Returning an un-awaited builder is the footgun CLAUDE.md spells out: a
 * drizzle builder is thenable, and one that is neither awaited nor passed
 * to `batch()` silently does nothing. Every caller here hands it to a
 * batch; the return type is what stops someone calling this and walking
 * away.
 */
export function enqueueForReview<TSchema extends Record<string, unknown>>(
  database: DrizzleD1Database<TSchema>,
  input: EnqueueInput,
  {
    reopenOnlyIf = sql`1`,
    onlyIf = sql`1`,
    at = nowSeconds(),
  }: {
    /**
     * When an existing row may be re-opened; every time, unless given. A
     * stuck photo's escalation (D-157) re-opens only a row settled more
     * than a day ago, so the hourly sweep never undoes a decision just made.
     */
    reopenOnlyIf?: SQL;
    /**
     * Whether the write happens at all, read when the statement runs
     * (design 278): neither a new row nor a re-opening unless it holds. A
     * screening's verdict passes "the photo is still there", so an answer
     * that lands after its runner deleted the photo asks nobody about it.
     */
    onlyIf?: SQL;
    /**
     * The opening's time: now, unless given. A report's opening passes
     * the report's own (#1466), so the removal clock (`inThisOpening`)
     * counts the report that reopened the row even when an Approve
     * landed between its filing and this write.
     */
    at?: number | undefined;
  } = {},
) {
  const now = at;
  const stillOpen = sql`${reviewQueue.status} in ('pending', 'reviewing')`;
  const stillCountedHide = sql`(${stillOpen} and ${reviewQueue.hid} = 1)`;
  // An opening the reports breaker counts as a hide keeps the row's hour
  // only when the row was already such a hide; any other keeps it while
  // the row is open.
  const keepsOpening = input.hid === 1 ? stillCountedHide : stillOpen;
  return (
    // batch-unguarded -- it writes nothing only when the caller's `onlyIf`
    // or `reopenOnlyIf` says no review is owed, and then none is
    database
      .insert(reviewQueue)
      .select(
        rowWhere(
          reviewQueue,
          {
            id: newUlid(),
            subjectType: input.subjectType,
            subjectId: input.subjectId,
            source: input.source,
            status: "pending",
            createdAt: now,
            openedAt: now,
            hid: input.hid,
          },
          onlyIf,
        ),
      )
      // UNIQUE(subject_type, subject_id): a subject already queued stays one
      // decision. Re-opening a resolved row is deliberate — a subject
      // approved last week and reported again today needs looking at again,
      // and the reviewer should see it as pending rather than as settled.
      .onConflictDoUpdate({
        target: [reviewQueue.subjectType, reviewQueue.subjectId],
        set: {
          status: "pending",
          source: input.source,
          // Reopened now, though created when it first was: the hold
          // breakers count this as a hold (design 164). A row still open
          // keeps its opening, so a later report refuses no decision
          // pending on it by moving it (an Approve is held to the reports
          // that hide at once by the page's read instead, in `decide`),
          // nor moves a counted hide into a later hour, unless this
          // opening is the hide the reports breaker counts and the row was
          // not yet one: that hide is counted in this hour.
          openedAt: sql`(case when ${keepsOpening} then ${reviewQueue.openedAt} else ${now} end)`,
          // This opening's own: whether it hid, or null when the caller
          // does not say (only a report's opening does) — except that a
          // row still open on a hide the reports breaker counted keeps it
          // (`hid` 1), so a later report can bring a row into its count
          // and never take one out.
          hid: sql`(case when ${stillCountedHide} then 1 else ${orSqlNull(input.hid)} end)`,
          // Cleared, not left alone: this row is being re-opened, and a
          // stale reviewer stamped on a pending decision would read as
          // "someone already looked at this". An `undefined` here would
          // silently keep the old values (see lib/sql/sql-null).
          resolvedBy: orSqlNull(undefined),
          resolvedAt: orSqlNull(undefined),
          claimedAt: orSqlNull(undefined),
        },
        setWhere: reopenOnlyIf,
      })
  );
}

/**
 * Closes any open decision about subjects that are about to stop existing
 * — a runner deleting what they posted (task 128 · SAF-3) — as `removed`,
 * stamped with who removed them. Built, not run, so it rides in the same
 * batch as the delete.
 *
 * **Settled rather than deleted, because the row is the marker.**
 * `reconcileUnhiddenReports` re-queues any subject over the report
 * threshold that has no queue row at all; deleting the row would have the
 * next sweep queue a decision about nothing. A settled row says what
 * happened, and a reviewer's open tab finds it already resolved.
 *
 * `subjectIds` is a list or a subquery (`inArray` takes either), so a
 * caller deleting "every entry of this runner's" never has to read the
 * ids into memory first.
 */
export function settleOpenReviews(
  database: ReturnType<typeof drizzle>,
  subjectType: ReviewSubjectType,
  subjectIds: SQLWrapper | readonly string[],
  settledBy: string,
  /**
   * Settled as something other than `removed`, and only rows some sources
   * opened: a stuck photo's row (D-157) is `approved` by the screening
   * that finally passed it, and a row reports opened is left for a person.
   */
  settled?: {
    as: "approved";
    onlyFrom: readonly ReviewSource[];
  },
) {
  // batch-unguarded -- a subject with no open review settles nothing: this
  // closes whatever is open about rows its batch is deleting, or that a
  // screening just passed, and no statement beside it reads the review
  return database
    .update(reviewQueue)
    .set({
      status: settled?.as ?? "removed",
      resolvedBy: settledBy,
      resolvedAt: nowSeconds(),
      claimedAt: orSqlNull(undefined),
    })
    .where(
      and(
        eq(reviewQueue.subjectType, subjectType),
        inArray(reviewQueue.subjectId, subjectIds),
        inArray(reviewQueue.status, ["pending", "reviewing"]),
        settled === undefined
          ? undefined
          : inArray(reviewQueue.source, settled.onlyFrom),
      ),
    );
}

/**
 * What the reviewer is actually looking at.
 *
 * **A ULID is not a subject.** The queue carried a type and an id, so
 * "Approve" was being pressed on an identifier — and for the one subject
 * that matters most, a reported photo, there was nothing on screen at all.
 * A `label` where words are the content and `photoKeys` where pixels are.
 */
export interface QueueSubject {
  label?: string | undefined;
  photoKeys: readonly string[];
  /**
   * A runner whose handle the re-ask flagged and nobody has answered
   * (`username_screen = 'flagged'`): the row offers Rename and Keep, not
   * Remove (D-97).
   */
  handleFlagged?: boolean | undefined;
  /**
   * The handle of the runner who posted a reported entry or photo — what
   * round 29 #3's quiet line under the CSAM second press names ("@n8's
   * account stays open"). Absent for a product or a profile, and for an
   * author with no handle yet.
   */
  owner?: string | undefined;
  /**
   * A garment photo's row names the garment (round 42 #88): its closet
   * name, category and state in the closet's own words, "Nike Pegasus 41
   * · Shoes · In use". Absent on every other row.
   */
  garmentLine?: string | undefined;
  /**
   * The kit a reported kit's or kit photo's row is about, which the row
   * opens on the Desk (`/desk/kit/$entryId`), where its garments' names
   * are. Absent on every other row, and on a photo whose kit is gone.
   */
  kitId?: string | undefined;
}

/**
 * A garment as round 42 #88's line names it: the closet's name for it,
 * its category's word, and whether it is in use or retired — the
 * rotation's words.
 */
export function garmentLineOf(garment: {
  name: string;
  brand: string | null;
  isGeneric: boolean;
  category: GarmentCategory;
  isRetired: boolean;
}): string {
  return [
    garmentLabel(garment),
    garmentCategoryLabels[garment.category],
    garment.isRetired ? "Retired" : "In use",
  ].join(" · ");
}

export interface QueueRow {
  id: string;
  subjectType: ReviewSubjectType;
  subjectId: string;
  source: ReviewSource;
  createdAt: number;
  /**
   * When the row last went in front of a person. A decision sends it back
   * with its source, and is held to both, so a row re-opened since the
   * page was read is left for the page that shows why.
   */
  openedAt: number | null;
  /**
   * When the server read this page, which a decision sends back with the
   * row (`ShownRow`).
   */
  readAt: number;
  /**
   * How many distinct people reported this subject, and what they said was
   * wrong with it.
   *
   * **Both are the review screen's whole content.** Without them a row is
   * a subject type and a ULID, and a reviewer pressing Approve is
   * approving an identifier. Zero and empty are the honest answer for a
   * classifier-sourced row, which nobody reported.
   */
  reporterCount: number;
  reasons: readonly ReportReason[];
  /**
   * When the TAKE IT DOWN Act's 48 hours run out (design 136): from the
   * first report of a reason that hides at once. Absent for any other row.
   */
  dueAt?: number | undefined;
  /**
   * `dueAt` as the row says it ("Due in 31h", "Overdue"), worked out when
   * the page is read rather than as it renders, so the server's render and
   * the browser's agree.
   */
  due?: string | undefined;
  /**
   * The same runner's other photos (D-117, R-145 c), on a row an
   * intimate-image report started — the reasonable effort on copies.
   * Absent on every other row.
   */
  otherPhotos?: OtherPhotos | undefined;
  /**
   * Photos from any runner, private included, that match the subject's by
   * fingerprint (D-142, design 146), on the same rows as `otherPhotos`.
   */
  photoMatches?: PhotoMatches | undefined;
  /**
   * On a row a fingerprint match started (D-147, design 152): the removed
   * images the photo is near, nearest first — which, whose, when each was
   * removed and how many bits apart (round 41 #84, round 42). Absent on
   * every other row, and on one whose photo is gone.
   */
  removedMatches?: readonly RemovedImage[] | undefined;
  /**
   * The copies search failed when the page was read, on a row that would
   * have shown its copies: the row says they could not be checked.
   */
  copiesUnchecked?: true;
  subject: QueueSubject;
}

/**
 * A Review row no person has decided: still waiting, or claimed. What the
 * removal reminder and the Removal due alert read, when they owe and again
 * when they send (#1419, #1836). Built on call, not at module scope.
 */
export function reviewUndecided(): SQL {
  return inArray(reviewQueue.status, ["pending", "reviewing"]);
}

/**
 * The first report of a reason that hides at once (design 136), as an
 * aggregate over a subject's reports; NULL when there is none. Both the
 * review row's clock and the reconcile sweep's second way over the bar
 * read it, so it is written once. Built on call, not at module scope.
 *
 * **Only the reports in the row's current opening** (#1466,
 * `inThisOpening`): a row reopened after an Approve runs its 48 hours
 * from the report that reopened it, not from one a person already
 * decided. Every caller joins `review_queue` to the reports, so the row
 * is in reach; with no row (the reconcile sweep's LEFT join) or no
 * Approve, every report counts.
 */
export function firstReportHidingAtOnce(): SQL<number | null> {
  const onTheClock = inArray(reports.reason, [...reasonsOnTheClock]);
  return sql<
    number | null
  >`min(case when ${onTheClock} and ${inThisOpening()} then ${reports.createdAt} end)`;
}

/**
 * What is waiting, oldest first, served by `review_queue_status_created`;
 * then every row on the removal clock the page's `limit` cut, so a deadline
 * is never behind the limit.
 *
 * `limit` is a real bound rather than a courtesy: the page renders rows and
 * a solo operator reads them, so an unbounded read would be billing D1 for
 * rows nobody looks at. **The clock's read takes no bound.** Each of its
 * rows has 48 hours to be decided, so none of them is a row nobody needs
 * to look at, and a cut there would let a pile of them push a later one
 * off the page however pressing it is. It scans no more than a bounded
 * read would: its order is an aggregate, so a `LIMIT` would still read
 * every pending row first.
 */
export async function pendingReviewQueue(options?: {
  readonly limit?: number | undefined;
  readonly copies?: CopiesEffects | undefined;
}): Promise<QueueRow[]> {
  const limit = options?.limit ?? 100;
  const copies = options?.copies ?? {};
  // Before the reads, so every report the page shows was filed by then.
  const readAt = nowSeconds();
  const oldestFirst = asc(reviewQueue.createdAt);
  const mostPressingFirst = asc(firstReportHidingAtOnce());
  const [page, onTheClock] = await Promise.all([
    pendingRows().orderBy(oldestFirst).limit(limit),
    pendingRows(reportHidingAtOnce()).orderBy(mostPressingFirst),
  ]);
  const onThePage = new Set(page.map((row) => row.id));
  const rows = [...page, ...onTheClock.filter((row) => !onThePage.has(row.id))];

  // No read needs another's answer, so they go together.
  const [subjects, found] = await Promise.all([
    subjectsFor(rows),
    copiesOrUnchecked(rows, copies),
  ]);
  const now = nowSeconds();
  return rows.map((row) => ({
    id: row.id,
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    source: row.source,
    createdAt: row.createdAt,
    openedAt: row.openedAt,
    readAt,
    reporterCount: row.reporterCount,
    reasons: reasonsFrom(row.reasons),
    ...removalClock(row.firstAtOnce, now),
    ...copiesOf(row, found),
    subject: subjects.get(`${row.subjectType}:${row.subjectId}`) ?? {
      photoKeys: [],
    },
  }));
}

type Report = (error: unknown, context: Record<string, string>) => void;

/**
 * Where the copies search reports a failure (law 7: the surface alone),
 * and, for a test, what reads it. A caller that names no reporter is not
 * listening: a test that reads the page and nothing else.
 */
export interface CopiesEffects {
  readonly report?: Report;
  readonly read?: typeof readCopies;
}

function unreported(): void {
  // Nothing listens.
}

/**
 * The copies search on its own (law 5): a failure or a timeout leaves
 * every row listed with its deadline, and the rows that would show copies
 * say they could not be checked.
 */
async function copiesOrUnchecked(
  rows: readonly PendingRow[],
  { report = unreported, read = readCopies }: CopiesEffects,
): Promise<Copies | "unchecked"> {
  try {
    return await read(rows);
  } catch (error: unknown) {
    report(error, { surface: "review-copies" });
    return "unchecked";
  }
}

/**
 * The searches for copies of the rows' subjects: the same runner's other
 * photos and any runner's matching ones on a row an intimate-image report
 * started, and the removed images near a fingerprint match.
 */
async function readCopies(rows: readonly PendingRow[]) {
  const subjects = rows.flatMap((row) => copiesSubjectOf(row));
  const [others, matches, removed] = await Promise.all([
    otherPhotosOf(db(), subjects),
    photoMatchesOf(db(), subjects),
    removedMatchesOf(
      db(),
      rows
        .filter((row) => row.source === "fingerprint")
        .map((row) => row.subjectId),
    ),
  ]);
  return { others, matches, removed };
}

type Copies = Awaited<ReturnType<typeof readCopies>>;

type PendingRow = Awaited<
  ReturnType<ReturnType<typeof pendingRows>["orderBy"]>
>[number];

/**
 * A row's copies, or, when the search failed, whether it is a row that
 * would have shown them (`copiesUnchecked`).
 */
function copiesOf(
  row: PendingRow,
  found: Copies | "unchecked",
): Pick<
  QueueRow,
  "otherPhotos" | "photoMatches" | "removedMatches" | "copiesUnchecked"
> {
  if (found === "unchecked") {
    const isAboutCopies =
      copiesSubjectOf(row).length > 0 || row.source === "fingerprint";
    return isAboutCopies ? { copiesUnchecked: true } : {};
  }
  return {
    otherPhotos: found.others.get(`${row.subjectType}:${row.subjectId}`),
    photoMatches: found.matches.get(`${row.subjectType}:${row.subjectId}`),
    removedMatches: found.removed.get(row.subjectId),
  };
}

/**
 * Pending rows with their reports, ordered and bounded by the caller.
 *
 * **One joined, grouped read rather than a second pass over the ids.**
 * The reports are what the reviewer is being asked about, so they are not
 * a detail to fetch afterwards. LEFT, because a classifier-sourced row has
 * no reports at all and must still appear. `group_concat` is SQLite's only
 * way to bring a set back in one column; it is parsed rather than trusted
 * on the way out.
 */
function pendingRows(also?: SQL) {
  return db()
    .select({
      id: reviewQueue.id,
      subjectType: reviewQueue.subjectType,
      subjectId: reviewQueue.subjectId,
      source: reviewQueue.source,
      createdAt: reviewQueue.createdAt,
      openedAt: reviewQueue.openedAt,
      reporterCount: sql<number>`count(distinct ${reports.reporterId})`,
      reasons: sql<string | null>`group_concat(distinct ${reports.reason})`,
      firstAtOnce: firstReportHidingAtOnce(),
    })
    .from(reviewQueue)
    .leftJoin(
      reports,
      and(
        eq(reports.subjectType, reviewQueue.subjectType),
        eq(reports.subjectId, reviewQueue.subjectId),
      ),
    )
    .where(and(waitingOnReview(), also))
    .groupBy(reviewQueue.id);
}

/**
 * A row Review shows: pending, and not about a closed account's things,
 * unless it is on the removal clock, which shows whatever its owner's
 * state (owner, 2026-11-22). A row whose subject belongs to a runner
 * whose account is closed leaves the page and its count, and comes back
 * as it was if the account is reopened, so nothing about the row itself
 * is written. A product has no owner, so its rows always show.
 */
function waitingOnReview(): SQL | undefined {
  return and(
    eq(reviewQueue.status, "pending"),
    or(ownerNotClosed(), reportHidingAtOnce()),
  );
}

/**
 * A row whose subject's owner's account is not closed: one any runner
 * owns, or a product, which has none.
 */
export function ownerNotClosed(): SQL {
  const closed = sql`exists (select 1 from ${userProfiles} where ${qualified(userProfiles, userProfiles.userId)} = ${subjectOwner()} and ${qualified(userProfiles, userProfiles.bannedAt)} is not null)`;
  return sql`not ${closed}`;
}

/**
 * Whose a row's subject is, as SQL: the runner for a profile, the kit's
 * author for a kit or one of its photos, the garment's owner for a
 * garment's photo, and NULL for a product. Every column is named with its
 * table, so none binds to the reports joined beside the queue.
 */
export function subjectOwner(): SQL {
  const type = qualified(reviewQueue, reviewQueue.subjectType);
  const id = qualified(reviewQueue, reviewQueue.subjectId);
  const kitAuthor = qualified(outfitEntries, outfitEntries.userId);
  const kitId = qualified(outfitEntries, outfitEntries.id);
  return sql`case ${type}
    when 'profile' then ${id}
    when 'entry' then (select ${kitAuthor} from ${outfitEntries} where ${kitId} = ${id})
    when 'photo' then (select ${kitAuthor} from ${entryPhotos} join ${outfitEntries} on ${kitId} = ${qualified(entryPhotos, entryPhotos.entryId)} where ${qualified(entryPhotos, entryPhotos.id)} = ${id})
    when 'garment' then (select ${qualified(wardrobeItems, wardrobeItems.userId)} from ${wardrobeItems} where ${qualified(wardrobeItems, wardrobeItems.id)} = ${id})
  end`;
}

/**
 * A row an intimate-image report or a fingerprint match (D-147) started,
 * as the subject whose copies it lists (D-117); nothing for any other row.
 * Only an entry or a photo can carry either.
 */
function copiesSubjectOf(row: {
  subjectType: ReviewSubjectType;
  subjectId: string;
  source: ReviewSource;
  firstAtOnce: number | null;
}) {
  const { subjectType, subjectId } = row;
  const isAboutCopies =
    row.firstAtOnce !== null || row.source === "fingerprint";
  return isAboutCopies && (subjectType === "entry" || subjectType === "photo")
    ? [{ subjectType, subjectId }]
    : [];
}

/**
 * A row's removal clock (design 136): nothing for a row no at-once report
 * started, else when it is due and how that reads now.
 */
function removalClock(
  firstAtOnce: number | null,
  now: number,
): Pick<QueueRow, "dueAt" | "due"> {
  if (firstAtOnce === null) return {};
  const dueAt = firstAtOnce + REMOVAL_DUE_SECONDS;
  return { dueAt, due: removalDueLabel(dueAt, now) };
}

/**
 * The content behind one page of queue rows, in one batch.
 *
 * Four reads rather than a chain: a reported photo is looked up by its own
 * id and a reported entry by its entry id, so neither needs the other's
 * row first. Names come from the two tables that have them. A photo's or
 * an entry's author is joined into the same read — primary-key probes,
 * never a second round trip — because the CSAM question names whose
 * account stays open (round 29 #3).
 */
async function subjectsFor(
  rows: readonly { subjectType: ReviewSubjectType; subjectId: string }[],
): Promise<Map<string, QueueSubject>> {
  // **Every id is offered to every table, and the keys sort it out.** The
  // four lookups used to be filtered by subject type first, which read as
  // correctness and was not: what stops a product's row being read as a
  // runner's is that `found` is keyed `type:id`, so a lookup that matched
  // the wrong table lands under a key nothing asks for. With the filter
  // gone that is the only thing holding it up, which is where it should
  // have been all along — and the filter's own predicate was a branch no
  // input could distinguish, because it never decided anything.
  //
  // The cost is a few extra index probes a row. The ids go as one JSON
  // list a statement (`inJsonList`), not one bound value each: D1 refuses
  // a statement past 100, and the page can be longer than that.
  // **Four selects in one batch rather than one UNION**, asked on PR #73.
  // Drizzle does expose `union`/`unionAll` for SQLite, so the tool is
  // there; it is the wrong shape for this. A UNION requires every arm to
  // have the same column list, and these four do not describe the same
  // thing — a photo's key, an entry's photos in posted order, a runner's
  // display name, a product's brand and name. Forcing them into one row
  // shape means padding each arm with nulls for the other three's columns
  // and adding a discriminator column to tell them apart again, so the
  // types get worse (every field nullable) and the code gets longer at
  // both ends. `db.batch()` already makes this one round trip, which is
  // the only thing a UNION would have bought.
  const subjectIds = rows.map((row) => row.subjectId);
  const database = db();
  const garmentsWithPhoto = and(
    inJsonList(wardrobeItems.id, subjectIds),
    isNotNull(wardrobeItems.photoKey),
  );

  const [
    photoRows,
    entryPhotoRows,
    entryRows,
    profileRows,
    productRows,
    garmentRows,
  ] = await database.batch([
    // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
    database
      .select({
        id: entryPhotos.id,
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
        photoKey: entryPhotos.photoKey,
        owner: userProfiles.username,
        // The photo's kit, when it still exists. An expression, not the
        // kit's own column: D1 keys a row by column name, and the kit's is
        // also `id`.
        kitId: sql<
          string | null
        >`case when ${outfitEntries.id} is null then null else ${entryPhotos.entryId} end`,
      })
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
      .from(entryPhotos)
      // LEFT, both: the author is a line of text and the photo is the
      // thing being judged. `entry_photos.entry_id` carries no foreign
      // key, so a photo whose entry has gone is possible — and an inner
      // join would hide the very image the reviewer is asked about,
      // where a left one shows it and simply names nobody.
      .leftJoin(outfitEntries, eq(outfitEntries.id, entryPhotos.entryId))
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
      .leftJoin(userProfiles, eq(userProfiles.userId, outfitEntries.userId))
      .where(inJsonList(entryPhotos.id, subjectIds)),
    database
      .select({
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
        entryId: entryPhotos.entryId,
        photoKey: entryPhotos.photoKey,
      })
      .from(entryPhotos)
      .where(inJsonList(entryPhotos.entryId, subjectIds))
      .orderBy(asc(entryPhotos.position)),
    // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
    database
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
      .select({ id: outfitEntries.id, owner: userProfiles.username })
      .from(outfitEntries)
      .leftJoin(userProfiles, eq(userProfiles.userId, outfitEntries.userId))
      .where(inJsonList(outfitEntries.id, subjectIds)),
    database
      .select({
        userId: userProfiles.userId,
        username: userProfiles.username,
        screen: userProfiles.usernameScreen,
      })
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectsFor reads each kind of reported subject from its own table; the entry-owner read matches ops/desk/owner-handles.ts but safety cannot import ops without a cycle (ops/desk/desk.ts imports safety)
      .from(userProfiles)
      .where(inJsonList(userProfiles.userId, subjectIds)),
    database
      .select({ id: products.id, name: products.name })
      .from(products)
      .where(inJsonList(products.id, subjectIds)),
    // A garment's photo (design 157): the card size its owner sees,
    // under the version the row names now.
    database
      .select({
        id: wardrobeItems.id,
        photoKey: sql<string>`${wardrobeItems.photoKey} || ${garmentSizeSuffix("card")}`,
        owner: userProfiles.username,
        name: wardrobeItems.name,
        brand: wardrobeItems.brand,
        productId: wardrobeItems.productId,
        category: wardrobeItems.category,
        retired: wardrobeItems.retired,
      })
      .from(wardrobeItems)
      .leftJoin(userProfiles, eq(userProfiles.userId, wardrobeItems.userId))
      .where(garmentsWithPhoto),
  ]);

  const found = new Map<string, QueueSubject>();
  for (const row of photoRows) {
    found.set(`photo:${row.id}`, {
      photoKeys: [row.photoKey],
      owner: row.owner ?? undefined,
      kitId: row.kitId ?? undefined,
    });
  }
  // An entry's photos, grouped before its subject is written, so every
  // reported entry is one row of `entryRows` (the profile join is LEFT, so
  // an author with no profile row loses nothing) and its photos are a
  // lookup rather than a second subject to merge into.
  const photosOf = Map.groupBy(entryPhotoRows, (row) => row.entryId);
  for (const row of entryRows) {
    found.set(`entry:${row.id}`, {
      photoKeys: (photosOf.get(row.id) ?? []).map((photo) => photo.photoKey),
      owner: row.owner ?? undefined,
      kitId: row.id,
    });
  }
  for (const row of profileRows) {
    found.set(`profile:${row.userId}`, {
      label: row.username ?? undefined,
      photoKeys: [],
      handleFlagged: row.screen === "flagged",
    });
  }
  for (const row of productRows) {
    found.set(`product:${row.id}`, { label: row.name, photoKeys: [] });
  }
  for (const row of garmentRows) {
    found.set(`garment:${row.id}`, {
      photoKeys: [row.photoKey],
      owner: row.owner ?? undefined,
      garmentLine: garmentLineOf({
        ...row,
        isGeneric: row.productId === null,
        isRetired: row.retired,
      }),
    });
  }
  return found;
}

/**
 * `group_concat`'s comma-joined string as the reasons it stands for.
 *
 * Parsed, not split and trusted: this comes back out of SQLite as one
 * opaque column, and a value that is not a reason this app knows about
 * would otherwise reach a label lookup and render as nothing. Anything
 * unrecognised is dropped rather than shown, because a reviewer reading a
 * blank line cannot tell it from a reason with no words.
 */
export function reasonsFrom(concatenated: string | null): ReportReason[] {
  // Null explicitly, rather than `?? ""` and letting the split produce a
  // list of one empty string that the parse then drops. Both reach the
  // same answer, which is what made the fallback untestable — and a row
  // nobody reported is a real case, not a defensive one.
  if (concatenated === null) return [];
  // One rule, asked once. A `known` Set in front of a `.parse()` was two
  // spellings of the same question, and the Set made the parse
  // unreachable on the only input that could have thrown.
  return concatenated.split(",").flatMap((value) => {
    const parsed = reportReasonSchema.safeParse(value);
    return parsed.success ? parsed.data : [];
  });
}

/**
 * How many decisions are waiting. The daily digest reports this (packet
 * §2), which is the difference between "the queue is empty" and "nobody has
 * looked at the queue". It counts the rows Review shows, so a closed
 * account's are not among them.
 */
export async function pendingReviewCount(): Promise<number> {
  const ids = await columnWhere(
    db(),
    reviewQueue,
    reviewQueue.id,
    waitingOnReview(),
  );
  return ids.length;
}

/**
 * Why a photo still pending a day after upload is in the queue (D-157,
 * design 167): storage had nothing to screen, or the classifier has not
 * answered. A verdict that finally lands settles exactly these.
 */
export const stuckSources = [
  "missing_file",
  "unscreened",
] as const satisfies readonly ReviewSource[];

/**
 * The sources Today counts as "photos the screener couldn't finish": what
 * it flagged, and what it never screened at all (D-157).
 */
const screenerSources = ["classifier", ...stuckSources] as const;

/**
 * The rows Review lists, grouped by whether the screener sent them, with
 * how many and when the oldest arrived: Today's and the digest's figures
 * beside the count, read from the same rows. Grouped rather than one
 * aggregate row, so "nothing waiting" is no row. Built, not run, for the
 * caller's batch.
 */
export function waitingBySource(database: ReturnType<typeof drizzle>) {
  const fromScreener = inArray(reviewQueue.source, [...screenerSources]);
  return database
    .select({
      isScreener: sql<number>`${fromScreener}`.mapWith(Boolean),
      rows: count(),
      oldest: sql<number>`min(${reviewQueue.createdAt})`,
    })
    .from(reviewQueue)
    .where(waitingOnReview())
    .groupBy(fromScreener);
}

export type ClaimOutcome = "claimed" | "already_taken";

/**
 * Claims a pending row for this reviewer, reporting whether the claim
 * landed (law 2: operate only on rows the update actually claimed).
 *
 * The burst release's (design 164): it claims each row before approving
 * it, so a row another tab took in the meantime is left to it. A decision
 * from the Review page takes no claim; its batch holds to the row as it
 * read it instead (`resolveReview`, SA-L11), which is what keeps
 * "approve" on a stale tab from undoing a "remove" from the fresh one.
 *
 * **The claim expires.** It is a lock held by a browser tab, and a tab can
 * be closed, crash, or simply be walked away from — so `claimedAt` stamps
 * it and `releaseStaleClaims` hands it back. Without that a single
 * abandoned tab silently removed a row from the queue forever, which is
 * law 6's silent permanent failure wearing a very ordinary hat.
 */
export async function claimForReview(
  queueId: string,
  reviewerId: string,
  source: ReviewSource,
): Promise<ClaimOutcome> {
  const claimed = await db()
    .update(reviewQueue)
    .set({
      status: "reviewing",
      resolvedBy: reviewerId,
      // The claim's expiry clock. Without it the claim had no end: see
      // `releaseStaleClaims`.
      claimedAt: nowSeconds(),
    })
    .where(
      and(
        eq(reviewQueue.id, queueId),
        eq(reviewQueue.status, "pending"),
        eq(reviewQueue.source, source),
      ),
    )
    .returning({ id: reviewQueue.id });
  return claimed.length > 0 ? "claimed" : "already_taken";
}

/**
 * How long a reviewer may hold a row before the queue takes it back.
 *
 * Thirty minutes: long enough that nobody loses a row they are actually
 * reading — a reviewer deciding on one photo is working in seconds, not
 * hours — and short enough that a closed tab costs one sweep rather than a
 * permanent disappearance. It is a lease, not a deadline: a reviewer still
 * holding the tab simply re-claims.
 */
export const claimLeaseSeconds = 30 * 60;

export interface ReleaseReport {
  released: number;
}

/**
 * Hands back rows whose reviewer never came back (law 2's other half).
 *
 * Claiming is the easy half and the one that was built; releasing is the
 * half that decides whether the queue is honest. A row stuck in
 * `reviewing` is invisible to `pendingReviewQueue` and counts for nothing
 * in the digest's depth, so an abandoned tab does not merely delay a
 * decision — it removes the subject from the only two places anyone would
 * ever notice it was waiting. Raised on PR #73.
 *
 * `resolvedBy` is cleared with the status: leaving the old reviewer's id
 * on a row that is pending again would read as "someone looked at this",
 * which is the exact thing that was not true.
 */
export async function releaseStaleClaims(
  now: number = nowSeconds(),
): Promise<ReleaseReport> {
  const released = await db()
    .update(reviewQueue)
    .set({
      status: "pending",
      resolvedBy: orSqlNull(undefined),
      claimedAt: orSqlNull(undefined),
    })
    .where(
      and(
        eq(reviewQueue.status, "reviewing"),
        // `lt`, not `lte`: a row claimed exactly on the boundary has held
        // the lease for precisely its length and not longer.
        lt(reviewQueue.claimedAt, now - claimLeaseSeconds),
      ),
    )
    .returning({ id: reviewQueue.id });
  return { released: released.length };
}

/**
 * What a reviewer decided. A quarantine is a Remove that also keeps a copy
 * (task 128 · SAF-5), so for the queue row and a subject safety settles
 * itself — a product, a profile — it is a Remove.
 */
export type ReviewDecision = "approve" | "remove" | "quarantine";

export type ResolveOutcome = "resolved" | "already_resolved" | "not_found";

/**
 * A decision on a flagged handle (D-97, made in `account/handles/handle-review`):
 * the queue's own outcomes; `taken`, where the placeholder Rename drew is
 * held by someone, and the operator presses Rename again; or `moved`,
 * where the handle changed before the rename landed, so nothing was done
 * and the row stays open (R-121).
 */
export type HandleReviewOutcome = ResolveOutcome | "taken" | "moved";

/**
 * What a flagged handle's decision answers the Desk: its outcome, and for
 * `moved` the handle as it is now, which D1's sentence names and its row
 * header re-reads to (round 38 #60).
 */
export type HandleReview =
  | { readonly outcome: Exclude<HandleReviewOutcome, "moved"> }
  | { readonly outcome: "moved"; readonly username: string };

/**
 * What `openRow` hands back: the subject to act on, or the reason there is
 * nothing to act on. Named rather than written inline so the signature is
 * one line — a multi-line return type put the function's body and its own
 * parameter list into different clone spans, which is not a thing a reader
 * should have to think about.
 */
type OpenRow =
  | "not_found"
  | "already_resolved"
  | {
      subjectType: ReviewSubjectType;
      subjectId: string;
      source: ReviewSource;
      /**
       * When it last went in front of a person: a re-open moves it, so a
       * decision made on the row as read lands only while it is unchanged.
       */
      openedAt: number | null;
      /**
       * The row still as read: what a decision's settle holds to
       * (`stillAsShown`), handed to account's Keep and Rename with it.
       */
      unchanged: SQL;
    };

/**
 * The row this decision is about, or the reason there isn't one.
 *
 * Split out of `resolveReview` so the outcome branching lives next to the
 * read that produces it, and so the caller reads as "load, then write"
 * rather than opening with eight lines of column list.
 *
 * Three answers rather than a boolean, because the review page says
 * something different for each: a stale tab whose row someone else already
 * settled is not the same as a link to a row that is gone.
 *
 * Exported for account's flagged-handle decision (D-97), which answers
 * the same three ways.
 */
export async function openRow(
  queueId: string,
  shown?: ShownRow,
): Promise<OpenRow> {
  // The primary: the row's state decides the decision's batch (#1362).
  const row = await firstRowWhere(
    primaryCoreDb(),
    reviewQueue,
    eq(reviewQueue.id, queueId),
  );

  if (!row) return "not_found";
  if (row.status === "approved" || row.status === "removed") {
    return "already_resolved";
  }
  // Re-opened since the page that sends the decision was read: that
  // decision was made on another reason for the row, so it is answered as
  // settled and the reloaded page shows the row as it is now.
  if (shown !== undefined && !isAsShown(row, shown)) {
    return "already_resolved";
  }
  return {
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    source: row.source,
    openedAt: row.openedAt,
    unchanged: stillAsShown(row),
  };
}

/**
 * The row not re-opened since it was read or shown (SA-L11): what a
 * decision's settle also holds to, so a report that re-opened the row in
 * between is left for a person rather than settled on what was read
 * before it. Account's Keep and Rename get it on the row they read.
 */
function stillAsShown(row: AsShown): SQL {
  return sql`${reviewQueue.openedAt} is ${row.openedAt} and ${reviewQueue.source} = ${row.source}`;
}

/**
 * A row as a Desk page showed it: when it last went in front of a person,
 * and why. A decision sends both back. `openedAt` is in whole seconds, so
 * the source is what tells a re-open in the same second apart.
 */
export interface ShownRow {
  readonly openedAt: number | null;
  readonly source: ReviewSource;
  /**
   * When the server read the page that showed it: an Approve counts the
   * reports from then, and tells "kept" to those filed by then.
   */
  readonly readAt: number;
}

/**
What a decision is held to of the row a page showed.
*/
type AsShown = Pick<ShownRow, "openedAt" | "source">;

/**
Whether a row is still the one a page showed.
*/
function isAsShown(row: AsShown, shown: AsShown): boolean {
  return row.openedAt === shown.openedAt && row.source === shown.source;
}

/**
 * The row settled by this decision, in this batch (SA-L11): the settle
 * runs first and lands only on an open row, and every statement after it
 * holds to this. Of two decisions that read the same row, the first batch
 * lands whole and the second writes nothing; two identical ones from one
 * reviewer in one second write the same thing twice. Exported for
 * account's Keep on a flagged handle, whose batch has the same shape.
 */
export function settledHere(
  queueId: string,
  settled: Readonly<{
    reviewerId: string;
    status: "approved" | "removed";
    at: number;
  }>,
): SQL {
  return sql`exists (select 1 from ${reviewQueue} where ${reviewQueue.id} = ${queueId} and ${reviewQueue.status} = ${settled.status} and ${reviewQueue.resolvedBy} = ${settled.reviewerId} and ${reviewQueue.resolvedAt} = ${settled.at})`;
}

/**
 * The subject of a queue row still waiting on a decision, and still as the
 * page showed it, or nothing — for a caller that acts only on open rows and
 * leaves "why not" to `resolveReview`.
 *
 * `heldTo` holds the caller's own batch to the same: its `statement`, in
 * that batch, fails the whole batch when the row was decided or
 * re-opened since this read (it would set the row's status, which may
 * not be empty, to nothing), and `refused` says whether an error is that
 * failure.
 */
export async function openSubject(
  queueId: string,
  shown: ShownRow,
): Promise<OpenSubject | undefined> {
  const openAsShown = and(
    eq(reviewQueue.id, queueId),
    inArray(reviewQueue.status, ["pending", "reviewing"]),
    stillAsShown(shown),
  );
  const row = await firstRowWhere(db(), reviewQueue, openAsShown);
  if (row === undefined) return undefined;
  type Status = (typeof reviewQueue.$inferSelect)["status"];
  const status = sql<Status>`(case when ${openAsShown} then ${reviewQueue.status} else null end)`;
  return {
    subjectType: row.subjectType,
    subjectId: row.subjectId,
    heldTo: {
      statement: db()
        .update(reviewQueue)
        .set({ status })
        .where(eq(reviewQueue.id, queueId)),
      refused: isHoldRefusal,
    },
  };
}

/**
 * Whether an error is the one `openSubject`'s statement fails its batch
 * with: a NOT NULL refusal of `review_queue.status`. Only the parts
 * SQLite's own text keeps are matched, wherever D1 or a wrapper puts
 * them in the message.
 */
function isHoldRefusal(error: unknown): boolean {
  const text = String(error);
  return text.includes("NOT NULL") && text.includes("review_queue.status");
}

interface OpenSubject {
  readonly subjectType: ReviewSubjectType;
  readonly subjectId: string;
  readonly heldTo: {
    readonly statement: BatchItem<"sqlite">;
    readonly refused: (error: unknown) => boolean;
  };
}

/**
 * Resolves a claimed row and applies the decision to the subject.
 *
 * **One batch**, for the same reason the hide was: the queue row and the
 * subject's visibility are one decision, and a failure between them leaves
 * a subject removed with nothing recording why, or approved with the queue
 * still showing it as open.
 *
 * Approving restores `ok` rather than restoring "whatever it was", and that
 * is safe precisely because the hide never touched the audience — the
 * runner's own sharing choice survived the whole round trip untouched.
 */
export async function resolveReview(
  queueId: string,
  reviewerId: string,
  decision: ReviewDecision,
  /**
   * The row as the deciding page showed it; nothing for a decision no page
   * showed, which holds to the row as read here.
   */
  shown?: ShownRow,
): Promise<ResolveOutcome> {
  return decide(queueId, reviewerId, decision, shown, false);
}

/**
 * An Approve made as part of a burst release (design 164): the same
 * decision as `resolveReview`'s, except that no person opened the row, so
 * a kit photo it approves goes back to `pending` to be screened again,
 * whatever the row's source.
 */
export async function releaseReview(
  queueId: string,
  reviewerId: string,
): Promise<ResolveOutcome> {
  return decide(queueId, reviewerId, "approve", undefined, true);
}

async function decide(
  queueId: string,
  reviewerId: string,
  decision: ReviewDecision,
  shown: ShownRow | undefined,
  /**
  A burst release of many rows nobody opened, rather than a person's decision on one.
  */
  isRelease: boolean,
): Promise<ResolveOutcome> {
  const row = await openRow(queueId, shown);
  if (typeof row === "string") return row;

  // A read that decides what to write goes before the batch, not inside
  // it — a batch cannot branch on its own results.
  // `as const` is load-bearing: it makes TypeScript read this literal as
  // the non-empty tuple `db.batch()` asks for, where a plain array
  // literal widens and does not fit. That is why there is no narrowing
  // helper here any more — the one that was here threw on an empty array
  // that could not happen, and an unreachable throw is a branch no test
  // can reach.
  const settled = {
    reviewerId,
    status: decision === "approve" ? "approved" : "removed",
    at: nowSeconds(),
  } as const;
  const here = settledHere(queueId, settled);
  // A release tells every reporter, as it did; a person's Approve only
  // those filed by the moment it records.
  const told = await decisionNotices(
    row,
    decision,
    here,
    isRelease ? undefined : queueId,
  );
  const [settle] = await db().batch([
    // batch-unguarded -- a row another decision settled first, or one changed
    // since it was shown, is not settled: the subject's write and the notices
    // after it are each held to this settle having landed (`here`), and the
    // answer reads `already_resolved`
    reviewResolution(
      db(),
      queueId,
      reviewerId,
      settled.status,
      heldFor(row.unchanged, decision, isRelease ? "release" : shown),
      settled.at,
      isRelease ? "release" : (shown?.readAt ?? settled.at),
    ).returning({ id: reviewQueue.id }),
    ...subjectWritesFor(row, decision, isRelease, here),
    ...told,
  ]);
  return settle.length === 0 ? "already_resolved" : "resolved";
}

/**
 * What a decision's settle holds to: the row as shown, and, for an
 * Approve a page sent, no report of a reason that hides at once filed on
 * its subject after the second the page was read (owner, 2026-11-23): one
 * filed by then is one the page could show. Such an Approve settles
 * nothing, and the reloaded page shows the report. A report of any other
 * reason refuses no decision (owner, 2026-11-22). A burst release's
 * Approve holds to no such report at all, whenever filed: a release never
 * approves a row on the removal clock (`release.ts`), and its settle
 * reads that again, so a report landing between its read and its claim
 * leaves the row for a person.
 */
/**
 * A report filed after `at`, named by table: inside a read of
 * `review_queue`, which has a `created_at` of its own.
 */
function filedAfter(at: number): SQL {
  return sql`${qualified(reports, reports.createdAt)} > ${at}`;
}

function heldFor(
  unchanged: SQL,
  decision: ReviewDecision,
  shown: ShownRow | "release" | undefined,
): SQL | undefined {
  if (decision !== "approve" || shown === undefined) return unchanged;
  const later = shown === "release" ? [] : [filedAfter(shown.readAt)];
  return and(unchanged, sql`not ${reportHidingAtOnce(...later)}`);
}

/**
 * Who a decision here tells (C8; D-132, D-145), read before its batch.
 *
 * - **Approve** tells each reporter it stayed up, and — when reports or
 *   automatic screening hid it — its author, whose hide notice promised to
 *   say (D-162).
 * - **Remove of a product** tells its reporters it went. An entry or a
 *   photo reaches here only when `moderateContent` found it gone (its
 *   author deleted it, and we removed nothing), and a profile's Remove
 *   changes nothing about the profile (a ban is separate, and tells them
 *   itself), so neither is told "we removed it".
 * - **A quarantine** tells nobody: suspected CSAM is silent (D-70).
 * - **A garment's photo** tells nobody here: nobody reports one, and its
 *   Remove reaches here only once the photo is gone — the owner's notice
 *   is `feed/moderation/garment-moderation.ts`'s, with the Remove (design 159).
 */
async function decisionNotices(
  row: Exclude<OpenRow, string>,
  decision: ReviewDecision,
  here: SQL,
  /**
  The row whose recorded Approve its "kept" counts to, when it has one.
  */
  approvedIn: string | undefined,
): Promise<BatchItem<"sqlite">[]> {
  const { subjectType, subjectId } = row;
  if (subjectType === "garment") return [];
  if (decision === "approve") {
    const reporters = await reporterNotices(
      primaryCoreDb(),
      subjectType,
      subjectId,
      "kept",
      here,
      approvedIn,
    );
    // Not while a removal request still holds it (SA-M23; owner,
    // 2026-11-15): it stays hidden, and the request's own decision is
    // what tells the author.
    const author = await authorKeptNotice(
      row.source,
      subjectType,
      subjectId,
      sql`${here} and ${notHeldByRequest(subjectType, subjectId)}`,
    );
    return [...reporters, ...author];
  }
  return decision === "remove" && subjectType === "product"
    ? reporterNotices(primaryCoreDb(), subjectType, subjectId, "removed", here)
    : [];
}

/**
 * The author's "left it up" an Approve owes, read before its batch: a
 * report's hide's, or an automatic hold's on a kit photo that is still
 * held (D-162). A classifier's `review`-band row never hid anything, and
 * its photo is not held, so its author is told nothing; nor is a
 * garment's owner, whose id `screeningNotice` finds no kit photo for.
 */
async function authorKeptNotice(
  source: ReviewSource,
  subjectType: ReportSubjectType,
  subjectId: string,
  onlyIf: SQL,
): Promise<BatchItem<"sqlite">[]> {
  if (source === "reports") {
    return keptNotice(primaryCoreDb(), subjectType, subjectId, onlyIf);
  }
  return automaticSources.has(source)
    ? screeningNotice(primaryCoreDb(), subjectId, "kept", onlyIf)
    : [];
}

/**
The queue sources that are an automatic check (C8, Art. 17(3)(c)).
*/
const automaticSources: ReadonlySet<ReviewSource> = new Set([
  "classifier",
  "fingerprint",
]);

/**
 * Whether an automatic check is what brought this subject to a person:
 * its review row came from the classifier, or from a removed image's
 * fingerprint matching a re-upload (D-147) (C8, Art. 17(3)(c)). A row
 * re-opened by reports says `reports`, because reports are then what
 * brought it.
 */
export async function wasFlaggedAutomatically(
  database: ReturnType<typeof drizzle>,
  subjectType: ReviewSubjectType,
  subjectId: string,
): Promise<boolean> {
  return hasRowWhere(
    database,
    reviewQueue,
    reviewQueue.id,
    and(
      eq(reviewQueue.subjectType, subjectType),
      eq(reviewQueue.subjectId, subjectId),
      inArray(reviewQueue.source, [...automaticSources]),
    ),
  );
}

/**
 * The queue row settled as `status`, as a statement for the caller's
 * batch — `resolveReview`'s own, and account's for a flagged handle's
 * Keep or Rename (D-97), whose subject writes are account's to make.
 * `onlyIf` holds it back unless the change it records happens in the same
 * batch: a force-rename that lost a race settles nothing (R-121). Only an
 * open row is settled, whatever `onlyIf` says (SA-L11): a decision never
 * overwrites one already made.
 */
export function reviewResolution(
  database: ReturnType<typeof drizzle>,
  queueId: string,
  reviewerId: string,
  status: "approved" | "removed",
  onlyIf?: SQL,
  at = nowSeconds(),
  /**
   * When the page the decision came from was read, which an Approve's
   * `approved_at` takes; `release` for a burst release, which nobody read
   * the reports to make and which records none.
   */
  readAt: number | "release" = at,
) {
  return database
    .update(reviewQueue)
    .set({
      status,
      resolvedBy: reviewerId,
      resolvedAt: at,
      // The last Approve a person made, which a re-open keeps: only the
      // reports filed after it count toward hiding the subject again. It
      // is the moment the deciding page was read, never later than now
      // nor earlier than the row's opening, whatever the page sent. A
      // Remove leaves it as it was, and so does a burst release.
      ...(status === "approved" &&
        readAt !== "release" && {
          approvedAt: sql<number>`min(${at}, max(${readAt}, coalesce(${reviewQueue.openedAt}, ${readAt})))`,
        }),
      // Settled rows carry no claim. Left set, a resolved row would still
      // look claimed to anything reading the lease.
      claimedAt: orSqlNull(undefined),
    })
    .where(
      and(
        eq(reviewQueue.id, queueId),
        inArray(reviewQueue.status, ["pending", "reviewing"]),
        onlyIf,
      ),
    );
}

/**
 * What a decision does to the subject itself.
 *
 * `profile` is absent on purpose: removing a person is a ban, which has its
 * own path and its own notice, and folding it in here would make "remove"
 * mean two very different things depending on what was reported.
 */
function subjectWritesFor(
  row: Exclude<OpenRow, string>,
  decision: ReviewDecision,
  isRelease: boolean,
  here: SQL,
) {
  return subjectWriters[row.subjectType](
    row.subjectId,
    decision,
    approvedPhotoStatus(row.source, isRelease),
    here,
  );
}

/**
 * Keyed by subject type rather than written as a chain of `if`s.
 *
 * Two reasons, and the second is the one that matters. `Record<
 * ReportSubjectType, …>` makes a new subject type a compile error here
 * instead of a silent no-op. And the `profile` branch is unobservable
 * from the outside — it writes nothing, so a test cannot tell a wrong
 * branch from the right one, and the `if` that guarded it survived every
 * mutation. A lookup has no branch to get wrong.
 */
const subjectWriters: Record<
  ReviewSubjectType,
  (
    subjectId: string,
    decision: ReviewDecision,
    photoOnApprove: ApprovedPhotoStatus,
    here: SQL,
  ) => BatchItem<"sqlite">[]
> = {
  // Neither entry nor photo moves out of `removed`: that is a copyright
  // takedown's hide (D-130), and only its counter-notice puts it back.
  // Nor out of a hold a pending removal request put on it (SA-M23): the
  // request's decision gives it back or takes it down. (A Remove reaches
  // these two only for a kit or photo already gone, so the guard is
  // Approve's in effect.)
  entry: (subjectId, decision, _photoOnApprove, here) => [
    // batch-unguarded -- the kit moves only where the settle before it landed
    // (`here`); one a copyright takedown removed or a pending removal request
    // holds is theirs to give back, and one deleted since has no row to move
    unlessRequestHolds(
      { table: outfitEntries, subjectType: "entry", subjectId },
      { moderationStatus: onDecision(decision, "ok", "removed") },
      and(ne(outfitEntries.moderationStatus, "removed"), here),
    ),
  ],
  // Hidden products drop out of autocomplete and linked garments fall
  // back to their own text fields (packet §2) — the column 000 reserved
  // for exactly this.
  product: (subjectId, decision, _photoOnApprove, here) => [
    // batch-unguarded -- the product moves only where the settle before it
    // landed (`here`), and one deleted since has no row to move
    setOnSubject(
      products,
      subjectId,
      { status: onDecision(decision, "active", "hidden") },
      here,
    ),
  ],
  // Deliberately nothing: removing a person is a ban, which has its own
  // path and its own notice.
  profile: () => [],
  // Approve sends a photo back to `pending`, NOT to `pass`: it can reach
  // this queue never having been screened, and `pass` would publish bytes
  // no classifier saw. Remove settles as `flagged`, which nothing else
  // writes. Entry photos only — a garment photo lives in
  // `wardrobe_items.visibility` and a private closet has no strangers to
  // report it. Owner's call, 2026-09-15; the reasoning is in
  // docs/designs/106-trust-safety.md.
  //
  // Two sources publish instead. A photo the classifier never answered for
  // a day after upload (D-157, design 167): the row exists because nothing
  // will screen it, so back to `pending` would only bring it back tomorrow
  // (owner, 2026-10-31). And a photo the classifier did answer for: its
  // row is the classifier's answer, so screening it again gives the same
  // answer and the same row. A person has looked at either now, and their
  // Approve publishes it (owner, 2026-11-21). A burst release is an Approve
  // nobody looked at, so it sends either back to `pending`.
  photo: (subjectId, decision, photoOnApprove, here) => [
    // batch-unguarded -- the photo moves only where the settle before it landed
    // (`here`); one a takedown holds or a pending removal request holds is
    // theirs to give back, and one deleted since has no row to move
    unlessRequestHolds(
      { table: entryPhotos, subjectType: "photo", subjectId },
      {
        screenStatus: onDecision(decision, photoOnApprove, "flagged"),
      },
      and(ne(entryPhotos.screenStatus, heldPhotoStatus), here),
    ),
  ],
  // A garment's photo (design 157). Approve clears it: nobody but its
  // owner ever sees it, so `pass` publishes nothing, and it ends the
  // owner's "being checked" band. A Remove or a quarantine is
  // `feed/moderation/garment-moderation.ts`'s (designs 157, 159), which takes the
  // photo off first; safety's own Remove, reached without it, keeps a
  // photo still there hidden (`flagged`) rather than leave it waiting.
  // Only a garment that still has a photo.
  garment: (subjectId, decision, _photoOnApprove, here) => [
    // batch-unguarded -- only where the settle before it landed (`here`), and
    // only a garment that still has a photo: with the photo gone there is
    // nothing to show or hide
    setOnSubject(
      wardrobeItems,
      subjectId,
      { visibility: onDecision(decision, "pass", "flagged") },
      and(isNotNull(wardrobeItems.photoKey), here),
    ),
  ],
};

/**
 * `setOnSubject` for a kit or a photo, a removal request's two subjects:
 * held back while a request holds it (SA-M23), as well as by `onlyIf`.
 */
function unlessRequestHolds<T extends SQLiteTable & { id: SQLiteColumn }>(
  subject: Readonly<{
    table: T;
    subjectType: "entry" | "photo";
    subjectId: string;
  }>,
  values: SQLiteUpdateSetSource<T>,
  onlyIf: SQL | undefined,
): BatchItem<"sqlite"> {
  return setOnSubject(
    subject.table,
    subject.subjectId,
    values,
    and(onlyIf, notHeldByRequest(subject.subjectType, subject.subjectId)),
  );
}

/**
 * No pending removal request holds this kit or photo
 * (`requestHolds`). Any other subject type is never a request's.
 */
function notHeldByRequest(
  subjectType: ReviewSubjectType,
  subjectId: string,
): SQL {
  const names = sql`${qualified(takedownRequests, takedownRequests.subjectType)} = ${subjectType} and ${qualified(takedownRequests, takedownRequests.subjectId)} = ${subjectId}`;
  return sql`not ${requestHolds(names)}`;
}

type ApprovedPhotoStatus = typeof publicPhotoStatus | "pending";

/**
 * Where Approve leaves an entry photo: `pass` when a person approved it
 * and the classifier already answered for it or never will (a
 * `classifier` or an `unscreened` row); `pending` for every other source,
 * and for any row a burst release approves, so the screener still sees it.
 */
function approvedPhotoStatus(
  source: ReviewSource,
  isRelease: boolean,
): ApprovedPhotoStatus {
  return !isRelease && publishedOnApprove.has(source)
    ? publicPhotoStatus
    : "pending";
}

/**
The sources whose Approve publishes a kit photo.
*/
const publishedOnApprove: ReadonlySet<ReviewSource> = new Set([
  "classifier",
  "unscreened",
]);

/**
 * One column set on the row a report named.
 *
 * Three writers above differ only in table, column and the pair of
 * values, and repeating `update(…).set(…).where(eq(…))` around each made
 * them one shape the clone detector was right to flag. Extracting the
 * ternary alone did not fix it, because the skeleton itself was the
 * repeat.
 *
 * `SQLiteUpdateSetSource<T>` is what keeps this honest: the values are
 * still checked against the table's own columns, so a typo in a column
 * name or a value outside an enum is a compile error here exactly as it
 * was inline. A `Record<string, string>` would have removed the clone by
 * removing the type safety.
 */
function setOnSubject<T extends SQLiteTable & { id: SQLiteColumn }>(
  table: T,
  subjectId: string,
  values: SQLiteUpdateSetSource<T>,
  onlyIf?: SQL,
): BatchItem<"sqlite"> {
  return db()
    .update(table)
    .set(values)
    .where(and(eq(table.id, subjectId), onlyIf));
}

/**
 * Which of two column values a decision means.
 *
 * Written once rather than three times, and that is what the three
 * writers above have in common — a different table, a different column
 * and a different pair of values each, but one rule for choosing between
 * them. Repeating the ternary made the three read as one shape the clone
 * detector was right to flag; naming it leaves each writer a line.
 */
function onDecision<T extends string>(
  decision: ReviewDecision,
  approved: T,
  removed: T,
): T {
  return decision === "approve" ? approved : removed;
}
