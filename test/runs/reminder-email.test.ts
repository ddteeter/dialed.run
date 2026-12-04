import { and, eq, isNull } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import {
  notifications,
  outbox,
  processedWebhookEvents,
  reminderEmailDays,
  runs,
  stravaConnections,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { calendarDay, clockLabel } from "../../src/lib/dates";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { readOutboxRow } from "../../src/lib/sql/outbox";
import { setEmailPreference } from "../../src/modules/email/preferences";
import {
  drainOutbox,
  outboxInsert,
  oweOutbox,
} from "../../src/modules/ops/outbox/outbox";
import { outboxHandlers as registryWith } from "../../src/modules/dispatch/outbox-handlers";
import { emailHandler } from "../../src/modules/ops/owed-email/owed-email";
import { handleImportsBatch } from "../../src/modules/runs/consumer";
import type { ConsumerDeps } from "../../src/modules/runs/consumer";
import { emailDebt } from "../../src/modules/email";
import {
  REMINDER_EMAIL_DELAY_S,
  isReminderStillOwed,
  owedReminderEmail,
  remindersSince,
  stillOwedWhere,
  type EarlierReminder,
  type EmailedDay,
} from "../../src/modules/runs/strava/reminder-email";
import { pairWithReminder } from "../../src/modules/runs/strava/reminder-match";
import { fakeMail, seedUser } from "../email/helpers";
import {
  batchOf,
  fakeMessage,
  oweImportFileDeleteInCore,
  oweInCore,
  weatherLater,
} from "../queue-fakes";
import { beforeEachWriteBatch } from "../before-write-batch";

/**
The drains' registry, as production assembles it (no linker).
*/
const outboxHandlers = registryWith(undefined);

/**
 * STR-9 (design 140): a run landing on Strava owes one reminder email, 20
 * minutes on, at most one a day, skipped once its bell row is read. The
 * failure mode is emailing a runner over and over, so each way it could
 * repeat is pinned.
 */

const HOUR = 60 * 60;
const CHICAGO = "America/Chicago";
// 2026-10-12 14:00 UTC is 9:00 AM in Chicago (CDT, UTC−5).
const LANDED = Math.floor(Date.UTC(2026, 9, 12, 14) / 1000);

function landing(
  overrides: Partial<Parameters<typeof owedReminderEmail>[1]> = {},
) {
  return {
    userId: "u1",
    at: LANDED,
    zone: CHICAGO,
    ...overrides,
  };
}

function reminder(
  createdAt: number,
  overrides: Partial<EarlierReminder> = {},
): EarlierReminder {
  return { createdAt, read: false, ...overrides };
}

const NONE_SENT: readonly EmailedDay[] = [];

function owed(
  earlier: readonly EarlierReminder[],
  emailed: readonly EmailedDay[] = NONE_SENT,
  at = LANDED,
) {
  return owedReminderEmail({ earlier, emailed }, landing({ at }));
}

function runsCounted(
  earlier: readonly EarlierReminder[],
  emailed: readonly EmailedDay[] = NONE_SENT,
  at = LANDED,
): number | undefined {
  const debt = owed(earlier, emailed, at);
  if (debt?.message.kind !== "email") return undefined;
  const { template } = debt.message.payload.email;
  return template.kind === "run_reminder" ? template.runs : undefined;
}

describe("owedReminderEmail: whether a landing owes the email", () => {
  it("owes it while today's has not gone: held 20 minutes, keyed by the runner's day, naming its landing", () => {
    expect(owed([])).toStrictEqual({
      message: {
        kind: "email",
        payload: {
          dedupeKey: "run_reminder:u1:12 Oct 2026",
          email: {
            to: { userId: "u1" },
            template: { kind: "run_reminder", landedAt: "9:00 AM", runs: 1 },
          },
          reminder: { userId: "u1", landedAt: LANDED, day: "12 Oct 2026" },
        },
      },
      notBefore: LANDED + 20 * 60,
    });
    expect(REMINDER_EMAIL_DELAY_S).toBe(1200);
  });

  it("writes the clock and the day in UTC when the runner's zone is unknown", () => {
    const debt = owedReminderEmail(
      { earlier: [], emailed: [] },
      landing({ zone: undefined }),
    );
    expect(debt?.message).toMatchObject({
      payload: {
        email: { template: { landedAt: "2:00 PM" } },
        reminder: { day: "12 Oct 2026" },
      },
    });
  });

  it("owes nothing once today's email went", () => {
    expect(
      owed([], [{ day: "12 Oct 2026", coveredUntil: LANDED - HOUR }]),
    ).toBeUndefined();
  });

  it("still owes it after an earlier reminder today whose email never went", () => {
    // The first was skipped — its run's file arrived — so the day is open.
    expect(owed([reminder(LANDED - 3 * HOUR, { read: true })])).toBeDefined();
  });

  it("reckons the day in the runner's zone, not UTC's", () => {
    // 03:00 UTC on the 12th is 10 PM on the 11th in Chicago: that email
    // was yesterday's there, and today's in UTC.
    const lastNight = [
      { day: "11 Oct 2026", coveredUntil: LANDED - 11 * HOUR },
    ];
    expect(owed([], lastNight)).toBeDefined();
    expect(
      owedReminderEmail(
        { earlier: [], emailed: [{ day: "12 Oct 2026", coveredUntil: 1 }] },
        landing({ zone: undefined }),
      ),
    ).toBeUndefined();
  });

  it("counts yesterday's unread reminders after yesterday's email went", () => {
    const yesterday = LANDED - 24 * HOUR;
    // Yesterday's email covered up to the landing that owed it — that
    // reminder's own time, so the reminder itself is covered.
    const sentYesterday = [{ day: "11 Oct 2026", coveredUntil: yesterday }];
    // Only the one the email covered.
    expect(runsCounted([reminder(yesterday)], sentYesterday)).toBe(1);
    // A later one it did not cover — unless it was read.
    expect(
      runsCounted(
        [
          reminder(yesterday),
          reminder(yesterday + HOUR),
          reminder(yesterday + 2 * HOUR, { read: true }),
          reminder(yesterday + 3 * HOUR),
        ],
        sentYesterday,
      ),
    ).toBe(3);
  });

  it("counts every unread reminder of yesterday's when no email went yesterday", () => {
    const yesterday = LANDED - 24 * HOUR;
    expect(runsCounted([reminder(yesterday)])).toBe(2);
    expect(
      runsCounted([reminder(yesterday, { read: true }), reminder(yesterday)]),
    ).toBe(2);
  });

  it("finds yesterday across a 25-hour day", () => {
    // Chicago fell back on Sun 1 Nov 2026. At 23:30 that night (05:30 UTC
    // on the 2nd) yesterday is Oct 31, which began 48.5 hours earlier.
    const lateOnFall = Math.floor(Date.UTC(2026, 10, 2, 5, 30) / 1000);
    const oct31 = Math.floor(Date.UTC(2026, 9, 31, 5, 15) / 1000);
    expect(runsCounted([reminder(oct31)], NONE_SENT, lateOnFall)).toBe(2);
    expect(owed([], NONE_SENT, lateOnFall)?.message).toMatchObject({
      payload: { dedupeKey: "run_reminder:u1:1 Nov 2026" },
    });
  });

  it("finds yesterday in the first hour after a 23-hour day", () => {
    // Chicago sprang forward on Sun 8 Mar 2026. At 00:30 on the 9th (05:30
    // UTC) yesterday is the 8th; 24 hours back is the 7th.
    const afterSpring = Math.floor(Date.UTC(2026, 2, 9, 5, 30) / 1000);
    const mar8 = Math.floor(Date.UTC(2026, 2, 8, 15) / 1000);
    expect(runsCounted([reminder(mar8)], NONE_SENT, afterSpring)).toBe(2);
    const mar8Sent = [{ day: "8 Mar 2026", coveredUntil: mar8 + 1 }];
    expect(runsCounted([reminder(mar8)], mar8Sent, afterSpring)).toBe(1);
  });

  it("does not count a reminder from two days back", () => {
    expect(runsCounted([reminder(LANDED - 48 * HOUR)])).toBe(1);
  });
});

function core() {
  return primaryCoreDb();
}

async function connectedRunner(
  options: Readonly<{ isVerified?: boolean }> = {},
): Promise<{ userId: string; athleteId: string; email: string }> {
  const { userId, email } = await seedUser(options);
  const athleteId = newUlid();
  await core()
    .insert(stravaConnections)
    .values({ userId, athleteId, refreshToken: "refresh" });
  return { userId, athleteId, email };
}

function reminderJob(athleteId: string) {
  return {
    type: "strava_reminder",
    athleteId,
    objectId: newUlid(),
    aspectType: "create",
    eventTime: nowSeconds(),
  };
}

function deps(overrides: Partial<ConsumerDeps> = {}): ConsumerDeps {
  return {
    db: primaryCoreDb(),
    importBucket: env.IMPORTS,
    captureException: vi.fn(),
    owe: oweInCore,
    oweFileDelete: oweImportFileDeleteInCore,
    attachObservation: weatherLater,
    ...overrides,
  };
}

async function deliver(body: unknown, consumer = deps()): Promise<void> {
  const message = fakeMessage(newUlid(), body);
  await handleImportsBatch(batchOf("dialed-imports", [message]), consumer);
}

/**
 * The race a reminder's claim loses: an upload it has not paired lands
 * (so its own reminder is not owed), or, when one is there, another
 * reminder pairs it first.
 */
async function loseTheClaim(userId: string): Promise<void> {
  const [unpaired] = await core()
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.userId, userId), isNull(runs.reminderMatchedAt)));
  if (unpaired === undefined) {
    await core()
      .insert(runs)
      .values({
        id: newUlid(),
        userId,
        source: "file",
        startedAt: nowSeconds() - 2000,
        durationS: 1800,
        distanceM: 5000,
        title: "Uploaded meanwhile",
      });
    return;
  }
  await core()
    .update(runs)
    .set({ reminderMatchedAt: nowSeconds() })
    .where(eq(runs.id, unpaired.id));
}

