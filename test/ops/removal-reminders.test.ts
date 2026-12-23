import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  cronCheckpoints,
  outbox,
  reports,
  reviewQueue,
  takedownRequests,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { readOutboxRow, SUMMARY_NAMES_AT_MOST } from "../../src/lib/sql/outbox";
import { handleScheduled } from "../../src/modules/dispatch";
import { addAccount } from "../feed/helpers";
import {
  oweRemindersSince,
  oweRemovalReminders,
  REQUEST_REMINDERS_PER_FIRING,
} from "../../src/modules/ops/daily/removal-reminders";
import { emailSpy } from "../email-spy";

/**
 * C6's 40-hour reminder: an undecided removal is emailed to every
 * operator once more when 8 of its 48 hours are left — once, however
 * often the hourly firing runs (law 1).
 */
// Parsed rather than written: `unicorn/no-null` forbids the literal.
const NEVER_APPROVED = z.null().parse(JSON.parse("null"));
const HOUR = 3600;
const NOW = 1_800_000_000;
const ADMINS = env.ADMIN_USER_IDS;
const MARK = "removal-reminders";

function core() {
  return primaryCoreDb();
}

/**
 * A `/takedown` request filed `hoursAgo` hours before NOW, due 48 hours
 * after it, that alerted every operator one by one when it was filed.
 */
async function request(
  hoursAgo: number,
  overrides: Partial<typeof takedownRequests.$inferInsert> = {},
): Promise<string> {
  const id = newUlid();
  const createdAt = NOW - Math.round(hoursAgo * HOUR);
  await core()
    .insert(takedownRequests)
    .values({
      id,
      requesterEmail: "sam@example.com",
      signature: "Sam Runner",
      location: "https://elsewhere.example/img",
      dueAt: createdAt + 48 * HOUR,
      createdAt,
      idempotencyKey: newUlid(),
      holdState: "held",
      alertedAt: createdAt,
      ...overrides,
    });
  return id;
}

/**
 * A photo's Review row with one report of `reason`, `hoursAgo` hours
 * before NOW: an intimate one starts the 48 hours.
 */
async function reported(
  hoursAgo: number,
  options: {
    reason?: "intimate" | "spam";
    status?: "pending" | "reviewing" | "approved";
  } = {},
): Promise<string> {
  const subjectId = newUlid();
  const createdAt = NOW - hoursAgo * HOUR;
  await core()
    .insert(reports)
    .values({
      id: newUlid(),
      reporterId: newUlid(),
      subjectType: "photo",
      subjectId,
      reason: options.reason ?? "intimate",
      createdAt,
    });
  await core()
    .insert(reviewQueue)
    .values({
      id: newUlid(),
      subjectType: "photo",
      subjectId,
      source: "reports",
      status: options.status ?? "pending",
      createdAt,
    });
  return subjectId;
}

/**
 * A photo's Review row reported (intimate) `firstAgo` hours before NOW,
 * approved `approvedAgo` hours before, and reopened, pending, by a second
 * intimate report `againAgo` hours before (design 326, #1466).
 */
async function reopened(hours: {
  firstAgo: number;
  approvedAgo: number;
  againAgo: number;
}): Promise<string> {
  const subjectId = newUlid();
  for (const ago of [hours.firstAgo, hours.againAgo]) {
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: newUlid(),
        subjectType: "photo",
        subjectId,
        reason: "intimate",
        createdAt: NOW - ago * HOUR,
      });
  }
  await core()
    .insert(reviewQueue)
    .values({
      id: newUlid(),
      subjectType: "photo",
      subjectId,
      source: "reports",
      status: "pending",
      createdAt: NOW - hours.firstAgo * HOUR,
      openedAt: NOW - hours.againAgo * HOUR,
      approvedAt: NOW - hours.approvedAgo * HOUR,
    });
  return subjectId;
}

/**
 * `count` requests the valve quieted, each due 8 hours after `at`, in
 * bulk: D1 binds at most 100 values a statement.
 */
