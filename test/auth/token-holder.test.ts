import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  accountDeletions,
  apiTokens,
  userProfiles,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  refusalMemory,
  tokenHolder,
  touchApiToken,
  type GateDeps,
} from "../../src/modules/auth/api-tokens/holder";
import { mintApiToken } from "../../src/modules/auth/api-tokens/token";
import { unbanUser } from "../../src/modules/safety/runners/bans";
import { seedUser } from "../email/helpers";

/**
 * The `apiToken` gate (design 346 §The apiToken gate) on real D1: each
 * refusal in its order, no read for a token that cannot be ours, the
 * remembered refusals, the hourly revoked-token report and `last_used_at`.
 */

const db = primaryCoreDb();
const SECRET = "a-test-secret-for-read-tokens";
const NOW = 1_800_000_000;
const HOUR = 3600;

afterEach(() => {
  vi.restoreAllMocks();
});

interface Minted {
  readonly userId: string;
  readonly tokenId: string;
  readonly token: string;
}

async function minted(
  overrides: Partial<typeof apiTokens.$inferInsert> = {},
): Promise<Minted> {
  const { userId: owner } = await seedUser();
  const { token, hash } = await mintApiToken(SECRET);
  const tokenId = newUlid();
  await db.insert(apiTokens).values({
    id: tokenId,
    userId: owner,
    name: "Build",
    tokenHash: hash,
    scope: "everything",
    createdAt: NOW - 10 * HOUR,
    ...overrides,
  });
  return { userId: owner, tokenId, token };
}

function bearer(token: string): Headers {
  return new Headers({ authorization: `Bearer ${token}` });
}

function depsAt(
  now: number,
  overrides: Partial<GateDeps> = {},
): GateDeps & { sent: Promise<unknown>[] } {
  const sent: Promise<unknown>[] = [];
  return {
    db,
    secret: SECRET,
    now,
    memory: refusalMemory(),
    keepAlive: (promise) => {
      sent.push(promise);
    },
    report: vi.fn(),
    sent,
    ...overrides,
  };
}

async function rowOf(tokenId: string) {
  const [row] = await db
    .select()
    .from(apiTokens)
    .where(eq(apiTokens.id, tokenId));
  return row;
}

async function lastUsedOf(tokenId: string) {
  const row = await rowOf(tokenId);
  return row?.lastUsedAt;
}

async function reportedAt(tokenId: string) {
  const row = await rowOf(tokenId);
  return row?.revokedReportedAt;
}

/**
The holder the gate would hand on for this token, as its row now reads.
*/
async function holderOf(tokenId: string) {
  const row = await rowOf(tokenId);
  if (row === undefined) throw new Error("no such token");
  return {
    userId: row.userId,
    tokenId,
    scope: row.scope,
    lastUsedAt: row.lastUsedAt,
  };
}

async function tried(token: string, deps: ReturnType<typeof depsAt>) {
  await tokenHolder(bearer(token), deps);
  await Promise.all(deps.sent);
}

