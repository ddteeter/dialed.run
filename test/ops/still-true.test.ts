import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  accountDeletions,
  dataExports,
  inviteCodes,
  outbox,
  reviewQueue,
  takedownRequests,
  stravaConnections,
  userProfiles,
} from "../../src/db/schema-core";
import type { EmailPayload } from "../../src/lib/contracts/email";
import { REVOKE_UNDO_S } from "../../src/lib/contracts/access";
import { newUlid } from "../../src/lib/ids";
import { readOutboxRow, type PayloadOf } from "../../src/lib/sql/outbox";
import { operatorEmailMessage } from "../../src/modules/ops/outbox/email-message";
import { closureEmailKey, emailDebt } from "../../src/modules/email";
import {
  outboxInsert,
  oweOutbox,
  settleOutbox,
} from "../../src/modules/ops/outbox/outbox";
import { emailHandler } from "../../src/modules/ops/owed-email/owed-email";
import { isStillTrue } from "../../src/modules/ops/owed-email/still-true";
import { core, fakeMail, quiet, seedUser } from "../email/helpers";
import { Uncounted } from "../../src/modules/ops/limits";

/**
 * An owed email checks, when it is sent, that what it says is still so
 * (#1334, design 314): each kind's check against the state that would
 * make it untrue, and the handler sending nothing once it is.
 */

const db = core();
// Parsed rather than written: `unicorn/no-null` forbids the literal.
const NEVER_APPROVED = z.null().parse(JSON.parse("null"));
const NOW = 1_800_000_000;
const PURGE_AFTER = NOW + 7 * 86_400;

function owed(
  email: EmailPayload,
  extra: Partial<Pick<PayloadOf<"email">, "generation" | "dedupeKey">> = {},
): PayloadOf<"email"> {
  return { dedupeKey: `test:${newUlid()}`, email, ...extra };
}

/**
Whether it still holds at `NOW`.
*/
function doesHoldNow(payload: PayloadOf<"email">): Promise<boolean> {
  return isStillTrue(db, payload, NOW);
}

async function closedRunner(): Promise<string> {
  const { userId } = await seedUser();
  await db
    .insert(userProfiles)
    .values({ userId, bannedAt: NOW, banReason: "spam" });
  return userId;
}

async function openRunner(): Promise<string> {
  const { userId } = await seedUser();
  await db.insert(userProfiles).values({ userId });
  return userId;
}

const CLOSED = {
  kind: "account_closed",
  reason: "spam",
} as const satisfies EmailPayload["template"];
const AGE = {
  kind: "account_closed_age",
  day: "Sat, Oct 4",
} as const satisfies EmailPayload["template"];
const REOPENED = {
  kind: "account_reopened",
} as const satisfies EmailPayload["template"];
const SCHEDULED = {
  kind: "deletion_scheduled",
  day: "Sat, Oct 4",
} as const satisfies EmailPayload["template"];
const DISCONNECTED = {
  kind: "strava_disconnected",
} as const satisfies EmailPayload["template"];

const AN_ADDRESS = { address: "someone@example.test" } as const;

/**
One of each kind checked as "always": each goes as owed, whoever it is to.
*/
const LINK = "https://dialed.run/account/verify?token=t";
const NOTHING_REVERSES = [
  { kind: "verify_email", url: LINK },
  { kind: "reset_password", url: LINK },
  { kind: "email_change", url: LINK, newEmail: "new@example.com" },
  { kind: "email_changed", newEmail: "new@example.com" },
  { kind: "access_confirm", url: LINK },
  { kind: "content_removed", subject: "photo", reason: "it's spam" },
  { kind: "deletion_link", url: LINK, until: "Fri, Dec 4" },
  {
    kind: "digest",
    day: "Tue Sep 16",
    waiting: 4,
    screenerUnfinished: 1,
    bansThisWeek: 2,
  },
  { kind: "removal_request_decided", outcome: "removed" },
  { kind: "removal_reminder_summary", count: 3 },
  { kind: "takedown_valve", perHour: 10 },
  { kind: "api_token_link", url: LINK },
] as const satisfies readonly EmailPayload["template"][];

