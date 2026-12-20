import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { user } from "../../src/db/schema-auth";
import { cronCheckpoints, outbox } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { dayLabel } from "../../src/lib/dates";
import { nowSeconds } from "../../src/lib/now";
import { handleScheduled } from "../../src/modules/dispatch";
import { deskToday, type TodayCounts } from "../../src/modules/ops/desk/desk";
import {
  digestTemplate,
  oweDigestEmail,
  type DigestMail,
} from "../../src/modules/ops/daily/digest-email";
import {
  OUTBOX_FAST_PATH_GRACE_S,
  settleOutbox,
  type OutboxDebt,
} from "../../src/modules/ops/outbox/outbox";
import { emailHandler } from "../../src/modules/ops/owed-email/owed-email";
import { beforeNextWriteBatch } from "../before-write-batch";
import { fakeMail, seedUser } from "../email/helpers";
import { written } from "../written-message";

/**
 * The morning digest by email (task 125 · OPS-11; Operator Screens D5):
 * Today's three numbers to every operator, every day, even at zero.
 */
const db = primaryCoreDb();
const DIGEST = { cron: "0 12 * * *" } as ScheduledController;
const HOUR = 3600;

const COUNTS: TodayCounts = {
  waiting: 4,
  decidedToday: 0,
  oldestWaitingAt: 1_000_000,
  screenerUnfinished: 1,
  bansThisWeek: 0,
  bansAllTime: 3,
  flaggedAccounts: 0,
  oldestFlaggedAt: undefined,
  corrections: 0,
  gaveUp: 2,
  oldestGaveUpAt: 900_000,
  digestUnconfirmedAt: undefined,
  lastDigestAt: undefined,
  outboxBehind: 12,
  oldestBehindAt: 800_000,
};

/**
An operator's account, with its address confirmed or not.
*/
async function seedOperator(id: string, isVerified = true): Promise<void> {
  const now = new Date();
  await db.insert(user).values({
    id,
    name: "",
    email: `${id}@example.test`,
    emailVerified: isVerified,
    createdAt: now,
    updatedAt: now,
  });
}

beforeEach(async () => {
  await db.delete(outbox);
  await db.delete(cronCheckpoints);
  await db.delete(user).where(inArray(user.id, ["op-a", "op-b", "op-c"]));
  await seedOperator("op-a");
  await seedOperator("op-b");
  await seedOperator("op-c", false);
});

describe("digestTemplate", () => {
  it("carries Today's numbers, the oldest wait in whole hours", () => {
    const now = 1_000_000 + 19 * HOUR + HOUR - 1;
    expect(digestTemplate(COUNTS, now)).toStrictEqual({
      kind: "digest",
      day: dayLabel(now),
      waiting: 4,
      oldestHours: 19,
      screenerUnfinished: 1,
      bansThisWeek: 0,
      gaveUp: 2,
      outboxBehind: 12,
    });
  });

  it("has no oldest wait when nothing is waiting", () => {
    expect(
      digestTemplate(
        { ...COUNTS, waiting: 0, oldestWaitingAt: undefined },
        1_000_000,
      ).oldestHours,
    ).toBeUndefined();
  });
});

/**
A digest's operators and counts, and every debt it settled.
*/
function digestMail(
  admins: readonly string[],
  settle: DigestMail["settle"],
  counts: TodayCounts = COUNTS,
): DigestMail {
  return {
    admins: () => admins,
    counts: () => Promise.resolve(counts),
    settle,
  };
}

async function owedDigests() {
  const rows = await db
    .select({ dedupeKey: outbox.dedupeKey })
    .from(outbox)
    .where(eq(outbox.kind, "operator_email"));
  return rows
    .map((row) => row.dedupeKey)
    .toSorted((a, b) => a.localeCompare(b));
}