async function quietedRequests(count: number, at = NOW): Promise<string[]> {
  const rows = Array.from({ length: count }, () => ({
    id: newUlid(),
    requesterEmail: "sam@example.com",
    signature: "Sam Runner",
    location: "https://elsewhere.example/img",
    dueAt: at + 8 * HOUR,
    createdAt: at - 40 * HOUR,
    idempotencyKey: newUlid(),
    holdState: "valve" as const,
  }));
  for (let start = 0; start < rows.length; start += 8) {
    await core()
      .insert(takedownRequests)
      .values(rows.slice(start, start + 8));
  }
  return rows.map((row) => row.id);
}

function byText(a: string, b: string): number {
  return a.localeCompare(b);
}

const owedEmail = z.object({
  dedupeKey: z.string(),
  email: z.object({ to: z.unknown(), template: z.unknown() }),
  removal: z.unknown().optional(),
  requests: z.array(z.string()).optional(),
});

async function reminders() {
  const rows = await core()
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.kind, "operator_email"));
  return rows
    .map((row) => {
      const read = readOutboxRow("operator_email", row.payload);
      if (!read.ok) throw new Error(read.problem);
      return owedEmail.parse(read.message.payload);
    })
    .filter((email) => email.dedupeKey.startsWith("removal_reminder:"))
    .toSorted((a, b) => a.dedupeKey.localeCompare(b.dedupeKey));
}

async function summaries() {
  const rows = await core()
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.kind, "operator_email"));
  return rows
    .map((row) => {
      const read = readOutboxRow("operator_email", row.payload);
      if (!read.ok) throw new Error(read.problem);
      return owedEmail.parse(read.message.payload);
    })
    .filter((email) => email.dedupeKey.startsWith("removal_reminder_summary:"))
    .toSorted((a, b) => a.dedupeKey.localeCompare(b.dedupeKey));
}

async function keys(): Promise<string[]> {
  const owed = await reminders();
  return owed.map((email) => email.dedupeKey);
}

async function mark(): Promise<number | undefined> {
  const [row] = await core()
    .select({ at: cronCheckpoints.lastRunAt })
    .from(cronCheckpoints)
    .where(eq(cronCheckpoints.cronName, MARK));
  return row?.at;
}

beforeEach(async () => {
  await core().delete(takedownRequests);
  await core().delete(reports);
  await core().delete(reviewQueue);
  await core().delete(outbox);
  await core().delete(cronCheckpoints);
  Reflect.set(env, "ADMIN_USER_IDS", "op-one,op-two");
});

afterEach(() => {
  vi.restoreAllMocks();
  if (ADMINS === undefined) Reflect.deleteProperty(env, "ADMIN_USER_IDS");
  else Reflect.set(env, "ADMIN_USER_IDS", ADMINS);
});

