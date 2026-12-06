import { and, eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  imports,
  notifications,
  outbox,
  processedWebhookEvents,
  runs,
  stravaConnections,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { handleImportsBatch } from "../../src/modules/runs/consumer";
import { coreDb } from "../../src/modules/runs/core-db";
import {
  REMINDER_MATCH_WINDOW_S,
  pairRunWith,
  pairWithReminder,
  unpairedUploadFor,
} from "../../src/modules/runs/strava/reminder-match";
import {
  batchOf,
  fakeMessage,
  inUtc,
  oweImportFileDeleteInCore,
  oweInCore,
  unlogged,
  weatherLater,
} from "../queue-fakes";
import { beforeNextWriteBatch } from "../before-write-batch";
import validTcx from "./fixtures/valid.tcx?raw";

/**
 * Round 25: one Strava reminder per run, cleared when that run's file is
 * uploaded — matched on when the run landed on Strava, since the start
 * time is activity data we never see.
 */

const HOUR = 60 * 60;
// valid.tcx starts 2026-08-15T12:00:00Z and lasts 1800 s.
const TCX_ENDED_AT = Math.floor(Date.UTC(2026, 7, 15, 12, 30) / 1000);

function nothing(): void {
  /*
   * Errors are not what these tests are about; each asserts on rows.
   */
}

async function deliver(body: unknown): Promise<void> {
  const job = fakeMessage(newUlid(), body);
  await handleImportsBatch(batchOf("dialed-imports", [job]), {
    db: primaryCoreDb(),
    importBucket: env.IMPORTS,
    captureException: nothing,
    owe: oweInCore,
    runnerTimeZone: inUtc,
    oweFileDelete: oweImportFileDeleteInCore,
    attachObservation: weatherLater,
    logParse: unlogged,
  });
}

async function seedReminder(
  userId: string,
  createdAt: number,
  overrides: { kind?: string; read?: boolean } = {},
): Promise<string> {
  const id = newUlid();
  await coreDb()
    .insert(notifications)
    .values({
      id,
      userId,
      kind: overrides.kind ?? "strava_reminder",
      subjectId: newUlid(),
      body: "New run on Strava",
      read: overrides.read ?? false,
      createdAt,
    });
  return id;
}

async function isRead(id: string): Promise<boolean | undefined> {
  const [row] = await coreDb()
    .select({ read: notifications.read })
    .from(notifications)
    .where(eq(notifications.id, id));
  return row?.read;
}

async function seedFileRun(
  userId: string,
  endedAt: number,
  durationS: number,
  source: "file" | "garmin" | "manual" = "file",
): Promise<string> {
  const id = newUlid();
  await coreDb()
    .insert(runs)
    .values({
      id,
      userId,
      source,
      startedAt: endedAt - durationS,
      durationS,
      distanceM: 5000,
      indoor: true,
      title: "Seeded",
      weatherStatus: "none",
    });
  return id;
}

async function importTcx(userId: string): Promise<void> {
  const importId = newUlid();
  const r2Key = `imports/${userId}/${importId}.tcx`;
  await env.IMPORTS.put(r2Key, new TextEncoder().encode(validTcx));
  await coreDb().insert(imports).values({
    id: importId,
    userId,
    r2Key,
    status: "pending",
    createdAt: nowSeconds(),
  });
  await deliver({ type: "import", importId });
}

async function connect(userId: string): Promise<string> {
  const athleteId = newUlid();
  await coreDb().insert(stravaConnections).values({
    userId,
    athleteId,
    refreshToken: "refresh",
  });
  return athleteId;
}

async function reminders(userId: string) {
  return coreDb()
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.kind, "strava_reminder"),
      ),
    );
}

async function pairedAt(runId: string): Promise<number | null | undefined> {
  const [row] = await coreDb()
    .select({ at: runs.reminderMatchedAt })
    .from(runs)
    .where(eq(runs.id, runId));
  return row?.at;
}

/**
 * Our own clock when the job runs, in unix seconds: later than the time
 * Strava stamped on the event, as a notice that arrives after the upload is.
 */
function receivedAt(seconds: number): void {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(seconds * 1000);
}

afterEach(() => {
  vi.useRealTimers();
});