describe("oweDigestEmail", () => {
  it("owes each operator the morning's digest as operator mail, keyed by day and operator, and sends it now", async () => {
    const settled: OutboxDebt[] = [];
    const now = nowSeconds();
    await oweDigestEmail(
      db,
      digestMail(["op-a", "op-b"], (_db, debt) => {
        settled.push(debt);
        return Promise.resolve();
      }),
      now,
    );
    const day = dayLabel(now);
    expect(await owedDigests()).toStrictEqual([
      `digest:${day}:op-a`,
      `digest:${day}:op-b`,
    ]);
    // Out of a drain's reach while this fast path settles them (#1220).
    const due = await db
      .select({ nextAttemptAt: outbox.nextAttemptAt })
      .from(outbox)
      .where(eq(outbox.kind, "operator_email"));
    expect(due).toStrictEqual([
      { nextAttemptAt: now + OUTBOX_FAST_PATH_GRACE_S },
      { nextAttemptAt: now + OUTBOX_FAST_PATH_GRACE_S },
    ]);
    expect(settled.map((debt) => written(debt.message))).toStrictEqual(
      ["op-a", "op-b"].map((userId) => ({
        kind: "operator_email",
        payload: {
          dedupeKey: `digest:${day}:${userId}`,
          email: { to: { userId }, template: digestTemplate(COUNTS, now) },
        },
      })),
    );
  });

  it("is one email per operator however often the firing runs", async () => {
    const mail = digestMail(["op-a"], () => Promise.resolve());
    const now = nowSeconds();
    await oweDigestEmail(db, mail, now);
    await oweDigestEmail(db, mail, now);
    expect(await owedDigests()).toHaveLength(1);
  });

  it("owes nothing more the same UTC day once the first digest was sent and its row settled", async () => {
    const DAY = 86_400;
    const midnight = 20_000 * DAY;
    let sends = 0;
    // The live fast path's effect: sent, then the row deleted.
    const mail = digestMail(["op-a"], async (_db, debt) => {
      sends += 1;
      await db.delete(outbox).where(eq(outbox.id, debt.id));
    });

    await oweDigestEmail(db, mail, midnight);
    expect(sends).toBe(1);
    expect(await owedDigests()).toStrictEqual([]);

    // Re-fired later that day, and at its last second: nothing.
    await oweDigestEmail(db, mail, midnight + 3 * 3600);
    await oweDigestEmail(db, mail, midnight + DAY - 1);
    expect(sends).toBe(1);

    // The next day is owed again, and marked again: once that day too.
    await oweDigestEmail(db, mail, midnight + DAY);
    await oweDigestEmail(db, mail, midnight + DAY + 60);
    expect(sends).toBe(2);
    // The mark is its own row, beside the firing's heartbeat.
    const marks = await db
      .select()
      .from(cronCheckpoints)
      .where(eq(cronCheckpoints.cronName, "digest-email"));
    expect(marks).toStrictEqual([
      { cronName: "digest-email", lastRunAt: midnight + DAY },
    ]);
  });

  it("sends once when a second firing owed and sent the day while the first was building its batch (#1092)", async () => {
    vi.restoreAllMocks();
    const midnight = 20_000 * 86_400;
    let sends = 0;
    const mail = digestMail(["op-a"], async (_db, debt) => {
      sends += 1;
      await db.delete(outbox).where(eq(outbox.id, debt.id));
    });
    // The other firing marks the day at its very first second.
    const overlap = beforeNextWriteBatch(() =>
      oweDigestEmail(db, mail, midnight),
    );
    await oweDigestEmail(db, mail, midnight + 60);
    vi.restoreAllMocks();
    expect(overlap.fired()).toBe(true);
    expect(sends).toBe(1);
    const marks = await db
      .select()
      .from(cronCheckpoints)
      .where(eq(cronCheckpoints.cronName, "digest-email"));
    expect(marks).toStrictEqual([
      { cronName: "digest-email", lastRunAt: midnight },
    ]);
  });

  it("owes a day whose last mark was the second before it began", async () => {
    const midnight = 20_000 * 86_400;
    let sends = 0;
    const mail = digestMail(["op-a"], () => {
      sends += 1;
      return Promise.resolve();
    });
    await oweDigestEmail(db, mail, midnight - 1);
    await db.delete(outbox);
    await oweDigestEmail(db, mail, midnight);
    expect(sends).toBe(2);
  });

  it("marks nothing when no operator is configured, so one added later that day is mailed", async () => {
    const midnight = 20_000 * 86_400;
    await oweDigestEmail(
      db,
      digestMail([], () => Promise.resolve()),
      midnight,
    );
    let sends = 0;
    await oweDigestEmail(
      db,
      digestMail(["op-a"], () => {
        sends += 1;
        return Promise.resolve();
      }),
      midnight + 60,
    );
    expect(sends).toBe(1);
  });

  it("owes nothing when no operator is configured", async () => {
    let settles = 0;
    await oweDigestEmail(
      db,
      digestMail([], () => {
        settles += 1;
        return Promise.resolve();
      }),
    );
    expect(await owedDigests()).toStrictEqual([]);
    expect(settles).toBe(0);
  });

  it("reaches the operator's inbox, with Today's words", async () => {
    const { userId, email } = await seedUser();
    const mail = fakeMail();
    const handlers = { operator_email: emailHandler(() => mail) };
    await oweDigestEmail(
      db,
      digestMail(
        [userId],
        (database, debt, report) =>
          settleOutbox(database, debt, handlers, report),
        {
          ...COUNTS,
          waiting: 0,
          decidedToday: 0,
          oldestWaitingAt: undefined,
          screenerUnfinished: 0,
          gaveUp: 0,
        },
      ),
    );
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.to).toBe(email);
    expect(mail.sent[0]?.subject).toMatch(
      / — Nothing waiting\. Nothing failed\.$/u,
    );
    expect(mail.sent[0]?.text).toContain("Open the Desk");
  });
});

