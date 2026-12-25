import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { notifications, userProfiles } from "../src/db/schema-core";
import { runnerVisibleToViewer } from "../src/modules/safety/rules";
import { follow } from "../src/modules/feed/following/follows";
import { blockRunner } from "../src/modules/safety/reports/blocks";

import { newUlid } from "../src/lib/ids";
import { coreDb } from "../src/modules/runs/core-db";
import { notificationsDb } from "../src/modules/notifications/db";
import { markAllReadInput } from "../src/modules/notifications/inputs";
import { bellState, notificationRaise } from "../src/modules/notifications";
import {
  createNotification,
  listNotifications,
  markAllNotificationsRead,
  unreadNotificationCount,
} from "../src/modules/notifications/service";
import { runsAwaitingVerdict } from "../src/modules/runs/awaiting";
import {
  makeEntry,
  makeRun,
  makeUser,
  makeVerifiedUser,
  NOW,
} from "./feed/helpers";
import type { NotificationKind } from "../src/modules/notifications/service";
import { nowSeconds } from "../src/lib/now";

const NOTHING = z.null().parse(JSON.parse("null"));

const KIT_REMINDER: NotificationKind = "kit_reminder";

describe("notifications (102 §7, resilience law 1)", () => {
  it("dedupes on (user, kind, subject) — a duplicate create is a silent no-op", async () => {
    const db = coreDb();
    const userId = newUlid();
    const subjectId = newUlid();

    await createNotification(db, {
      userId,
      kind: KIT_REMINDER,
      subjectId,
      body: "Add your kit.",
    });
    await createNotification(db, {
      userId,
      kind: KIT_REMINDER,
      subjectId,
      body: "Add your kit.",
    });

    const rows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(rows).toHaveLength(1);
  });

  it("counts only unread notifications, and mark-all-read clears them", async () => {
    const db = coreDb();
    const userId = newUlid();

    await createNotification(db, {
      userId,
      kind: "strava_reminder",
      subjectId: newUlid(),
      body: "New run on Strava — log your kit?",
    });
    await createNotification(db, {
      userId,
      kind: "import_failed",
      subjectId: newUlid(),
      body: "Your run import didn't work.",
    });

    expect(await unreadNotificationCount(db, userId)).toBe(2);

    await markAllAsListed(db, userId);
    expect(await unreadNotificationCount(db, userId)).toBe(0);

    const rows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(rows.every((row) => row.read)).toBe(true);
  });

  it("lists only the requesting user's notifications", async () => {
    const db = coreDb();
    const userId = newUlid();
    const otherUserId = newUlid();

    await createNotification(db, {
      userId: otherUserId,
      kind: KIT_REMINDER,
      subjectId: newUlid(),
      body: "Not yours.",
    });
    await createNotification(db, {
      userId,
      kind: KIT_REMINDER,
      subjectId: newUlid(),
      body: "Yours.",
    });

    const rows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(rows.map((row) => row.body)).toEqual(["Yours."]);
  });
});

describe("Mark all read, held to the list it was pressed on (#1408)", () => {
  it("leaves unread what arrived after the list was read", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    await db.batch([
      notificationRaise(db, {
        userId,
        kind: "import_failed",
        subjectId: newUlid(),
        body: "Shown.",
        createdAt: NOW,
      }),
    ]);
    const through = await newestListed(db, userId);
    await db.batch([
      notificationRaise(db, {
        userId,
        kind: "import_failed",
        subjectId: newUlid(),
        body: "Since.",
        createdAt: NOW + 60,
      }),
    ]);

    await markAllNotificationsRead(db, userId, through);

    expect(await readByBody(db, userId)).toStrictEqual({
      Shown: true,
      Since: false,
    });
  });

  it("leaves unread a notice raised again since, though its row was listed", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const draft = {
      userId,
      kind: "content_hidden" as const,
      subjectId: newUlid(),
    };
    await db.batch([
      notificationRaise(db, { ...draft, body: "First.", createdAt: NOW }),
    ]);
    const through = await newestListed(db, userId);
    await db.batch([
      notificationRaise(db, { ...draft, body: "Again.", createdAt: NOW + 60 }),
    ]);

    await markAllNotificationsRead(db, userId, through);

    expect(await readByBody(db, userId)).toStrictEqual({ Again: false });
  });

  it("orders rows of one second by id, as the list does: marks those at or below the newest shown", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const row = (id: string, body: string) => ({
      id,
      userId,
      kind: "import_failed",
      subjectId: newUlid(),
      body,
      createdAt: NOW,
    });
    await db
      .insert(notifications)
      .values([row("02", "Shown"), row("01", "Below")]);
    const through = await newestListed(db, userId);
    await db.insert(notifications).values(row("03", "Since"));

    await markAllNotificationsRead(db, userId, through);

    expect(await readByBody(db, userId)).toStrictEqual({
      Since: false,
      Shown: true,
      Below: true,
    });
  });
});