async function landReminder(athleteId: string, landedAt: number) {
  await deliver({
    type: "strava_reminder",
    athleteId,
    objectId: newUlid(),
    aspectType: "create",
    eventTime: landedAt,
  });
}

describe("an upload clears the reminder its run left", () => {
  it("marks the reminder read when the run's file is imported, and pairs them", async () => {
    const userId = newUlid();
    const landed = TCX_ENDED_AT + HOUR;
    const reminder = await seedReminder(userId, landed);

    await importTcx(userId);

    expect(await isRead(reminder)).toBe(true);
    const [run] = await coreDb()
      .select({ at: runs.reminderMatchedAt })
      .from(runs)
      .where(eq(runs.userId, userId));
    expect(run?.at).toBe(landed);
  });

  it("leaves a reminder that landed before the run ended, or too long after", async () => {
    const userId = newUlid();
    const before = await seedReminder(userId, TCX_ENDED_AT - 60);
    const tooLate = await seedReminder(
      userId,
      TCX_ENDED_AT + REMINDER_MATCH_WINDOW_S + 60,
    );

    await importTcx(userId);

    expect(await isRead(before)).toBe(false);
    expect(await isRead(tooLate)).toBe(false);
    const [run] = await coreDb()
      .select({ at: runs.reminderMatchedAt })
      .from(runs)
      .where(eq(runs.userId, userId));
    expect(run?.at).toBeNull();
  });
});

describe("pairWithReminder: one upload clears one reminder", () => {
  it("clears only the oldest unread match, and only this runner's", async () => {
    const userId = newUlid();
    const endedAt = 1_800_000_000;
    const runId = await seedFileRun(userId, endedAt, 1800);
    const newer = await seedReminder(userId, endedAt + 2 * HOUR);
    const oldest = await seedReminder(userId, endedAt + HOUR);
    const alreadyRead = await seedReminder(userId, endedAt + 30, {
      read: true,
    });
    const otherKind = await seedReminder(userId, endedAt + 10, {
      kind: "kit_reminder",
    });
    const someoneElse = await seedReminder(newUlid(), endedAt + 10);

    const pairing = pairWithReminder(coreDb(), userId, runId, endedAt);
    await coreDb().batch([pairing.pairRun, pairing.markRead]);

    expect(await isRead(oldest)).toBe(true);
    expect(await pairedAt(runId)).toBe(endedAt + HOUR);
    expect(await isRead(newer)).toBe(false);
    expect(await isRead(alreadyRead)).toBe(true);
    expect(await isRead(otherKind)).toBe(false);
    expect(await isRead(someoneElse)).toBe(false);
  });

  it("takes both edges of the window", async () => {
    const userId = newUlid();
    const endedAt = 1_800_100_000;
    const first = await seedFileRun(userId, endedAt, 1800);
    const second = await seedFileRun(userId, endedAt, 1700);
    const atEnd = await seedReminder(userId, endedAt);
    const atEdge = await seedReminder(
      userId,
      endedAt + REMINDER_MATCH_WINDOW_S,
    );

    const one = pairWithReminder(coreDb(), userId, first, endedAt);
    await coreDb().batch([one.pairRun, one.markRead]);
    expect(await isRead(atEnd)).toBe(true);
    expect(await isRead(atEdge)).toBe(false);

    const two = pairWithReminder(coreDb(), userId, second, endedAt);
    await coreDb().batch([two.pairRun, two.markRead]);
    expect(await isRead(atEdge)).toBe(true);
    expect(await pairedAt(second)).toBe(endedAt + REMINDER_MATCH_WINDOW_S);
  });

  it("is twelve hours wide", () => {
    expect(REMINDER_MATCH_WINDOW_S).toBe(12 * HOUR);
  });
});

