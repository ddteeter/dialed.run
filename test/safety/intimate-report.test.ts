import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { z } from "zod";

import {
  entryPhotos,
  notifications,
  outbox,
  outfitEntries,
  reports,
  reviewQueue,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { readOutboxRow } from "../../src/lib/sql/outbox";
import { reconcileUnhiddenReports } from "../../src/modules/safety/reports";
import {
  fileReport,
  isQueuedForReview,
} from "../../src/modules/safety/reports/reports";
import { pendingReviewQueue } from "../../src/modules/safety/review/review";

import { noPurge } from "../purge-spy";
import {
  makeEntry,
  makeRun,
  makeUser,
  makeVerifiedUser,
  opened,
  resetSafetyTables,
} from "./helpers";
import { REPORT_HIDES_FLOOR } from "../../src/modules/safety/limits/breakers";
import { oweInCore } from "../queue-fakes";

/**
 * Design 136 (D-117): an intimate image shared without consent is hidden
 * from everyone on the first report, and every operator is told by email
 * when its removal is due — 48 hours on, the TAKE IT DOWN Act's limit.
 */
const DAY_S = 24 * 60 * 60;
const ADMINS = env.ADMIN_USER_IDS;

function core() {
  return drizzle(env.DIALED_CORE);
}

async function entry(): Promise<string> {
  const author = await makeUser();
  const runId = await makeRun({ userId: author });
  return makeEntry({ userId: author, runId, audience: "runners" });
}

async function photoOn(entryId: string): Promise<string> {
  const id = newUlid();
  await core()
    .insert(entryPhotos)
    .values({
      id,
      entryId,
      photoKey: `entries/x/${entryId}/${id}.jpg`,
      position: 0,
      screenStatus: "pass",
    });
  return id;
}

async function entryStatus(entryId: string): Promise<string | undefined> {
  const [row] = await core()
    .select({ status: outfitEntries.moderationStatus })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  return row?.status;
}

async function photoStatus(photoId: string): Promise<string | undefined> {
  const [row] = await core()
    .select({ status: entryPhotos.screenStatus })
    .from(entryPhotos)
    .where(eq(entryPhotos.id, photoId));
  return row?.status;
}

/**
 * Every owed email's payload, read through the outbox's own parser — so a
 * debt the drain could not send fails here too.
 */
async function owedEmails(): Promise<unknown[]> {
  const rows = await core()
    .select({ payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.kind, "operator_email"));
  return rows.map((row) => {
    const read = readOutboxRow("operator_email", row.payload);
    if (!read.ok) throw new Error(read.problem);
    return read.message.payload;
  });
}

const dueTemplate = z.object({ dueAt: z.number() });
const dueOf = z.object({ email: z.object({ template: dueTemplate }) });

function alert(admin: string, subjectId: string, dueAt: number) {
  return {
    dedupeKey: `removal_due:entry:${subjectId}:${admin}`,
    // What the send asks after (#1836): the subject, whose Review row the
    // alert's own batch makes.
    reported: { subjectType: "entry", subjectId },
    email: {
      to: { userId: admin },
      template: { kind: "removal_due", subject: "entry", dueAt },
    },
  };
}

beforeEach(async () => {
  await resetSafetyTables();
  await core().delete(outbox);
});

afterEach(() => {
  if (ADMINS === undefined) Reflect.deleteProperty(env, "ADMIN_USER_IDS");
  else Reflect.set(env, "ADMIN_USER_IDS", ADMINS);
});

describe("one report of an intimate image", () => {
  it("hides the entry from everyone, queues it, and owes each operator an alert due in 48 hours", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one, op-two");
    const entryId = await entry();
    const before = nowSeconds();

    const result = await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
      },
      oweInCore,
      noPurge,
    );

    expect(result).toStrictEqual({
      status: "filed",
      reporterCount: 1,
      hiddenPendingReview: true,
    });
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await isQueuedForReview("entry", entryId)).toBe(true);
    const owed = await owedEmails();
    expect(owed).toHaveLength(2);
    const dueAt = dueOf.parse(owed[0]).email.template.dueAt;
    expect(dueAt).toBeGreaterThanOrEqual(before + 2 * DAY_S);
    expect(dueAt).toBeLessThanOrEqual(nowSeconds() + 2 * DAY_S);
    expect(owed).toStrictEqual([
      alert("op-one", entryId, dueAt),
      alert("op-two", entryId, dueAt),
    ]);
  });

  it("hides it past the report breaker's ceiling too (design 164)", async () => {
    await opened("reports", REPORT_HIDES_FLOOR, nowSeconds());
    const entryId = await entry();

    const result = await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
      },
      oweInCore,
      noPurge,
    );

    expect(result).toMatchObject({ hiddenPendingReview: true });
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
  });

  it("hides a photo the same way, and the alert names a photo", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one");
    const photoId = await photoOn(await entry());

    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "photo",
        subjectId: photoId,
        reason: "intimate",
      },
      oweInCore,
      noPurge,
    );

    expect(await photoStatus(photoId)).toBe("hidden_pending_review");
    expect(await owedEmails()).toMatchObject([
      { email: { template: { kind: "removal_due", subject: "photo" } } },
    ]);
  });

  it("queues a profile for a person without an alert, since it hides nothing", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one");
    const profile = await makeVerifiedUser();

    const result = await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "profile",
        subjectId: profile,
        reason: "intimate",
      },
      oweInCore,
      noPurge,
    );

    expect(result).toMatchObject({ hiddenPendingReview: true });
    expect(await isQueuedForReview("profile", profile)).toBe(true);
    expect(await owedEmails()).toStrictEqual([]);
  });

  it("hides but alerts nobody when no operator is configured", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "");
    const entryId = await entry();

    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
      },
      oweInCore,
      noPurge,
    );

    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await owedEmails()).toStrictEqual([]);
  });

  it("hides and tells once when the same report is sent twice at once", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one");
    const author = await makeUser();
    const runId = await makeRun({ userId: author });
    const entryId = await makeEntry({
      userId: author,
      runId,
      audience: "runners",
    });
    const sent = {
      reporterId: await makeUser(),
      subjectType: "entry" as const,
      subjectId: entryId,
      reason: "intimate" as const,
    };

    // Neither has seen the other's row when it files: one lands, and the
    // other finds its own report already there.
    const results = await Promise.all([
      fileReport(sent, oweInCore, noPurge),
      fileReport(sent, oweInCore, noPurge),
    ]);

    expect(results).toContainEqual({
      status: "filed",
      reporterCount: 1,
      hiddenPendingReview: true,
    });
    expect(results).toContainEqual({
      status: "filed",
      reporterCount: 1,
      hiddenPendingReview: false,
    });
    expect(await core().select().from(reports)).toHaveLength(1);
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await owedEmails()).toHaveLength(1);
    expect(
      await core()
        .select()
        .from(notifications)
        .where(eq(notifications.userId, author)),
    ).toHaveLength(1);
  });
});