describe("markAllReadInput (#1408)", () => {
  it("takes the newest row the list showed, by time and id", () => {
    const through = { createdAt: NOW, id: newUlid() };
    expect(markAllReadInput.parse({ through })).toStrictEqual({ through });
  });

  it("refuses a press that names no row, or names one by half", () => {
    for (const input of [
      {},
      { through: { createdAt: NOW } },
      { through: { id: newUlid() } },
      { through: { createdAt: -1, id: newUlid() } },
      { through: { createdAt: NOW, id: "" } },
    ]) {
      expect(markAllReadInput.safeParse(input).success).toBe(false);
    }
  });
});

describe("raising a notice again (C8)", () => {
  it("re-raises the one row: unread, with the new words and time", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const subjectId = newUlid();
    const draft = { userId, kind: "content_hidden" as const, subjectId };

    await db.batch([
      notificationRaise(db, { ...draft, body: "First.", createdAt: NOW }),
    ]);
    await markAllAsListed(db, userId);
    await db.batch([
      notificationRaise(db, { ...draft, body: "Again.", createdAt: NOW + 60 }),
    ]);

    const rows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(
      rows.map(({ kind, body, read, createdAt }) => ({
        kind,
        body,
        read,
        createdAt,
      })),
    ).toStrictEqual([
      {
        kind: "content_hidden",
        body: "Again.",
        read: false,
        createdAt: NOW + 60,
      },
    ]);
  });

  it("times a raise now when the caller names no time", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const before = nowSeconds();

    await db.batch([
      notificationRaise(db, {
        userId,
        kind: "content_kept",
        subjectId: newUlid(),
        body: "Kept.",
      }),
    ]);

    const [row] = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(row?.createdAt).toBeGreaterThanOrEqual(before);
    expect(row?.read).toBe(false);
  });
});

