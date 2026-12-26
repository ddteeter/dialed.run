import { and, eq, like } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { account } from "../../src/db/schema-auth";
import {
  apiTokens,
  idempotencyKeys,
  outbox,
  rateLimits,
  userProfiles,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { API_TOKENS_HELD_MAX } from "../../src/lib/contracts/api-tokens";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import type { PasswordCheck } from "../../src/modules/account/verification";
import {
  apiTokensOf,
  createApiToken,
  revokeApiToken,
  stillWorkingTokensOnPrimary,
} from "../../src/modules/auth/api-tokens";
import { stillWorkingTokens } from "../../src/modules/auth/api-tokens/recovery";
import {
  createApiToken as createThroughFile,
  type ApiTokenEffects,
} from "../../src/modules/auth/api-tokens/create";
import {
  apiTokenHash,
  isSignedApiToken,
} from "../../src/modules/auth/api-tokens/token";
import { beforeNextWriteBatch } from "../before-write-batch";
import { core, fakeMail, owedTo, seedUser } from "../email/helpers";
import { keyRowsOf } from "../feed/helpers";
import { inDeviceZone } from "../../src/modules/notifications";
import { expiryWords } from "../../src/modules/auth/api-tokens/components/token-words";

/**
 * Making, listing and revoking read tokens (design 346 §Tokens) on real
 * D1: the proof, the one guarded batch (key, cap, day's count, email),
 * the value shown once and never stored, and Revoke.
 */

const db = core();
// 2027-01-15T08:00Z: still Jan 14 in Honolulu.
const NOW = 1_800_000_000;
const SECRET = "a-test-secret-for-read-tokens";

afterEach(() => {
  vi.restoreAllMocks();
});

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
A runner who signs in with a password: the only kind that makes a token.
*/
async function passwordUser() {
  const seeded = await seedUser();
  await withPassword(seeded.userId);
  return seeded;
}

async function homeInHonolulu(userId: string): Promise<void> {
  await db
    .insert(userProfiles)
    .values({ userId, timeZone: "Pacific/Honolulu" });
}

function checks(result: PasswordCheck) {
  return vi.fn<(password: string) => Promise<PasswordCheck>>(() =>
    Promise.resolve(result),
  );
}

function effectsFor(mail: ReturnType<typeof fakeMail>) {
  const later = owedTo(mail);
  const keepAlive = vi.fn(later.owed.keepAlive);
  const effects: ApiTokenEffects = {
    ...later.owed,
    keepAlive,
    secret: SECRET,
  };
  return { effects, keepAlive, settled: later.settled };
}

/**
A password account's press, with its password, signed in a minute ago.
*/
function press(
  userId: string,
  overrides: Partial<Parameters<typeof createApiToken>[1]> = {},
): Parameters<typeof createApiToken>[1] {
  return {
    userId,
    name: "Build script",
    scope: "everything",
    expiresOn: undefined,
    currentPassword: "pw-1",
    checkPassword: checks({ status: "own" }),
    signedInAt: NOW - 60,
    idempotencyKey: newUlid(),
    link: undefined,
    ...overrides,
  };
}

async function rowsOf(userId: string) {
  return db.select().from(apiTokens).where(eq(apiTokens.userId, userId));
}

async function owedFor(tokenId: string) {
  return db
    .select({ kind: outbox.kind, payload: outbox.payload })
    .from(outbox)
    .where(eq(outbox.dedupeKey, `api_token_created:${tokenId}`));
}

/**
The token emails owed to this runner, by the recipient their payload names.
*/
async function owedTokenEmails(userId: string) {
  return db
    .select({ key: outbox.dedupeKey })
    .from(outbox)
    .where(
      and(
        like(outbox.dedupeKey, "api_token_created:%"),
        like(outbox.payload, `%${userId}%`),
      ),
    );
}

/**
The email's text with its lines joined, as a reader reads it.
*/
function said(mail: ReturnType<typeof fakeMail>): string {
  return (mail.sent[0]?.text ?? "").replaceAll(/\s+/gu, " ");
}

async function dayCountOf(userId: string) {
  const rows = await db
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(
      and(
        eq(rateLimits.kind, "api-token-runner"),
        eq(rateLimits.subject, userId),
      ),
    );
  return rows[0]?.count;
}

/**
Unrevoked tokens straight into the table, as `n` earlier creates left them.
*/
async function holding(userId: string, n: number, revokedAt?: number) {
  for (let index = 0; index < n; index += 1) {
    await db.insert(apiTokens).values({
      id: newUlid(),
      userId,
      name: `held ${String(index)}`,
      tokenHash: newUlid(),
      scope: "everything",
      createdAt: NOW - 1000 + index,
      revokedAt,
    });
  }
}

describe("createApiToken", () => {
  it("makes a token: the value once, its hash kept, the key, and the email owed then sent", async () => {
    const mail = fakeMail();
    const fx = effectsFor(mail);
    const { userId, email } = await passwordUser();
    const request = press(userId, { name: "Build script" });

    const made = await createApiToken(db, request, fx.effects, NOW);

    if (made.status !== "created") throw new Error(made.status);
    const { token, value } = made;
    expect(token.id).toMatch(/^[0-9A-Z]{26}$/u);
    expect(token).toStrictEqual({
      id: token.id,
      name: "Build script",
      scope: "everything",
      createdAt: NOW,
      lastUsedAt: undefined,
      expiresAt: undefined,
    });
    await expect(isSignedApiToken(value, SECRET)).resolves.toBe(true);
    expect(request.checkPassword).toHaveBeenCalledWith("pw-1");

    const [row] = await rowsOf(userId);
    expect(row).toMatchObject({
      id: token.id,
      userId,
      name: "Build script",
      scope: "everything",
      createdAt: NOW,
    });
    expect(row?.tokenHash).toBe(await apiTokenHash(value));
    for (const unset of [
      row?.lastUsedAt,
      row?.expiresAt,
      row?.revokedAt,
      row?.revokedReportedAt,
    ]) {
      expect(unset).toBeNull();
    }
    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "api_token", key: request.idempotencyKey, targetId: token.id },
    ]);
    expect(await dayCountOf(userId)).toBe(1);

    // Owed in the mint's batch, never holding the value.
    const owed = await owedFor(token.id);
    expect(owed).toHaveLength(1);
    expect(owed[0]?.kind).toBe("email");
    expect(JSON.stringify(owed)).not.toContain(value);
    expect(JSON.stringify(owed)).not.toContain(row?.tokenHash);

    expect(fx.keepAlive).toHaveBeenCalledTimes(1);
    expect(mail.sent).toHaveLength(0);
    await fx.settled();
    expect(mail.sent).toHaveLength(1);
    const [sent] = mail.sent;
    expect(sent).toMatchObject({
      to: email,
      subject: "A read token was created on your account",
    });
    // Round 70 #411.7, one fact a line; the runner's clock is UTC while
    // they have no place.
    expect(said(mail)).toContain(
      "A read token was created on your account. If that was you, there's nothing to do. Name: “Build script” Reads: Everything Created: Fri Jan 15, 08:00 UTC Expires: Never ",
    );
    expect(sent?.text).toContain(
      "Name: “Build script”\nReads: Everything\nCreated: Fri Jan 15, 08:00 UTC\nExpires: Never",
    );
    expect(said(mail)).toContain(
      `This wasn’t me — revoke it [https://dialed.test/account/tokens?revoke=${token.id}]`,
    );
    expect(said(mail)).toContain(
      "It asks before it revokes the token. Then change your password.",
    );
    expect(sent?.text).not.toContain(value);
  });

  it("takes the scope it is given, and an account's password as its proof", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    const checkPassword = checks({ status: "own" });

    const made = await createApiToken(
      db,
      press(userId, {
        scope: "shared_and_public",
        currentPassword: "hunter22",
        checkPassword,
        // Long ago: a password account is not asked how recent.
        signedInAt: NOW - 86_400,
      }),
      fx.effects,
      NOW,
    );

    expect(made).toMatchObject({
      status: "created",
      token: { scope: "shared_and_public" },
    });
    expect(checkPassword).toHaveBeenCalledWith("hunter22");
    await fx.settled();
  });

  it.each([
    [{ status: "wrong" }, { status: "wrong-password" }],
    [
      { status: "limited", until: NOW + 600 },
      { status: "password-limited", until: NOW + 600 },
    ],
  ] as const)(
    "refuses a password check of %o, and writes nothing",
    async (check, refusal) => {
      const fx = effectsFor(fakeMail());
      const { userId } = await passwordUser();

      const request = press(userId, {
        currentPassword: "not-it",
        checkPassword: checks(check),
      });
      expect(await createApiToken(db, request, fx.effects, NOW)).toStrictEqual(
        refusal,
      );
      expect(await rowsOf(userId)).toStrictEqual([]);
      expect(await keyRowsOf(userId)).toStrictEqual([]);
      expect(await dayCountOf(userId)).toBeUndefined();
      expect(fx.keepAlive).not.toHaveBeenCalled();
    },
  );

  it("refuses an account with no password, however fresh its sign-in, before the proof, and writes nothing", async () => {
    const fx = effectsFor(fakeMail());
    // Google's sign-up links no `credential` account.
    const { userId } = await seedUser();
    const request = press(userId, {
      currentPassword: undefined,
      signedInAt: NOW,
    });

    expect(await createApiToken(db, request, fx.effects, NOW)).toStrictEqual({
      status: "needs-password",
    });
    expect(request.checkPassword).not.toHaveBeenCalled();
    expect(await rowsOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
    expect(await dayCountOf(userId)).toBeUndefined();
    expect(fx.keepAlive).not.toHaveBeenCalled();
  });

  it("counts only a password credential: another runner's, or a Google link, is not one", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await seedUser();
    const other = await passwordUser();
    const now = new Date();
    await db.insert(account).values({
      id: newUlid(),
      accountId: "google-sub",
      providerId: "google",
      userId,
      createdAt: now,
      updatedAt: now,
    });

    expect(
      await createApiToken(db, press(userId), fx.effects, NOW),
    ).toStrictEqual({ status: "needs-password" });
    expect(await rowsOf(other.userId)).toStrictEqual([]);
  });

  it("refuses with no secret, or an empty one, before anything is asked or written", async () => {
    for (const secret of [undefined, ""]) {
      const fx = effectsFor(fakeMail());
      const { userId } = await passwordUser();
      const request = press(userId);

      const unset = { ...fx.effects, secret };
      await expect(
        createApiToken(db, request, unset, NOW),
        JSON.stringify(secret),
      ).rejects.toThrow("API_TOKEN_SECRET is not set");
      expect(request.checkPassword).not.toHaveBeenCalled();
      expect(await rowsOf(userId)).toStrictEqual([]);
    }
  });

  it("answers a repeat of the press with its token, without the value, and writes nothing", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    const request = press(userId);
    const first = await createApiToken(db, request, fx.effects, NOW);
    if (first.status !== "created") throw new Error(first.status);

    const again = await createApiToken(db, request, fx.effects, NOW + 5);

    expect(again).toStrictEqual({ status: "replayed", token: first.token });
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(await dayCountOf(userId)).toBe(1);
    expect(fx.keepAlive).toHaveBeenCalledTimes(1);
    await fx.settled();
  });

  it("says when a replayed token was revoked since, and nothing more", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    const request = press(userId);
    const first = await createApiToken(db, request, fx.effects, NOW);
    if (first.status !== "created") throw new Error(first.status);
    await revokeApiToken(db, userId, first.token.id, NOW + 30);

    const again = await createApiToken(db, request, fx.effects, NOW + 60);

    expect(again).toStrictEqual({
      status: "replayed",
      token: first.token,
      revokedAt: NOW + 30,
    });
    await fx.settled();
  });

  it("answers a copy of the press that races past the key's read as the replay", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    const request = press(userId);
    let first: Awaited<ReturnType<typeof createApiToken>> | undefined;
    beforeNextWriteBatch(async () => {
      first = await createApiToken(db, request, fx.effects, NOW);
    });

    const second = await createApiToken(db, request, fx.effects, NOW);

    if (first?.status !== "created") throw new Error("no first create");
    expect(second).toStrictEqual({ status: "replayed", token: first.token });
    expect(await rowsOf(userId)).toHaveLength(1);
    expect(await owedTokenEmails(userId)).toHaveLength(1);
    await fx.settled();
  });

  it("refuses a repeat whose key names no token of the runner's", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    const request = press(userId);
    const first = await createApiToken(db, request, fx.effects, NOW);
    if (first.status !== "created") throw new Error(first.status);
    await db.delete(apiTokens).where(eq(apiTokens.id, first.token.id));

    await expect(
      createApiToken(db, request, fx.effects, NOW),
    ).rejects.toStrictEqual(changedSinceLoaded());
    await fx.settled();
  });

  it("refuses a press whose key the batch met but the read after it does not", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    const request = press(userId);
    // A copy of the press keys it just before the batch, and the key is
    // gone again by the time the batch's miss reads it.
    const copy = beforeNextWriteBatch(() =>
      db.insert(idempotencyKeys).values({
        userId,
        kind: "api_token",
        idempotencyKey: request.idempotencyKey,
        targetId: newUlid(),
        createdAt: NOW,
      }),
    );
    const batch = vi.spyOn(env.DIALED_CORE, "batch");
    const keyed = batch.getMockImplementation();
    if (keyed === undefined) throw new Error("no batch hook");
    // A guard that misses rolls the batch back by failing it, so the key
    // goes in a finally: after the batch, whether it threw or not.
    batch.mockImplementation(async (statements) => {
      try {
        return await keyed(statements);
      } finally {
        if (copy.fired()) {
          await db
            .delete(idempotencyKeys)
            .where(eq(idempotencyKeys.userId, userId));
        }
      }
    });

    await expect(
      createApiToken(db, request, fx.effects, NOW),
    ).rejects.toStrictEqual(changedSinceLoaded());
    expect(copy.fired()).toBe(true);
    expect(await rowsOf(userId)).toStrictEqual([]);
    await fx.settled();
  });

  it("holds a runner to ten unrevoked tokens, counting no revoked one", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    expect(API_TOKENS_HELD_MAX).toBe(10);
    await holding(userId, 9);
    await holding(userId, 3, NOW - 5);

    const tenth = await createApiToken(db, press(userId), fx.effects, NOW);
    expect(tenth.status).toBe("created");

    const eleventh = await createApiToken(db, press(userId), fx.effects, NOW);
    expect(eleventh).toStrictEqual({ status: "held-max" });
    expect(await rowsOf(userId)).toHaveLength(13);
    // The miss took its count back with it.
    expect(await dayCountOf(userId)).toBe(1);
    expect(await owedTokenEmails(userId)).toHaveLength(1);
    await fx.settled();
  });

  it("holds the cap against a token made between the read and the batch", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    await holding(userId, 9);
    const request = press(userId);
    beforeNextWriteBatch(() => holding(userId, 1));

    expect(await createApiToken(db, request, fx.effects, NOW)).toStrictEqual({
      status: "held-max",
    });
    expect(await rowsOf(userId)).toHaveLength(10);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("makes ten in a day and refuses the eleventh, with no token and no email", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    for (let made = 0; made < 10; made += 1) {
      const answer = await createApiToken(db, press(userId), fx.effects, NOW);
      if (answer.status !== "created") throw new Error(answer.status);
      await revokeApiToken(db, userId, answer.token.id, NOW);
    }

    expect(
      await createApiToken(db, press(userId), fx.effects, NOW + 60),
    ).toStrictEqual({ status: "day-limit" });
    expect(await rowsOf(userId)).toHaveLength(10);
    expect(await owedTokenEmails(userId)).toHaveLength(10);
    expect(await dayCountOf(userId)).toBe(10);
    await fx.settled();
  });

  describe("its expiry", () => {
    it("ends with the day chosen, on the runner's clock at mint, and says so", async () => {
      const mail = fakeMail();
      const fx = effectsFor(mail);
      const { userId } = await passwordUser();
      await homeInHonolulu(userId);

      // Jan 15 is tomorrow in Honolulu, though it is today in UTC.
      const made = await createApiToken(
        db,
        press(userId, { expiresOn: "2027-01-15" }),
        fx.effects,
        NOW,
      );

      const expiresAt = Date.parse("2027-01-16T10:00:00Z") / 1000;
      expect(made).toMatchObject({ token: { expiresAt } });
      // A move later does not change the instant fixed at mint.
      await db
        .update(userProfiles)
        .set({ timeZone: "Asia/Tokyo" })
        .where(eq(userProfiles.userId, userId));
      const [row] = await rowsOf(userId);
      expect(row?.expiresAt).toBe(expiresAt);
      await fx.settled();
      expect(said(mail)).toContain(
        "Created: Thu Jan 14, 22:00 Expires: Fri, Jan 15 ",
      );
    });

    it("reads the device's day while the runner has no place, and says the day picked", async () => {
      // NOW is 2027-01-15 17:00 in Tokyo: Jan 15 is today there.
      const mail = fakeMail();
      const fx = effectsFor(mail);
      const { userId } = await passwordUser();
      const inTokyo = (expiresOn: string) =>
        inDeviceZone("dialed_tz=Asia/Tokyo", () =>
          createApiToken(db, press(userId, { expiresOn }), fx.effects, NOW),
        );

      expect(await inTokyo("2027-01-15")).toStrictEqual({
        status: "expiry-not-after-today",
      });
      const made = await inTokyo("2027-01-16");
      // Midnight after Jan 16 in Tokyo, not in UTC.
      const expiresAt = Date.parse("2027-01-16T15:00:00Z") / 1000;
      expect(made).toMatchObject({ token: { expiresAt } });
      if (made.status !== "created") throw new Error(made.status);
      // The page says the day picked, on the same clock.
      expect(expiryWords(made.token, "Asia/Tokyo", NOW)).toBe("Expires Jan 16");
      await fx.settled();
      expect(said(mail)).toContain("Expires: Sat, Jan 16 ");
    });

    it("reads today in UTC while the runner has no place and no device zone", async () => {
      const fx = effectsFor(fakeMail());
      const { userId } = await passwordUser();

      expect(
        await createApiToken(
          db,
          press(userId, { expiresOn: "2027-01-15" }),
          fx.effects,
          NOW,
        ),
      ).toStrictEqual({ status: "expiry-not-after-today" });
      expect(
        await createApiToken(
          db,
          press(userId, { expiresOn: "2027-01-16" }),
          fx.effects,
          NOW,
        ),
      ).toMatchObject({
        token: { expiresAt: Date.parse("2027-01-17T00:00:00Z") / 1000 },
      });
      await fx.settled();
    });

    it("refuses today and any day before it, and writes nothing", async () => {
      const fx = effectsFor(fakeMail());
      const { userId } = await passwordUser();
      await homeInHonolulu(userId);

      for (const expiresOn of ["2027-01-14", "2026-12-31"]) {
        expect(
          await createApiToken(
            db,
            press(userId, { expiresOn }),
            fx.effects,
            NOW,
          ),
        ).toStrictEqual({ status: "expiry-not-after-today" });
      }
      expect(await rowsOf(userId)).toStrictEqual([]);
      expect(await keyRowsOf(userId)).toStrictEqual([]);
    });
  });

  it("is the sub-module's door's own", () => {
    expect(createApiToken).toBe(createThroughFile);
  });
});