function intimate(reporterId: string, subjectId: string) {
  return fileReport(
    { reporterId, subjectType: "entry", subjectId, reason: "intimate" },
    oweInCore,
    noPurge,
  );
}

/**
An intimate report filed `ago` seconds ago whose hide never landed.
*/
async function stranded(subjectId: string, ago: number): Promise<number> {
  const createdAt = nowSeconds() - ago;
  await core()
    .insert(reports)
    .values({
      id: newUlid(),
      reporterId: await makeUser(),
      subjectType: "entry",
      subjectId,
      reason: "intimate",
      createdAt,
    });
  return createdAt;
}

/**
Shown again, so another runner can report it, with its Review row as it was.
*/
async function shownAgain(entryId: string): Promise<void> {
  await core()
    .update(outfitEntries)
    .set({ moderationStatus: "ok" })
    .where(eq(outfitEntries.id, entryId));
}

describe("a later report of an intimate image (#1835)", () => {
  beforeEach(() => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one");
  });

  it.each(["pending", "reviewing"] as const)(
    "sends no second alert once the first was sent and the removal is %s",
    async (status) => {
      const entryId = await entry();
      await intimate(await makeUser(), entryId);
      expect(await owedEmails()).toHaveLength(1);
      // The drain sent it, and its row is gone.
      await core().delete(outbox);
      await core().update(reviewQueue).set({ status });
      await shownAgain(entryId);

      expect(await intimate(await makeUser(), entryId)).toMatchObject({
        status: "filed",
        reporterCount: 2,
      });

      expect(await owedEmails()).toStrictEqual([]);
    },
  );

  it("alerts with the first report's deadline when that one's hide never landed", async () => {
    const entryId = await entry();
    const first = await stranded(entryId, 7200);
    await stranded(entryId, 3600);

    await intimate(await makeUser(), entryId);

    expect(await owedEmails()).toStrictEqual([
      alert("op-one", entryId, first + 2 * DAY_S),
    ]);
  });

  it("alerts for the first one on a subject already queued for an ordinary reason", async () => {
    const entryId = await entry();
    for (let n = 0; n < 3; n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "spam",
        },
        oweInCore,
        noPurge,
      );
    }
    expect(await owedEmails()).toStrictEqual([]);
    await shownAgain(entryId);

    await intimate(await makeUser(), entryId);

    expect(await owedEmails()).toHaveLength(1);
  });

  it("alerts for a new removal after a person approved the last one", async () => {
    const entryId = await entry();
    await stranded(entryId, 60 * 3600);
    await reconcileUnhiddenReports(oweInCore, noPurge);
    await core().delete(outbox);
    await core()
      .update(reviewQueue)
      .set({ status: "approved", approvedAt: nowSeconds() - 3600 });
    await shownAgain(entryId);
    const before = nowSeconds();

    await intimate(await makeUser(), entryId);

    const owed = await owedEmails();
    expect(owed).toHaveLength(1);
    expect(dueOf.parse(owed[0]).email.template.dueAt).toBeGreaterThanOrEqual(
      before + 2 * DAY_S,
    );
  });

  it("alerts whatever was reported on another subject", async () => {
    const other = await entry();
    await intimate(await makeUser(), other);
    await core().delete(outbox);
    const entryId = await entry();

    await intimate(await makeUser(), entryId);

    expect(await owedEmails()).toHaveLength(1);
  });
});