describe("the gate's refusals before any read", () => {
  it("answers no header with INVALID_TOKEN and the bare challenge", async () => {
    const select = vi.spyOn(db, "select");
    await expect(tokenHolder(new Headers(), depsAt(NOW))).resolves.toEqual({
      held: false,
      refusal: "INVALID_TOKEN",
      hasCredentials: false,
    });
    expect(select).not.toHaveBeenCalled();
  });

  it.each([
    ["an empty header", ""],
    ["another scheme", "Basic dXNlcjpwYXNz"],
    ["a lower-case scheme", "bearer drn_"],
    ["no token", "Bearer "],
    ["a short token", `Bearer drn_${"A".repeat(85)}`],
    ["a long token", `Bearer drn_${"A".repeat(87)}`],
    ["another prefix", `Bearer drx_${"A".repeat(86)}`],
    ["a character outside base64url", `Bearer drn_${"A".repeat(85)}+`],
    ["two spaces", `Bearer  drn_${"A".repeat(86)}`],
    ["a trailing word", `Bearer drn_${"A".repeat(86)} more`],
  ])("refuses %s with INVALID_TOKEN and no read", async (_, header) => {
    const select = vi.spyOn(db, "select");
    await expect(
      tokenHolder(new Headers({ authorization: header }), depsAt(NOW)),
    ).resolves.toEqual({
      held: false,
      refusal: "INVALID_TOKEN",
      hasCredentials: true,
    });
    expect(select).not.toHaveBeenCalled();
  });

  it.each([
    ["a word before the scheme", (token: string) => `xBearer ${token}`],
    ["a character after the token", (token: string) => `Bearer ${token}A`],
  ])("refuses a live token with %s, with no read", async (_, headerOf) => {
    const { token } = await minted();
    const headers = new Headers({ authorization: headerOf(token) });
    const select = vi.spyOn(db, "select");
    await expect(tokenHolder(headers, depsAt(NOW))).resolves.toEqual({
      held: false,
      refusal: "INVALID_TOKEN",
      hasCredentials: true,
    });
    expect(select).not.toHaveBeenCalled();
  });

  it("refuses a well-formed token this deployment did not sign, with no read", async () => {
    const { token } = await mintApiToken(`${SECRET}-elsewhere`);
    const select = vi.spyOn(db, "select");
    await expect(tokenHolder(bearer(token), depsAt(NOW))).resolves.toEqual({
      held: false,
      refusal: "INVALID_TOKEN",
      hasCredentials: true,
    });
    expect(select).not.toHaveBeenCalled();
  });

  it.each([
    ["unset", undefined],
    ["empty", ""],
  ])(
    "throws, before reading the header, when the secret is %s",
    async (_, secret) => {
      await expect(
        tokenHolder(new Headers(), depsAt(NOW, { secret })),
      ).rejects.toThrow("API_TOKEN_SECRET is not set");
    },
  );
});

describe("the gate's read", () => {
  it("holds a live token: its runner, id, scope and last use", async () => {
    const { userId, tokenId, token } = await minted({
      scope: "shared_and_public",
      lastUsedAt: NOW - 5,
    });
    await expect(tokenHolder(bearer(token), depsAt(NOW))).resolves.toEqual({
      held: true,
      holder: {
        userId,
        tokenId,
        scope: "shared_and_public",
        lastUsedAt: NOW - 5,
      },
    });
  });

  it("refuses a signed token with no row as INVALID_TOKEN", async () => {
    const { token } = await mintApiToken(SECRET);
    await expect(tokenHolder(bearer(token), depsAt(NOW))).resolves.toEqual({
      held: false,
      refusal: "INVALID_TOKEN",
      hasCredentials: true,
    });
  });

  it("expires at its boundary second, and reads the second before", async () => {
    const { token } = await minted({ expiresAt: NOW });
    await expect(
      tokenHolder(bearer(token), depsAt(NOW - 1)),
    ).resolves.toMatchObject({ held: true });
    await expect(tokenHolder(bearer(token), depsAt(NOW))).resolves.toEqual({
      held: false,
      refusal: "TOKEN_EXPIRED",
      hasCredentials: true,
    });
  });

  it("refuses a banned runner's token, and reads it again once the ban is lifted", async () => {
    const { userId, token } = await minted();
    await db.insert(userProfiles).values({ userId, bannedAt: NOW - 60 });
    const deps = depsAt(NOW);
    await expect(tokenHolder(bearer(token), deps)).resolves.toEqual({
      held: false,
      refusal: "ACCOUNT_UNAVAILABLE",
      hasCredentials: true,
    });
    const desk = await seedUser();
    await unbanUser(userId, desk.userId);
    // Never remembered: the same isolate reads it again at once.
    await expect(tokenHolder(bearer(token), deps)).resolves.toMatchObject({
      held: true,
    });
  });

  it("refuses a leaving runner's token, and reads it again once they keep the account", async () => {
    const { userId, token } = await minted();
    await db
      .insert(accountDeletions)
      .values({ userId, requestedAt: NOW - 60, purgeAfter: NOW + 7 * 86_400 });
    const deps = depsAt(NOW);
    await expect(tokenHolder(bearer(token), deps)).resolves.toEqual({
      held: false,
      refusal: "ACCOUNT_UNAVAILABLE",
      hasCredentials: true,
    });
    await db
      .delete(accountDeletions)
      .where(eq(accountDeletions.userId, userId));
    await expect(tokenHolder(bearer(token), deps)).resolves.toMatchObject({
      held: true,
    });
  });

  it("refuses a token whose account's purge has started", async () => {
    const { userId, token } = await minted();
    await db.insert(accountDeletions).values({
      userId,
      requestedAt: NOW - 8 * 86_400,
      purgeAfter: NOW - 60,
      purgeStartedAt: NOW - 30,
    });
    await expect(
      tokenHolder(bearer(token), depsAt(NOW)),
    ).resolves.toMatchObject({ refusal: "ACCOUNT_UNAVAILABLE" });
  });

  it("reads for a runner with a profile and no ban, and one with no profile row", async () => {
    const withProfile = await minted();
    await db.insert(userProfiles).values({ userId: withProfile.userId });
    const without = await minted();
    for (const { token } of [withProfile, without]) {
      await expect(
        tokenHolder(bearer(token), depsAt(NOW)),
      ).resolves.toMatchObject({ held: true });
    }
  });

  it("reads one token by its own hash: another runner's token is theirs", async () => {
    const first = await minted();
    const second = await minted();
    await expect(
      tokenHolder(bearer(second.token), depsAt(NOW)),
    ).resolves.toMatchObject({
      holder: { userId: second.userId, tokenId: second.tokenId },
    });
    expect(first.userId).not.toBe(second.userId);
  });
});