describe("apiTokensOf and revokeApiToken", () => {
  it("lists the runner's unrevoked tokens, newest first, expired ones too", async () => {
    const { userId } = await seedUser();
    const other = await seedUser();
    await holding(userId, 2);
    await holding(userId, 1, NOW - 1);
    await holding(other.userId, 1);
    const expired = newUlid();
    await db.insert(apiTokens).values({
      id: expired,
      userId,
      name: "old",
      tokenHash: newUlid(),
      scope: "shared_and_public",
      createdAt: NOW,
      lastUsedAt: NOW - 30,
      expiresAt: NOW - 10,
    });

    const listed = await apiTokensOf(db, userId);

    expect(listed.map(({ name }) => name)).toStrictEqual([
      "old",
      "held 1",
      "held 0",
    ]);
    expect(listed[0]).toStrictEqual({
      id: expired,
      name: "old",
      scope: "shared_and_public",
      createdAt: NOW,
      lastUsedAt: NOW - 30,
      expiresAt: NOW - 10,
    });
  });

  it("lists ties on time by id, newest first", async () => {
    const { userId } = await seedUser();
    const [early, late] = [newUlid(), newUlid()].toSorted((a, b) =>
      a.localeCompare(b),
    );
    for (const [id, name] of [
      [late, "b"],
      [early, "a"],
    ] as const) {
      await db.insert(apiTokens).values({
        id: id ?? "",
        userId,
        name,
        tokenHash: newUlid(),
        scope: "everything",
        createdAt: NOW,
      });
    }

    const listed = await apiTokensOf(db, userId);
    expect(listed.map(({ name }) => name)).toStrictEqual(["b", "a"]);
  });

  it("revokes the runner's own token once, keeping the first time", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await passwordUser();
    const made = await createApiToken(db, press(userId), fx.effects, NOW);
    if (made.status !== "created") throw new Error(made.status);

    expect(await revokeApiToken(db, userId, made.token.id, NOW + 10)).toBe(
      "revoked",
    );
    expect(await revokeApiToken(db, userId, made.token.id, NOW + 20)).toBe(
      "revoked",
    );
    const [row] = await rowsOf(userId);
    expect(row?.revokedAt).toBe(NOW + 10);
    expect(await apiTokensOf(db, userId)).toStrictEqual([]);
    await fx.settled();
  });

  it("finds no other runner's token, and leaves it", async () => {
    const fx = effectsFor(fakeMail());
    const { userId } = await seedUser();
    const other = await passwordUser();
    const made = await createApiToken(db, press(other.userId), fx.effects, NOW);
    if (made.status !== "created") throw new Error(made.status);

    expect(await revokeApiToken(db, userId, made.token.id, NOW)).toBe(
      "not-found",
    );
    expect(await revokeApiToken(db, userId, newUlid(), NOW)).toBe("not-found");
    const [theirs] = await rowsOf(other.userId);
    expect(theirs?.revokedAt).toBeNull();
    await fx.settled();
  });
});