describe("every other reason", () => {
  it("still waits for three people, and never alerts", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one");
    const entryId = await entry();

    const once = await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "explicit",
      },
      oweInCore,
      noPurge,
    );
    expect(once).toMatchObject({ hiddenPendingReview: false });
    expect(await entryStatus(entryId)).toBe("ok");

    for (let n = 0; n < 2; n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "explicit",
        },
        oweInCore,
        noPurge,
      );
    }
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await owedEmails()).toStrictEqual([]);
  });
});

describe("the hourly reconcile, for an intimate report whose hide never landed", () => {
  it("hides it and owes the alert, due 48 hours after the report", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one");
    const entryId = await entry();
    const reportedAt = nowSeconds() - 3600;
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
        createdAt: reportedAt,
      });
    // An explicit report on the same subject, later, does not move the
    // clock: it starts at the first intimate one.
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "explicit",
        createdAt: reportedAt - 60,
      });

    expect(await reconcileUnhiddenReports(oweInCore, noPurge)).toStrictEqual({
      found: 1,
      hidden: 1,
    });
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await owedEmails()).toStrictEqual([
      alert("op-one", entryId, reportedAt + 2 * DAY_S),
    ]);
    expect(await reconcileUnhiddenReports(oweInCore, noPurge)).toStrictEqual({
      found: 0,
      hidden: 0,
    });
  });

  it("the sweep hides it past the report breaker's ceiling too (design 164)", async () => {
    await opened("reports", REPORT_HIDES_FLOOR, nowSeconds());
    const entryId = await entry();
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
        createdAt: nowSeconds(),
      });

    expect(await reconcileUnhiddenReports(oweInCore, noPurge)).toStrictEqual({
      found: 1,
      hidden: 1,
    });
    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
  });

  it("owes no alert for a subject over the bar on ordinary reasons", async () => {
    Reflect.set(env, "ADMIN_USER_IDS", "op-one");
    const entryId = await entry();
    for (let n = 0; n < 3; n += 1) {
      await core()
        .insert(reports)
        .values({
          id: newUlid(),
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "spam",
          createdAt: nowSeconds(),
        });
    }

    await reconcileUnhiddenReports(oweInCore, noPurge);

    expect(await entryStatus(entryId)).toBe("hidden_pending_review");
    expect(await owedEmails()).toStrictEqual([]);
  });
});