async function pending(): Promise<string> {
  const { userId } = await seedUser();
  await db
    .insert(accountDeletions)
    .values({ userId, requestedAt: NOW, purgeAfter: PURGE_AFTER });
  return userId;
}

async function inviteCode(revokedAt?: number): Promise<string> {
  const value = `DIAL-${newUlid().slice(-6)}`;
  await db
    .insert(inviteCodes)
    .values({ id: newUlid(), code: value, createdAt: NOW, revokedAt });
  return value;
}

describe("the closure emails", () => {
  it("go while the account is closed", async () => {
    const userId = await closedRunner();
    expect(await doesHoldNow(owed({ to: { userId }, template: CLOSED }))).toBe(
      true,
    );
    expect(await doesHoldNow(owed({ to: { userId }, template: AGE }))).toBe(
      true,
    );
  });

  it("are dropped once the account is open again", async () => {
    const userId = await openRunner();
    expect(await doesHoldNow(owed({ to: { userId }, template: CLOSED }))).toBe(
      false,
    );
    expect(await doesHoldNow(owed({ to: { userId }, template: AGE }))).toBe(
      false,
    );
  });

  it("go only while the closure they were owed for stands (#1417)", async () => {
    const userId = await closedRunner();
    for (const template of [CLOSED, AGE]) {
      const to = { userId };
      expect(
        await doesHoldNow(owed({ to, template }, { generation: NOW })),
      ).toBe(true);
      // An earlier closure's, since reopened and closed again.
      expect(
        await doesHoldNow(owed({ to, template }, { generation: NOW - 100 })),
      ).toBe(false);
    }
  });

  it("are dropped once the account is open again, whichever closure they name", async () => {
    const userId = await openRunner();
    expect(
      await doesHoldNow(
        owed({ to: { userId }, template: CLOSED }, { generation: NOW }),
      ),
    ).toBe(false);
  });

  it("are dropped for an address, which has no account to ask about", async () => {
    await closedRunner();
    expect(await doesHoldNow(owed({ to: AN_ADDRESS, template: CLOSED }))).toBe(
      false,
    );
  });
});

describe("the reopen email", () => {
  it("goes while the account is open, or was never closed", async () => {
    const reopened = await openRunner();
    const { userId: noProfile } = await seedUser();
    for (const userId of [reopened, noProfile]) {
      expect(
        await doesHoldNow(owed({ to: { userId }, template: REOPENED })),
      ).toBe(true);
    }
  });

  it("is dropped once the account is closed again", async () => {
    const userId = await closedRunner();
    expect(
      await doesHoldNow(owed({ to: { userId }, template: REOPENED })),
    ).toBe(false);
  });

  it("is dropped for an address", async () => {
    expect(
      await doesHoldNow(owed({ to: AN_ADDRESS, template: REOPENED })),
    ).toBe(false);
  });
});

