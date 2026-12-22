/**
 * The removals still undecided as their 48 hours run out (C6): what the
 * hourly reminder (`ops/daily/removal-reminders.ts`) owes the operators an email
 * about, 8 hours before each is due.
 *
 * Two kinds of removal carry the TAKE IT DOWN Act's clock, and both are
 * read here so the reminder cannot know one and forget the other:
 *
 * - a `/takedown` request still `pending`, by its own `dueAt`; and
 * - a Review row an intimate-image report started, still `pending` or
 *   claimed, due 48 hours after that first report (`removalClock`).
 *
 * Only a request that alerted the operators is one to remind them of: a
 * blocked requester's alerts nobody, and one waiting on its requester's
 * confirm alerts nobody until it is confirmed (design 137). One that
 * alerted only through the valve's hourly email is reminded of the same
 * way, by a count (`isOneByOne` false).
 */
import {
  and,
  asc,
  count,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import {
  reports,
  reviewQueue,
  takedownRequests,
} from "../../../db/schema-core";
import { inJsonList } from "../../../lib/sql/json-list";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import type { RemovalRef, ReportedRef } from "../../../lib/sql/outbox";
import { counted } from "../limits";
import { REMOVAL_DUE_SECONDS } from "../rules";
import { reportsOnQueueRow } from "./reports";
import { firstReportHidingAtOnce, reviewUndecided } from "../review";

type Db = ReturnType<typeof drizzle>;

/**
 * How long before its deadline an undecided removal is reminded of: at
 * 40 of its 48 hours.
 */
export const REMOVAL_REMINDER_LEAD_SECONDS = 8 * 60 * 60;

/**
 * Undecided: a request still `pending`; for a report, its Review row
 * (`reviewUndecided`). What the reminder reads when it owes, and checks
 * again when it sends (`isRemovalUndecided`).
 */
const REQUEST_UNDECIDED = eq(takedownRequests.status, "pending");

/**
 * One undecided removal: `kind` says whether a `/takedown` request or a
 * report's Review row, `ref` names that row (and a Review row's opening,
 * #1466) for the reminder's check (#1419), `key` names it for the
 * reminder's dedupe key, `dueAt` is its
 * deadline, and `isOneByOne` whether it alerted every operator one by one
 * (every report's Review row did; a request did where it newly hid its
 * subject or the hour's allowance had room).
 */
export interface UndecidedRemoval {
  readonly kind: RemovalRef["kind"];
  readonly ref: RemovalRef;
  readonly key: string;
  readonly dueAt: number;
  readonly isOneByOne: boolean;
}

/**
 * The undecided removals due in `(after, until]`: the requests soonest
 * due first, then the Review rows in no order. `after` is `undefined`
 * for no lower bound: everything due by `until`, overdue included.
 *
 * The requests are read on `takedown_requests_status_due`; the Review rows
 * by status, then their reports by `reports_subject`.
 */
export async function undecidedRemovalsDue(
  db: Db,
  window: { readonly after: number | undefined; readonly until: number },
): Promise<UndecidedRemoval[]> {
  // NULL is a link that is not ours, which alerted as `held` does.
  const alerted = or(
    isNull(takedownRequests.holdState),
    inArray(takedownRequests.holdState, ["held", "valve"]),
  );
  const requests = await db
    .select({
      id: takedownRequests.id,
      dueAt: takedownRequests.dueAt,
      hidAt: takedownRequests.hidAt,
      alertedAt: takedownRequests.alertedAt,
    })
    .from(takedownRequests)
    .where(
      and(
        REQUEST_UNDECIDED,
        window.after === undefined
          ? undefined
          : gt(takedownRequests.dueAt, window.after),
        lte(takedownRequests.dueAt, window.until),
        alerted,
      ),
    )
    .orderBy(asc(takedownRequests.dueAt));
  const dueAt = sql<number>`${firstReportHidingAtOnce()} + ${REMOVAL_DUE_SECONDS}`;
  const rows = await db
    .select({
      id: reviewQueue.id,
      subjectType: reviewQueue.subjectType,
      subjectId: reviewQueue.subjectId,
      approvedAt: reviewQueue.approvedAt,
      dueAt,
    })
    .from(reviewQueue)
    .innerJoin(reports, reportsOnQueueRow())
    .where(reviewUndecided())
    .groupBy(reviewQueue.id)
    .having(
      and(
        window.after === undefined ? undefined : gt(dueAt, window.after),
        lte(dueAt, window.until),
      ),
    );
  return [
    ...requests.map((row) => ({
      kind: "request" as const,
      ref: { kind: "request" as const, id: row.id },
      key: `request:${row.id}`,
      dueAt: row.dueAt,
      isOneByOne: row.hidAt !== null || row.alertedAt !== null,
    })),
    ...rows.map((row) => ({
      kind: "report" as const,
      ref: { kind: "report" as const, id: row.id, approvedAt: row.approvedAt },
      // The opening too (#1466): a row approved and reopened is a new
      // removal, which an earlier opening's unsent reminder is not.
      key: `${row.subjectType}:${row.subjectId}:${String(row.approvedAt ?? 0)}`,
      dueAt: row.dueAt,
      isOneByOne: true,
    })),
  ];
}

/**
 * Whether the removal a reminder is about is still undecided (#1419): an
 * operator who decided it before the email drain ran is not reminded of
 * work already done. One read on the row's primary key.
 */
export function isRemovalUndecided(db: Db, ref: RemovalRef): Promise<boolean> {
  if (ref.kind === "request") {
    return hasRowWhere(
      db,
      takedownRequests,
      takedownRequests.id,
      and(eq(takedownRequests.id, ref.id), REQUEST_UNDECIDED),
    );
  }
  // Still the opening it was owed for (#1466).
  const sameOpening =
    ref.approvedAt === undefined
      ? undefined
      : sql`${reviewQueue.approvedAt} is ${ref.approvedAt}`;
  return hasRowWhere(
    db,
    reviewQueue,
    reviewQueue.id,
    and(eq(reviewQueue.id, ref.id), reviewUndecided(), sameOpening),
  );
}

/**
 * Whether the removal a Removal due alert is about is still undecided
 * (#1836), by its subject, on the Review queue's own unique index. Any
 * opening of the row counts: an alert still owed when its subject was
 * approved and reported again is the new removal's too, under one key.
 */
export function isReportUndecided(db: Db, ref: ReportedRef): Promise<boolean> {
  return hasRowWhere(
    db,
    reviewQueue,
    reviewQueue.id,
    and(
      eq(reviewQueue.subjectType, ref.subjectType),
      eq(reviewQueue.subjectId, ref.subjectId),
      reviewUndecided(),
    ),
  );
}

/**
 * How many of a reminder summary's requests are still undecided (#1467):
 * the count it says when it is sent, and none left means it is not sent.
 * One read, its ids bound as one JSON list, so a summary of more than
 * D1's 100 bound parameters still counts in one statement.
 */
export async function undecidedRequestCount(
  db: Db,
  requests: readonly string[],
): Promise<number> {
  const ofTheSummary = inJsonList(takedownRequests.id, requests);
  return counted(
    await db
      .select({ n: count() })
      .from(takedownRequests)
      .where(and(ofTheSummary, REQUEST_UNDECIDED)),
  );
}