describe("the Review row's clock", () => {
  it("is due 48 hours after the first intimate report, and says how long is left", async () => {
    const entryId = await entry();
    const reportedAt = nowSeconds() - 17 * 3600 - 60;
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
        createdAt: reportedAt,
      });
    await reconcileUnhiddenReports(oweInCore, noPurge);

    const [row] = await pendingReviewQueue();
    expect(row?.dueAt).toBe(reportedAt + 2 * DAY_S);
    expect(row?.due).toBe("Due in 31h");
  });

  it("runs from the report that reopened an approved row, not the one already decided (#1466)", async () => {
    const entryId = await entry();
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
        createdAt: nowSeconds() - 60 * 3600,
      });
    await reconcileUnhiddenReports(oweInCore, noPurge);
    // A person approved it 45 hours ago.
    await core()
      .update(reviewQueue)
      .set({ status: "approved", approvedAt: nowSeconds() - 45 * 3600 });

    const before = nowSeconds();
    await fileReport(
      {
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
      },
      oweInCore,
      noPurge,
    );

    const [row] = await pendingReviewQueue();
    expect(row?.dueAt).toBeGreaterThanOrEqual(before + 2 * DAY_S);
    expect(row?.dueAt).toBeLessThanOrEqual(nowSeconds() + 2 * DAY_S);
    // The opening is the report's own time, so a report filed before an
    // Approve that raced it is still on its clock.
    const [again] = await core()
      .select({ createdAt: reports.createdAt })
      .from(reports)
      .orderBy(desc(reports.createdAt))
      .limit(1);
    expect(row?.openedAt).toBe(again?.createdAt);
  });

  it("is off the clock once a person approved its report, reopened by ordinary reports (#1466)", async () => {
    const entryId = await entry();
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "entry",
        subjectId: entryId,
        reason: "intimate",
        createdAt: nowSeconds() - 60 * 3600,
      });
    await reconcileUnhiddenReports(oweInCore, noPurge);
    await core()
      .update(reviewQueue)
      .set({ status: "approved", approvedAt: nowSeconds() - 45 * 3600 });
    for (let n = 0; n < 3; n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "spam",
        },
        oweInCore,
        noPurge,
      );
    }

    const [row] = await pendingReviewQueue();
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty("dueAt");
  });

  it("is absent from a row no intimate report started", async () => {
    const entryId = await entry();
    for (let n = 0; n < 3; n += 1) {
      await fileReport(
        {
          reporterId: await makeUser(),
          subjectType: "entry",
          subjectId: entryId,
          reason: "spam",
        },
        oweInCore,
        noPurge,
      );
    }

    const [row] = await pendingReviewQueue();
    expect(row).toBeDefined();
    expect(row).not.toHaveProperty("dueAt");
    expect(row).not.toHaveProperty("due");
    expect(row?.otherPhotos).toBeUndefined();
  });
});
