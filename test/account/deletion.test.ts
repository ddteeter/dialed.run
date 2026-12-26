import { eq, like } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { account, session } from "../../src/db/schema-auth";
import {
  accountDeletions,
  emailVerifications,
  outbox,
  stravaConnections,
  stravaRevocations,
  userProfiles,
} from "../../src/db/schema-core";
import { env, waitUntil } from "../../src/env";
import { DELETION_GRACE_S } from "../../src/lib/contracts";
import { proseDayLabel } from "../../src/lib/dates";
import { newUlid } from "../../src/lib/ids";
import type { PasswordCheck } from "../../src/modules/account/verification";
import { issueEmailLink } from "../../src/modules/account/verification/email-links";
import {
  deletionEffectsFromEnv,
  keepAccount,
  leavingView,
  pendingDeletionOf,
  requestAccountDeletion,
  type DeletionEffects,
} from "../../src/modules/account/data/deletion";
import { FRESH_SIGN_IN_S } from "../../src/modules/account/data/proof";
import { purgePublicPagesFor } from "../../src/modules/ops/public-web";
import { captureException } from "../../src/modules/ops/sentry";
import { settleOwedEmail } from "../../src/modules/ops/owed-email";
import { purgeSpy } from "../purge-spy";
import { beforeNextWriteBatch } from "../before-write-batch";
import { keyRowsOf } from "../feed/helpers";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { core, fakeMail, owedTo, seedUser } from "../email/helpers";
import { countedKeys } from "../rate-limit-rows";

/**
 * Deleting an account (task 126, ACC-9) on real D1: the proof it asks
 * for, the claim, every session gone, the email owed and sent after the
 * answer, Strava disconnected — and Keep, while it still can.
 */

const db = core();
const NOW = 1_800_000_000;