describe("what a notification row records", () => {
  it("stamps created_at in epoch seconds, not milliseconds", async () => {
    // The list is ordered by this column. A millisecond value sorts above
    // every real row for the next thousand years, so one bad insert pins
    // itself to the top of the bell forever.
    const db = notificationsDb();
    const userId = newUlid();
    const before = nowSeconds();

    await createNotification(db, {
      userId,
      kind: "import_failed",
      subjectId: newUlid(),
      body: "Your import failed.",
    });

    const [row] = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(row?.createdAt).toBeGreaterThanOrEqual(before - 5);
    expect(row?.createdAt).toBeLessThanOrEqual(before + 5);
    // Unread is the state the bell counts; a row that arrives read is a
    // notification nobody is told about.
    expect(row?.read).toBe(false);
  });

  it("hands the bell no row's subject: a report's outcome names nothing of what was reported", async () => {
    // The purge keeps a reporter's outcome notice whose subject was the
    // purged runner (purge-coverage's NAMING_WHAT_WENT) because the bell
    // never returns a subject. A change that links this notice, or reads
    // its subject out, revisits that exemption.
    const db = notificationsDb();
    const userId = newUlid();
    const reported = newUlid();
    await createNotification(db, {
      userId,
      kind: "report_removed",
      subjectId: reported,
      body: "We removed what you reported.",
    });

    const [row] = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(
      Object.keys(row ?? {}).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual([
      "body",
      "createdAt",
      "id",
      "isGroup",
      "kind",
      "linkHandle",
      "linkId",
      "markable",
      "read",
    ]);
    expect(Object.values(row ?? {})).not.toContain(reported);
    expect(row?.linkId).toBeNull();
  });

  it("hands out a working core-database handle", async () => {
    // `notificationsDb()` is the module's only binding touch, and nothing
    // imported it in a test — so the whole function body could be deleted
    // without a failure.
    const count = await unreadNotificationCount(notificationsDb(), newUlid());
    expect(count).toBe(0);
  });
});

const DAY = 24 * 3600;

/**
The production wiring (`bellStateFn`): runs' own awaiting set, bound.
*/
function awaitingFor(userId: string) {
  return async (limit: number) =>
    runsAwaitingVerdict(notificationsDb(), userId, limit);
}

describe("the bell (round 22, item 13)", () => {
  it("counts runs without a verdict at any age, with a kit or not", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    // No entry at all: a run nobody has dressed yet is still waiting.
    await makeRun({ userId, startedAt: NOW - 3600 });
    // An entry with no verdict: dressed, not judged, still waiting.
    const dressed = await makeRun({ userId, startedAt: NOW - 7200 });
    await makeEntry({ userId, runId: dressed, createdAt: NOW });
    // Judged — dialed is 0, which is a verdict, not an absence of one.
    const judged = await makeRun({ userId, startedAt: NOW - 3600 });
    await makeEntry({ userId, runId: judged, verdict: 0 });
    // Thirty days old and never judged: the fourteen-day window is gone,
    // so it is still a thing to do (FEED-3).
    await makeRun({ userId, startedAt: NOW - 30 * DAY });
    // Someone else's run is never this runner's to-do.
    await makeRun({ userId: newUlid(), startedAt: NOW - 60 });

    expect(await bellState(db, userId, awaitingFor(userId))).toStrictEqual({
      unreadCount: 0,
      verdictsWaiting: 3,
    });
  });

  it("reads the waiting set one past the bell's cap, and no further", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    for (let index = 0; index < 12; index += 1) {
      await makeRun({ userId, startedAt: NOW - index * DAY });
    }
    const asked: number[] = [];
    const awaiting = awaitingFor(userId);

    const state = await bellState(db, userId, async (limit) => {
      asked.push(limit);
      return awaiting(limit);
    });

    // Ten is enough to say "9+", and D1 bills every row read.
    expect(asked).toStrictEqual([10]);
    expect(state.verdictsWaiting).toBe(10);
  });

  it("counts unread notifications for the dot, and only this runner's", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    await createNotification(db, {
      userId,
      kind: "import_failed",
      subjectId: newUlid(),
      body: "Your run import didn't work.",
    });
    await createNotification(db, {
      userId: newUlid(),
      kind: "import_failed",
      subjectId: newUlid(),
      body: "Not yours.",
    });

    expect(await bellState(db, userId, awaitingFor(userId))).toStrictEqual({
      unreadCount: 1,
      verdictsWaiting: 0,
    });
  });
});

describe("which rows Mark all read can clear", () => {
  it("says an owed reminder is not markable, and any other unread row is", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const waiting = await makeRun({ userId, startedAt: NOW - 3600 });
    const judged = await makeRun({ userId, startedAt: NOW - 3600 });
    await makeEntry({ userId, runId: judged, verdict: 0 });
    await createNotification(db, {
      userId,
      kind: "kit_reminder",
      subjectId: waiting,
      body: "owed",
    });
    await createNotification(db, {
      userId,
      kind: "kit_reminder",
      subjectId: judged,
      body: "judged",
    });
    await createNotification(db, {
      userId,
      kind: "import_failed",
      subjectId: waiting,
      body: "other kind",
    });

    const rows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    const markable = Object.fromEntries(
      rows.map((row) => [row.body, row.markable]),
    );
    expect(markable).toStrictEqual({
      owed: false,
      judged: true,
      "other kind": true,
    });
  });

  it("says a read row is not markable, owed or not", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    await createNotification(db, {
      userId,
      kind: "import_failed",
      subjectId: newUlid(),
      body: "read",
    });
    await markAllAsListed(db, userId);

    const [row] = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(row?.markable).toBe(false);
  });

  it("agrees with what Mark all read then clears", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const waiting = await makeRun({ userId, startedAt: NOW - 3600 });
    await createNotification(db, {
      userId,
      kind: "kit_reminder",
      subjectId: waiting,
      body: "owed",
    });
    await createNotification(db, {
      userId,
      kind: "import_failed",
      subjectId: newUlid(),
      body: "other",
    });
    const before = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    const offered = before.filter((row) => row.markable).map((row) => row.body);

    await markAllAsListed(db, userId);

    const after = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    const cleared = after
      .filter(
        (row) => row.read && before.some((b) => b.id === row.id && !b.read),
      )
      .map((row) => row.body);
    expect(cleared).toStrictEqual(offered);
  });
});

