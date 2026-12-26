import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { session, user } from "../../src/db/schema-auth";
import {
  accountDeletions,
  emailVerifications,
  moderationActions,
  notifications,
  outbox,
  reports,
  stravaConnections,
  stravaRevocations,
  userProfiles,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { ageClosure } from "../../src/modules/account/data";
import { issueEmailLink } from "../../src/modules/account/verification/email-links";
import {
  ControlRefusal,
  controlRefusalMessage,
} from "../../src/lib/control-refusal";
import { newUlid } from "../../src/lib/ids";
import {
  outboxInsert,
  outboxInsertWhere,
  oweOutbox,
} from "../../src/modules/ops/outbox";
import {
  banEmail,
  reopenEmail,
  reopenEmailFor,
  banStateOf,
  banUser,
  deskReopenAnswer,
  unbanUser,
  type Reopening,
  type ReopenDeletion,
} from "../../src/modules/safety/runners/bans";

import { ONLY_THEIRS_GONE, seedAthleteGaveUp } from "../gave-up-rows";
import { noPurge, purgeSpy } from "../purge-spy";
import { makeUser, NOW, resetSafetyTables } from "./helpers";
import { nowSeconds } from "../../src/lib/now";
import { orSqlNull } from "../../src/lib/sql/sql-null";
import { written } from "../written-message";

function core() {
  return drizzle(env.DIALED_CORE);
}

/**
 * A signed-in user: a profile row (from `makeUser`) plus the auth rows a
 * real session needs. Sessions live in `schema-auth`, which the feed
 * helpers have no reason to know about.
 */
async function signedInUser(sessions = 2): Promise<string> {
  const userId = await makeUser();
  await core()
    .insert(user)
    .values({
      id: userId,
      name: "Test Runner",
      email: `${userId}@example.test`,
      emailVerified: false,
      createdAt: new Date(NOW * 1000),
      updatedAt: new Date(NOW * 1000),
    });
  for (let n = 0; n < sessions; n += 1) {
    await core()
      .insert(session)
      .values({
        id: newUlid(),
        token: newUlid(),
        userId,
        expiresAt: new Date((NOW + 86_400) * 1000),
        createdAt: new Date(NOW * 1000),
        updatedAt: new Date(NOW * 1000),
      });
  }
  return userId;
}

/**
 * How many sessions a user holds.
 *
 * Asked here rather than exported from the module: this is a fact only a
 * test wants, and a production export nothing in production calls is the
 * kind of code that looks load-bearing to the next reader. (It also made
 * `bans.ts` a clone of `feed/entries/reactions.ts`'s count — a shape that shows up
 * whenever a query exists only to be counted.)
 */
/**
 * A close refused because the account is not as the page showed it, in
 * the sentence Close account's band says (#1377).
 */
async function expectChanged(close: Promise<void>): Promise<void> {
  let refused: unknown;
  try {
    await close;
  } catch (error) {
    refused = error;
  }
  expect(refused).toBeInstanceOf(ControlRefusal);
  expect(controlRefusalMessage(refused)).toBe(
    "This account changed since the page loaded.",
  );
}

async function sessionCountOf(userId: string): Promise<number> {
  const rows = await core()
    .select({ token: session.token })
    .from(session)
    .where(eq(session.userId, userId));
  return rows.length;
}

async function owedReopens() {
  return core()
    .select({ dedupeKey: outbox.dedupeKey })
    .from(outbox)
    .where(eq(outbox.kind, "email"));
}

async function resetAuthTables(): Promise<void> {
  await core().delete(session);
  await core().delete(user);
  await resetSafetyTables();
}

describe("banning", () => {
  beforeEach(resetAuthTables);

  it("records the ban and revokes every session in one step", async () => {
    const userId = await signedInUser(3);
    expect(await sessionCountOf(userId)).toBe(3);

    await banUser(
      {
        userId,
        reason: "spam",
        rule: "spam",
        bannedBy: await makeUser(),
      },
      noPurge,
    );

    // All three effects, because any two of them looks like it works: a
    // banned account with live sessions is still posting.
    const state = await banStateOf(userId);
    expect(state.banned).toBe(true);
    expect(state.reason).toBe("spam");
    expect(await sessionCountOf(userId)).toBe(0);

    // The moment itself, in seconds. The notice quotes the reason back
    // and any appeal reads this column; a millisecond value dates the
    // ban to the year 57000 and still passes a one-sided check.
    const now = nowSeconds();
    const [row] = await core()
      .select({ bannedAt: userProfiles.bannedAt })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId));
    expect(state.bannedAt).toBe(row?.bannedAt);
    expect(row?.bannedAt).toBeGreaterThanOrEqual(now - 5);
    expect(row?.bannedAt).toBeLessThanOrEqual(now + 5);
  });

  it("owes the ban email in the ban's own batch", async () => {
    const userId = await signedInUser();
    const ban = {
      userId,
      reason: "Spam accounts",
      rule: "spam" as const,
      bannedBy: "op",
    };
    const bannedAt = NOW - 30;
    const message = banEmail(ban, bannedAt);

    // The rule rides with the reason (C8, D-145), and the closure is its
    // key and generation (#1417).
    expect(written(message)).toStrictEqual({
      kind: "email",
      payload: {
        dedupeKey: `account_closed:${userId}:${String(bannedAt)}`,
        generation: bannedAt,
        email: {
          to: { userId },
          template: {
            kind: "account_closed",
            reason: "Spam accounts",
            rule: "spam",
          },
        },
      },
    });
    await banUser(
      ban,
      noPurge,
      (database) => [outboxInsert(database, oweOutbox(message))],
      undefined,
      bannedAt,
    );
    const owed = await core()
      .select({ dedupeKey: outbox.dedupeKey })
      .from(outbox)
      .where(eq(outbox.kind, "email"));
    expect(owed).toStrictEqual([
      { dedupeKey: `account_closed:${userId}:${String(bannedAt)}` },
    ]);
    // The closure written is the one the key names.
    expect(await banStateOf(userId)).toMatchObject({ bannedAt });
  });

  it("names no rule for a closure over suspected CSAM (C8)", () => {
    const message = banEmail(
      {
        userId: "u1",
        reason: "Closed",
        rule: "suspected_csam",
        bannedBy: "op",
      },
      NOW,
    );
    // The generic email (owner, 2026-10-24): no reason and no rule said,
    // though the reason is still carried for the build before (law 9).
    expect(message.payload).toMatchObject({
      email: {
        template: {
          kind: "account_closed",
          reason: "Closed",
          namesNoReason: true,
        },
      },
    });
    expect(JSON.stringify(message)).not.toContain("rule");
  });

  it("tells each runner who reported the profile that it went (C8, D-132)", async () => {
    const userId = await signedInUser(1);
    const [first, second] = [await makeUser(), await makeUser()];
    for (const reporterId of [first, second]) {
      await core().insert(reports).values({
        id: newUlid(),
        reporterId,
        subjectType: "profile",
        subjectId: userId,
        reason: "harassment",
        createdAt: NOW,
      });
    }

    await banUser(
      { userId, reason: "spam", rule: "spam", bannedBy: "op" },
      noPurge,
    );
    await expectChanged(
      banUser(
        { userId, reason: "spam", rule: "spam", bannedBy: "op" },
        noPurge,
      ),
    );

    const told = await core()
      .select({
        userId: notifications.userId,
        kind: notifications.kind,
        subjectId: notifications.subjectId,
        body: notifications.body,
        read: notifications.read,
      })
      .from(notifications);
    // Once each, however many clicks.
    expect(
      told.toSorted((a, b) => a.userId.localeCompare(b.userId)),
    ).toStrictEqual(
      [first, second]
        .toSorted((a, b) => a.localeCompare(b))
        .map((reporter) => ({
          userId: reporter,
          kind: "report_removed",
          subjectId: userId,
          body: "We removed what you reported.",
          read: false,
        })),
    );
  });

  it("tells no reporter of a closure over suspected CSAM (D-70)", async () => {
    const userId = await signedInUser(1);
    await core()
      .insert(reports)
      .values({
        id: newUlid(),
        reporterId: await makeUser(),
        subjectType: "profile",
        subjectId: userId,
        reason: "other",
        createdAt: NOW,
      });

    await banUser(
      {
        userId,
        reason: "Closed",
        rule: "suspected_csam",
        bannedBy: "op",
      },
      noPurge,
    );

    const state = await banStateOf(userId);
    expect(state.banned).toBe(true);
    expect(await core().select().from(notifications)).toStrictEqual([]);
  });

  it("tells the reporters of an age closure that it went (owner, 2026-11-27)", async () => {
    const userId = await signedInUser(1);
    const reporterId = await makeUser();
    await core().insert(reports).values({
      id: newUlid(),
      reporterId,
      subjectType: "profile",
      subjectId: userId,
      reason: "other",
      createdAt: NOW,
    });

    await banUser(
      { userId, reason: "Says 15", rule: "under_18", bannedBy: "op" },
      noPurge,
    );

    expect(
      await core()
        .select({ userId: notifications.userId, kind: notifications.kind })
        .from(notifications),
    ).toStrictEqual([{ userId: reporterId, kind: "report_removed" }]);
  });

  it("leaves other people's sessions alone", async () => {
    const banned = await signedInUser(2);
    const bystander = await signedInUser(2);

    await banUser(
      {
        userId: banned,
        reason: "spam",
        rule: "spam",
        bannedBy: await makeUser(),
      },
      noPurge,
    );

    expect(await sessionCountOf(bystander)).toBe(2);
    const bystanderState = await banStateOf(bystander);
    expect(bystanderState.banned).toBe(false);
  });

  it("refuses a second click, which finds it closed, and writes nothing (#1377)", async () => {
    const userId = await signedInUser(1);
    const bannedBy = await makeUser();

    await banUser(
      { userId, reason: "harassment", rule: "spam", bannedBy },
      noPurge,
    );
    // The second finds it closed: it writes nothing, and says why.
    const again = purgeSpy();
    await expectChanged(
      banUser(
        { userId, reason: "a second reason", rule: "spam", bannedBy },
        again.purge,
      ),
    );

    const userState = await banStateOf(userId);
    expect(userState).toMatchObject({ banned: true, reason: "harassment" });
    expect(await sessionCountOf(userId)).toBe(0);
    expect(again.calls).toStrictEqual([]);
  });

  it("closes an account the page showed open, with nothing decided since (#1286)", async () => {
    const userId = await signedInUser(1);
    const seenAt = nowSeconds();
    // A reopen before the page was loaded is what the page showed.
    await core()
      .insert(moderationActions)
      .values({
        id: newUlid(),
        actorId: "op",
        action: "unban",
        subjectType: "profile",
        subjectId: userId,
        subjectOwnerId: userId,
        reason: "Reopened from the Desk",
        createdAt: seenAt - 1,
      });
    const closed = purgeSpy();
    const settle = vi.fn(() => Promise.resolve());
    await banUser(
      { userId, reason: "spam", rule: "spam", bannedBy: "op", seenAt },
      closed.purge,
      () => [],
      settle,
    );
    expect(await banStateOf(userId)).toMatchObject({ banned: true });
    expect(closed.calls).toHaveLength(1);
    // The close landed, so what it owed is settled.
    expect(settle).toHaveBeenCalledOnce();
  });

  it("refuses an age close whose deletion changed since its read, closing nothing (#1377)", async () => {
    const userId = await signedInUser(1);
    await core()
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW, purgeAfter: NOW + 500 });
    const age = await ageClosure(primaryCoreDb(), userId, true);
    if (age.email === undefined)
      throw new Error("an age closure owes its email");
    const debt = oweOutbox(age.email);
    // Keep, between the read and the close.
    await core().delete(accountDeletions);
    const late = purgeSpy();
    const settle = vi.fn(() => Promise.resolve());
    await expectChanged(
      banUser(
        { userId, reason: "Under 18", rule: "under_18", bannedBy: "op" },
        late.purge,
        (database) => [...age.writes(database), outboxInsert(database, debt)],
        settle,
      ),
    );
    expect(await banStateOf(userId)).toMatchObject({ banned: false });
    expect(await sessionCountOf(userId)).toBe(1);
    expect(await core().select().from(accountDeletions)).toStrictEqual([]);
    expect(await core().select().from(outbox)).toStrictEqual([]);
    expect(late.calls).toStrictEqual([]);
    expect(settle).not.toHaveBeenCalled();
  });

  it("withdraws the open change-email link with a close that lands, and leaves it with one refused", async () => {
    const userId = await signedInUser(1);
    const change = { purpose: "change", email: "moved@example.com" } as const;
    const links = async () => {
      const rows = await core()
        .select({ purpose: emailVerifications.purpose })
        .from(emailVerifications)
        .where(eq(emailVerifications.userId, userId));
      return rows.map((row) => row.purpose);
    };
    const close = {
      userId,
      reason: "spam",
      rule: "spam",
      bannedBy: "op",
    } as const;
    const closure = await ageClosure(primaryCoreDb(), userId, false);
    await issueEmailLink(core(), { userId, ...change });

    await banUser(close, noPurge, closure.writes);
    expect(await links()).toStrictEqual([]);

    // A second click finds it closed, and its batch writes nothing.
    await issueEmailLink(core(), { userId, ...change });
    await expectChanged(banUser(close, noPurge, closure.writes));
    expect(await links()).toStrictEqual(["change"]);
  });

  it("closes nothing on a late duplicate that arrives after a Reopen (#1286)", async () => {
    const userId = await signedInUser(1);
    const seenAt = nowSeconds();
    const close = {
      userId,
      reason: "spam",
      rule: "spam" as const,
      bannedBy: "op",
      seenAt,
    };
    await banUser(close, noPurge);
    await unbanUser(userId, "op");
    await core().delete(outbox);
    await core().delete(notifications);

    // The first close's duplicate, owing its email in its batch.
    const late = purgeSpy();
    const debt = oweOutbox(banEmail(close, NOW));
    const settle = vi.fn(() => Promise.resolve());
    await expectChanged(
      banUser(
        close,
        late.purge,
        (database) => [outboxInsert(database, debt)],
        settle,
      ),
    );
    expect(settle).not.toHaveBeenCalled();

    expect(await banStateOf(userId)).toMatchObject({ banned: false });
    expect(await core().select().from(outbox)).toStrictEqual([]);
    expect(late.calls).toStrictEqual([]);
    expect(
      await core()
        .select({ action: moderationActions.action })
        .from(moderationActions)
        .where(eq(moderationActions.subjectId, userId)),
    ).toStrictEqual([{ action: "ban" }, { action: "unban" }]);
  });

  it("holds the close to its own subject: another account's Reopen does not refuse it (#1286)", async () => {
    const userId = await signedInUser(1);
    const other = await signedInUser(1);
    const seenAt = nowSeconds();
    await banUser(
      { userId: other, reason: "spam", rule: "spam", bannedBy: "op" },
      noPurge,
    );
    await unbanUser(other, "op");
    await banUser(
      { userId, reason: "spam", rule: "spam", bannedBy: "op", seenAt },
      noPurge,
    );
    expect(await banStateOf(userId)).toMatchObject({ banned: true });
  });
});