describe("a reminder for a run already uploaded is not written", () => {
  it("claims the event, writes no row, and pairs the upload at our own time, not Strava's", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_200_000;
    const runId = await seedFileRun(userId, landedAt - HOUR, 3000);
    const objectId = newUlid();
    receivedAt(landedAt + 300);

    await deliver({
      type: "strava_reminder",
      athleteId,
      objectId,
      aspectType: "create",
      eventTime: landedAt,
    });

    expect(await reminders(userId)).toStrictEqual([]);
    expect(await pairedAt(runId)).toBe(landedAt + 300);
    const claimed = await coreDb()
      .select()
      .from(processedWebhookEvents)
      .where(eq(processedWebhookEvents.objectId, objectId));
    expect(claimed).toHaveLength(1);
  });

  it("pairs a run imported from Garmin, as it does an uploaded file (#1262)", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_250_000;
    const runId = await seedFileRun(userId, landedAt - HOUR, 3000, "garmin");
    receivedAt(landedAt + 300);

    await landReminder(athleteId, landedAt);

    expect(await reminders(userId)).toStrictEqual([]);
    expect(await pairedAt(runId)).toBe(landedAt + 300);
  });

  it("still writes the reminder when the only upload is a different run", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_300_000;
    // Ended too long before, and a hand-entered run in the window.
    await seedFileRun(userId, landedAt - REMINDER_MATCH_WINDOW_S - 60, 3000);
    await seedFileRun(userId, landedAt - HOUR, 3000, "manual");

    await landReminder(athleteId, landedAt);

    expect(await reminders(userId)).toHaveLength(1);
  });

  it("does not let the morning's upload swallow the evening's reminder", async () => {
    // The owner's case (2026-09-26): the AM run ends at 09:00 and its
    // reminder lands at 09:30; the file is uploaded at 10:00 and clears it.
    // The PM run ends at 17:30 and its reminder lands at 18:00 — inside the
    // AM run's twelve hours, but the AM run is already paired.
    const userId = newUlid();
    const athleteId = await connect(userId);
    const day = 1_800_400_000;
    // The morning reminder as the consumer wrote it when it landed.
    await seedReminder(userId, day + 9.5 * HOUR);
    const morning = await seedFileRun(userId, day + 9 * HOUR, 3000);
    const pairing = pairWithReminder(coreDb(), userId, morning, day + 9 * HOUR);
    await coreDb().batch([pairing.pairRun, pairing.markRead]);

    await landReminder(athleteId, day + 18 * HOUR);

    const rows = await reminders(userId);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => !row.read)).toHaveLength(1);
    expect(await pairedAt(morning)).toBe(day + 9.5 * HOUR);
  });
});

async function claimsOf(objectId: string) {
  return coreDb()
    .select()
    .from(processedWebhookEvents)
    .where(eq(processedWebhookEvents.objectId, objectId));
}

describe("two reminders racing for one upload (design 278)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes the reminder of the one whose pairing lost, and claims it", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_500_000;
    const runId = await seedFileRun(userId, landedAt - HOUR, 3000);
    const objectId = newUlid();
    // The other reminder pairs the run between this one's read and its batch.
    const gap = beforeNextWriteBatch(() =>
      pairRunWith(coreDb(), runId, landedAt - 60),
    );

    await deliver({
      type: "strava_reminder",
      athleteId,
      objectId,
      aspectType: "create",
      eventTime: landedAt,
    });

    expect(gap.fired()).toBe(true);
    expect(await pairedAt(runId)).toBe(landedAt - 60);
    expect(await reminders(userId)).toHaveLength(1);
    expect(await claimsOf(objectId)).toHaveLength(1);
  });

  it("pairs a second unpaired upload instead, when there is one", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_600_000;
    const taken = await seedFileRun(userId, landedAt - 2 * HOUR, 3000);
    const next = await seedFileRun(userId, landedAt - HOUR, 3000);
    beforeNextWriteBatch(() => pairRunWith(coreDb(), taken, landedAt - 60));
    receivedAt(landedAt + 300);

    await landReminder(athleteId, landedAt);

    expect(await pairedAt(next)).toBe(landedAt + 300);
    expect(await reminders(userId)).toStrictEqual([]);
  });
});

/**
The emails owed to one runner, as the outbox holds them.
*/
async function emailsOwedTo(userId: string) {
  const rows = await coreDb()
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.kind, "email"));
  return rows.filter((row) => row.payload.includes(userId));
}

