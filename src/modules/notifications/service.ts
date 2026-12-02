/**
 * Minimal notifications (owned by lane 102 at MVP). Dedupe is structural:
 * UNIQUE(user_id, kind, subject_id) + INSERT OR IGNORE, so every creator
 * is safely re-runnable (resilience law 1).
 */
import {
  and,
  count,
  desc,
  eq,
  isNull,
  ne,
  notInArray,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import {
  notifications,
  outfitEntries,
  runs,
  userProfiles,
} from "../../db/schema-core";
import { newUlid } from "../../lib/ids";
import { orSqlNull } from "../../lib/sql/sql-null";
import { BELL_NUMBER_CAP } from "./bell-cap";
import type { BellState } from "./bell-state";
import type { NotificationsDb } from "./db";
import { nowSeconds } from "../../lib/now";

export type NotificationKind =
  | "kit_reminder"
  | "import_failed"
  | "strava_reminder"
  | "strava_broken"
  | "content_removed"
  | "content_hidden"
  | "content_kept"
  | "report_removed"
  | "report_kept"
  | "photo_missing"
  | "correction_applied"
  | "correction_declined"
  | "followed";

/**
 * What this notification is *about* — the thing it links to, and the key
 * that makes redelivery idempotent (the row is UNIQUE on
 * user + kind + subject).
 *
 * | kind            | subject                                          |
 * | --------------- | ------------------------------------------------ |
 * | kit_reminder    | the run id                                       |
 * | import_failed   | the import id                                    |
 * | strava_reminder | the Strava activity id (`event.object_id`)       |
 * | strava_broken   | the deauthorization event's time                 |
 * | content_removed | the removed entry or photo's id (128 · SAF-8)    |
 * | content_hidden  | the entry or photo a report or automatic         |
 * |                 | screening hid (C8, D-145, D-162)                 |
 * | content_kept    | the reported or held entry or photo a person     |
 * |                 | left up                                          |
 * | report_removed  | what the reporter reported, once removed (C8)    |
 * | report_kept     | what the reporter reported, once left up (C8)    |
 * | photo_missing   | the kit photo or garment the Desk cleared because |
 * |                 | its file never reached storage (D-157)           |
 * | correction_     | the runner's correction, once the Desk applied    |
 * | applied/declined| or declined it (D-163); links to their garment   |
 * | followed        | the bell row's own group id: follows join it      |
 * |                 | while it is unread (R48·131b); links to the       |
 * |                 | follower, or to nobody once it is a group         |
 *
 * A kind with no subject would pass `null`, and SQLite treats NULLs as
 * distinct in a UNIQUE index, so this key would not dedupe it — its guard
 * would have to live at the call site.
 */
export interface NotificationDraft {
  /**
   * When the row lands, when the caller must name that time in the same
   * batch — the reminder email, whose send-time check reads the runner's
   * reminders from its landing on (design 140). Now otherwise.
   */
  createdAt?: number;
  userId: string;
  kind: NotificationKind;
  /**
  Omitted for kinds that have no subject — drizzle writes SQL NULL.
  */
  subjectId?: string;
  /**
   * What the row opens when that is not its subject (`link_id`): the
   * filer's garment for a correction's outcome, the follower for a follow.
   */
  linkId?: string;
  body: string;
}

/**
Idempotent: a duplicate (user, kind, subject) is a silent no-op.
*/
/**
 * The insert as a *statement*, not an awaited call, so a caller can put it
 * in the same `db.batch()` as the write it belongs with.
 *
 * D1 has no interactive transactions; `batch()` is the only atomicity
 * primitive (CLAUDE.md §D1 query discipline). A notification that records
 * something the database now says happened has to land with it, or a
 * failure in between leaves a state change nobody was told about.
 */
export function notificationInsert(
  db: NotificationsDb,
  draft: NotificationDraft,
) {
  // batch-unguarded -- a notice already there (UNIQUE on runner, kind and
  // subject) is this one, and nothing beside it hangs on its being new
  return db.insert(notifications).values(rowOf(draft)).onConflictDoNothing();
}

/**
The row a draft lands as: new, unread, timed now unless it says otherwise.
*/
function rowOf(draft: NotificationDraft) {
  return {
    id: newUlid(),
    userId: draft.userId,
    kind: draft.kind,
    subjectId: draft.subjectId,
    linkId: draft.linkId,
    body: draft.body,
    read: false,
    createdAt: draft.createdAt ?? nowSeconds(),
  };
}

/**
 * The insert as a statement that **re-raises** a row already there:
 * unread again, with this body and time. For a notice that can be owed
 * again about the same subject, where `notificationInsert` would swallow
 * the second (C8: a kit approved, reported again and hidden again is told
 * again). Re-runnable all the same: a retry raises the one row again.
 */
export function notificationRaise(
  db: NotificationsDb,
  draft: NotificationDraft,
) {
  const row = rowOf(draft);
  return db
    .insert(notifications)
    .values(row)
    .onConflictDoUpdate({
      target: [
        notifications.userId,
        notifications.kind,
        notifications.subjectId,
      ],
      set: { body: row.body, read: false, createdAt: row.createdAt },
    });
}

/**
 * `notificationInsert`, landing only if `onlyIf` is true when the
 * statement runs: `INSERT … SELECT … WHERE`, as the outbox's
 * `outboxInsertWhere` is, for a batch whose other writes may match
 * nothing (a Review decision that lost a race, SA-L11). A batch cannot
 * branch on its own results, so this is how a notice lands exactly when
 * the change it tells of did.
 */
export function notificationInsertWhere(
  db: NotificationsDb,
  draft: NotificationDraft,
  onlyIf: SQL,
) {
  // batch-unguarded -- it writes nothing when `onlyIf` says the change it
  // tells of did not happen, or when the same notice is already there
  return db
    .insert(notifications)
    .select(selectedRow(rowOf(draft), onlyIf))
    .onConflictDoNothing();
}

/**
`notificationRaise`, landing only if `onlyIf` is true when it runs.
*/
export function notificationRaiseWhere(
  db: NotificationsDb,
  draft: NotificationDraft,
  onlyIf: SQL,
) {
  const row = rowOf(draft);
  // batch-unguarded -- it writes nothing only when `onlyIf` says the
  // change it tells of did not happen, and then there is nothing to tell
  return db
    .insert(notifications)
    .select(selectedRow(row, onlyIf))
    .onConflictDoUpdate({
      target: [
        notifications.userId,
        notifications.kind,
        notifications.subjectId,
      ],
      set: { body: row.body, read: false, createdAt: row.createdAt },
    });
}

/**
 * A row as a one-row `SELECT`, in the table's column order, which is the
 * order drizzle names them in: a column added to the table fails this
 * loudly, as a count mismatch, on the first test that sends a notice.
 * No `FROM`: the condition is the whole of the `WHERE`.
 */
function selectedRow(row: ReturnType<typeof rowOf>, onlyIf: SQL): SQL {
  return sql`select ${row.id}, ${row.userId}, ${row.kind}, ${orSqlNull(row.subjectId)}, ${row.body}, ${orSqlNull(row.linkId)}, 0, ${row.createdAt} where ${onlyIf}`;
}

/**
Standalone form, for the callers with nothing to be atomic with.
*/
export async function createNotification(
  db: NotificationsDb,
  draft: NotificationDraft,
): Promise<void> {
  await notificationInsert(db, draft);
}

/**
 * The runner's notifications, newest first, each saying whether Mark all
 * read would clear it: unread, and not a verdict still owed. The screen
 * offers the button only when some row is `markable`, so a runner whose
 * one unread row is an owed reminder is not handed a button that does
 * nothing (PR #102 review). The predicate is mark-all's own, in SQL, so
 * the two cannot disagree.
 */
export async function listNotifications(
  db: NotificationsDb,
  userId: string,
  followerFloor: SQL | undefined,
) {
  const markable = and(eq(notifications.read, false), notOwed(db, userId));
  // SA-M9: a follow row names its follower only while the viewer may see
  // them. The floor is safety's `runnerVisibleToViewer`, handed in by the
  // server function (safety and feed import this module), so a row links
  // exactly when H would open. A row it hides keeps its id and reads no handle.
  const followerProfile = and(
    eq(notifications.kind, "followed"),
    eq(userProfiles.userId, notifications.linkId),
    followerFloor,
  );
  const followRow = sql`${notifications.kind} = 'followed'`;
  // Only what the bell shows and links by. A follow row's follower is
  // its handle now, never their id: a group is told apart by having no
  // one follower, and the id is left out of the row.
  return db
    .select({
      id: notifications.id,
      kind: notifications.kind,
      body: notifications.body,
      read: notifications.read,
      createdAt: notifications.createdAt,
      linkId: sql<
        string | null
      >`(case when ${followRow} then null else ${notifications.linkId} end)`,
      isGroup:
        sql<number>`(${followRow} and ${notifications.linkId} is null)`.mapWith(
          Boolean,
        ),
      markable: sql<number>`coalesce(${markable}, 0)`.mapWith(Boolean),
      // The follower's handle as it is now, for a follow row's link
      // (R48·131c): a handle changes, and the row's body keeps the old one.
      linkHandle: userProfiles.username,
    })
    .from(notifications)
    .leftJoin(userProfiles, followerProfile)
    .where(eq(notifications.userId, userId))
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .limit(50);
}

export async function unreadNotificationCount(
  db: NotificationsDb,
  userId: string,
): Promise<number> {
  const rows = await db
    .select({ n: count() })
    .from(notifications)
    .where(unreadOf(userId));
  return onlyCount(rows);
}

/**
 * The one row a `count()` answers with.
 */
function onlyCount(rows: readonly { n: number }[]): number {
  // Unreachable fallback: `count()` always answers with exactly one row.
  // It is here because `noUncheckedIndexedAccess` types `rows[0]` as
  // possibly undefined, which is the compiler being right about arrays in
  // general rather than about this query.
  // Stryker disable next-line OptionalChaining
  return rows[0]?.n ?? 0;
}

/**
 * The runs this runner still owes a verdict, as a subquery for Mark all
 * read: no outfit entry, or one whose verdict is empty, **at any age**.
 *
 * This is `runsAwaitingVerdict`'s set (modules/runs owns the definition,
 * round 22 item 18) written as SQL a `notInArray` can hold, because that
 * function answers rows and a statement cannot be built from a Promise.
 * It cannot import it either: runs imports this module, so the reverse is
 * a cycle. `test/notifications.test.ts` pins the two to the same set.
 *
 * One LEFT JOIN answers both halves — a run with no entry joins to NULLs,
 * so `verdict IS NULL` is true of it and of an entry nobody judged.
 * Index-backed on both sides: `runs_user_started` leads with the user, and
 * the UNIQUE `entries_run` is the probe.
 */
function owedRuns(db: NotificationsDb, userId: string) {
  return db
    .select({ id: runs.id })
    .from(runs)
    .leftJoin(outfitEntries, eq(outfitEntries.runId, runs.id))
    .where(and(eq(runs.userId, userId), isNull(outfitEntries.verdict)));
}

/**
This runner's unread rows — what the dot counts and what mark-all clears.
*/
function unreadOf(userId: string) {
  return and(eq(notifications.userId, userId), eq(notifications.read, false));
}

/**
 * Reads the runs awaiting a verdict, oldest first, at most `limit` of them
 * — `runsAwaitingVerdict` from modules/runs, bound to this runner by the
 * server function. Handed in rather than imported, because runs imports
 * this module and the reverse would be a cycle.
 */
export type AwaitingVerdict = (limit: number) => Promise<readonly unknown[]>;

/**
 * The bell's two counts. **Its number is the one awaiting set, at any
 * age** (owner, 2026-09-24: DS2's backlog and the bell are the same set),
 * so a run from last month that never got its verdict still counts.
 *
 * The number stops at `9+`, so the set is read one past the cap and no
 * further: ten rows say "more than nine" as well as ten thousand would,
 * and D1 bills the rows it reads.
 */
export async function bellState(
  db: NotificationsDb,
  userId: string,
  awaiting: AwaitingVerdict,
): Promise<BellState> {
  const [unreadCount, owed] = await Promise.all([
    unreadNotificationCount(db, userId),
    awaiting(BELL_NUMBER_CAP + 1),
  ]);
  return { unreadCount, verdictsWaiting: owed.length };
}

/**
 * Marks everything the list showed read **except a verdict still owed.**
 * Round 22: *"Verdict rows stay unread until the verdict is logged —
 * marking can't clear a to-do."* A `kit_reminder`'s subject is its run, so the reminders left
 * unread are exactly those whose run is still in the waiting set; once the
 * verdict lands, the next mark-all takes them with the rest.
 */
export async function markAllNotificationsRead(
  db: NotificationsDb,
  userId: string,
  through: Readonly<{ createdAt: number; id: string }>,
): Promise<void> {
  // Only what the list showed (#1408): the rows at or below its newest, in
  // the list's own order. A notice that arrived since, or was raised again
  // since (a new time on its old row), stays unread.
  const listed = sql`(${notifications.createdAt}, ${notifications.id}) <= (${through.createdAt}, ${through.id})`;
  await db
    .update(notifications)
    .set({ read: true })
    .where(and(unreadOf(userId), notOwed(db, userId), listed));
}

/**
 * A notification that is not a verdict still owed: any kind but a kit
 * reminder, or a kit reminder whose run has its verdict. What Mark all
 * read may clear, and what the list calls markable.
 */
function notOwed(db: NotificationsDb, userId: string) {
  return or(
    ne(notifications.kind, "kit_reminder"),
    notInArray(notifications.subjectId, owedRuns(db, userId)),
  );
}