describe("the delete-scheduled email", () => {
  it("goes while the deletion it names is pending", async () => {
    const userId = await pending();
    expect(
      await doesHoldNow(
        owed(
          { to: { userId }, template: SCHEDULED },
          { generation: PURGE_AFTER },
        ),
      ),
    ).toBe(true);
  });

  it("is dropped once the runner kept the account", async () => {
    const { userId } = await seedUser();
    expect(
      await doesHoldNow(
        owed(
          { to: { userId }, template: SCHEDULED },
          { generation: PURGE_AFTER },
        ),
      ),
    ).toBe(false);
  });

  it("is dropped when the pending deletion is a later request's", async () => {
    const userId = await pending();
    expect(
      await doesHoldNow(
        owed(
          { to: { userId }, template: SCHEDULED },
          { generation: PURGE_AFTER - 60 },
        ),
      ),
    ).toBe(false);
  });

  it("is dropped once the Desk closed the runner for age, which names the day itself (#1377)", async () => {
    const { userId } = await seedUser();
    await db.insert(accountDeletions).values({
      userId,
      requestedAt: NOW,
      purgeAfter: PURGE_AFTER,
      closedUnder18At: NOW + 5,
    });
    expect(
      await doesHoldNow(
        owed(
          { to: { userId }, template: SCHEDULED },
          { generation: PURGE_AFTER },
        ),
      ),
    ).toBe(false);
  });

  it("reads the date from the key of a row owed before the generation (law 9)", async () => {
    const userId = await pending();
    const keyed = (purgeAfter: number) =>
      owed(
        { to: { userId }, template: SCHEDULED },
        { dedupeKey: `deletion_scheduled:${userId}:${String(purgeAfter)}` },
      );
    expect(await doesHoldNow(keyed(PURGE_AFTER))).toBe(true);
    // Keep, then a request for a later day: the old row names the first.
    expect(await doesHoldNow(keyed(PURGE_AFTER - 60))).toBe(false);
  });

  it("checks the state alone when the key has no date either (law 9)", async () => {
    const userId = await pending();
    const { userId: kept } = await seedUser();
    expect(
      await doesHoldNow(owed({ to: { userId }, template: SCHEDULED })),
    ).toBe(true);
    expect(
      await doesHoldNow(owed({ to: { userId: kept }, template: SCHEDULED })),
    ).toBe(false);
  });

  it("is dropped for an address", async () => {
    await pending();
    expect(
      await doesHoldNow(owed({ to: AN_ADDRESS, template: SCHEDULED })),
    ).toBe(false);
  });
});

describe("the Strava-disconnected email", () => {
  it("goes while Strava is still disconnected", async () => {
    const { userId } = await seedUser();
    expect(
      await doesHoldNow(owed({ to: { userId }, template: DISCONNECTED })),
    ).toBe(true);
  });

  it("is dropped once the runner reconnected", async () => {
    const { userId } = await seedUser();
    await db
      .insert(stravaConnections)
      .values({ userId, athleteId: "a1", refreshToken: "refresh" });
    expect(
      await doesHoldNow(owed({ to: { userId }, template: DISCONNECTED })),
    ).toBe(false);
  });

  it("is dropped for an address", async () => {
    expect(
      await doesHoldNow(owed({ to: AN_ADDRESS, template: DISCONNECTED })),
    ).toBe(false);
  });
});

describe("the invite", () => {
  it("goes while its code works", async () => {
    const live = await inviteCode();
    await inviteCode(NOW - REVOKE_UNDO_S);
    expect(
      await doesHoldNow(
        owed({ to: AN_ADDRESS, template: { kind: "invite", code: live } }),
      ),
    ).toBe(true);
  });

  it("is dropped once the code's revoke can no longer be undone", async () => {
    await inviteCode();
    const revoked = await inviteCode(NOW - REVOKE_UNDO_S);
    expect(
      await doesHoldNow(
        owed({ to: AN_ADDRESS, template: { kind: "invite", code: revoked } }),
      ),
    ).toBe(false);
  });

  it("still goes while the revoke can be undone, so Undo does not lose it", async () => {
    const undoable = await inviteCode(NOW - REVOKE_UNDO_S + 1);
    expect(
      await doesHoldNow(
        owed({ to: AN_ADDRESS, template: { kind: "invite", code: undoable } }),
      ),
    ).toBe(true);
  });
});