/**
Better Auth's `credential` account row, which is what "has a password" reads.
*/
async function withPassword(userId: string): Promise<void> {
  const now = new Date();
  await db.insert(account).values({
    id: newUlid(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: "hash",
    createdAt: now,
    updatedAt: now,
  });
}

/**
A live session row for this runner, as a sign-in would leave.
*/
async function sessionFor(userId: string): Promise<string> {
  const id = newUlid();
  const now = new Date();
  await db.insert(session).values({
    id,
    userId,
    token: `token-${id}`,
    expiresAt: new Date(now.getTime() + 86_400_000),
    createdAt: now,
    updatedAt: now,
  });
  return id;
}

/**
The runner's home place in Honolulu, as the onboarding lookup leaves it:
far enough behind UTC that 08:00 UTC is still the day before.
*/
async function homeInHonolulu(userId: string): Promise<void> {
  await db
    .insert(userProfiles)
    .values({ userId, timeZone: "Pacific/Honolulu" });
}

async function sessionsOf(userId: string): Promise<string[]> {
  const rows = await db
    .select({ id: session.id })
    .from(session)
    .where(eq(session.userId, userId));
  return rows.map((row) => row.id);
}

async function linksOf(userId: string): Promise<string[]> {
  const rows = await db
    .select({ purpose: emailVerifications.purpose })
    .from(emailVerifications)
    .where(eq(emailVerifications.userId, userId));
  return rows.map((row) => row.purpose);
}

async function claimOf(userId: string) {
  const rows = await db
    .select()
    .from(accountDeletions)
    .where(eq(accountDeletions.userId, userId));
  return rows.map((row) => ({
    ...row,
    purgeStartedAt: row.purgeStartedAt ?? undefined,
    closedUnder18At: row.closedUnder18At ?? undefined,
  }));
}

async function owedFor(userId: string) {
  return db
    .select({ kind: outbox.kind, key: outbox.dedupeKey })
    .from(outbox)
    .where(
      eq(
        outbox.dedupeKey,
        `deletion_scheduled:${userId}:${String(NOW + DELETION_GRACE_S)}`,
      ),
    );
}

function checks(result: PasswordCheck) {
  return vi.fn<(password: string) => Promise<PasswordCheck>>(() =>
    Promise.resolve(result),
  );
}

/**
The platform's side, faked: the email held until `settled()`.
*/
function effectsFor(mail: ReturnType<typeof fakeMail>) {
  const later = owedTo(mail);
  const keepAlive = vi.fn(later.owed.keepAlive);
  const report = vi.fn(later.owed.report);
  const disconnectStrava = vi.fn<(userId: string) => Promise<void>>(() =>
    Promise.resolve(),
  );
  const purge = purgeSpy();
  const effects: DeletionEffects = {
    ...later.owed,
    keepAlive,
    report,
    disconnectStrava,
    purgeFor: () => purge.purge,
  };
  return {
    purged: purge.calls,
    effects,
    keepAlive,
    report,
    disconnectStrava,
    settled: later.settled,
  };
}

describe("requestAccountDeletion", () => {
  it("schedules a password account's deletion: the claim, every session gone, the email owed then sent, Strava disconnected", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const { userId, email } = await seedUser();
    await withPassword(userId);
    await sessionFor(userId);
    await sessionFor(userId);
    const bystander = await seedUser();
    const theirs = await sessionFor(bystander.userId);
    const checkPassword = checks({ status: "own" });

    const purgeAfter = NOW + DELETION_GRACE_S;
    expect(
      await requestAccountDeletion(
        db,
        {
          userId,
          currentPassword: "hunter22",
          checkPassword,
          signedInAt: NOW - 86_400,
          idempotencyKey: newUlid(),
        },
        fx.effects,
        NOW,
      ),
    ).toStrictEqual({ status: "scheduled", purgeAfter });
    expect(DELETION_GRACE_S).toBe(604_800);

    expect(checkPassword).toHaveBeenCalledTimes(1);
    expect(checkPassword).toHaveBeenCalledWith("hunter22");
    expect(await claimOf(userId)).toStrictEqual([
      {
        userId,
        requestedAt: NOW,
        purgeAfter,
        purgeStartedAt: undefined,
        // A runner's own request (design 289): Reopen never cancels it.
        cause: "asked",
        closedUnder18At: undefined,
      },
    ]);
    expect(await sessionsOf(userId)).toStrictEqual([]);
    expect(await sessionsOf(bystander.userId)).toStrictEqual([theirs]);
    // Design 163: everything public of theirs leaves the edge, by one tag.
    expect(fx.purged).toStrictEqual([[`runner:${userId}`]]);
    expect(await owedFor(userId)).toStrictEqual([
      {
        kind: "email",
        key: `deletion_scheduled:${userId}:${String(purgeAfter)}`,
      },
    ]);
    expect(fx.disconnectStrava).toHaveBeenCalledTimes(1);
    expect(fx.disconnectStrava).toHaveBeenCalledWith(userId);
    expect(fx.report).not.toHaveBeenCalled();

    // Owed, kept alive, and not sent until the Worker's background work runs.
    expect(fx.keepAlive).toHaveBeenCalledTimes(1);
    expect(mail.sent).toHaveLength(0);
    await fx.settled();
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]).toMatchObject({
      to: email,
      subject: `Your dialed.run account will be deleted on ${proseDayLabel(purgeAfter)}`,
    });
    expect(mail.sent[0]?.text).toContain(
      "Didn't ask? Log in and keep it, then change your password.",
    );
    expect(await owedFor(userId)).toStrictEqual([]);
  });

  it("withdraws the runner's open change-email link with their sessions, and no other link", async () => {
    const { userId, email } = await seedUser();
    const bystander = await seedUser();
    await withPassword(userId);
    await sessionFor(userId);
    const change = { purpose: "change", email: "moved@example.com" } as const;
    await issueEmailLink(db, { userId, ...change });
    await issueEmailLink(db, { userId, purpose: "verify", email });
    await issueEmailLink(db, { userId: bystander.userId, ...change });

    await requestAccountDeletion(
      db,
      {
        userId,
        currentPassword: "hunter22",
        checkPassword: checks({ status: "own" }),
        signedInAt: NOW - 86_400,
        idempotencyKey: newUlid(),
      },
      effectsFor(fakeMail()).effects,
      NOW,
    );

    expect(await linksOf(userId)).toStrictEqual(["verify"]);
    expect(await linksOf(bystander.userId)).toStrictEqual(["change"]);
  });

  it("refuses a wrong password, and writes nothing", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const { userId } = await seedUser();
    await withPassword(userId);
    await issueEmailLink(db, {
      userId,
      purpose: "change",
      email: "moved@example.com",
    });
    const kept = await sessionFor(userId);
    const checkPassword = checks({ status: "wrong" });

    expect(
      await requestAccountDeletion(
        db,
        {
          userId,
          currentPassword: "not-it",
          checkPassword,
          signedInAt: NOW,
          idempotencyKey: newUlid(),
        },
        fx.effects,
        NOW,
      ),
    ).toStrictEqual({ status: "wrong-password" });
    expect(checkPassword).toHaveBeenCalledWith("not-it");
    expect(await linksOf(userId)).toStrictEqual(["change"]);
    expect(await claimOf(userId)).toStrictEqual([]);
    expect(await sessionsOf(userId)).toStrictEqual([kept]);
    expect(await owedFor(userId)).toStrictEqual([]);
    expect(fx.keepAlive).not.toHaveBeenCalled();
    expect(fx.disconnectStrava).not.toHaveBeenCalled();
    await fx.settled();
    expect(mail.sent).toHaveLength(0);
  });

  it("refuses while the tries are used up, saying until when", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await seedUser();
    await withPassword(userId);

    expect(
      await requestAccountDeletion(
        db,
        {
          userId,
          currentPassword: "hunter22",
          checkPassword: checks({ status: "limited", until: NOW + 900 }),
          signedInAt: NOW,
          idempotencyKey: newUlid(),
        },
        fx.effects,
        NOW,
      ),
    ).toStrictEqual({ status: "password-limited", until: NOW + 900 });
    expect(await claimOf(userId)).toStrictEqual([]);
    expect(fx.disconnectStrava).not.toHaveBeenCalled();
  });

  it("checks an empty password when a password account sent none", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await seedUser();
    await withPassword(userId);
    const checkPassword = checks({ status: "wrong" });

    expect(
      await requestAccountDeletion(
        db,
        {
          userId,
          currentPassword: undefined,
          checkPassword,
          signedInAt: NOW,
          idempotencyKey: newUlid(),
        },
        fx.effects,
        NOW,
      ),
    ).toStrictEqual({ status: "wrong-password" });
    expect(checkPassword).toHaveBeenCalledTimes(1);
    expect(checkPassword).toHaveBeenCalledWith("");
  });

  // Create token refuses an account with no password for now (owner,
  // 2026-12-11); Delete account's Google path stays exactly as it was, and
  // this test and the next pin it.
  it("takes a Google-only account's sign-in within ten minutes instead of a password", async () => {
    expect(FRESH_SIGN_IN_S).toBe(600);
    for (const signedInAt of [NOW, NOW - FRESH_SIGN_IN_S]) {
      const fx = effectsFor(fakeMail());
      const { userId } = await seedUser();
      const checkPassword = checks({ status: "wrong" });

      expect(
        await requestAccountDeletion(
          db,
          {
            userId,
            currentPassword: undefined,
            checkPassword,
            signedInAt,
            idempotencyKey: newUlid(),
          },
          fx.effects,
          NOW,
        ),
      ).toStrictEqual({
        status: "scheduled",
        purgeAfter: NOW + DELETION_GRACE_S,
      });
      expect(checkPassword).not.toHaveBeenCalled();
      expect(await claimOf(userId)).toHaveLength(1);
      await fx.settled();
    }
  });

  it("tells an account with no password to log out everywhere, not to change it", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const { userId } = await seedUser();

    await requestAccountDeletion(
      db,
      {
        userId,
        currentPassword: undefined,
        checkPassword: checks({ status: "wrong" }),
        signedInAt: NOW,
        idempotencyKey: newUlid(),
      },
      fx.effects,
      NOW,
    );
    await fx.settled();

    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0]?.text).toContain(
      "Didn't ask for this? Log in and keep it, then log out everywhere.",
    );
    expect(mail.sent[0]?.text).not.toContain("change your password");
  });

  it("asks a Google-only account to sign in again when its sign-in is older, and writes nothing", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const { userId } = await seedUser();
    const kept = await sessionFor(userId);
    const checkPassword = checks({ status: "own" });

    expect(
      await requestAccountDeletion(
        db,
        {
          userId,
          currentPassword: "hunter22",
          checkPassword,
          signedInAt: NOW - FRESH_SIGN_IN_S - 1,
          idempotencyKey: newUlid(),
        },
        fx.effects,
        NOW,
      ),
    ).toStrictEqual({ status: "reauth" });
    expect(checkPassword).not.toHaveBeenCalled();
    expect(await claimOf(userId)).toStrictEqual([]);
    expect(await sessionsOf(userId)).toStrictEqual([kept]);
    expect(await owedFor(userId)).toStrictEqual([]);
    expect(fx.disconnectStrava).not.toHaveBeenCalled();
    await fx.settled();
    expect(mail.sent).toHaveLength(0);
  });

  it("keeps the first request's date on a second request, and says that date again", async () => {
    const mail = fakeMail();
    const { userId } = await seedUser();
    await withPassword(userId);
    const purgeAfter = NOW + DELETION_GRACE_S;
    const request = {
      userId,
      currentPassword: "hunter22",
      checkPassword: checks({ status: "own" }),
      signedInAt: NOW,
    };

    const first = effectsFor(mail);
    await requestAccountDeletion(
      db,
      { ...request, idempotencyKey: newUlid() },
      first.effects,
      NOW,
    );
    await first.settled();
    const second = effectsFor(mail);
    expect(
      await requestAccountDeletion(
        db,
        { ...request, idempotencyKey: newUlid() },
        second.effects,
        NOW + 86_400,
      ),
    ).toStrictEqual({ status: "scheduled", purgeAfter });
    await second.settled();

    expect(await claimOf(userId)).toStrictEqual([
      {
        userId,
        requestedAt: NOW,
        purgeAfter,
        purgeStartedAt: undefined,
        // A runner's own request (design 289): Reopen never cancels it.
        cause: "asked",
        closedUnder18At: undefined,
      },
    ]);
    const subject = `Your dialed.run account will be deleted on ${proseDayLabel(purgeAfter)}`;
    expect(mail.sent.map((message) => message.subject)).toStrictEqual([
      subject,
      subject,
    ]);
  });

  it("owes three delete-scheduled emails a day at most, scheduling every request, and owes one again the next day", async () => {
    const mail = fakeMail();
    const { userId } = await seedUser();
    await withPassword(userId);
    const request = {
      userId,
      currentPassword: "hunter22",
      checkPassword: checks({ status: "own" }),
      signedInAt: NOW + 2 * 86_400,
    };
    const owedNow = () =>
      db
        .select({ key: outbox.dedupeKey })
        .from(outbox)
        .where(like(outbox.dedupeKey, `deletion_scheduled:${userId}:%`));
    const ask = async (at: number) => {
      const fx = effectsFor(mail);
      // Each ask is its own press, after the last was kept.
      const press = { ...request, idempotencyKey: newUlid() };
      const result = await requestAccountDeletion(db, press, fx.effects, at);
      const owed = await owedNow();
      await fx.settled();
      expect(await keepAsShown(userId)).toBe("kept");
      return { result, owed, keptAlive: fx.keepAlive.mock.calls.length };
    };

    for (const pass of [0, 1, 2]) {
      const at = NOW + pass;
      expect(await ask(at)).toStrictEqual({
        result: { status: "scheduled", purgeAfter: at + DELETION_GRACE_S },
        owed: [
          {
            key: `deletion_scheduled:${userId}:${String(at + DELETION_GRACE_S)}`,
          },
        ],
        keptAlive: 1,
      });
    }
    expect(await ask(NOW + 3)).toStrictEqual({
      result: { status: "scheduled", purgeAfter: NOW + 3 + DELETION_GRACE_S },
      owed: [],
      keptAlive: 0,
    });
    expect(mail.sent).toHaveLength(3);

    const nextDay = NOW + 86_400;
    expect(await ask(nextDay)).toMatchObject({ keptAlive: 1 });
    expect(mail.sent).toHaveLength(4);
  });

  it("counts the email in the batch that schedules it", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const { userId } = await seedUser();
    await withPassword(userId);
    await requestAccountDeletion(
      db,
      {
        userId,
        currentPassword: "hunter22",
        checkPassword: checks({ status: "own" }),
        signedInAt: NOW,
        idempotencyKey: newUlid(),
      },
      fx.effects,
      NOW,
    );
    await fx.settled();
    expect(await countedKeys(db)).toContain(`deletion-notice:${userId}`);
  });

  it("names the email's day on the runner's home zone (R-96 (3))", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const { userId } = await seedUser();
    await withPassword(userId);
    await homeInHonolulu(userId);

    await requestAccountDeletion(
      db,
      {
        userId,
        currentPassword: "hunter22",
        checkPassword: checks({ status: "own" }),
        signedInAt: NOW,
        idempotencyKey: newUlid(),
      },
      fx.effects,
      NOW,
    );

    // 08:00 UTC on the 22nd is still the 21st in Honolulu.
    const [owed] = await db
      .select({ payload: outbox.payload })
      .from(outbox)
      .where(
        eq(
          outbox.dedupeKey,
          `deletion_scheduled:${userId}:${String(NOW + DELETION_GRACE_S)}`,
        ),
      );
    expect(owed?.payload).toContain('"day":"Thu, Jan 21"');
    await fx.settled();
    expect(mail.sent.map((message) => message.subject)).toStrictEqual([
      "Your dialed.run account will be deleted on Thu, Jan 21",
    ]);
  });

  it("still schedules the deletion when Strava fails to disconnect, and reports it", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const failure = new Error("strava down");
    fx.disconnectStrava.mockRejectedValueOnce(failure);
    const { userId } = await seedUser();
    await withPassword(userId);

    expect(
      await requestAccountDeletion(
        db,
        {
          userId,
          currentPassword: "hunter22",
          checkPassword: checks({ status: "own" }),
          signedInAt: NOW,
          idempotencyKey: newUlid(),
        },
        fx.effects,
        NOW,
      ),
    ).toStrictEqual({
      status: "scheduled",
      purgeAfter: NOW + DELETION_GRACE_S,
    });
    expect(fx.report).toHaveBeenCalledTimes(1);
    expect(fx.report).toHaveBeenCalledWith(failure, {
      surface: "account-deletion-strava",
      userId,
    });
    expect(await claimOf(userId)).toHaveLength(1);
    await fx.settled();
    expect(mail.sent).toHaveLength(1);
  });
});