describe("the 40-hour reminder", () => {
  it("owes every operator one for a request past 40 hours, with its deadline", async () => {
    const id = await request(40);

    await oweRemovalReminders(core(), NOW);

    const dueAt = NOW + 8 * HOUR;
    // The request it is about, which the send checks again (#1419).
    const removal = { kind: "request", id };
    expect(await reminders()).toStrictEqual([
      {
        dedupeKey: `removal_reminder:request:${id}:op-one`,
        email: {
          to: { userId: "op-one" },
          template: { kind: "removal_reminder", dueAt },
        },
        removal,
      },
      {
        dedupeKey: `removal_reminder:request:${id}:op-two`,
        email: {
          to: { userId: "op-two" },
          template: { kind: "removal_reminder", dueAt },
        },
        removal,
      },
    ]);
    expect(await mark()).toBe(NOW);
  });

  it("owes nothing for a request with more than 8 hours left", async () => {
    await request(39.99);
    await oweRemovalReminders(core(), NOW);
    expect(await reminders()).toStrictEqual([]);
  });

  it("owes one for an intimate-image report past 40 hours, pending or claimed", async () => {
    const pending = await reported(40);
    const claimed = await reported(40, { status: "reviewing" });

    await oweRemovalReminders(core(), NOW);

    expect(await keys()).toStrictEqual(
      [
        `removal_reminder:photo:${claimed}:0:op-one`,
        `removal_reminder:photo:${claimed}:0:op-two`,
        `removal_reminder:photo:${pending}:0:op-one`,
        `removal_reminder:photo:${pending}:0:op-two`,
      ].toSorted((a, b) => a.localeCompare(b)),
    );
    expect(await reminders()).toMatchObject([
      { email: { template: { dueAt: NOW + 8 * HOUR } } },
      { email: { template: { dueAt: NOW + 8 * HOUR } } },
      { email: { template: { dueAt: NOW + 8 * HOUR } } },
      { email: { template: { dueAt: NOW + 8 * HOUR } } },
    ]);
    // Each names its Review row, which the send checks again (#1419).
    const queued = await core()
      .select({ id: reviewQueue.id, subjectId: reviewQueue.subjectId })
      .from(reviewQueue);
    const rowOf = new Map(queued.map((row) => [row.subjectId, row.id]));
    const emails = await reminders();
    expect(
      emails.map((email) => ({
        dedupeKey: email.dedupeKey,
        removal: email.removal,
      })),
    ).toStrictEqual(
      [claimed, claimed, pending, pending]
        .map((subjectId, index) => ({
          dedupeKey: `removal_reminder:photo:${subjectId}:0:${index % 2 === 0 ? "op-one" : "op-two"}`,
          removal: {
            kind: "report",
            id: rowOf.get(subjectId),
            approvedAt: NEVER_APPROVED,
          },
        }))
        .toSorted((a, b) => a.dedupeKey.localeCompare(b.dedupeKey)),
    );
  });

  it("owes nothing for what is decided, or never started the 48 hours", async () => {
    await request(41, { status: "removed" });
    await request(41, { status: "declined" });
    await reported(41, { status: "approved" });
    await reported(41, { reason: "spam" });
    await reported(39);

    await oweRemovalReminders(core(), NOW);

    expect(await reminders()).toStrictEqual([]);
  });

  it("owes nothing for a request that alerted nobody: blocked, or waiting on its confirm", async () => {
    await request(41, { holdState: "blocked" });
    await request(41, { holdState: "confirm" });

    await oweRemovalReminders(core(), NOW);

    expect(await reminders()).toStrictEqual([]);
  });

  it("reminds one by one of each request that alerted one by one, and one whose link is not ours", async () => {
    const hid = await request(41, { alertedAt: undefined, hidAt: NOW });
    // A link that is not ours stores no hold state.
    const notOurs = await request(41, { holdState: undefined });

    await oweRemovalReminders(core(), NOW);

    expect(await keys()).toStrictEqual(
      [
        `removal_reminder:request:${hid}:op-one`,
        `removal_reminder:request:${hid}:op-two`,
        `removal_reminder:request:${notOurs}:op-one`,
        `removal_reminder:request:${notOurs}:op-two`,
      ].toSorted((a, b) => a.localeCompare(b)),
    );
    expect(await summaries()).toStrictEqual([]);
  });

  it("reminds of the requests that did not alert one by one in one summary an operator, however many", async () => {
    for (let index = 0; index < 10; index += 1) await request(41);
    const quieted = [
      // The soonest due first, as the summary names them.
      await request(41.5, { holdState: "valve", alertedAt: undefined }),
      await request(41, { holdState: "valve", alertedAt: undefined }),
      // Held a subject already out of view past the hour's allowance.
      await request(41, { alertedAt: undefined, heldAt: NOW - 41 * HOUR }),
    ];

    await oweRemovalReminders(core(), NOW);

    expect(await reminders()).toHaveLength(20);
    // Keyed by the firing (#1467): another firing's summary names other
    // requests, so it is never this one's row.
    const firing = String(NOW);
    const owed = await summaries();
    expect(
      owed.map((email) => ({ ...email, requests: undefined })),
    ).toStrictEqual(
      ["op-one", "op-two"].map((userId) => ({
        dedupeKey: `removal_reminder_summary:${firing}:${userId}`,
        email: {
          to: { userId },
          template: { kind: "removal_reminder_summary", count: 3 },
        },
        requests: undefined,
      })),
    );
    // Each names the requests it counts, which the send counts again
    // (#1467). Two are due in the same second, in no order.
    for (const email of owed) {
      expect(email.requests?.[0]).toBe(quieted[0]);
      expect(email.requests?.toSorted(byText)).toStrictEqual(
        quieted.toSorted(byText),
      );
    }
  });

  it("reminds one by one of the soonest due requests up to the firing's number, every report, and counts the rest", async () => {
    // Filed in one hour, confirmed across the next forty: each alerted
    // one by one at its confirm, and all reach 40 hours together. Filed
    // latest first, so the soonest due are the last ids.
    const filed: string[] = [];
    const over = REQUEST_REMINDERS_PER_FIRING + 5;
    for (let index = 0; index < over; index += 1) {
      filed.push(await request(40 + (index + 1) / 100));
    }
    const report = await reported(41);

    await oweRemovalReminders(core(), NOW);

    const soonest = filed.slice(-REQUEST_REMINDERS_PER_FIRING);
    expect(await keys()).toStrictEqual(
      [...soonest.map((id) => `request:${id}`), `photo:${report}:0`]
        .flatMap((key) => [
          `removal_reminder:${key}:op-one`,
          `removal_reminder:${key}:op-two`,
        ])
        .toSorted((a, b) => a.localeCompare(b)),
    );
    const owed = await summaries();
    expect(owed.map((email) => email.email.template)).toStrictEqual([
      { kind: "removal_reminder_summary", count: 5 },
      { kind: "removal_reminder_summary", count: 5 },
    ]);
    // The ones past the firing's number: the latest due, which were filed first.
    const rest = filed.slice(0, 5).toReversed();
    expect(owed.map((email) => email.requests)).toStrictEqual([rest, rest]);
  });

  it("owes each firing in an hour its own summary, naming its own requests (#1467)", async () => {
    const first = await request(41, {
      holdState: "valve",
      alertedAt: undefined,
    });
    await oweRemovalReminders(core(), NOW);
    // Due 5 minutes into the next firing's window, which a re-run of the
    // hour's firing at NOW + 5 minutes reaches.
    const later = await request(40 - 300 / HOUR, {
      holdState: "valve",
      alertedAt: undefined,
    });

    await oweRemovalReminders(core(), NOW + 300);

    const owed = await summaries();
    expect(
      owed.map((email) => [email.dedupeKey, email.requests]),
    ).toStrictEqual([
      [`removal_reminder_summary:${String(NOW)}:op-one`, [first]],
      [`removal_reminder_summary:${String(NOW)}:op-two`, [first]],
      [`removal_reminder_summary:${String(NOW + 300)}:op-one`, [later]],
      [`removal_reminder_summary:${String(NOW + 300)}:op-two`, [later]],
    ]);
  });

  it("names at most SUMMARY_NAMES_AT_MOST requests, and past it names none and counts them as owed (#1467)", async () => {
    const named = await quietedRequests(SUMMARY_NAMES_AT_MOST);

    await oweRemovalReminders(core(), NOW);

    const [owed] = await summaries();
    expect(owed?.email.template).toStrictEqual({
      kind: "removal_reminder_summary",
      count: SUMMARY_NAMES_AT_MOST,
    });
    expect(owed?.requests?.toSorted(byText)).toStrictEqual(
      named.toSorted(byText),
    );

    // One more, in a later firing's window: a list that size would not
    // fit the row's 2 MB, so it is counted and named nowhere.
    await core().delete(outbox);
    await quietedRequests(SUMMARY_NAMES_AT_MOST + 1, NOW + HOUR);
    await oweRemovalReminders(core(), NOW + HOUR);

    const [past] = await summaries();
    expect(past?.email.template).toStrictEqual({
      kind: "removal_reminder_summary",
      count: SUMMARY_NAMES_AT_MOST + 1,
    });
    expect(past).not.toHaveProperty("requests");
  });

  it("reminds one by one of exactly the firing's number of requests, with no summary", async () => {
    for (let index = 0; index < REQUEST_REMINDERS_PER_FIRING; index += 1) {
      await request(41);
    }

    await oweRemovalReminders(core(), NOW);

    expect(await reminders()).toHaveLength(2 * REQUEST_REMINDERS_PER_FIRING);
    expect(await summaries()).toStrictEqual([]);
  });

  it("reminds of a report one by one past the firing's number of requests, which counts no report", async () => {
    for (let index = 0; index < REQUEST_REMINDERS_PER_FIRING; index += 1) {
      await request(41);
    }
    await reported(41);

    await oweRemovalReminders(core(), NOW);

    expect(await reminders()).toHaveLength(
      2 * (REQUEST_REMINDERS_PER_FIRING + 1),
    );
    expect(await summaries()).toStrictEqual([]);
  });

  it("runs a reopened row's clock from the reports since its last Approve, not its first report (#1466)", async () => {
    // Reported 60 hours ago, approved 45 hours ago, reported again 41
    // hours ago: due in 7 hours, not 12 hours overdue.
    const again = await reopened({
      firstAgo: 60,
      approvedAgo: 45,
      againAgo: 41,
    });
    // Reported again 20 hours ago: 28 hours left, so nothing yet.
    await reopened({ firstAgo: 60, approvedAgo: 45, againAgo: 20 });

    await oweRemovalReminders(core(), NOW);

    const approvedAt = NOW - 45 * HOUR;
    const [row] = await core()
      .select({ id: reviewQueue.id })
      .from(reviewQueue)
      .where(eq(reviewQueue.subjectId, again));
    expect(await reminders()).toStrictEqual(
      ["op-one", "op-two"].map((userId) => ({
        // Keyed by its opening, so an earlier opening's unsent reminder
        // does not stand for it.
        dedupeKey: `removal_reminder:photo:${again}:${String(approvedAt)}:${userId}`,
        email: {
          to: { userId },
          template: { kind: "removal_reminder", dueAt: NOW + 7 * HOUR },
        },
        removal: { kind: "report", id: row?.id, approvedAt },
      })),
    );
  });

  it("counts the report that reopened the row, filed before an Approve that raced it (#1466)", async () => {
    // Filed a second before the Approve, whose page it reached too late:
    // `fileReport`'s bar still counts it, so it reopened the row, stamped
    // with its own time.
    const subjectId = await reopened({
      firstAgo: 60,
      approvedAgo: 41,
      againAgo: 41 + 1 / HOUR,
    });

    await oweRemovalReminders(core(), NOW);

    const reportedAt = NOW - 41 * HOUR - 1;
    expect(await reminders()).toMatchObject([
      { email: { template: { dueAt: reportedAt + 48 * HOUR } } },
      { email: { template: { dueAt: reportedAt + 48 * HOUR } } },
    ]);
    expect(await keys()).toStrictEqual([
      `removal_reminder:photo:${subjectId}:${String(NOW - 41 * HOUR)}:op-one`,
      `removal_reminder:photo:${subjectId}:${String(NOW - 41 * HOUR)}:op-two`,
    ]);
  });

  it("counts a report in its Approve's own second, which the page may not have shown (#1466)", async () => {
    const subjectId = await reopened({
      firstAgo: 60,
      approvedAgo: 41,
      againAgo: 41,
    });

    await oweRemovalReminders(core(), NOW);

    expect(await keys()).toStrictEqual([
      `removal_reminder:photo:${subjectId}:${String(NOW - 41 * HOUR)}:op-one`,
      `removal_reminder:photo:${subjectId}:${String(NOW - 41 * HOUR)}:op-two`,
    ]);
  });

  it("on its first firing, reminds of an overdue removal too", async () => {
    const overdue = await request(60);
    const report = await reported(60);

    await oweRemovalReminders(core(), NOW);

    expect(await keys()).toStrictEqual(
      [
        `removal_reminder:request:${overdue}:op-one`,
        `removal_reminder:request:${overdue}:op-two`,
        `removal_reminder:photo:${report}:0:op-one`,
        `removal_reminder:photo:${report}:0:op-two`,
      ].toSorted((a, b) => a.localeCompare(b)),
    );
  });
});