describe("the export-ready email (#1419)", () => {
  const TOKEN = "0123456789abcdef0123456789abcdef";
  const READY = { kind: "export_ready", token: TOKEN } as const;

  beforeEach(async () => {
    // The token is unique, and each case writes its own export with it.
    await db.delete(dataExports);
  });

  async function exportOf(
    userId: string,
    row: Readonly<{
      status: "ready" | "expiring" | "building";
      expiresAt: number | undefined;
    }>,
  ): Promise<void> {
    await db.insert(dataExports).values({
      id: newUlid(),
      userId,
      idempotencyKey: newUlid(),
      linkToken: TOKEN,
      requestedAt: NOW - 60,
      ...row,
    });
  }

  it("goes while its export is ready and inside its seven days", async () => {
    const { userId } = await seedUser();
    await exportOf(userId, { status: "ready", expiresAt: NOW + 1 });
    expect(await doesHoldNow(owed({ to: { userId }, template: READY }))).toBe(
      true,
    );
  });

  it("is dropped from the second its export runs out", async () => {
    const { userId } = await seedUser();
    await exportOf(userId, { status: "ready", expiresAt: NOW });
    expect(await doesHoldNow(owed({ to: { userId }, template: READY }))).toBe(
      false,
    );
  });

  it("is dropped once the sweep took the export, or its row is gone", async () => {
    const { userId: swept } = await seedUser();
    await exportOf(swept, { status: "expiring", expiresAt: NOW + 1 });
    const { userId: gone } = await seedUser();
    for (const userId of [swept, gone]) {
      expect(
        await doesHoldNow(owed({ to: { userId }, template: READY })),
        userId,
      ).toBe(false);
    }
  });

  it("is dropped for an export of another runner's, or to an address", async () => {
    const { userId: owner } = await seedUser();
    await exportOf(owner, { status: "ready", expiresAt: NOW + 1 });
    const { userId: other } = await seedUser();
    expect(
      await doesHoldNow(owed({ to: { userId: other }, template: READY })),
    ).toBe(false);
    expect(await doesHoldNow(owed({ to: AN_ADDRESS, template: READY }))).toBe(
      false,
    );
  });
});

async function reviewWith(
  status: "pending" | "reviewing" | "approved" | "removed",
  approvedAt?: number,
): Promise<string> {
  const id = newUlid();
  await db.insert(reviewQueue).values({
    id,
    subjectType: "photo",
    subjectId: newUlid(),
    source: "reports",
    status,
    createdAt: NOW,
    approvedAt,
  });
  return id;
}

/**
 * A summary owed to a real operator for `requests`, counting them
 * all, settled by the live handler with a fake sender.
 */
async function settleSummary(requests: readonly string[] | undefined) {
  const { userId } = await seedUser();
  const mail = fakeMail();
  const debt = oweOutbox(
    operatorEmailMessage(
      new Uncounted("cron"),
      {
        to: { userId },
        template: {
          kind: "removal_reminder_summary",
          count: requests?.length ?? 3,
        },
      },
      `removal_reminder_summary:1:${userId}`,
      requests === undefined ? {} : { requests },
    ),
  );
  await outboxInsert(db, debt, NOW);
  await settleOutbox(
    db,
    debt,
    { operator_email: emailHandler(() => mail) },
    quiet,
  );
  return mail.sent.map((message) => message.subject);
}

async function requestWith(
  status: "pending" | "removed" | "declined",
): Promise<string> {
  const id = newUlid();
  await db.insert(takedownRequests).values({
    id,
    requesterEmail: "sam@example.com",
    signature: "Sam Runner",
    location: "https://elsewhere.example/img",
    dueAt: PURGE_AFTER,
    createdAt: NOW,
    idempotencyKey: newUlid(),
    status,
  });
  return id;
}