describe("mark all read never clears a verdict still owed", () => {
  it("leaves a kit reminder unread while its run waits, and takes the rest", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const waiting = await makeRun({ userId, startedAt: NOW - 3600 });
    const judged = await makeRun({ userId, startedAt: NOW - 3600 });
    await makeEntry({ userId, runId: judged, verdict: -1 });
    await createNotification(db, {
      userId,
      kind: "kit_reminder",
      subjectId: waiting,
      body: "Add your kit for the run you just imported.",
    });
    await createNotification(db, {
      userId,
      kind: "kit_reminder",
      subjectId: judged,
      body: "Add your kit for the other run.",
    });
    // A different kind whose subject happens to be the waiting run: only
    // the verdict reminder is a to-do.
    await createNotification(db, {
      userId,
      kind: "strava_reminder",
      subjectId: waiting,
      body: "New run on Strava — log your kit?",
    });

    await markAllAsListed(db, userId);

    const rows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    const unread = rows.filter((row) => !row.read).map((row) => row.body);
    expect(unread).toStrictEqual([
      "Add your kit for the run you just imported.",
    ]);
  });

  it("keeps a month-old reminder unread while its run still waits", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const old = await makeRun({ userId, startedAt: NOW - 30 * DAY });
    await createNotification(db, {
      userId,
      kind: "kit_reminder",
      subjectId: old,
      body: "Add your kit.",
    });

    await markAllAsListed(db, userId);

    expect(await unreadNotificationCount(db, userId)).toBe(1);
  });

  it("leaves unread exactly the reminders runs' awaiting set names", async () => {
    // Mark all read holds the awaiting set as SQL it can put in a
    // subquery; runs owns the definition. This pins the two together.
    const db = notificationsDb();
    const userId = newUlid();
    const bare = await makeRun({ userId, startedAt: NOW - 40 * DAY });
    const dressed = await makeRun({ userId, startedAt: NOW - 2 * DAY });
    await makeEntry({ userId, runId: dressed, createdAt: NOW });
    const judged = await makeRun({ userId, startedAt: NOW - DAY });
    await makeEntry({ userId, runId: judged, verdict: 2 });
    for (const runId of [bare, dressed, judged]) {
      await createNotification(db, {
        userId,
        kind: "kit_reminder",
        subjectId: runId,
        body: runId,
      });
    }

    await markAllAsListed(db, userId);

    // Each reminder's body is its run's id, so the two sets compare as
    // plain strings.
    const notificationRows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    const unread = new Set(
      notificationRows.filter((row) => !row.read).map((row) => row.body),
    );
    const awaitingRuns = await runsAwaitingVerdict(db, userId, 100);
    expect(unread).toStrictEqual(new Set(awaitingRuns.map((run) => run.id)));
    expect(unread).toStrictEqual(new Set([bare, dressed]));
  });

  it("marks only this runner's rows", async () => {
    const db = notificationsDb();
    const userId = newUlid();
    const otherUserId = newUlid();
    await createNotification(db, {
      userId: otherUserId,
      kind: "import_failed",
      subjectId: newUlid(),
      body: "Not yours.",
    });

    // Held through the other runner's own row, so only the runner's scope
    // keeps it unread.
    await markAllNotificationsRead(
      db,
      userId,
      await newestListed(db, otherUserId),
    );

    expect(await unreadNotificationCount(db, otherUserId)).toBe(1);
  });
});