describe("step 5's order", () => {
  it("puts revoked before expired, and both before the account", async () => {
    const both = await minted({ revokedAt: NOW - 1, expiresAt: NOW - 1 });
    const expired = await minted({ expiresAt: NOW - 1 });
    for (const { userId } of [both, expired]) {
      await db.insert(userProfiles).values({ userId, bannedAt: NOW - 1 });
    }
    await expect(
      tokenHolder(bearer(both.token), depsAt(NOW)),
    ).resolves.toMatchObject({ refusal: "TOKEN_REVOKED" });
    await expect(
      tokenHolder(bearer(expired.token), depsAt(NOW)),
    ).resolves.toMatchObject({ refusal: "TOKEN_EXPIRED" });
  });

  it("reads a token that expires later", async () => {
    const { token } = await minted({ expiresAt: NOW + 1 });
    await expect(
      tokenHolder(bearer(token), depsAt(NOW)),
    ).resolves.toMatchObject({ held: true });
  });
});

describe("remembered refusals", () => {
  it("answers a revoked token from memory for a minute, then reads again", async () => {
    const { token } = await minted({ revokedAt: NOW - 600 });
    const deps = depsAt(NOW);
    await expect(tokenHolder(bearer(token), deps)).resolves.toMatchObject({
      refusal: "TOKEN_REVOKED",
    });
    const select = vi.spyOn(db, "select");
    await expect(
      tokenHolder(bearer(token), { ...deps, now: NOW + 59 }),
    ).resolves.toEqual({
      held: false,
      refusal: "TOKEN_REVOKED",
      hasCredentials: true,
    });
    expect(select).not.toHaveBeenCalled();
    await expect(
      tokenHolder(bearer(token), { ...deps, now: NOW + 60 }),
    ).resolves.toMatchObject({ refusal: "TOKEN_REVOKED" });
    expect(select).toHaveBeenCalledTimes(1);
  });

  it("answers an expired token from memory too", async () => {
    const { token } = await minted({ expiresAt: NOW - 1 });
    const deps = depsAt(NOW);
    await tokenHolder(bearer(token), deps);
    const select = vi.spyOn(db, "select");
    await expect(
      tokenHolder(bearer(token), { ...deps, now: NOW + 30 }),
    ).resolves.toMatchObject({ refusal: "TOKEN_EXPIRED" });
    expect(select).not.toHaveBeenCalled();
  });

  it("remembers by token: another token is still read", async () => {
    const revoked = await minted({ revokedAt: NOW - 600 });
    const live = await minted();
    const deps = depsAt(NOW);
    await tokenHolder(bearer(revoked.token), deps);
    await expect(tokenHolder(bearer(live.token), deps)).resolves.toMatchObject({
      held: true,
    });
  });

  it("drops an entry past its minute when it writes the next", () => {
    const memory = refusalMemory();
    memory.remember("a", "TOKEN_REVOKED", NOW);
    expect(memory.recall("a", NOW + 59)).toBe("TOKEN_REVOKED");
    memory.remember("b", "TOKEN_EXPIRED", NOW + 60);
    // Recalled at a time before `a` ran out, it is gone all the same.
    expect(memory.recall("a", NOW)).toBeUndefined();
    expect(memory.recall("b", NOW + 60)).toBe("TOKEN_EXPIRED");
  });

  it("keeps an entry still inside its minute when it writes the next", () => {
    const memory = refusalMemory();
    memory.remember("a", "TOKEN_REVOKED", NOW);
    memory.remember("b", "TOKEN_EXPIRED", NOW + 59);
    expect(memory.recall("a", NOW)).toBe("TOKEN_REVOKED");
  });
});