describe("stillWorkingTokens (the reset email's list)", () => {
  it("names the unrevoked tokens still inside their expiry, newest first, each last used on the runner's clock", async () => {
    const { userId } = await seedUser();
    const other = await seedUser();
    await homeInHonolulu(userId);
    await holding(other.userId, 1);
    await holding(userId, 1, NOW - 1);
    const row = (name: string, over: Partial<typeof apiTokens.$inferInsert>) =>
      db.insert(apiTokens).values({
        id: newUlid(),
        userId,
        name,
        tokenHash: newUlid(),
        scope: "everything",
        createdAt: NOW - 100,
        ...over,
      });
    // 2027-01-15T08:00Z is Jan 14 in Honolulu; a day in 2026 adds its year.
    await row("Build", {
      scope: "shared_and_public",
      createdAt: NOW - 10,
      lastUsedAt: NOW,
    });
    await row("Blog", { createdAt: NOW - 20, lastUsedAt: 1_780_000_000 });
    await row("Last second", { createdAt: NOW - 30, expiresAt: NOW + 1 });
    await row("Stopped", { createdAt: NOW - 40, expiresAt: NOW });

    expect(
      await stillWorkingTokens(primaryCoreDb(), userId, NOW),
    ).toStrictEqual([
      expect.objectContaining({
        name: "Build",
        scope: "shared_and_public",
        usedOn: "Jan 14",
      }),
      expect.objectContaining({ name: "Blog", usedOn: "May 28, 2026" }),
      expect.objectContaining({ name: "Last second", scope: "everything" }),
    ]);
    // A token never used carries no day at all.
    const listed = await stillWorkingTokens(primaryCoreDb(), userId, NOW);
    expect(Object.keys(listed[2] ?? {})).toStrictEqual([
      "tokenId",
      "name",
      "scope",
    ]);
  });

  it("is read on the primary by the runner's id alone, as the auth instance asks", async () => {
    const { userId } = await seedUser();
    await db.insert(apiTokens).values({
      id: newUlid(),
      userId,
      name: "Build",
      tokenHash: newUlid(),
      scope: "everything",
      createdAt: nowSeconds() - 10,
    });
    expect(await stillWorkingTokensOnPrimary(userId)).toStrictEqual([
      expect.objectContaining({ name: "Build", scope: "everything" }),
    ]);
  });

  it("names none for a runner without tokens", async () => {
    const { userId } = await seedUser();
    expect(
      await stillWorkingTokens(primaryCoreDb(), userId, NOW),
    ).toStrictEqual([]);
  });
});