describe("unbanning", () => {
  beforeEach(resetAuthTables);

  it("actually clears the ban", async () => {
    const userId = await signedInUser(1);
    await banUser(
      {
        userId,
        reason: "mistake",
        rule: "spam",
        bannedBy: await makeUser(),
      },
      noPurge,
    );
    const banState = await banStateOf(userId);
    expect(banState.banned).toBe(true);

    await unbanUser(userId, "desk-operator");

    // This is the regression guard for a real bug: `.set({ bannedAt:
    // undefined })` type-checks and drizzle DROPS the undefined, so the
    // update ran, touched nothing, reported no error, and left the user
    // banned. Only a test that unbans and then re-reads catches it.
    expect(await banStateOf(userId)).toEqual({
      banned: false,
      reason: undefined,
      bannedAt: undefined,
    });
  });

  it("names the handle in the reopen email, or nothing for a runner with none (round 29 #7)", async () => {
    const userId = await signedInUser(1);
    await core()
      .update(userProfiles)
      .set({ username: "maya_runs" })
      .where(eq(userProfiles.userId, userId));

    expect(written(await reopenEmailFor(userId))).toStrictEqual({
      kind: "email",
      payload: {
        dedupeKey: `account_reopened:${userId}`,
        email: {
          to: { userId },
          template: { kind: "account_reopened", handle: "maya_runs" },
        },
      },
    });
    // A runner closed before they picked a handle, and an id with no
    // profile at all, are named by nothing.
    const unnamed = await signedInUser(1);
    await core()
      .update(userProfiles)
      .set({ username: orSqlNull(undefined) })
      .where(eq(userProfiles.userId, unnamed));
    for (const id of [unnamed, newUlid()]) {
      expect(written(await reopenEmailFor(id))).toStrictEqual({
        kind: "email",
        payload: {
          dedupeKey: `account_reopened:${id}`,
          email: {
            to: { userId: id },
            template: { kind: "account_reopened", hasUsername: false },
          },
        },
      });
    }
    expect(written(reopenEmail(userId, undefined))).toStrictEqual({
      kind: "email",
      payload: {
        dedupeKey: `account_reopened:${userId}`,
        email: {
          to: { userId },
          template: { kind: "account_reopened", hasUsername: false },
        },
      },
    });
  });

  it("owes the reopen email in the lift's own batch, and sends it (D-89)", async () => {
    const userId = await signedInUser(1);
    await banUser(
      {
        userId,
        reason: "mistake",
        rule: "spam",
        bannedBy: await makeUser(),
      },
      noPurge,
    );
    await core().delete(outbox);
    const settle = vi.fn(() => Promise.resolve());

    await unbanUser(userId, "desk-operator", {
      reopening: {
        owe: (database, stillBanned) =>
          outboxInsertWhere(
            database,
            oweOutbox(reopenEmail(userId, undefined)),
            stillBanned,
          ),
        settle,
      },
    });

    expect(await owedReopens()).toStrictEqual([
      { dedupeKey: `account_reopened:${userId}` },
    ]);
    expect(settle).toHaveBeenCalledTimes(1);
    expect(await banStateOf(userId)).toMatchObject({ banned: false });
  });

  it("lifts the closure the page showed (#1346)", async () => {
    const userId = await signedInUser(1);
    await banUser(
      { userId, reason: "mistake", rule: "spam", bannedBy: "op" },
      noPurge,
    );
    const { bannedAt } = await banStateOf(userId);
    expect(
      await unbanUser(userId, "op", { seenBannedAt: bannedAt }),
    ).toStrictEqual({ isReopened: true });
    expect(await banStateOf(userId)).toMatchObject({ banned: false });
  });

  it("lifts nothing on a late duplicate after the account was closed again (#1346)", async () => {
    const userId = await signedInUser(1);
    // The closure the page showed, then lifted.
    await core()
      .update(userProfiles)
      .set({ bannedAt: NOW - 100, banReason: "first" })
      .where(eq(userProfiles.userId, userId));
    await unbanUser(userId, "op", { seenBannedAt: NOW - 100 });
    // Closed again since, by another operator.
    await core()
      .update(userProfiles)
      .set({ bannedAt: NOW, banReason: "second" })
      .where(eq(userProfiles.userId, userId));
    const settle = vi.fn(() => Promise.resolve());

    // The first Reopen's duplicate.
    expect(
      await unbanUser(userId, "op", {
        seenBannedAt: NOW - 100,
        reopening: {
          owe: (database, stillBanned) =>
            outboxInsertWhere(
              database,
              oweOutbox(reopenEmail(userId, undefined)),
              stillBanned,
            ),
          settle,
        },
      }),
    ).toStrictEqual({ isReopened: false });

    expect(await banStateOf(userId)).toMatchObject({
      banned: true,
      reason: "second",
      bannedAt: NOW,
    });
    expect(settle).not.toHaveBeenCalled();
    expect(await owedReopens()).toStrictEqual([]);
    // One lift recorded: the first Reopen's, not the duplicate's.
    expect(
      await core()
        .select({ action: moderationActions.action })
        .from(moderationActions)
        .where(eq(moderationActions.subjectId, userId)),
    ).toStrictEqual([{ action: "unban" }]);
  });

  it("owes and sends nothing for a second Reopen once the first email went out", async () => {
    const userId = await signedInUser(1);
    await banUser(
      {
        userId,
        reason: "mistake",
        rule: "spam",
        bannedBy: await makeUser(),
      },
      noPurge,
    );
    await core().delete(outbox);
    const reopening = () => {
      const debt = oweOutbox(reopenEmail(userId, undefined));
      const owe: Reopening["owe"] = (database, stillBanned) =>
        outboxInsertWhere(database, debt, stillBanned);
      const settle = vi.fn(async () => {
        // The fast path sent it: its row is gone.
        await core().delete(outbox).where(eq(outbox.id, debt.id));
      });
      return { owe, settle };
    };
    const first = reopening();
    await unbanUser(userId, "desk-operator", { reopening: first });
    expect(first.settle).toHaveBeenCalledTimes(1);
    expect(await owedReopens()).toStrictEqual([]);

    const second = reopening();
    await unbanUser(userId, "desk-operator", { reopening: second });
    expect(second.settle).not.toHaveBeenCalled();
    expect(await owedReopens()).toStrictEqual([]);
  });

  it("lifts, records, owes and undoes nothing while a deletion holds it (round 64)", async () => {
    const userId = await signedInUser(1);
    await banUser(
      { userId, reason: "spam", rule: "spam", bannedBy: "op" },
      noPurge,
    );
    await core().delete(outbox);
    const settle = vi.fn(() => Promise.resolve());
    const writes = vi.fn<ReopenDeletion["writes"]>((database, stillBanned) => [
      outboxInsertWhere(
        database,
        oweOutbox(reopenEmail(`${userId}-undo`, undefined)),
        stillBanned,
      ),
    ]);

    expect(
      await unbanUser(userId, "desk-operator", {
        reopening: {
          owe: (database, stillBanned) =>
            outboxInsertWhere(
              database,
              oweOutbox(reopenEmail(userId, undefined)),
              stillBanned,
            ),
          settle,
        },
        deletion: { heldBy: sql`1`, writes },
      }),
    ).toStrictEqual({ isReopened: false });

    expect(await banStateOf(userId)).toMatchObject({ banned: true });
    expect(await owedReopens()).toStrictEqual([]);
    expect(settle).not.toHaveBeenCalled();
    expect(
      await core()
        .select({ action: moderationActions.action })
        .from(moderationActions)
        .where(eq(moderationActions.subjectId, userId)),
    ).toStrictEqual([{ action: "ban" }]);
  });

  it("runs the deletion's writes in the lift's batch when nothing holds it", async () => {
    const userId = await signedInUser(1);
    await banUser(
      { userId, reason: "spam", rule: "spam", bannedBy: "op" },
      noPurge,
    );
    await core().delete(outbox);
    const writes = vi.fn<ReopenDeletion["writes"]>((database, stillBanned) => [
      outboxInsertWhere(
        database,
        oweOutbox(reopenEmail(`${userId}-undo`, undefined)),
        stillBanned,
      ),
    ]);

    expect(
      await unbanUser(userId, "desk-operator", {
        deletion: {
          heldBy: sql`0`,
          writes,
        },
      }),
    ).toStrictEqual({ isReopened: true });

    expect(await banStateOf(userId)).toMatchObject({ banned: false });
    // Ahead of the lift, so it read the account still closed.
    expect(await owedReopens()).toStrictEqual([
      { dedupeKey: `account_reopened:${userId}-undo` },
    ]);
  });

  it("owes nothing for a runner who was never closed", async () => {
    const userId = await signedInUser(1);
    await core().delete(outbox);
    const settle = vi.fn(() => Promise.resolve());

    await unbanUser(userId, "desk-operator", {
      reopening: {
        owe: (database, stillBanned) =>
          outboxInsertWhere(
            database,
            oweOutbox(reopenEmail(userId, undefined)),
            stillBanned,
          ),
        settle,
      },
    });

    expect(await owedReopens()).toStrictEqual([]);
    expect(settle).not.toHaveBeenCalled();
  });

  it("does not restore the revoked sessions", async () => {
    const userId = await signedInUser(2);
    await banUser(
      {
        userId,
        reason: "mistake",
        rule: "spam",
        bannedBy: await makeUser(),
      },
      noPurge,
    );
    await unbanUser(userId, "desk-operator");

    // They sign in again, which is correct — the rows were deleted, not
    // suspended, and inventing new ones would be forging a login.
    expect(await sessionCountOf(userId)).toBe(0);
  });
});