describe("the daily firing sends it (D5)", () => {
  it("owes the digest from the digest cron, every day, even with nothing to report", async () => {
    await handleScheduled(DIGEST, {
      upkeep: {
        digestMail: digestMail(["op-a"], () => Promise.resolve()),
      },
    });
    expect(await owedDigests()).toStrictEqual([
      `digest:${dayLabel(nowSeconds())}:op-a`,
    ]);
  });

  it("owes the digest, and runs the day's other checks, before the account purge", async () => {
    const seen: { owed: string[]; isSpeedRun: boolean }[] = [];
    let isSpeedRun = false;
    await handleScheduled(DIGEST, {
      upkeep: {
        digestMail: digestMail(["op-a"], () => Promise.resolve()),
        speed: () => {
          isSpeedRun = true;
          return Promise.resolve();
        },
        purgeAccounts: async () => {
          seen.push({ owed: await owedDigests(), isSpeedRun });
        },
      },
    });
    expect(seen).toStrictEqual([
      { owed: [`digest:${dayLabel(nowSeconds())}:op-a`], isSpeedRun: true },
    ]);
  });

  it("runs the day's sweeps before the account purge", async () => {
    const swept: string[] = [];
    const seen: string[][] = [];
    await handleScheduled(DIGEST, {
      upkeep: {
        digestMail: digestMail(["op-a"], () => Promise.resolve()),
        sweepAuthRows: () => {
          swept.push("auth rows");
          return Promise.resolve();
        },
        forgetAnsweredRequests: () => {
          swept.push("answered requests");
          return Promise.resolve();
        },
        sweepCopyrightHolds: () => {
          swept.push("copyright holds");
          return Promise.resolve();
        },
        purgeAccounts: () => {
          seen.push([...swept]);
          return Promise.resolve();
        },
      },
    });
    expect(seen).toStrictEqual([
      ["auth rows", "answered requests", "copyright holds"],
    ]);
  });

  it("runs the sweeps and the account purge when the digest email throws, then throws it", async () => {
    const boom = new Error("counts fell over");
    const ran: string[] = [];
    const firing = handleScheduled(DIGEST, {
      upkeep: {
        digestMail: {
          ...digestMail(["op-a"], () => Promise.resolve()),
          counts: () => Promise.reject(boom),
        },
        sweepAuthRows: () => {
          ran.push("sweep");
          return Promise.resolve();
        },
        purgeAccounts: () => {
          ran.push("purge");
          return Promise.resolve();
        },
      },
    });

    await expect(firing).rejects.toBe(boom);
    expect(ran).toStrictEqual(["sweep", "purge"]);
  });

  it("owes no digest from an hourly firing", async () => {
    await handleScheduled({ cron: "30 * * * *" } as ScheduledController, {
      upkeep: {
        digestMail: digestMail(["op-a"], () => Promise.resolve()),
      },
    });
    expect(await owedDigests()).toStrictEqual([]);
  });
});