async function owedFor(userId: string) {
  const rows = await core()
    .select()
    .from(outbox)
    .where(eq(outbox.kind, "email"));
  return rows.filter((row) =>
    row.dedupeKey.startsWith(`run_reminder:${userId}:`),
  );
}

async function reminderRows(userId: string) {
  return core()
    .select()
    .from(notifications)
    .where(eq(notifications.userId, userId));
}

describe("the consumer owes it in the bell row's batch", () => {
  it("owes one email, 20 minutes after the run landed, naming the bell row's landing", async () => {
    const { userId, athleteId } = await connectedRunner();
    const before = nowSeconds();
    await deliver(reminderJob(athleteId));
    const after = nowSeconds();

    const [row, ...rest] = await owedFor(userId);
    expect(rest).toStrictEqual([]);
    expect(row?.nextAttemptAt).toBeGreaterThanOrEqual(before + 1200);
    expect(row?.nextAttemptAt).toBeLessThanOrEqual(after + 1200);
    const landed = (row?.nextAttemptAt ?? 0) - 1200;
    const [bell] = await reminderRows(userId);
    // The bell row lands at the landing the email names, to the second.
    expect(bell?.createdAt).toBe(landed);
    const read = readOutboxRow(row?.kind ?? "", row?.payload ?? "");
    expect(read).toStrictEqual({
      ok: true,
      message: {
        kind: "email",
        payload: {
          dedupeKey: `run_reminder:${userId}:${calendarDay(landed)}`,
          email: {
            to: { userId },
            template: {
              kind: "run_reminder",
              landedAt: clockLabel(landed),
              runs: 1,
            },
          },
          reminder: {
            userId,
            landedAt: landed,
            day: calendarDay(landed),
          },
        },
      },
    });
    // D-33: no Strava id rides the outbox.
    expect(row?.payload).not.toContain(athleteId);
  });

  it("reckons in UTC, quietly, when no zone lookup is wired", async () => {
    const { athleteId } = await connectedRunner();
    const consumer = deps();
    await deliver(reminderJob(athleteId), consumer);
    expect(consumer.captureException).not.toHaveBeenCalled();
  });

  it("reads yesterday's reminders and email from the database: the next day counts both", async () => {
    const { userId, athleteId } = await connectedRunner();
    const yesterday = nowSeconds() - 24 * HOUR;
    // Yesterday's email was owed by the first; the second came later.
    await core()
      .insert(reminderEmailDays)
      .values({ userId, day: calendarDay(yesterday), coveredUntil: yesterday });
    await core()
      .insert(notifications)
      .values(
        [yesterday, yesterday + 1].map((createdAt) => ({
          id: newUlid(),
          userId,
          kind: "strava_reminder",
          subjectId: newUlid(),
          body: "New run on Strava",
          read: false,
          createdAt,
        })),
      );
    await deliver(reminderJob(athleteId));

    const [row] = await owedFor(userId);
    expect(row?.payload).toContain('"runs":2');
  });

  it("sends one email for two runs the same day, and owes none after it went", async () => {
    const { userId, athleteId, email } = await connectedRunner();
    await deliver(reminderJob(athleteId));
    const [first] = await owedFor(userId);
    await deliver(reminderJob(athleteId));

    // One row, saying what the first owed: the second took it over.
    expect(await reminderRows(userId)).toHaveLength(2);
    const [row, ...rest] = await owedFor(userId);
    expect(rest).toStrictEqual([]);
    expect(row?.payload).toBe(first?.payload);

    const mail = fakeMail();
    await drainLater(mail);
    expect(sentTo(mail, email)).toHaveLength(1);

    // Today's went: a third run owes nothing.
    await deliver(reminderJob(athleteId));
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("emails a later run the same day when the first email was skipped by its upload", async () => {
    const { userId, athleteId, email } = await connectedRunner();
    await deliver(reminderJob(athleteId));
    // The first run's file arrives: its reminder is read.
    await core()
      .update(notifications)
      .set({ read: true })
      .where(eq(notifications.userId, userId));
    const mail = fakeMail();
    await drainLater(mail);
    expect(sentTo(mail, email)).toStrictEqual([]);

    await deliver(reminderJob(athleteId));
    await drainLater(mail);
    expect(sentTo(mail, email)).toHaveLength(1);
  });

  it("emails a second run the same day when only the first run's file arrived", async () => {
    // The second debt took the row over and left the first's payload, so
    // the check is every reminder from that landing on, not the first one.
    const { userId, athleteId, email } = await connectedRunner();
    const first = reminderJob(athleteId);
    await deliver(first);
    await deliver(reminderJob(athleteId));
    await core()
      .update(notifications)
      .set({ read: true })
      .where(eq(notifications.subjectId, first.objectId));

    const mail = fakeMail();
    await drainLater(mail);
    expect(sentTo(mail, email)).toHaveLength(1);
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("marks the day covered up to the landing that owed it, not the send", async () => {
    const { userId } = await connectedRunner();
    // Owed two hours ago, so a mark at the send would be two hours later.
    const landedAt = nowSeconds() - 2 * HOUR;
    await bellRow(userId, landedAt);
    const day = calendarDay(landedAt);
    await owe(debtFor(userId, landedAt, day));
    await drainLater(fakeMail());

    expect(
      await core()
        .select({
          day: reminderEmailDays.day,
          at: reminderEmailDays.coveredUntil,
        })
        .from(reminderEmailDays)
        .where(eq(reminderEmailDays.userId, userId)),
    ).toStrictEqual([{ day, at: landedAt }]);
  });

  it("sends one email for two runs landing at once", async () => {
    const { athleteId, email } = await connectedRunner();
    await Promise.all([
      deliver(reminderJob(athleteId)),
      deliver(reminderJob(athleteId)),
    ]);
    const mail = fakeMail();
    await drainLater(mail);
    expect(sentTo(mail, email)).toHaveLength(1);
  });

  it("sends nothing for a second debt of a day whose email already went", async () => {
    // A debt that raced past the owe-time check — written before the day
    // was marked — is stopped by the same check when it is due.
    const { userId, athleteId, email } = await connectedRunner();
    await deliver(reminderJob(athleteId));
    const [row] = await owedFor(userId);
    const read = readOutboxRow(row?.kind ?? "", row?.payload ?? "");
    const mail = fakeMail();
    await drainLater(mail);
    expect(sentTo(mail, email)).toHaveLength(1);
    if (!read.ok) throw new Error("the owed row did not parse");
    await core().batch([outboxInsert(core(), oweOutbox(read.message))]);
    await drainLater(mail);
    expect(sentTo(mail, email)).toHaveLength(1);
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("owes once for a redelivered message, before the send and after it", async () => {
    const { userId, athleteId } = await connectedRunner();
    const job = reminderJob(athleteId);
    await deliver(job);
    const [first] = await owedFor(userId);
    await deliver(job);
    expect(await owedFor(userId)).toStrictEqual([first]);

    // Sent: the drain deletes the row. A redelivery now must not owe again.
    await core()
      .delete(outbox)
      .where(eq(outbox.id, first?.id ?? ""));
    await deliver(job);
    expect(await owedFor(userId)).toStrictEqual([]);
    expect(await reminderRows(userId)).toHaveLength(1);
  });

  it("owes nothing for an event redelivered after it paired an upload", async () => {
    // Delivery 1 pairs the run already uploaded and loses its ack. The run
    // is now paired, so a redelivery that re-asked "is there an unpaired
    // upload?" would hear no, and write a stale reminder with an email.
    // The clock is held still (#1295): the pairing stamps our own time at
    // delivery, not the event's, and the job is built a moment earlier, so
    // a second ticking over between them made the two differ by one.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(nowSeconds() * 1000);
    try {
      const { userId, athleteId } = await connectedRunner();
      const runId = newUlid();
      await core()
        .insert(runs)
        .values({
          id: runId,
          userId,
          source: "file",
          startedAt: nowSeconds() - 2000,
          durationS: 1800,
          distanceM: 5000,
          title: "Already uploaded",
        });
      const job = reminderJob(athleteId);
      await deliver(job);
      const [paired] = await core()
        .select({ at: runs.reminderMatchedAt })
        .from(runs)
        .where(eq(runs.id, runId));
      expect(paired?.at).toBe(job.eventTime);

      await deliver(job);
      expect(await reminderRows(userId)).toStrictEqual([]);
      expect(await owedFor(userId)).toStrictEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("times the bell row and its email once the reads are done, not before them (#1408)", async () => {
    // A list loaded while the reads ran ends at a row newer than their
    // start; Mark all read on it must not reach this reminder.
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = nowSeconds();
    vi.setSystemTime(start * 1000);
    try {
      const { userId, athleteId } = await connectedRunner();
      await deliver(
        reminderJob(athleteId),
        deps({
          runnerTimeZone: () => {
            vi.setSystemTime((start + 30) * 1000);
            return Promise.resolve("UTC");
          },
        }),
      );

      const [bell] = await reminderRows(userId);
      expect(bell?.createdAt).toBe(start + 30);
      const [row] = await owedFor(userId);
      expect(row?.nextAttemptAt).toBe(start + 30 + 1200);
    } finally {
      vi.useRealTimers();
    }
  });

  it("leaves a reminder whose claim never lands to the queue after three decisions, writing nothing (#1408)", async () => {
    const { userId, athleteId } = await connectedRunner();
    const job = reminderJob(athleteId);
    // Before each batch, the race that makes its claim lose: an upload
    // lands before the reminder's batch, and another reminder pairs it
    // before the pairing's. Twelve at most, so a delivery that never
    // stops still ends here, its claim landed.
    let races = 0;
    beforeEachWriteBatch(async () => {
      if (races >= 12) return;
      races += 1;
      await loseTheClaim(userId);
    });
    const consumer = deps();
    const message = fakeMessage(newUlid(), job);

    try {
      await handleImportsBatch(batchOf("dialed-imports", [message]), consumer);
    } finally {
      vi.restoreAllMocks();
    }

    expect(races).toBe(3);
    expect(message.retry).toHaveBeenCalledOnce();
    expect(message.ack).not.toHaveBeenCalled();
    expect(
      vi.mocked(consumer.captureException).mock.calls[0]?.[0],
    ).toStrictEqual(
      new Error("strava_reminder: no claim landed in 3 decisions"),
    );
    expect(await reminderRows(userId)).toStrictEqual([]);
    expect(await owedFor(userId)).toStrictEqual([]);
    expect(
      await core()
        .select()
        .from(processedWebhookEvents)
        .where(eq(processedWebhookEvents.objectId, job.objectId)),
    ).toStrictEqual([]);
  });

  it("reckons the runner's day and clock in their zone", async () => {
    const { userId, athleteId } = await connectedRunner();
    const zone = "Pacific/Kiritimati";
    await deliver(
      reminderJob(athleteId),
      deps({ runnerTimeZone: () => Promise.resolve(zone) }),
    );

    const [row] = await owedFor(userId);
    const landed = (row?.nextAttemptAt ?? 0) - 1200;
    expect(row?.dedupeKey).toBe(
      `run_reminder:${userId}:${calendarDay(landed, zone)}`,
    );
    expect(row?.payload).toContain(`"landedAt":"${clockLabel(landed, zone)}"`);
  });

  it("still writes the bell row, but owes no email, when the zone lookup fails", async () => {
    const { userId, athleteId } = await connectedRunner();
    const failure = new Error("weather down");
    const consumer = deps({ runnerTimeZone: () => Promise.reject(failure) });
    await deliver(reminderJob(athleteId), consumer);

    expect(consumer.captureException).toHaveBeenCalledWith(failure, {
      userId,
      surface: "runnerTimeZone",
    });
    expect(await reminderRows(userId)).toHaveLength(1);
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("owes the email in UTC when no zone lookup is handed in", async () => {
    const { userId, athleteId } = await connectedRunner();
    const consumer = deps();
    await deliver(reminderJob(athleteId), consumer);

    expect(consumer.captureException).not.toHaveBeenCalled();
    const [row] = await owedFor(userId);
    const landed = (row?.nextAttemptAt ?? 0) - 1200;
    expect(row?.dedupeKey).toBe(
      `run_reminder:${userId}:${calendarDay(landed)}`,
    );
  });
});

/**
A Strava reminder bell row of the runner's, unread unless told otherwise.
*/
async function bellRow(
  userId: string,
  createdAt: number,
  overrides: Partial<typeof notifications.$inferInsert> = {},
): Promise<void> {
  await core()
    .insert(notifications)
    .values({
      id: newUlid(),
      userId,
      kind: "strava_reminder",
      subjectId: newUlid(),
      body: "New run on Strava",
      read: false,
      createdAt,
      ...overrides,
    });
}

/**
A reminder email owed by a landing, as the consumer writes it.
*/
function debtFor(userId: string, landedAt: number, day = "the day") {
  return emailDebt(
    {
      to: { userId },
      template: { kind: "run_reminder", landedAt: "6:58 AM", runs: 1 },
    },
    {
      dedupeKey: `run_reminder:${userId}:${day}`,
      reminder: { userId, landedAt, day },
    },
  );
}

async function owe(message: ReturnType<typeof emailDebt>): Promise<void> {
  await core().batch([outboxInsert(core(), oweOutbox(message))]);
}

/**
The hourly drain, past the hold, sending through a fake binding.
*/
async function drainLater(mail: ReturnType<typeof fakeMail>): Promise<void> {
  await drainOutbox(primaryCoreDb(), [], {
    kinds: ["email"],
    now: nowSeconds() + HOUR,
    handlers: { ...outboxHandlers, email: emailHandler(() => mail) },
    report: vi.fn(),
  });
}

function sentTo(mail: ReturnType<typeof fakeMail>, address: string) {
  return mail.sent.filter((message) => message.to === address);
}

describe("at send time", () => {
  it("sends the owed reminder to a confirmed runner who wants it", async () => {
    const { userId, athleteId, email } = await connectedRunner();
    await deliver(reminderJob(athleteId));
    const mail = fakeMail();
    await drainLater(mail);

    const [message, ...rest] = sentTo(mail, email);
    expect(rest).toStrictEqual([]);
    expect(message?.subject).toBe("New run on Strava. Add it here.");
    expect(message?.text).toContain("A run landed on Strava at");
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("skips it once a matching upload has paired the reminder", async () => {
    const { userId, athleteId } = await connectedRunner();
    await deliver(reminderJob(athleteId));
    const runId = newUlid();
    const ended = nowSeconds() - 60;
    await core()
      .insert(runs)
      .values({
        id: runId,
        userId,
        source: "file",
        startedAt: ended - 1800,
        durationS: 1800,
        distanceM: 5000,
        title: "Morning run",
      });
    const pairing = pairWithReminder(core(), userId, runId, ended);
    await core().batch([pairing.pairRun, pairing.markRead]);

    const mail = fakeMail();
    await drainLater(mail);
    expect(
      mail.sent.filter((m) => m.subject.startsWith("New run on Strava")),
    ).toHaveLength(0);
    // Settled, not left owed: the row goes and nothing retries it.
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("skips it when the runner switched reminder emails off after it was owed", async () => {
    // Owed while the switch was on; turned off inside the 20 minutes. The
    // switch is read when the email is due, not when it was owed.
    const { userId, athleteId } = await connectedRunner();
    await deliver(reminderJob(athleteId));
    expect(await owedFor(userId)).toHaveLength(1);
    await setEmailPreference(core(), userId, "run_reminder", false);
    const mail = fakeMail();
    await drainLater(mail);
    expect(mail.sent).toStrictEqual([]);
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("skips it when the runner disconnected Strava inside the 20 minutes", async () => {
    const { userId, athleteId } = await connectedRunner();
    await deliver(reminderJob(athleteId));
    expect(await owedFor(userId)).toHaveLength(1);
    await core()
      .delete(stravaConnections)
      .where(eq(stravaConnections.userId, userId));
    const mail = fakeMail();
    await drainLater(mail);
    expect(mail.sent).toStrictEqual([]);
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("skips it for an address not yet confirmed", async () => {
    const { userId, athleteId } = await connectedRunner({ isVerified: false });
    await deliver(reminderJob(athleteId));
    const mail = fakeMail();
    await drainLater(mail);
    expect(mail.sent).toStrictEqual([]);
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("skips an email whose bell row is gone, and sends one without a bell row to repeat", async () => {
    const { userId } = await seedUser();
    const template = {
      kind: "run_reminder",
      landedAt: "6:58 AM",
      runs: 1,
    } as const;
    const gone = `run_reminder:${userId}:gone`;
    const plain = `run_reminder:${userId}:plain`;
    const owedGone = emailDebt(
      { to: { userId }, template },
      {
        dedupeKey: gone,
        reminder: { userId, landedAt: nowSeconds(), day: "gone" },
      },
    );
    const owedPlain = emailDebt(
      { to: { userId }, template },
      { dedupeKey: plain },
    );
    await core().batch([
      outboxInsert(core(), oweOutbox(owedGone)),
      outboxInsert(core(), oweOutbox(owedPlain)),
    ]);
    const mail = fakeMail();
    await drainLater(mail);
    expect(mail.sent).toHaveLength(1);
    expect(await owedFor(userId)).toStrictEqual([]);
  });
});

describe("isReminderStillOwed: some reminder from the landing on is unread", () => {
  const landedAt = Math.floor(Date.UTC(2026, 9, 12, 14) / 1000);
  const ref = (userId: string) => ({ userId, landedAt, day: "12 Oct 2026" });

  it("is owed for an unread reminder at the landing or after it", async () => {
    const { userId } = await connectedRunner();
    await bellRow(userId, landedAt, { read: true });
    expect(await isReminderStillOwed(core(), ref(userId))).toBe(false);
    await bellRow(userId, landedAt + HOUR);
    expect(await isReminderStillOwed(core(), ref(userId))).toBe(true);
  });

  it("is owed for the landing's own reminder, to the second", async () => {
    const { userId } = await connectedRunner();
    await bellRow(userId, landedAt);
    expect(await isReminderStillOwed(core(), ref(userId))).toBe(true);
  });

  it("is not owed for an unread reminder from before the landing, another kind, or another runner", async () => {
    const { userId } = await connectedRunner();
    const other = await connectedRunner();
    await bellRow(userId, landedAt - 1);
    await bellRow(userId, landedAt, { kind: "kit_reminder" });
    await bellRow(other.userId, landedAt);
    expect(await isReminderStillOwed(core(), ref(userId))).toBe(false);
  });

  it("is not owed once the runner disconnects or the day's email went", async () => {
    const { userId } = await connectedRunner();
    await bellRow(userId, landedAt);
    await core()
      .insert(reminderEmailDays)
      .values({ userId, day: "12 Oct 2026", coveredUntil: landedAt });
    expect(await isReminderStillOwed(core(), ref(userId))).toBe(false);
    expect(
      await isReminderStillOwed(core(), { ...ref(userId), day: "13 Oct 2026" }),
    ).toBe(true);
    await core()
      .delete(stravaConnections)
      .where(eq(stravaConnections.userId, userId));
    expect(
      await isReminderStillOwed(core(), { ...ref(userId), day: "13 Oct 2026" }),
    ).toBe(false);
  });

  it("reads the runner's reminders on an index that leads with the runner, never the prune's", async () => {
    const db = core();
    // The send-time check, and the owe-time history read it shares the
    // reminders' condition with.
    const plans = [
      db
        .select({ id: notifications.id })
        .from(notifications)
        .where(stillOwedWhere(db, ref("u1")))
        .limit(1),
      db
        .select({ at: notifications.createdAt })
        .from(notifications)
        .where(remindersSince("u1", landedAt)),
    ].map(async (query) => {
      const { sql, params } = query.toSQL();
      const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
        .bind(...params)
        .all<{ detail: string }>();
      return plan.results.map((row) => row.detail).join("\n");
    });
    const allDetails = await Promise.all(plans);
    expect(allDetails).toHaveLength(2);
    for (const details of allDetails) {
      expect(details).toMatch(
        /SEARCH notifications USING INDEX notifications_(?:dedupe|user_read) \(user_id=\? AND (?:kind|read)=\?\)/u,
      );
      expect(details).not.toMatch(/notifications_kind_created|SCAN/iu);
    }
  });
});