describe("deskReopenAnswer (#1285)", () => {
  it("answers a lift that landed as reopened", () => {
    expect(deskReopenAnswer({ isReopened: true })).toStrictEqual({
      banned: false,
    });
  });

  it("refuses a lift that did not land with the band's line, never as done", () => {
    expect(() => deskReopenAnswer({ isReopened: false })).toThrow(
      "This changed since the page loaded.",
    );
  });
});

describe("a runner with no profile", () => {
  beforeEach(resetAuthTables);

  it("treats a user with no profile row as not banned", async () => {
    // A brand-new account has no profile until onboarding writes one.
    // Failing closed here would lock out every first-time signup.
    expect(await banStateOf(newUlid())).toEqual({
      banned: false,
      reason: undefined,
      bannedAt: undefined,
    });
  });
});

describe("closing writes the ban by upsert", () => {
  beforeEach(resetAuthTables);

  it("inserts the profile row with the ban", async () => {
    const userId = newUlid();
    await core()
      .insert(user)
      .values({
        id: userId,
        name: "",
        email: `${userId}@example.test`,
        emailVerified: true,
        createdAt: new Date(NOW * 1000),
        updatedAt: new Date(NOW * 1000),
      });

    await banUser(
      { userId, reason: "Spam.", rule: "spam", bannedBy: newUlid() },
      noPurge,
    );

    const state = await banStateOf(userId);
    expect(state.banned).toBe(true);
    expect(state.reason).toBe("Spam.");
  });

  it("updates an existing profile row, keeping its other columns", async () => {
    const userId = await makeUser();
    await core()
      .update(userProfiles)
      .set({ username: "kept_handle" })
      .where(eq(userProfiles.userId, userId));

    await banUser(
      { userId, reason: "Spam.", rule: "spam", bannedBy: newUlid() },
      noPurge,
    );

    const rows = await core()
      .select({
        username: userProfiles.username,
        banReason: userProfiles.banReason,
      })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId));
    expect(rows).toEqual([{ username: "kept_handle", banReason: "Spam." }]);
  });
});