describe("the removal reminder (#1419)", () => {
  const REMINDER = { kind: "removal_reminder", dueAt: PURGE_AFTER } as const;
  const OPERATOR = { userId: "op-one" };

  function doesHoldFor(removal: PayloadOf<"email">["removal"]) {
    return doesHoldNow({
      dedupeKey: `removal_reminder:${newUlid()}`,
      email: { to: OPERATOR, template: REMINDER },
      ...(removal !== undefined && { removal }),
    });
  }

  it("goes while the request is still pending, and not once it is decided", async () => {
    expect(
      await doesHoldFor({ kind: "request", id: await requestWith("pending") }),
    ).toBe(true);
    for (const status of ["removed", "declined"] as const) {
      expect(
        await doesHoldFor({ kind: "request", id: await requestWith(status) }),
        status,
      ).toBe(false);
    }
  });

  it("goes while the Review row waits or is claimed, and not once it is decided", async () => {
    for (const status of ["pending", "reviewing"] as const) {
      expect(
        await doesHoldFor({ kind: "report", id: await reviewWith(status) }),
        status,
      ).toBe(true);
    }
    for (const status of ["approved", "removed"] as const) {
      expect(
        await doesHoldFor({ kind: "report", id: await reviewWith(status) }),
        status,
      ).toBe(false);
    }
  });

  it("reads each kind's own table: a request's id is no Review row", async () => {
    const id = await requestWith("pending");
    expect(await doesHoldFor({ kind: "report", id })).toBe(false);
    const queued = await reviewWith("pending");
    expect(await doesHoldFor({ kind: "request", id: queued })).toBe(false);
  });

  it("goes as owed with no reference (an earlier deploy's row, law 9)", async () => {
    expect(await doesHoldFor(undefined)).toBe(true);
  });

  it("goes only for the opening it was owed for: a row approved and reopened since is another (#1466)", async () => {
    const never = await reviewWith("pending");
    const reopened = await reviewWith("pending", NOW - 60);
    // Owed before any Approve, or at this one: the same opening.
    expect(
      await doesHoldFor({
        kind: "report",
        id: never,
        approvedAt: NEVER_APPROVED,
      }),
    ).toBe(true);
    expect(
      await doesHoldFor({ kind: "report", id: reopened, approvedAt: NOW - 60 }),
    ).toBe(true);
    // Owed before the Approve, or at an earlier one: delayed past them.
    expect(
      await doesHoldFor({
        kind: "report",
        id: reopened,
        approvedAt: NEVER_APPROVED,
      }),
    ).toBe(false);
    expect(
      await doesHoldFor({ kind: "report", id: reopened, approvedAt: NOW - 61 }),
    ).toBe(false);
    expect(
      await doesHoldFor({ kind: "report", id: never, approvedAt: NOW - 60 }),
    ).toBe(false);
    // Owed before this deploy, with no opening: as before.
    expect(await doesHoldFor({ kind: "report", id: reopened })).toBe(true);
  });

  describe("its summary (#1467)", () => {
    it("goes with the count still undecided when it is sent", async () => {
      const requests = [
        await requestWith("pending"),
        await requestWith("removed"),
        await requestWith("pending"),
        await requestWith("declined"),
      ];
      expect(await settleSummary(requests)).toStrictEqual([
        "2 removal requests still undecided",
      ]);
      expect(await settleSummary(requests.slice(0, 2))).toStrictEqual([
        "1 removal request still undecided",
      ]);
    });

    it("goes unsent once every request it counts is decided, and settles", async () => {
      const requests = [
        await requestWith("removed"),
        await requestWith("declined"),
      ];
      expect(await settleSummary(requests)).toStrictEqual([]);
      // Settled like a skipped send: the row goes, with no failed attempt.
      expect(await db.select({ id: outbox.id }).from(outbox)).toStrictEqual([]);
    });

    it("leaves another email that names requests as owed: only a summary is recounted", async () => {
      const { userId } = await seedUser();
      const mail = fakeMail();
      const debt = oweOutbox(
        operatorEmailMessage(
          new Uncounted("cron"),
          { to: { userId }, template: REMINDER },
          `removal_reminder:x:${userId}`,
          { requests: [await requestWith("removed")] },
        ),
      );
      await outboxInsert(db, debt, NOW);
      await settleOutbox(
        db,
        debt,
        { operator_email: emailHandler(() => mail) },
        quiet,
      );
      expect(mail.sent).toHaveLength(1);
    });

    it("goes as owed, with its count, when it names none (an earlier deploy's, law 9)", async () => {
      expect(await settleSummary(undefined)).toStrictEqual([
        "3 removal requests still undecided",
      ]);
    });

    it("counts a list longer than D1's 100 bound parameters", async () => {
      const decided = Array.from({ length: 120 }, () => newUlid());
      const requests = [...decided, await requestWith("pending")];
      expect(await settleSummary(requests)).toStrictEqual([
        "1 removal request still undecided",
      ]);
    });
  });
});