describe("keepAccount", () => {
  it("keeps an account whose purge has not started, and the claim goes", async () => {
    const { userId } = await seedUser();
    await db
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW, purgeAfter: NOW + DELETION_GRACE_S });

    expect(await keepAccount(db, userId, NOW + DELETION_GRACE_S)).toBe("kept");
    expect(await claimOf(userId)).toStrictEqual([]);
    expect(await pendingDeletionOf(db, userId)).toBeUndefined();
  });

  it("is too late once the purge has claimed the row, which stays", async () => {
    const { userId } = await seedUser();
    const claim = {
      userId,
      requestedAt: NOW,
      purgeAfter: NOW + DELETION_GRACE_S,
      purgeStartedAt: NOW + DELETION_GRACE_S + 60,
    };
    await db.insert(accountDeletions).values(claim);

    expect(await keepAccount(db, userId, NOW + DELETION_GRACE_S)).toBe(
      "too-late",
    );
    expect(await claimOf(userId)).toStrictEqual([
      { ...claim, cause: "asked", closedUnder18At: undefined },
    ]);
  });

  // #1378: a Keep the runner sent before the Desk closed them for age,
  // landing after the closure's batch.
  it("leaves an age closure's deletion, and is too late", async () => {
    const { userId } = await seedUser();
    const closure = {
      userId,
      requestedAt: NOW,
      purgeAfter: NOW + DELETION_GRACE_S,
      cause: "under_18" as const,
      closedUnder18At: NOW,
    };
    await db.insert(accountDeletions).values(closure);

    expect(await keepAccount(db, userId, NOW + DELETION_GRACE_S)).toBe(
      "too-late",
    );
    expect(await claimOf(userId)).toStrictEqual([
      { ...closure, purgeStartedAt: undefined },
    ]);
  });

  it("leaves the runner's own deletion once the Desk closed them for age", async () => {
    const { userId } = await seedUser();
    const asked = {
      userId,
      requestedAt: NOW,
      purgeAfter: NOW + DELETION_GRACE_S,
      closedUnder18At: NOW + 60,
    };
    await db.insert(accountDeletions).values(asked);

    expect(await keepAccount(db, userId, NOW + DELETION_GRACE_S)).toBe(
      "too-late",
    );
    expect(await claimOf(userId)).toStrictEqual([
      { ...asked, cause: "asked", purgeStartedAt: undefined },
    ]);
  });

  it("calls an account with no deletion pending kept already", async () => {
    const { userId } = await seedUser();
    expect(await keepAccount(db, userId, NOW + DELETION_GRACE_S)).toBe("kept");
    expect(await claimOf(userId)).toStrictEqual([]);
  });

  it("refuses a late Keep after the runner asked again, and leaves the new request (#1408)", async () => {
    const { userId } = await seedUser();
    const shown = NOW + DELETION_GRACE_S;
    await db
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW, purgeAfter: shown });
    expect(await keepAccount(db, userId, shown)).toBe("kept");
    // Asked again a minute on: a new week.
    await db.insert(accountDeletions).values({
      userId,
      requestedAt: NOW + 60,
      purgeAfter: shown + 60,
    });

    await expect(keepAccount(db, userId, shown)).rejects.toThrow(
      "This changed since the page loaded.",
    );
    expect(await pendingDeletionOf(db, userId)).toStrictEqual({
      purgeAfter: shown + 60,
    });
  });

  it("touches only its own runner's claim", async () => {
    const { userId } = await seedUser();
    const other = await seedUser();
    await db.insert(accountDeletions).values([
      { userId, requestedAt: NOW, purgeAfter: NOW + DELETION_GRACE_S },
      {
        userId: other.userId,
        requestedAt: NOW,
        purgeAfter: NOW + DELETION_GRACE_S,
      },
    ]);
    expect(await keepAccount(db, userId, NOW + DELETION_GRACE_S)).toBe("kept");
    expect(await pendingDeletionOf(db, other.userId)).toStrictEqual({
      purgeAfter: NOW + DELETION_GRACE_S,
    });
  });
});

