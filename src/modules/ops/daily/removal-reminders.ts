/**
 * The 40-hour reminder (C6): an undecided removal, a `/takedown` request
 * or an intimate-image report, is emailed to every operator once more
 * when 8 of its 48 hours are left.
 *
 * **On the hourly `:00` firing, not the daily digest.** The digest runs at
 * 12:00 UTC, so a removal filed between 04:00 and 20:00 would reach its
 * deadline before any digest saw it past 40 hours. Hourly, a reminder
 * goes out between 40 and 41 hours, and the email drain sends it within
 * the half hour after.
 *
 * **Once, however often the firing runs** (law 1). The outbox's dedupe
 * key does not say so on its own: a sent row is deleted, and a later
 * firing would owe it again. So a high-water mark does
 * (`REMOVAL_REMINDERS`): each firing owes the removals that came within 8
 * hours of their deadline since the mark, and moves the mark, in one
 * batch. The move is a claim (law 2): it lands only if the mark is still
 * the one this firing read, and every reminder is owed only if it landed,
 * so two firings that overlap owe each reminder once between them.
 *
 * **One by one only for what alerted one by one.** A removal request the
 * valve quieted, or one past the hour's one-by-one allowance, alerted
 * through the hourly email; it is reminded of the same way, in one
 * summary per operator per firing saying how many reached 40 hours.
 * Every report is reminded of one by one, and at most
 * `REQUEST_REMINDERS_PER_FIRING` requests, the soonest due; the rest are
 * counted into the summary too. So the batch has a bound however many
 * requests reach 40 hours together.
 */
import type { PrimaryCoreDb } from "../../../env";
import { eq, sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { cronCheckpoints } from "../../../db/schema-core";
import { nowSeconds } from "../../../lib/now";
import { operatorEmailMessage } from "../../../lib/sql/outbox";
import {
  REMOVAL_REMINDER_LEAD_SECONDS,
  undecidedRemovalsDue,
} from "../../safety/reports";
import { adminUserIds } from "../../safety/rules";
import { markedAt, REMOVAL_REMINDERS } from "../desk";
import { outboxInsertWhere, oweOutbox } from "../outbox";

type Db = ReturnType<typeof drizzle>;

type Removal = Awaited<ReturnType<typeof undecidedRemovalsDue>>[number];

/**
 * At most this many removal requests are reminded of one by one in one
 * firing; the rest are counted into the summary. The owner's number to
 * retune.
 */
export const REQUEST_REMINDERS_PER_FIRING = 20;

/**
 * Owe every operator a reminder for each removal that came within 8
 * hours of its deadline since the last firing. The first firing ever has
 * no mark, so it owes every undecided removal due within 8 hours,
 * overdue ones included.
 */
export async function oweRemovalReminders(
  db: PrimaryCoreDb,
  now = nowSeconds(),
): Promise<void> {
  await oweRemindersSince(db, await markedAt(db, REMOVAL_REMINDERS), now);
}

/**
 * `oweRemovalReminders`, from the mark `last` this firing read. A mark
 * that has moved since is another firing's claim, and this one then owes
 * nothing.
 */
export async function oweRemindersSince(
  db: PrimaryCoreDb,
  last: number | undefined,
  now: number,
): Promise<void> {
  const due = await undecidedRemovalsDue(db, {
    after:
      last === undefined ? undefined : last + REMOVAL_REMINDER_LEAD_SECONDS,
    until: now + REMOVAL_REMINDER_LEAD_SECONDS,
  });
  const claimed = {
    table: cronCheckpoints,
    where: sql`${cronCheckpoints.cronName} = ${REMOVAL_REMINDERS} and ${cronCheckpoints.lastRunAt} = ${now}`,
  };
  const oneByOne = ownReminders(due);
  // Every report is reminded of one by one, so the rest are requests, the
  // soonest due first.
  const quieted = due
    .filter((removal) => !oneByOne.includes(removal))
    .map((removal) => removal.ref.id);
  const reminders = oneByOne.flatMap((removal) =>
    adminUserIds().map((userId) =>
      outboxInsertWhere(
        db,
        // An operator's mail, drained first (design 232).
        oweOutbox(
          operatorEmailMessage(
            {
              to: { userId },
              template: { kind: "removal_reminder", dueAt: removal.dueAt },
            },
            `removal_reminder:${removal.key}:${userId}`,
            // Checked again at the send (#1419): decided since, it goes unsent.
            { removal: removal.ref },
          ),
        ),
        claimed,
        now,
      ),
    ),
  );
  const summaries =
    quieted.length === 0
      ? []
      : adminUserIds().map((userId) =>
          outboxInsertWhere(
            db,
            summaryOwed(userId, quieted, now),
            claimed,
            now,
          ),
        );
  await db.batch([claimStatement(db, last, now), ...reminders, ...summaries]);
}

/**
 * The removals reminded of one by one: every report (each is, per
 * `undecidedRemovalsDue`), and the soonest due requests that alerted one
 * by one, up to `REQUEST_REMINDERS_PER_FIRING`.
 * One pass in `due`'s order, which reads the requests soonest due first
 * (`undecidedRemovalsDue`), so each removal is in it once.
 */
function ownReminders(due: readonly Removal[]): readonly Removal[] {
  let requests = 0;
  return due.filter((removal) => {
    if (!removal.isOneByOne) return false;
    if (removal.kind === "report") return true;
    if (requests === REQUEST_REMINDERS_PER_FIRING) return false;
    requests += 1;
    return true;
  });
}

/**
 * At most this many requests a summary names, for the send to count
 * again (#1467). An outbox row holds at most 2 MB, and a request's id is
 * 26 characters, so this is far inside it; a firing past it names none,
 * and its summary goes as owed, with its count.
 */
export const SUMMARY_NAMES_AT_MOST = 1000;

/**
 * One operator's summary of the `requests` that did not alert one by one
 * and reached 40 hours since the last firing, keyed by this firing
 * (`now`): two firings in an hour name different requests, and a second
 * debt with the first's key would keep the first's list (#1467). It
 * names them, so the send counts the ones still undecided.
 */
function summaryOwed(userId: string, requests: readonly string[], now: number) {
  return oweOutbox(
    operatorEmailMessage(
      {
        to: { userId },
        template: { kind: "removal_reminder_summary", count: requests.length },
      },
      `removal_reminder_summary:${String(now)}:${userId}`,
      requests.length > SUMMARY_NAMES_AT_MOST ? {} : { requests },
    ),
  );
}

/**
 * Move the mark from `last` to `now`, only if it is still `last`: the
 * first mark is an insert that a racing first mark beats, and every later
 * one an update that a racing move beats.
 */
function claimStatement(db: Db, last: number | undefined, now: number) {
  const mark = db
    .insert(cronCheckpoints)
    .values({ cronName: REMOVAL_REMINDERS, lastRunAt: now });
  return last === undefined
    ? mark.onConflictDoNothing()
    : mark.onConflictDoUpdate({
        target: cronCheckpoints.cronName,
        set: { lastRunAt: now },
        setWhere: eq(cronCheckpoints.lastRunAt, last),
      });
}