describe("the operators' removal alerts (#1836)", () => {
  const REQUESTED = {
    kind: "removal_requested",
    dueAt: PURGE_AFTER,
    isOurs: true,
  } as const;
  const DUE = {
    kind: "removal_due",
    subject: "photo",
    dueAt: PURGE_AFTER,
  } as const;

  async function doesRequestedHold(status: "pending" | "declined") {
    const removal = { kind: "request", id: await requestWith(status) } as const;
    const email = { to: { userId: "op-one" }, template: REQUESTED };
    return doesHoldNow({ ...owed(email), removal });
  }

  async function doesDueHold(
    status: Parameters<typeof reviewWith>[0],
    subjectType: "photo" | "entry" = "photo",
  ) {
    const [row] = await db
      .select({ subjectId: reviewQueue.subjectId })
      .from(reviewQueue)
      .where(eq(reviewQueue.id, await reviewWith(status)));
    const reported = { subjectType, subjectId: row?.subjectId ?? "" };
    const email = { to: { userId: "op-one" }, template: DUE };
    return doesHoldNow({ ...owed(email), reported });
  }

  it("Removal requested goes while the request is pending, and not once it is decided", async () => {
    expect(await doesRequestedHold("pending")).toBe(true);
    expect(await doesRequestedHold("declined")).toBe(false);
  });

  it("Removal due goes while the subject's Review row waits or is claimed, and not once it is decided", async () => {
    expect(await doesDueHold("pending")).toBe(true);
    expect(await doesDueHold("reviewing")).toBe(true);
    expect(await doesDueHold("approved")).toBe(false);
    expect(await doesDueHold("removed")).toBe(false);
  });

  it("Removal due asks after its own subject, by type and id", async () => {
    await reviewWith("pending");
    expect(await doesDueHold("pending", "entry")).toBe(false);
    expect(await doesDueHold("approved")).toBe(false);
  });

  it.each([REQUESTED, DUE])(
    "$kind goes as owed with no reference (an earlier deploy's row, law 9)",
    async (template) => {
      expect(
        await doesHoldNow(owed({ to: { userId: "op-one" }, template })),
      ).toBe(true);
    },
  );
});

describe("the other kinds", () => {
  it("send a reminder owed with no reference (an earlier deploy's)", async () => {
    const { userId } = await seedUser();
    expect(
      await doesHoldNow(
        owed({
          to: { userId },
          template: {
            kind: "run_reminder",
            landedAt: "07:12",
            runs: 1,
          },
        }),
      ),
    ).toBe(true);
  });

  it("send an email nothing reverses, whoever it is to", async () => {
    expect(
      await doesHoldNow(
        owed({ to: AN_ADDRESS, template: { kind: "existing_account" } }),
      ),
    ).toBe(true);
  });

  it.each(NOTHING_REVERSES)(
    "send $kind, which nothing reverses",
    async (template) => {
      expect(await doesHoldNow(owed({ to: AN_ADDRESS, template }))).toBe(true);
    },
  );
});