describe("once per removal", () => {
  it("owes nothing again an hour later, after the first was sent", async () => {
    await request(40);
    await reported(40);
    await oweRemovalReminders(core(), NOW);
    // Sent: the drain deletes a sent row, so the dedupe key alone would
    // not stop a second.
    await core().delete(outbox);

    await oweRemovalReminders(core(), NOW + HOUR);

    expect(await reminders()).toStrictEqual([]);
    expect(await mark()).toBe(NOW + HOUR);
  });

  it("reminds next hour of only what crossed 40 hours since", async () => {
    await request(40);
    await reported(40);
    await oweRemovalReminders(core(), NOW);
    await core().delete(outbox);
    const later = await request(39.5);
    const laterReport = await reported(39.5);
    // Inside the next hour's window by a second, and outside it by one.
    const edge = await request(39);
    await request(39 - 1 / HOUR);

    await oweRemovalReminders(core(), NOW + HOUR);

    expect(await keys()).toStrictEqual(
      [
        `removal_reminder:request:${later}:op-one`,
        `removal_reminder:request:${later}:op-two`,
        `removal_reminder:request:${edge}:op-one`,
        `removal_reminder:request:${edge}:op-two`,
        `removal_reminder:photo:${laterReport}:0:op-one`,
        `removal_reminder:photo:${laterReport}:0:op-two`,
      ].toSorted((a, b) => a.localeCompare(b)),
    );
  });

  it("owes nothing when another firing moved the mark since this one read it", async () => {
    await request(41);
    await reported(41);
    await core()
      .insert(cronCheckpoints)
      .values({ cronName: MARK, lastRunAt: NOW - 10 });

    // Read 20 hours ago, but the mark is `NOW - 10`: another firing's claim.
    await oweRemindersSince(core(), NOW - 20 * HOUR, NOW);

    expect(await reminders()).toStrictEqual([]);
    expect(await mark()).toBe(NOW - 10);
  });

  it("owes nothing when another first firing marked before this one", async () => {
    await request(41);
    await core()
      .insert(cronCheckpoints)
      .values({ cronName: MARK, lastRunAt: NOW - 10 });

    await oweRemindersSince(core(), undefined, NOW);

    expect(await reminders()).toStrictEqual([]);
    expect(await mark()).toBe(NOW - 10);
  });
});