describe("the revoked-token report", () => {
  it("reports a revoked token's use once an hour across isolates, by its fingerprint", async () => {
    const { userId, tokenId, token } = await minted({ revokedAt: NOW - 600 });
    const report = vi.fn();
    // Two isolates: two memories, one row.
    await tried(token, depsAt(NOW, { report }));
    await tried(token, depsAt(NOW + 120, { report }));
    expect(report).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenCalledWith(
      new Error("A revoked API token was used"),
      {
        context: { surface: "api-token", tokenId, userId },
        tags: {},
        fingerprint: ["api-token-revoked", tokenId],
      },
    );
    expect(await reportedAt(tokenId)).toBe(NOW);
    // An hour to the second is still inside it; a second past reports.
    await tried(token, depsAt(NOW + HOUR, { report }));
    expect(report).toHaveBeenCalledTimes(1);
    await tried(token, depsAt(NOW + HOUR + 1, { report }));
    expect(report).toHaveBeenCalledTimes(2);
    expect(await reportedAt(tokenId)).toBe(NOW + HOUR + 1);
  });

  it("reports a try soon after a use that came before the revoke", async () => {
    const { token } = await minted({
      lastUsedAt: NOW - 600,
      revokedAt: NOW - 300,
    });
    const report = vi.fn();
    await tried(token, depsAt(NOW, { report }));
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("never reports an expired token, or a banned runner's", async () => {
    const expired = await minted({ expiresAt: NOW - 1 });
    const banned = await minted();
    await db
      .insert(userProfiles)
      .values({ userId: banned.userId, bannedAt: NOW - 1 });
    const report = vi.fn();
    const deps = depsAt(NOW, { report });
    await tried(expired.token, deps);
    await tried(banned.token, deps);
    expect(deps.sent).toEqual([]);
    expect(report).not.toHaveBeenCalled();
  });
});

describe("touchApiToken", () => {
  it("writes a token never used", async () => {
    const { tokenId } = await minted();
    await touchApiToken(db, await holderOf(tokenId), NOW);
    expect(await lastUsedOf(tokenId)).toBe(NOW);
  });

  it("leaves a use within the hour, and writes one an hour old", async () => {
    const { tokenId } = await minted({ lastUsedAt: NOW - HOUR + 1 });
    await touchApiToken(db, await holderOf(tokenId), NOW);
    expect(await lastUsedOf(tokenId)).toBe(NOW - HOUR + 1);
    await db
      .update(apiTokens)
      .set({ lastUsedAt: NOW - HOUR })
      .where(eq(apiTokens.id, tokenId));
    const update = vi.spyOn(db, "update");
    await touchApiToken(db, await holderOf(tokenId), NOW);
    expect(update).toHaveBeenCalledTimes(1);
    expect(await lastUsedOf(tokenId)).toBe(NOW);
  });

  it("writes only its own token", async () => {
    const mine = await minted();
    const other = await minted();
    await touchApiToken(db, await holderOf(mine.tokenId), NOW);
    expect(await lastUsedOf(other.tokenId)).toBeNull();
  });
});