describe("two messages for one event (#1331)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("writes no reminder and owes no email when the other claims the event first", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_550_000;
    const job = {
      type: "strava_reminder",
      athleteId,
      objectId: newUlid(),
      aspectType: "create",
      eventTime: landedAt,
    };
    // The other message found the run's upload, paired it and claimed the
    // event between this one's read and its batch: this one found nothing
    // unpaired and went on to remind.
    const gap = beforeNextWriteBatch(() =>
      coreDb().insert(processedWebhookEvents).values({
        objectId: job.objectId,
        aspectType: job.aspectType,
        eventTime: job.eventTime,
      }),
    );

    await deliver(job);

    expect(gap.fired()).toBe(true);
    expect(await reminders(userId)).toStrictEqual([]);
    expect(await emailsOwedTo(userId)).toStrictEqual([]);
    expect(await claimsOf(job.objectId)).toHaveLength(1);

    // The same runner's next event, with nobody else at it, is reminded
    // and emailed: the race above is what wrote nothing.
    await landReminder(athleteId, landedAt + HOUR);
    expect(await reminders(userId)).toHaveLength(1);
    expect(await emailsOwedTo(userId)).toHaveLength(1);
  });
});

describe("a reminder whose run is imported while it reads (#1372)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("pairs the run instead, and writes no reminder and owes no email", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_560_000;
    const objectId = newUlid();
    let runId = "";
    // The import lands after this reminder found no unpaired run, and
    // before its batch: it had no reminder to pair with.
    const gap = beforeNextWriteBatch(async () => {
      runId = await seedFileRun(userId, landedAt - HOUR, 3000);
    });
    receivedAt(landedAt + 300);

    await deliver({
      type: "strava_reminder",
      athleteId,
      objectId,
      aspectType: "create",
      eventTime: landedAt,
    });

    expect(gap.fired()).toBe(true);
    expect(await reminders(userId)).toStrictEqual([]);
    expect(await emailsOwedTo(userId)).toStrictEqual([]);
    expect(await pairedAt(runId)).toBe(landedAt + 300);
    expect(await claimsOf(objectId)).toHaveLength(1);
  });

  it("still reminds when the run that landed is one it cannot be about", async () => {
    const userId = newUlid();
    const athleteId = await connect(userId);
    const landedAt = 1_800_570_000;
    beforeNextWriteBatch(() =>
      seedFileRun(userId, landedAt - HOUR, 3000, "manual"),
    );

    await landReminder(athleteId, landedAt);

    expect(await reminders(userId)).toHaveLength(1);
  });
});

describe("unpairedUploadFor and pairRunWith", () => {
  it("finds a long run that ended at the window's early edge", async () => {
    // Started well before the window opened; what matters is its end.
    const userId = newUlid();
    const landedAt = 1_800_500_000;
    const runId = await seedFileRun(
      userId,
      landedAt - REMINDER_MATCH_WINDOW_S,
      5 * HOUR,
    );

    expect(await unpairedUploadFor(coreDb(), userId, landedAt)).toBe(runId);
  });

  it("finds a run that ended as the reminder landed, and none that ended after", async () => {
    const userId = newUlid();
    const landedAt = 1_800_600_000;
    await seedFileRun(userId, landedAt + 60, 1800);
    expect(await unpairedUploadFor(coreDb(), userId, landedAt)).toBeUndefined();

    const runId = await seedFileRun(userId, landedAt, 1800);
    expect(await unpairedUploadFor(coreDb(), userId, landedAt)).toBe(runId);
  });

  it("offers the oldest unpaired run, and none already paired", async () => {
    const userId = newUlid();
    const landedAt = 1_800_700_000;
    const later = await seedFileRun(userId, landedAt - HOUR, 1800);
    const earlier = await seedFileRun(userId, landedAt - 3 * HOUR, 1800);

    expect(await unpairedUploadFor(coreDb(), userId, landedAt)).toBe(earlier);
    await pairRunWith(coreDb(), earlier, landedAt);
    expect(await unpairedUploadFor(coreDb(), userId, landedAt)).toBe(later);
  });

  it("pairs a run once: a second reminder does not re-pair it", async () => {
    const userId = newUlid();
    const runId = await seedFileRun(userId, 1_800_800_000, 1800);

    await pairRunWith(coreDb(), runId, 1_800_801_000);
    await pairRunWith(coreDb(), runId, 1_800_802_000);

    expect(await pairedAt(runId)).toBe(1_800_801_000);
  });

  it("finds nothing for another runner's upload", async () => {
    const landedAt = 1_800_900_000;
    await seedFileRun(newUlid(), landedAt - HOUR, 1800);

    expect(
      await unpairedUploadFor(coreDb(), newUlid(), landedAt),
    ).toBeUndefined();
  });
});