describe("the handler", () => {
  it("settles an email whose state has gone without sending it", async () => {
    const userId = await closedRunner();
    const mail = fakeMail();
    const debt = oweOutbox(
      emailDebt(
        new Uncounted("operator"),
        { to: { userId }, template: REOPENED },
        { dedupeKey: `account_reopened:${userId}` },
      ),
    );
    await outboxInsert(db, debt, NOW);

    await settleOutbox(db, debt, { email: emailHandler(() => mail) }, quiet);

    expect(mail.sent).toStrictEqual([]);
    expect(
      await db.select().from(outbox).where(eq(outbox.id, debt.id)),
    ).toStrictEqual([]);
  });

  it("sends one whose state still holds", async () => {
    const userId = await openRunner();
    const mail = fakeMail();
    const debt = oweOutbox(
      emailDebt(
        new Uncounted("operator"),
        { to: { userId }, template: REOPENED },
        { dedupeKey: `account_reopened:${userId}` },
      ),
    );
    await outboxInsert(db, debt, NOW);

    await settleOutbox(db, debt, { email: emailHandler(() => mail) }, quiet);

    expect(mail.sent).toHaveLength(1);
  });
});

describe("a closure email after a Reopen and a new closure (#1417)", () => {
  it("sends the new closure's email and not the first's, both unsent till the drain", async () => {
    const userId = await closedRunner();
    const mail = fakeMail();
    const first = oweOutbox(
      emailDebt(
        new Uncounted("operator"),
        { to: { userId }, template: CLOSED },
        closureEmailKey(userId, NOW),
      ),
    );
    await outboxInsert(db, first, NOW);
    // Reopened, then closed again for age, a minute on.
    const later = NOW + 60;
    await db
      .update(userProfiles)
      .set({ bannedAt: later })
      .where(eq(userProfiles.userId, userId));
    const age = oweOutbox(
      emailDebt(
        new Uncounted("operator"),
        { to: { userId }, template: AGE },
        closureEmailKey(userId, later),
      ),
    );
    await outboxInsert(db, age, later);
    // Each closure owes its own row: the second took nothing over.
    const rows = await db
      .select({ id: outbox.id })
      .from(outbox)
      .where(inArray(outbox.id, [first.id, age.id]));
    expect(rows).toHaveLength(2);

    for (const debt of [first, age]) {
      await settleOutbox(db, debt, { email: emailHandler(() => mail) }, quiet);
    }

    expect(mail.sent.map((message) => message.subject)).toHaveLength(1);
    expect(mail.sent[0]?.text).toContain("Sat, Oct 4");
  });
});

describe("the generation on the wire (law 9)", () => {
  const email = {
    to: { userId: "u1" },
    template: SCHEDULED,
  } satisfies EmailPayload;

  it("reads a row an earlier deploy wrote, with no generation", () => {
    const read = readOutboxRow(
      "email",
      JSON.stringify({ dedupeKey: "deletion_scheduled:u1:1", email }),
    );
    expect(read.ok && read.message.payload).toStrictEqual({
      dedupeKey: "deletion_scheduled:u1:1",
      email,
    });
  });

  it("reads and keeps one, and refuses one that is not a whole number", () => {
    const row = (generation: unknown) =>
      readOutboxRow(
        "email",
        JSON.stringify({ dedupeKey: "k", email, generation }),
      );
    const read = row(PURGE_AFTER);
    expect(read.ok && read.message.payload).toStrictEqual({
      dedupeKey: "k",
      email,
      generation: PURGE_AFTER,
    });
    expect(row(1.5).ok).toBe(false);
  });

  it("is written by emailDebt only when given", () => {
    expect(
      emailDebt(new Uncounted("claimed"), email, {
        dedupeKey: "k",
        generation: PURGE_AFTER,
      }).payload,
    ).toStrictEqual({ dedupeKey: "k", email, generation: PURGE_AFTER });
    expect(
      emailDebt(new Uncounted("claimed"), email, { dedupeKey: "k" }).payload,
    ).toStrictEqual({
      dedupeKey: "k",
      email,
    });
  });
});