function revokeQueue() {
  const sent: unknown[] = [];
  return {
    sent,
    send: (message: unknown) => {
      sent.push(message);
      return Promise.resolve();
    },
  };
}

async function connected(userId: string): Promise<string> {
  const athleteId = newUlid();
  await core()
    .insert(stravaConnections)
    .values({ userId, athleteId, refreshToken: `refresh-${userId}` });
  return athleteId;
}

/**
A report nothing reads: the test asks only what was sent.
*/
function unreported(): void {
  // Nothing to record.
}

/**
 * The Desk's close, as `banUserAction` wires it: the age closure's
 * writes in the ban's batch, and its fast path in the settle.
 */
async function closeForAge(
  userId: string,
  queue = revokeQueue(),
  report: (
    error: unknown,
    context: Record<string, string>,
  ) => void = unreported,
) {
  const age = await ageClosure(primaryCoreDb(), userId, true);
  await banUser(
    { userId, reason: "Says 15", rule: "under_18", bannedBy: "op" },
    noPurge,
    age.writes,
    async () => {
      await age.afterwards?.(queue, report);
    },
  );
  return queue;
}

describe("an age closure disconnects Strava at once (#1497)", () => {
  beforeEach(async () => {
    await resetAuthTables();
    await core().delete(stravaConnections);
    await core().delete(stravaRevocations);
    await core().delete(accountDeletions);
  });

  it("revokes the grant in the closing batch, deletes the connection and dispatches the revoke", async () => {
    const userId = await signedInUser(1);
    await connected(userId);

    const queue = await closeForAge(userId);

    expect(await core().select().from(stravaConnections)).toStrictEqual([]);
    const revoked = await core().select().from(stravaRevocations);
    expect(revoked).toMatchObject([{ refreshToken: `refresh-${userId}` }]);
    expect(queue.sent).toStrictEqual([
      { type: "strava_revoke", revocationId: revoked[0]?.id },
    ]);
  });

  it("forgets the athlete's dead-lettered reminders with the grant", async () => {
    const userId = await signedInUser(1);
    const left = await seedAthleteGaveUp(await connected(userId));

    await closeForAge(userId);

    expect(await left()).toStrictEqual(ONLY_THEIRS_GONE);
  });

  it("writes and sends nothing for Strava for a runner who never connected", async () => {
    const userId = await signedInUser(1);

    const queue = await closeForAge(userId);

    expect(await banStateOf(userId)).toMatchObject({ banned: true });
    expect(await core().select().from(stravaRevocations)).toStrictEqual([]);
    expect(queue.sent).toStrictEqual([]);
  });

  it("still closes when the connection went between its read and the close, revoking nothing", async () => {
    const userId = await signedInUser(1);
    await connected(userId);
    const age = await ageClosure(primaryCoreDb(), userId, true);
    // Disconnected from Strava's side in between.
    await core().delete(stravaConnections);

    await banUser(
      { userId, reason: "Says 15", rule: "under_18", bannedBy: "op" },
      noPurge,
      age.writes,
    );

    expect(await banStateOf(userId)).toMatchObject({ banned: true });
    expect(await core().select().from(stravaRevocations)).toStrictEqual([]);
  });

  it("revokes nothing when the close is refused", async () => {
    const userId = await signedInUser(1);
    await connected(userId);
    await core()
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW, purgeAfter: NOW + 500 });
    const age = await ageClosure(primaryCoreDb(), userId, true);
    // Keep, between the read and the close.
    await core().delete(accountDeletions);

    await expectChanged(
      banUser(
        { userId, reason: "Under 18", rule: "under_18", bannedBy: "op" },
        noPurge,
        age.writes,
      ),
    );

    expect(await core().select().from(stravaConnections)).toHaveLength(1);
    expect(await core().select().from(stravaRevocations)).toStrictEqual([]);
  });

  it("leaves Strava connected for a closure that is not for age", async () => {
    const userId = await signedInUser(1);
    await connected(userId);
    const age = await ageClosure(primaryCoreDb(), userId, false);
    const queue = revokeQueue();

    await banUser(
      { userId, reason: "spam", rule: "spam", bannedBy: "op" },
      noPurge,
      age.writes,
      async () => {
        await age.afterwards?.(queue, unreported);
      },
    );

    expect(await core().select().from(stravaConnections)).toHaveLength(1);
    expect(await core().select().from(stravaRevocations)).toStrictEqual([]);
    expect(queue.sent).toStrictEqual([]);
  });

  it("reports a failed dispatch and keeps the revocation for the daily re-dispatch", async () => {
    const userId = await signedInUser(1);
    await connected(userId);
    const reports: Record<string, string>[] = [];

    await closeForAge(
      userId,
      {
        sent: [],
        send: () => Promise.reject(new Error("queue unavailable")),
      },
      (_error, context) => {
        reports.push(context);
      },
    );

    const [revoked] = await core().select().from(stravaRevocations);
    expect(reports).toStrictEqual([
      { surface: "strava-revoke-dispatch", revocationId: revoked?.id ?? "" },
    ]);
  });

  it("dispatches nothing with no queue configured, and still revokes", async () => {
    const userId = await signedInUser(1);
    await connected(userId);
    const age = await ageClosure(primaryCoreDb(), userId, true);

    await banUser(
      { userId, reason: "Says 15", rule: "under_18", bannedBy: "op" },
      noPurge,
      age.writes,
      async () => {
        await age.afterwards?.(undefined, unreported);
      },
    );

    expect(await core().select().from(stravaRevocations)).toHaveLength(1);
  });

  it("revokes a first connection made between its read and the close (#1497 review)", async () => {
    const userId = await signedInUser(1);
    const age = await ageClosure(primaryCoreDb(), userId, true);
    // The runner's OAuth callback lands in between.
    await connected(userId);

    await banUser(
      { userId, reason: "Says 15", rule: "under_18", bannedBy: "op" },
      noPurge,
      age.writes,
    );

    expect(await core().select().from(stravaConnections)).toStrictEqual([]);
    expect(await core().select().from(stravaRevocations)).toMatchObject([
      { refreshToken: `refresh-${userId}` },
    ]);
  });

  it("leaves the reminders of an athlete another runner linked since its read (#1497 review)", async () => {
    const userId = await signedInUser(1);
    const athleteId = await connected(userId);
    const age = await ageClosure(primaryCoreDb(), userId, true);
    // Disconnected in between, and the same athlete linked to another
    // account, whose reminder then dead-lettered.
    await core().delete(stravaConnections);
    await core()
      .insert(stravaConnections)
      .values({
        userId: await signedInUser(1),
        athleteId,
        refreshToken: "refresh-theirs",
      });
    const left = await seedAthleteGaveUp(athleteId);

    await banUser(
      { userId, reason: "Says 15", rule: "under_18", bannedBy: "op" },
      noPurge,
      age.writes,
    );

    expect(await left()).toStrictEqual({
      theirs: true,
      neighbour: true,
      otherKind: true,
    });
    expect(await core().select().from(stravaConnections)).toHaveLength(1);
  });

  it("leaves Strava disconnected after a Reopen: the runner reconnects", async () => {
    const userId = await signedInUser(1);
    await connected(userId);
    await closeForAge(userId);

    await unbanUser(userId, "op");

    expect(await core().select().from(stravaConnections)).toStrictEqual([]);
  });
});