describe("the hourly firing", () => {
  it("owes the reminder on the :00 firing", async () => {
    const now = nowSeconds();
    const id = newUlid();
    await core()
      .insert(takedownRequests)
      .values({
        id,
        requesterEmail: "sam@example.com",
        signature: "Sam Runner",
        location: "https://elsewhere.example/img",
        dueAt: now + 7 * HOUR,
        createdAt: now - 41 * HOUR,
        idempotencyKey: newUlid(),
        alertedAt: now - 41 * HOUR,
      });

    // The firing's own drain sends operator mail at once (design 232); a
    // sender that fails leaves the rows owed, so they can be read. Real
    // operators, so the send is tried rather than skipped.
    const operators = [newUlid(), newUlid()].toSorted((a, b) =>
      a.localeCompare(b),
    );
    for (const operator of operators) await addAccount(operator, true);
    Reflect.set(env, "ADMIN_USER_IDS", operators.join(","));
    const send = emailSpy().mockRejectedValue(new Error("sender down"));
    vi.spyOn(console, "error").mockImplementation(() => {
      // The failed sends are reported; keep the output quiet.
    });

    const lapsed = newUlid();
    await core()
      .insert(takedownRequests)
      .values({
        id: lapsed,
        requesterEmail: "you@example.com",
        signature: "Sam Runner",
        location: "https://elsewhere.example/img",
        dueAt: now - HOUR,
        createdAt: now - 49 * HOUR,
        idempotencyKey: newUlid(),
        holdState: "confirm",
      });

    await handleScheduled({ cron: "0 * * * *" } as ScheduledController);

    expect(await keys()).toStrictEqual(
      operators.map((operator) => `removal_reminder:request:${id}:${operator}`),
    );
    expect(send).toHaveBeenCalledTimes(2);
    // The same firing declines a request whose confirm link lapsed.
    const [after] = await core()
      .select({ status: takedownRequests.status })
      .from(takedownRequests)
      .where(eq(takedownRequests.id, lapsed));
    expect(after?.status).toBe("declined");
  });
});