describe("what a row links to (design 183)", () => {
  it("carries a follow row's follower by the handle they have now", async () => {
    const db = coreDb();
    const userId = newUlid();
    const followerId = await makeVerifiedUser({ username: "ada_now" });
    await createNotification(db, {
      userId,
      kind: "followed",
      subjectId: newUlid(),
      linkId: followerId,
      body: "@ada followed you.",
    });
    const [row] = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(row).toMatchObject({
      linkId: NOTHING,
      linkHandle: "ada_now",
      isGroup: false,
    });
  });

  it.each([
    ["the follower blocked the runner", "follower"],
    ["the runner blocked the follower", "runner"],
  ] as const)(
    "names no follower across a block, renamed or not, when %s (SA-M9)",
    async (_case, blocker) => {
      const db = coreDb();
      const you = await makeVerifiedUser({ username: `you_${blocker}` });
      const ada = await makeVerifiedUser({ username: `old_${blocker}` });
      await follow(ada, you);
      await (blocker === "follower"
        ? blockRunner(ada, you)
        : blockRunner(you, ada));
      await db
        .update(userProfiles)
        .set({ username: `new_${blocker}` })
        .where(eq(userProfiles.userId, ada));

      const rows = await listNotifications(db, you, runnerVisibleToViewer(you));
      expect(rows.find((row) => row.kind === "followed")).toMatchObject({
        linkId: NOTHING,
        linkHandle: NOTHING,
      });
      expect(JSON.stringify(rows)).not.toContain(ada);
    },
  );

  it("returns only what the bell shows, and no follower's id", async () => {
    const db = coreDb();
    const you = await makeVerifiedUser({ username: "you_hidden" });
    const ada = await makeVerifiedUser({ username: "ada_hidden" });
    await follow(ada, you);
    await blockRunner(you, ada);

    const rows = await listNotifications(db, you, runnerVisibleToViewer(you));

    expect(
      rows.map((row) =>
        Object.keys(row).toSorted((one, other) => one.localeCompare(other)),
      ),
    ).toStrictEqual([
      [
        "body",
        "createdAt",
        "id",
        "isGroup",
        "kind",
        "linkHandle",
        "linkId",
        "markable",
        "read",
      ],
    ]);
    expect(JSON.stringify(rows)).not.toContain(ada);
  });

  it("names no follower who is banned", async () => {
    const db = coreDb();
    const you = await makeVerifiedUser();
    const ada = await makeVerifiedUser({ username: "ada_banned" });
    await follow(ada, you);
    await db
      .update(userProfiles)
      .set({ bannedAt: NOW })
      .where(eq(userProfiles.userId, ada));

    const rows = await listNotifications(db, you, runnerVisibleToViewer(you));
    expect(rows.find((row) => row.kind === "followed")).toMatchObject({
      linkId: NOTHING,
      linkHandle: NOTHING,
    });
  });

  it("reads no handle for any other kind, whatever its link", async () => {
    const db = coreDb();
    const userId = newUlid();
    const someone = await makeUser({ username: "not_a_follower" });
    await createNotification(db, {
      userId,
      kind: "correction_applied",
      subjectId: newUlid(),
      linkId: someone,
      body: "We fixed the weight on Harrier. Thanks.",
    });
    const [row] = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(row).toMatchObject({ linkId: someone, linkHandle: NOTHING });
  });

  it("keeps one row per notification when it has no link", async () => {
    const db = coreDb();
    const userId = newUlid();
    await createNotification(db, {
      userId,
      kind: "followed",
      subjectId: newUlid(),
      body: "@ada and 2 others followed you.",
    });
    const rows = await listNotifications(
      db,
      userId,
      runnerVisibleToViewer(userId),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      linkId: NOTHING,
      linkHandle: NOTHING,
      isGroup: true,
    });
  });
});

/**
The newest row the list shows, as Mark all read sends it.
*/
async function newestListed(
  db: ReturnType<typeof notificationsDb>,
  userId: string,
): Promise<{ createdAt: number; id: string }> {
  const [newest] = await listNotifications(
    db,
    userId,
    runnerVisibleToViewer(userId),
  );
  if (newest === undefined) throw new Error("nothing listed");
  return { createdAt: newest.createdAt, id: newest.id };
}

/**
Mark all read pressed on the list as it stands now.
*/
async function markAllAsListed(
  db: ReturnType<typeof notificationsDb>,
  userId: string,
): Promise<void> {
  await markAllNotificationsRead(db, userId, await newestListed(db, userId));
}

/**
Whether each of the runner's notifications is read, by its words.
*/
async function readByBody(
  db: ReturnType<typeof notificationsDb>,
  userId: string,
): Promise<Record<string, boolean>> {
  const rows = await listNotifications(
    db,
    userId,
    runnerVisibleToViewer(userId),
  );
  return Object.fromEntries(
    rows.map((row) => [row.body.replace(/\.$/u, ""), row.read]),
  );
}