describe("pendingDeletionOf", () => {
  it("reads the runner's own date, and nothing for a runner with none", async () => {
    const { userId } = await seedUser();
    const other = await seedUser();
    await db
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW, purgeAfter: NOW + 1234 });

    expect(await pendingDeletionOf(db, userId)).toStrictEqual({
      purgeAfter: NOW + 1234,
    });
    expect(await pendingDeletionOf(db, other.userId)).toBeUndefined();
  });
});

describe("leavingView", () => {
  it("asks a signed-in runner inside the week whether to keep the account", async () => {
    const { userId } = await seedUser();
    const purgeAfter = NOW + DELETION_GRACE_S;
    await db
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW, purgeAfter });

    // No profile zone yet: the day is UTC's, unmarked.
    // It carries the request's day as stored, for Keep to hold to (#1408).
    expect(await leavingView(db, userId, {})).toStrictEqual({
      state: "ask",
      day: "Fri, Jan 22",
      purgeAfter,
    });
    // The pending date wins over whatever the link carried.
    expect(
      await leavingView(db, userId, { on: NOW, zone: "Pacific/Honolulu" }),
    ).toStrictEqual({ state: "ask", day: "Fri, Jan 22", purgeAfter });
  });

  it("names a signed-in runner's day on their profile's zone, not the link's (R-96 (3))", async () => {
    const { userId } = await seedUser();
    await homeInHonolulu(userId);
    await db
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW, purgeAfter: NOW + DELETION_GRACE_S });

    // 08:00 UTC on the 22nd is still the 21st in Honolulu.
    expect(
      await leavingView(db, userId, { zone: "Europe/Berlin" }),
    ).toStrictEqual({
      state: "ask",
      day: "Thu, Jan 21",
      purgeAfter: NOW + DELETION_GRACE_S,
    });
  });

  it("shows nothing to a signed-in runner with no deletion pending", async () => {
    const { userId } = await seedUser();
    expect(await leavingView(db, userId, { on: NOW })).toStrictEqual({
      state: "none",
    });
  });

  it("tells a signed-out runner the date their request answered", async () => {
    expect(await leavingView(db, undefined, { on: NOW })).toStrictEqual({
      state: "scheduled",
      day: "Fri, Jan 15",
    });
  });

  it("tells it on the zone the redirect carried, and on UTC for one Intl refuses (R-96 (3))", async () => {
    expect(
      await leavingView(db, undefined, { on: NOW, zone: "Pacific/Honolulu" }),
    ).toStrictEqual({ state: "scheduled", day: "Thu, Jan 14" });
    expect(
      await leavingView(db, undefined, { on: NOW, zone: "Not/AZone" }),
    ).toStrictEqual({ state: "scheduled", day: "Fri, Jan 15" });
  });

  it("shows nothing to a signed-out visitor with no date", async () => {
    expect(
      await leavingView(db, undefined, { zone: "Pacific/Honolulu" }),
    ).toStrictEqual({ state: "none" });
  });
});