/**
The Desk's record that a morning's digest skipped an operator (OPS-11).
*/
async function unconfirmedMark() {
  return db
    .select({ lastRunAt: cronCheckpoints.lastRunAt })
    .from(cronCheckpoints)
    .where(eq(cronCheckpoints.cronName, "digest-unconfirmed"));
}

/**
 * OPS-11: the digest goes only to a confirmed address. An operator whose
 * address is not confirmed is skipped, and the Desk records it.
 */
describe("only to a confirmed address (OPS-11)", () => {
  it("mails a confirmed operator from the daily firing, and records no skip", async () => {
    const settled: OutboxDebt[] = [];
    await handleScheduled(DIGEST, {
      upkeep: {
        digestMail: digestMail(["op-a"], (_db, debt) => {
          settled.push(debt);
          return Promise.resolve();
        }),
      },
    });
    expect(await owedDigests()).toStrictEqual([
      `digest:${dayLabel(nowSeconds())}:op-a`,
    ]);
    expect(settled).toHaveLength(1);
    expect(await unconfirmedMark()).toStrictEqual([]);
    const today = await deskToday("op-viewer");
    expect(today.counts.digestUnconfirmedAt).toBeUndefined();
  });

  it("mails an unconfirmed operator nothing from the daily firing, and records it on the Desk", async () => {
    let settles = 0;
    const before = nowSeconds();
    await handleScheduled(DIGEST, {
      upkeep: {
        digestMail: digestMail(["op-c"], () => {
          settles += 1;
          return Promise.resolve();
        }),
      },
    });
    expect(await owedDigests()).toStrictEqual([]);
    expect(settles).toBe(0);
    const [mark] = await unconfirmedMark();
    expect(mark?.lastRunAt).toBeGreaterThanOrEqual(before);
    const today = await deskToday("op-viewer");
    expect(today.counts.digestUnconfirmedAt).toBe(mark?.lastRunAt);
  });

  it("mails the confirmed ones and records the skip when only some are", async () => {
    const now = nowSeconds();
    await oweDigestEmail(
      db,
      digestMail(["op-a", "op-c", "op-b"], () => Promise.resolve()),
      now,
    );
    const day = dayLabel(now);
    expect(await owedDigests()).toStrictEqual([
      `digest:${day}:op-a`,
      `digest:${day}:op-b`,
    ]);
    // Out of a drain's reach while this fast path settles them (#1220).
    const due = await db
      .select({ nextAttemptAt: outbox.nextAttemptAt })
      .from(outbox)
      .where(eq(outbox.kind, "operator_email"));
    expect(due).toStrictEqual([
      { nextAttemptAt: now + OUTBOX_FAST_PATH_GRACE_S },
      { nextAttemptAt: now + OUTBOX_FAST_PATH_GRACE_S },
    ]);
    expect(await unconfirmedMark()).toStrictEqual([{ lastRunAt: now }]);
  });

  it("treats an operator id with no account as unconfirmed", async () => {
    const now = nowSeconds();
    await oweDigestEmail(
      db,
      digestMail(["op-gone"], () => Promise.resolve()),
      now,
    );
    expect(await owedDigests()).toStrictEqual([]);
    expect(await unconfirmedMark()).toStrictEqual([{ lastRunAt: now }]);
  });

  it("marks the day owed even when nobody was mailed, so a re-fire owes nothing", async () => {
    const midnight = 20_000 * 86_400;
    await oweDigestEmail(
      db,
      digestMail(["op-c"], () => Promise.resolve()),
      midnight,
    );
    await db
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, "op-c"));
    let sends = 0;
    const counting = digestMail(["op-c"], () => {
      sends += 1;
      return Promise.resolve();
    });
    await oweDigestEmail(db, counting, midnight + 3600);
    expect(sends).toBe(0);
    // The next morning, confirmed, it goes.
    await oweDigestEmail(db, counting, midnight + 86_400);
    expect(sends).toBe(1);
    expect(await unconfirmedMark()).toStrictEqual([{ lastRunAt: midnight }]);
  });
});