describe("deletionEffectsFromEnv", () => {
  it("wires the platform: waitUntil, Sentry, the outbox fast path, the counted edge purge", () => {
    const effects = deletionEffectsFromEnv();
    expect(effects.keepAlive).toBe(waitUntil);
    expect(effects.report).toBe(captureException);
    expect(effects.settle).toBe(settleOwedEmail);
    expect(effects.purgeFor).toBe(purgePublicPagesFor);
  });

  it("disconnects Strava through runs' own primitive: the connection gone, the revocation owed", async () => {
    const { userId } = await seedUser();
    const refreshToken = `refresh-${newUlid()}`;
    await db.insert(stravaConnections).values({
      userId,
      athleteId: `athlete-${userId}`,
      refreshToken,
    });

    await deletionEffectsFromEnv().disconnectStrava(userId);

    expect(
      await db
        .select()
        .from(stravaConnections)
        .where(eq(stravaConnections.userId, userId)),
    ).toStrictEqual([]);
    expect(
      await db
        .select({ refreshToken: stravaRevocations.refreshToken })
        .from(stravaRevocations)
        .where(eq(stravaRevocations.refreshToken, refreshToken)),
    ).toStrictEqual([{ refreshToken }]);
  });
});

/**
Keep pressed on the page as it reads now: held to the deletion pending.
*/
/**
A runner with a password, and a deletion press of theirs with its key.
*/
async function asked(userId: string) {
  await withPassword(userId);
  return {
    userId,
    currentPassword: "hunter22",
    checkPassword: checks({ status: "own" }),
    signedInAt: NOW,
    idempotencyKey: newUlid(),
  };
}

describe("a deletion press, keyed (#1409, design 325)", () => {
  // `beforeNextWriteBatch` spies on the binding; each test starts clean.
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps its key in a row of its own, of kind deletion, naming the day it ends", async () => {
    const { userId } = await seedUser();
    const press = await asked(userId);
    const fx = effectsFor(fakeMail());

    await requestAccountDeletion(db, press, fx.effects, NOW);
    await fx.settled();

    expect(await keyRowsOf(userId)).toStrictEqual([
      {
        kind: "deletion",
        key: press.idempotencyKey,
        targetId: String(NOW + DELETION_GRACE_S),
      },
    ]);
  });

  it("answers a repeat with the day its key kept, and owes no second email", async () => {
    const mail = fakeMail();
    const { userId } = await seedUser();
    const press = await asked(userId);
    const first = effectsFor(mail);
    await requestAccountDeletion(db, press, first.effects, NOW);
    await first.settled();
    const again = effectsFor(mail);
    const batch = vi.spyOn(env.DIALED_CORE, "batch");

    expect(
      await requestAccountDeletion(db, press, again.effects, NOW + 60),
    ).toStrictEqual({
      status: "scheduled",
      purgeAfter: NOW + DELETION_GRACE_S,
    });

    await again.settled();
    // Its key's row answers it before the request's batch is sent at all.
    expect(batch).not.toHaveBeenCalled();
    expect(again.keepAlive).not.toHaveBeenCalled();
    expect(mail.sent).toHaveLength(1);
  });

  it("refuses a late copy after Keep, and schedules nothing", async () => {
    const { userId } = await seedUser();
    const press = await asked(userId);
    const fx = effectsFor(fakeMail());
    await requestAccountDeletion(db, press, fx.effects, NOW);
    await fx.settled();
    expect(await keepAsShown(userId)).toBe("kept");

    const late = effectsFor(fakeMail());

    await expect(
      requestAccountDeletion(db, press, late.effects, NOW),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await claimOf(userId)).toStrictEqual([]);
  });

  it("refuses a late copy after Keep and a new request, leaving the new one's day", async () => {
    const { userId } = await seedUser();
    const press = await asked(userId);
    const fx = effectsFor(fakeMail());
    await requestAccountDeletion(db, press, fx.effects, NOW);
    await fx.settled();
    expect(await keepAsShown(userId)).toBe("kept");
    const later = { ...press, idempotencyKey: newUlid() };
    const next = effectsFor(fakeMail());
    await requestAccountDeletion(db, later, next.effects, NOW + 86_400);
    await next.settled();

    const late = effectsFor(fakeMail());

    await expect(
      requestAccountDeletion(db, press, late.effects, NOW + 86_400),
    ).rejects.toStrictEqual(changedSinceLoaded());

    const claims = await claimOf(userId);
    expect(claims.map((claim) => claim.purgeAfter)).toStrictEqual([
      NOW + 86_400 + DELETION_GRACE_S,
    ]);
  });

  it("checks the password again before it answers a repeat", async () => {
    const { userId } = await seedUser();
    const press = await asked(userId);
    const fx = effectsFor(fakeMail());
    await requestAccountDeletion(db, press, fx.effects, NOW);
    await fx.settled();

    const wrong = { ...press, checkPassword: checks({ status: "wrong" }) };
    const again = effectsFor(fakeMail());

    expect(
      await requestAccountDeletion(db, wrong, again.effects, NOW),
    ).toStrictEqual({ status: "wrong-password" });
  });

  it("answers the day a copy of the same press asked for while it was on its way", async () => {
    const { userId } = await seedUser();
    const press = await asked(userId);
    const twin = effectsFor(fakeMail());
    const window = beforeNextWriteBatch(async () => {
      await requestAccountDeletion(db, press, twin.effects, NOW);
    });
    const fx = effectsFor(fakeMail());

    expect(
      await requestAccountDeletion(db, press, fx.effects, NOW + 60),
    ).toStrictEqual({
      status: "scheduled",
      purgeAfter: NOW + DELETION_GRACE_S,
    });

    expect(window.fired()).toBe(true);
    await twin.settled();
    expect(fx.keepAlive).not.toHaveBeenCalled();
    expect(await claimOf(userId)).toHaveLength(1);
  });

  it("ends the sessions and the change-email link together, or neither", async () => {
    const { userId } = await seedUser();
    const press = await asked(userId);
    const kept = await sessionFor(userId);
    await issueEmailLink(db, {
      userId,
      purpose: "change",
      email: "moved@example.com",
    });
    const fx = effectsFor(fakeMail());
    const batch = env.DIALED_CORE.batch.bind(env.DIALED_CORE);
    const left: string[][] = [];
    const batches = vi.spyOn(env.DIALED_CORE, "batch");

    batches.mockRejectedValueOnce(new Error("D1 is away"));
    await expect(
      requestAccountDeletion(db, press, fx.effects, NOW),
    ).rejects.toThrow("D1 is away");
    expect(await sessionsOf(userId)).toStrictEqual([kept]);
    expect(await linksOf(userId)).toStrictEqual(["change"]);

    batches.mockImplementationOnce(async (statements) => {
      const results = await batch<never>(statements);
      left.push(await sessionsOf(userId), await linksOf(userId));
      return results;
    });
    await requestAccountDeletion(db, press, fx.effects, NOW);
    // As the batch lands, before anything after it runs.
    expect(left).toStrictEqual([[], []]);
  });
});

async function keepAsShown(userId: string) {
  const pending = await pendingDeletionOf(db, userId);
  return keepAccount(db, userId, pending?.purgeAfter ?? 0);
}
