import { primaryCoreDb } from "../../src/env";
import { eq, inArray } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  rateLimits,
  stravaConnections,
  stravaRevocations,
} from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { ONLY_THEIRS_GONE, seedAthleteGaveUp } from "../gave-up-rows";
import type {
  ExchangedTokens,
  StravaApi,
} from "../../src/modules/runs/strava/api";
import { StravaApiError } from "../../src/modules/runs/strava/api";
import {
  completeStravaConnect,
  connectFromCallback,
  disconnectStrava,
  getStravaConnection,
  isCapacityRefusal,
  isStravaConnected,
  readStateCookie,
  REVOKE_LEASE_SECONDS,
  STRAVA_EXCHANGES_PER_HOUR,
  STRAVA_STATE_COOKIE,
  STRAVA_STATE_COOKIE_CLEAR,
  stravaAuthorizeUrl,
  stravaCallbackOutcome,
  stravaConnectRedirect,
  stravaStatusOf,
} from "../../src/modules/runs/strava/oauth";

import { nowSeconds } from "../../src/lib/now";
import { Uncounted } from "../../src/modules/ops/limits";

/**
A receipt for a call the test makes outside any count.
Built on each use, never at module scope, where Stryker would count the
receipt's own code as static (design 283).
*/
function uncounted(): Uncounted<"free"> {
  return new Uncounted("free");
}
import { beforeNextWriteBatch } from "../before-write-batch";
/**
 * `captureException` is injected (the same seam as `StravaApi` and the
 * revoke queue) rather than imported from `modules/ops`, so this module has
 * no edge back into ops at all — importing it would reintroduce the cycle
 * `runs -> strava/oauth -> ops -> outbox/outbox-handlers.ts -> runs`
 * (dependency-cruiser's `no-circular`). `functions.ts` wires the real
 * `captureException`; this stands in for it and records every call.
 */
function captureExceptionSpy(): {
  reports: { context: Record<string, string>; error: unknown }[];
  captureException: (error: unknown, context: Record<string, string>) => void;
} {
  const reports: { context: Record<string, string>; error: unknown }[] = [];
  return {
    reports,
    captureException: (error, context) => {
      reports.push({ error, context });
    },
  };
}

function fakeRevokeQueue(): {
  sent: unknown[];
  send: (message: unknown) => Promise<unknown>;
} {
  const sent: unknown[] = [];
  return {
    sent,
    send(message: unknown) {
      sent.push(message);
      return Promise.resolve();
    },
  };
}

function nowS(): number {
  return nowSeconds();
}

function fakeApi(
  overrides: Partial<{
    exchangeCode: () => Promise<ExchangedTokens>;
  }> = {},
): StravaApi {
  return {
    exchangeCode:
      overrides.exchangeCode ??
      (() =>
        Promise.resolve({
          // Unique per fixture: strava_connections.athlete_id is UNIQUE
          // (one athlete belongs to one user), and these tests share a
          // database within the file.
          athleteId: newUlid(),
          refreshToken: "refresh-1",
        })),
    revoke: () => Promise.reject(new Error("oauth.ts never revokes")),
  };
}

describe("stravaAuthorizeUrl", () => {
  it("builds the authorize URL with client id, redirect, and state", () => {
    const url = stravaAuthorizeUrl(
      "client-1",
      "https://dialed.run/runs/strava-callback",
      "state-1",
    );
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe(
      "https://www.strava.com/oauth/authorize",
    );
    expect(parsed.searchParams.get("client_id")).toBe("client-1");
    expect(parsed.searchParams.get("redirect_uri")).toBe(
      "https://dialed.run/runs/strava-callback",
    );
    expect(parsed.searchParams.get("state")).toBe("state-1");
  });
});

async function owedFor(token: string): Promise<number[]> {
  const rows = await primaryCoreDb()
    .select({ createdAt: stravaRevocations.createdAt })
    .from(stravaRevocations)
    .where(eq(stravaRevocations.refreshToken, token));
  return rows.map((row) => row.createdAt);
}

async function owedRevoke(token: string, claimedAt?: number): Promise<void> {
  await primaryCoreDb()
    .insert(stravaRevocations)
    .values({ id: newUlid(), createdAt: 1, refreshToken: token, claimedAt });
}

function exchanging(athleteId: string, refreshToken: string): StravaApi {
  return fakeApi({
    exchangeCode: () => Promise.resolve({ athleteId, refreshToken }),
  });
}

describe("completeStravaConnect (102 §6)", () => {
  it("inserts a connection row from the exchanged tokens", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const athleteId = newUlid();
    await completeStravaConnect(
      db,
      uncounted(),
      fakeApi({
        exchangeCode: () =>
          Promise.resolve({
            athleteId,
            refreshToken: "refresh-1",
          }),
      }),
      userId,
      "auth-code",
    );

    const connection = await getStravaConnection(db, userId);
    expect(connection?.athleteId).toBe(athleteId);
    expect(connection?.refreshToken).toBe("refresh-1");
    // The read-only account page's question, for this runner alone.
    expect(await isStravaConnected(db, userId)).toBe(true);
    expect(await isStravaConnected(db, newUlid())).toBe(false);
  });

  it("reconnecting replaces the existing row rather than erroring", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    await completeStravaConnect(
      db,
      uncounted(),
      fakeApi(),
      userId,
      "auth-code",
    );
    await completeStravaConnect(
      db,
      uncounted(),
      fakeApi({
        exchangeCode: () =>
          Promise.resolve({
            athleteId: "222",
            refreshToken: "refresh-new",
          }),
      }),
      userId,
      "auth-code-2",
    );

    const connection = await getStravaConnection(db, userId);
    expect(connection?.athleteId).toBe("222");
    expect(connection?.refreshToken).toBe("refresh-new");
  });

  it("owes a revoke for the grant a different athlete replaces (SA-L17)", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const first = newUlid();
    const oldToken = `refresh-old-${first}`;
    const newToken = `refresh-new-${first}`;
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(first, oldToken),
      userId,
      "c1",
    );
    expect(await owedFor(oldToken)).toStrictEqual([]);

    const before = nowSeconds();
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(newUlid(), newToken),
      userId,
      "c2",
    );

    const owed = await owedFor(oldToken);
    expect(owed).toHaveLength(1);
    expect(owed[0]).toBeGreaterThanOrEqual(before);
    expect(owed[0]).toBeLessThanOrEqual(nowSeconds());
    expect(await owedFor(newToken)).toStrictEqual([]);
    const connection = await getStravaConnection(db, userId);
    expect(connection?.refreshToken).toBe(newToken);
  });

  it("owes none when the same athlete reconnects", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const athleteId = newUlid();
    const oldToken = `refresh-old-${athleteId}`;
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(athleteId, oldToken),
      userId,
      "c1",
    );
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(athleteId, `refresh-new-${athleteId}`),
      userId,
      "c2",
    );

    expect(await owedFor(oldToken)).toStrictEqual([]);
  });

  it("owes none for another runner's connection", async () => {
    const db = primaryCoreDb();
    const otherToken = `refresh-other-${newUlid()}`;
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(newUlid(), otherToken),
      newUlid(),
      "c1",
    );
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(newUlid(), `refresh-${newUlid()}`),
      newUlid(),
      "c2",
    );

    expect(await owedFor(otherToken)).toStrictEqual([]);
  });
});

describe("disconnectStrava", () => {
  /**
   * The revoke is queued, not called. The user's own action must not wait
   * on Strava (law 5), and the previous version swallowed a failed revoke
   * in a catch — leaving a live grant behind forever whenever Strava
   * happened to be down at that moment.
   */
  it("deletes the connection and records the revoke in one batch", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const athleteId = newUlid();
    await db.insert(stravaConnections).values({
      userId,
      athleteId,
      refreshToken: "refresh-live",
    });
    const queue = fakeRevokeQueue();

    await disconnectStrava(
      db,
      queue,
      userId,
      captureExceptionSpy().captureException,
    );

    expect(await getStravaConnection(db, userId)).toBeUndefined();

    // The durable half: the intent is a row, written with the delete.
    const [pending] = await db
      .select()
      .from(stravaRevocations)
      .where(eq(stravaRevocations.refreshToken, "refresh-live"));
    // STR-2: the token a revoke can still use however late the drain
    // runs — a refresh token lives until rotated.
    expect(pending?.refreshToken).toBe("refresh-live");

    // The queue message is only a pointer to it — no secret on the wire.
    expect(queue.sent).toEqual([
      { type: "strava_revoke", revocationId: pending?.id },
    ]);
  });

  it("forgets the athlete's dead-lettered reminders and no one else's (R-142)", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const athleteId = newUlid();
    await db.insert(stravaConnections).values({
      userId,
      athleteId,
      refreshToken: `refresh-${athleteId}`,
    });
    const left = await seedAthleteGaveUp(athleteId);

    await disconnectStrava(
      db,
      undefined,
      userId,
      captureExceptionSpy().captureException,
    );

    expect(await left()).toStrictEqual(ONLY_THEIRS_GONE);
  });

  /**
   * The failure this design exists for: dispatch is a fast path, not the
   * guarantee. A queue that is down must not lose the revocation.
   */
  it("still records the revocation when dispatch fails", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const token = `refresh-${newUlid()}`;
    await db.insert(stravaConnections).values({
      userId,
      athleteId: newUlid(),
      refreshToken: token,
    });
    const failing = {
      sent: [] as unknown[],
      send: () => Promise.reject(new Error("queue unavailable")),
    };

    const spy = captureExceptionSpy();
    await expect(
      disconnectStrava(db, failing, userId, spy.captureException),
    ).resolves.toBeUndefined();
    const reports = spy.reports;

    expect(await getStravaConnection(db, userId)).toBeUndefined();
    // Scoped to this test's token: these tests share a database, so a
    // bare count would pick up rows other cases left behind.
    const rows = await db
      .select()
      .from(stravaRevocations)
      .where(eq(stravaRevocations.refreshToken, token));
    expect(rows).toHaveLength(1);

    // A dropped dispatch is not silent: the digest re-dispatches the row,
    // and the report says which row and which surface dropped it.
    expect(reports).toHaveLength(1);
    expect((reports[0]?.error as Error).message).toBe("queue unavailable");
    expect(reports[0]?.context).toStrictEqual({
      surface: "strava-revoke-dispatch",
      revocationId: rows[0]?.id,
    });
  });

  it("deletes the local row even with no queue to revoke through", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    await completeStravaConnect(
      db,
      uncounted(),
      fakeApi(),
      userId,
      "auth-code",
    );

    const spy = captureExceptionSpy();
    await disconnectStrava(db, undefined, userId, spy.captureException);

    expect(await getStravaConnection(db, userId)).toBeUndefined();
    // No queue is a configuration, not a failure — nothing to report.
    expect(spy.reports).toHaveLength(0);
  });

  it("is a no-op (besides being idempotent) when there is no connection", async () => {
    const db = primaryCoreDb();
    const queue = fakeRevokeQueue();
    await expect(
      disconnectStrava(
        db,
        queue,
        newUlid(),
        captureExceptionSpy().captureException,
      ),
    ).resolves.toBeUndefined();
    expect(queue.sent).toHaveLength(0);
  });
});

describe("stravaAuthorizeUrl carries every parameter Strava needs", () => {
  it("asks for the scope this app uses and nothing more", () => {
    // `activity:read` is the whole ask. A wider scope is a permission
    // prompt that scares people off and data this app is forbidden to
    // store anyway (D-33).
    const url = new URL(
      stravaAuthorizeUrl("client-1", "https://dialed.run/cb", "state-1"),
    );

    expect(url.origin + url.pathname).toBe(
      "https://www.strava.com/oauth/authorize",
    );
    expect(url.searchParams.get("client_id")).toBe("client-1");
    expect(url.searchParams.get("redirect_uri")).toBe("https://dialed.run/cb");
    expect(url.searchParams.get("response_type")).toBe("code");
    // Strava asks every time, a reconnect included (SA-L17).
    expect(url.searchParams.get("approval_prompt")).toBe("force");
    expect(url.searchParams.get("scope")).toBe("activity:read");
    expect(url.searchParams.get("state")).toBe("state-1");
  });

  it("escapes a redirect and a state that need it", () => {
    // The state is a CSRF nonce and the redirect is built from the live
    // request; either can contain characters a query string cares about.
    const url = new URL(
      stravaAuthorizeUrl("id", "https://dialed.run/cb?a=b&c=d", "st ate/+"),
    );

    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://dialed.run/cb?a=b&c=d",
    );
    expect(url.searchParams.get("state")).toBe("st ate/+");
  });
});

describe("completeStravaConnect stores only what a revoke needs (D-54)", () => {
  it("stores the athlete and the refresh token, and nothing else", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const athleteId = `athlete-${newUlid()}`;
    const before = nowS();

    await completeStravaConnect(
      db,
      uncounted(),
      fakeApi({
        exchangeCode: () =>
          Promise.resolve({ athleteId, refreshToken: "refresh-9" }),
      }),
      userId,
      "the-code",
    );

    // No access token, no expiry, no refresh-failure tracking: the row
    // is the grant's identity and the one token that revokes it.
    const connection = await getStravaConnection(db, userId);
    const connectedAt = connection?.connectedAt ?? 0;
    expect(connectedAt).toBeGreaterThanOrEqual(before);
    expect(connection).toStrictEqual({
      userId,
      athleteId,
      refreshToken: "refresh-9",
      connectedAt,
    });
  });
});

describe("disconnectStrava when there is nothing connected", () => {
  it("does nothing to revoke, and does not fail", async () => {
    // Pressing disconnect twice, or on an account that never connected.
    const db = primaryCoreDb();
    const queue = fakeRevokeQueue();

    await disconnectStrava(
      db,
      queue,
      newUlid(),
      captureExceptionSpy().captureException,
    );

    expect(queue.sent).toStrictEqual([]);
  });

  it("still disconnects with no queue configured at all", async () => {
    // No Strava credentials means no queue producer is passed. The local
    // delete is the user's own action and must not depend on it.
    const db = primaryCoreDb();
    const userId = newUlid();
    await db.insert(stravaConnections).values({
      userId,
      athleteId: newUlid(),
      refreshToken: "refresh-noqueue",
    });

    await disconnectStrava(
      db,
      undefined,
      userId,
      captureExceptionSpy().captureException,
    );

    expect(await getStravaConnection(db, userId)).toBeUndefined();
    const [pending] = await db
      .select()
      .from(stravaRevocations)
      .where(eq(stravaRevocations.refreshToken, "refresh-noqueue"));
    expect(pending).toBeDefined();
  });
});

describe("stravaCallbackOutcome (the CSRF guard, R-41)", () => {
  /**
   * This used to be a branch inside `functions.ts`, which imports TanStack
   * Start and so cannot be imported by a test at all — the one security
   * check in the module was the one thing nothing could assert on.
   */
  const state = "01STATE";

  it("exchanges a callback whose state matches the cookie", () => {
    expect(
      stravaCallbackOutcome({
        expectedState: state,
        state,
        code: "auth-code",
        error: undefined,
      }),
    ).toStrictEqual({ ok: true, code: "auth-code" });
  });

  it("refuses a state that does not match the cookie", () => {
    // The attack: a third party sends the user to /runs/strava-callback
    // with their own `code`, connecting the victim's account to the
    // attacker's Strava. The nonce is what makes that fail.
    expect(
      stravaCallbackOutcome({
        expectedState: state,
        state: "01SOMEONEELSE",
        code: "auth-code",
        error: undefined,
      }),
    ).toStrictEqual({
      ok: false,
      reason: "That connection link expired. Try again.",
    });
  });

  it.each([
    [
      "no cookie to compare against",
      { expectedState: undefined, state, code: "c" },
    ],
    ["no state on the callback", { expectedState: state, code: "c" }],
    ["no code to exchange", { expectedState: state, state }],
    // The one a naive `state !== expectedState` would let through:
    // undefined equals undefined, so a link with no state at all would
    // match a browser that never got a cookie.
    ["neither a cookie nor a state", { expectedState: undefined, code: "c" }],
    // An empty param is a missing one (#2248), and an empty cookie is no
    // cookie: the two never match each other.
    ["an empty code", { expectedState: state, state, code: "" }],
    ["an empty state", { expectedState: state, state: "", code: "c" }],
    ["an empty cookie", { expectedState: "", state: "", code: "c" }],
  ])("refuses a callback with %s", (_label, callback) => {
    expect(stravaCallbackOutcome(callback)).toStrictEqual({
      ok: false,
      reason: "That connection link expired. Try again.",
    });
  });

  it("says a cancelled connection was cancelled, not that it expired", () => {
    // Strava sends `error=access_denied` when the user declines on its own
    // screen. Telling them the link expired would send them round again.
    expect(
      stravaCallbackOutcome({
        expectedState: state,
        error: "access_denied",
      }),
    ).toStrictEqual({
      ok: false,
      reason: "Strava connection was cancelled.",
    });
  });

  it("reports a cancellation ahead of a missing state", () => {
    // A declined connection arrives with no code and no state, so the
    // order of these two checks is what the user reads.
    expect(
      stravaCallbackOutcome({
        expectedState: undefined,
        error: "access_denied",
      }),
    ).toMatchObject({ reason: "Strava connection was cancelled." });
  });
});

describe("isCapacityRefusal (STR-6: the eleventh athlete)", () => {
  it("is Strava's 403 naming the connected-athlete limit", () => {
    // The response pinned: status 403, message "Limit of connected
    // athletes exceeded" — what the token exchange answers when the app is
    // at its athlete cap.
    expect(
      isCapacityRefusal(
        new StravaApiError(
          "Strava responded 403",
          403,
          "Limit of connected athletes exceeded",
        ),
      ),
    ).toBe(true);
  });

  it("needs both the status and the message", () => {
    expect(
      isCapacityRefusal(
        new StravaApiError(
          "Strava responded 400",
          400,
          "Limit of connected athletes exceeded",
        ),
      ),
    ).toBe(false);
    expect(
      isCapacityRefusal(
        new StravaApiError("Strava responded 403", 403, "Forbidden"),
      ),
    ).toBe(false);
    expect(
      isCapacityRefusal(new StravaApiError("Strava responded 403", 403)),
    ).toBe(false);
  });

  it("is never true of an error that is not Strava's", () => {
    expect(isCapacityRefusal(new Error("connected athletes"))).toBe(false);
    expect(isCapacityRefusal(undefined)).toBe(false);
  });
});

describe("connectFromCallback (the callback, as one decision)", () => {
  const GOOD = { expectedState: "s-1", state: "s-1", code: "code-1" };

  it("exchanges at most five codes a runner an hour, and reports at most five refusals", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const exchangeCode = vi.fn(() =>
      Promise.reject(
        new StravaApiError("Strava responded 400", 400, "Bad Request"),
      ),
    );
    const spy = captureExceptionSpy();
    const results = [];
    for (let call = 0; call < STRAVA_EXCHANGES_PER_HOUR + 3; call += 1) {
      results.push(
        await connectFromCallback(
          db,
          { ...fakeApi(), exchangeCode },
          userId,
          GOOD,
          spy.captureException,
        ),
      );
    }

    expect(exchangeCode).toHaveBeenCalledTimes(STRAVA_EXCHANGES_PER_HOUR);
    expect(spy.reports).toHaveLength(STRAVA_EXCHANGES_PER_HOUR);
    expect(results.at(-1)).toStrictEqual({
      ok: false,
      reason: "Strava didn't connect.",
      full: false,
    });
    // Another runner's count is their own.
    const other = await connectFromCallback(
      db,
      fakeApi(),
      newUlid(),
      GOOD,
      spy.captureException,
    );
    expect(other).toStrictEqual({ ok: true });
  });

  it("keeps the count under the runner's id, as strava-connect-runner", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    await connectFromCallback(
      db,
      fakeApi(),
      userId,
      GOOD,
      captureExceptionSpy().captureException,
    );
    const counted = await db
      .select({ kind: rateLimits.kind, count: rateLimits.count })
      .from(rateLimits)
      .where(eq(rateLimits.subject, userId));
    expect(counted).toStrictEqual([
      { kind: "strava-connect-runner", count: 1 },
    ]);
  });

  it("counts no exchange for a callback refused before it", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    for (let call = 0; call < STRAVA_EXCHANGES_PER_HOUR + 1; call += 1) {
      await connectFromCallback(
        db,
        fakeApi(),
        userId,
        { ...GOOD, state: "other" },
        captureExceptionSpy().captureException,
      );
    }
    const result = await connectFromCallback(
      db,
      fakeApi(),
      userId,
      GOOD,
      captureExceptionSpy().captureException,
    );
    expect(result).toStrictEqual({ ok: true });
  });

  it("doesn't connect while a revoke of the same grant is on its way (#1834)", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const token = `refresh-${userId}`;
    await owedRevoke(token, nowSeconds() - REVOKE_LEASE_SECONDS + 5);
    const spy = captureExceptionSpy();

    const result = await connectFromCallback(
      db,
      exchanging(newUlid(), token),
      userId,
      GOOD,
      spy.captureException,
    );

    expect(result).toStrictEqual({
      ok: false,
      reason: "Strava didn't connect.",
      full: false,
    });
    expect(await getStravaConnection(db, userId)).toBeUndefined();
    expect(await owedFor(token)).toHaveLength(1);
    expect(spy.reports).toStrictEqual([]);
  });

  it("leaves the connection it would have replaced when a revoke is on its way", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const [held, token] = [`refresh-held-${userId}`, `refresh-new-${userId}`];
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(newUlid(), held),
      userId,
      "c1",
    );
    await owedRevoke(token, nowSeconds());

    await connectFromCallback(
      db,
      exchanging(newUlid(), token),
      userId,
      GOOD,
      captureExceptionSpy().captureException,
    );

    const connection = await getStravaConnection(db, userId);
    expect(connection?.refreshToken).toBe(held);
    expect(await owedFor(held)).toStrictEqual([]);
  });

  it.each([
    { which: "no job has taken", unmarked: true },
    { which: "a job took a whole lease ago", unmarked: false },
  ])("connects and cancels a revoke $which", async ({ unmarked }) => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const token = `refresh-${userId}`;
    const aLeaseAgo = nowSeconds() - REVOKE_LEASE_SECONDS;
    await (unmarked ? owedRevoke(token) : owedRevoke(token, aLeaseAgo));

    const result = await connectFromCallback(
      db,
      exchanging(newUlid(), token),
      userId,
      GOOD,
      captureExceptionSpy().captureException,
    );

    expect(result).toStrictEqual({ ok: true });
    expect(await owedFor(token)).toStrictEqual([]);
  });

  it("doesn't connect when the revoke lands while Strava is answering", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const token = `refresh-${userId}`;
    await owedRevoke(token, nowSeconds());

    const result = await connectFromCallback(
      db,
      fakeApi({
        exchangeCode: async () => {
          // The job's call lands, and it settles its row, mid-exchange.
          await db
            .delete(stravaRevocations)
            .where(eq(stravaRevocations.refreshToken, token));
          return { athleteId: newUlid(), refreshToken: token };
        },
      }),
      userId,
      GOOD,
      captureExceptionSpy().captureException,
    );

    expect(result).toMatchObject({ ok: false, full: false });
    expect(await getStravaConnection(db, userId)).toBeUndefined();
  });

  it("connects while another grant's revoke is on its way", async () => {
    const userId = newUlid();
    await owedRevoke(`refresh-other-${userId}`, nowSeconds());

    const result = await connectFromCallback(
      primaryCoreDb(),
      exchanging(newUlid(), `refresh-${userId}`),
      userId,
      GOOD,
      captureExceptionSpy().captureException,
    );

    expect(result).toStrictEqual({ ok: true });
  });

  it("gives a revoke a minute, well past the ten seconds its call may take", () => {
    expect(REVOKE_LEASE_SECONDS).toBe(60);
  });

  it("is five an hour", () => {
    expect(STRAVA_EXCHANGES_PER_HOUR).toBe(5);
  });

  it("connects a callback whose state matches", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();

    const result = await connectFromCallback(
      db,
      fakeApi(),
      userId,
      GOOD,
      captureExceptionSpy().captureException,
    );

    expect(result).toStrictEqual({ ok: true });
    const connection = await getStravaConnection(db, userId);
    expect(connection?.refreshToken).toBe("refresh-1");
  });

  it("answers a reload after connecting as connected, with no second exchange (#2298)", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const exchangeCode = vi.fn(
      (...args: Parameters<StravaApi["exchangeCode"]>) =>
        fakeApi().exchangeCode(...args),
    );
    const api = { ...fakeApi(), exchangeCode };
    const spy = captureExceptionSpy();
    await connectFromCallback(db, api, userId, GOOD, spy.captureException);

    // The first load cleared the state cookie, so the reload has none.
    const reloaded = await connectFromCallback(
      db,
      api,
      userId,
      { ...GOOD, expectedState: undefined },
      spy.captureException,
    );

    expect(reloaded).toStrictEqual({ ok: true });
    expect(exchangeCode).toHaveBeenCalledTimes(1);
    // The same callback for a runner who never connected is still refused.
    const stranger = await connectFromCallback(
      db,
      api,
      newUlid(),
      { ...GOOD, expectedState: undefined },
      spy.captureException,
    );
    expect(stranger).toStrictEqual({
      ok: false,
      reason: "That connection link expired. Try again.",
      full: false,
    });
    expect(exchangeCode).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "turned down on Strava's own screen",
      { error: "access_denied" },
      "Strava connection was cancelled.",
    ],
    [
      "that is not the one this browser started",
      { state: "other" },
      "That connection link expired. Try again.",
    ],
  ])(
    "refuses a connected runner's new try %s, and keeps the connection",
    async (_what, callback, reason) => {
      const db = primaryCoreDb();
      const userId = newUlid();
      const spy = captureExceptionSpy();
      await connectFromCallback(
        db,
        fakeApi(),
        userId,
        GOOD,
        spy.captureException,
      );

      const again = await connectFromCallback(
        db,
        fakeApi(),
        userId,
        { ...GOOD, ...callback },
        spy.captureException,
      );

      expect(again).toStrictEqual({ ok: false, reason, full: false });
      expect(await getStravaConnection(db, userId)).toBeDefined();
    },
  );

  it("refuses a forged callback without calling Strava", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const exchangeCode = vi.fn(() =>
      Promise.reject(new Error("must not be called")),
    );

    const result = await connectFromCallback(
      db,
      { ...fakeApi(), exchangeCode },
      userId,
      { ...GOOD, state: "other" },
      captureExceptionSpy().captureException,
    );

    expect(result).toStrictEqual({
      ok: false,
      reason: "That connection link expired. Try again.",
      full: false,
    });
    expect(exchangeCode).not.toHaveBeenCalled();
    expect(await getStravaConnection(db, userId)).toBeUndefined();
  });

  it("says Strava is not configured when there is no api", async () => {
    const result = await connectFromCallback(
      primaryCoreDb(),
      undefined,
      newUlid(),
      GOOD,
      captureExceptionSpy().captureException,
    );

    expect(result).toStrictEqual({
      ok: false,
      reason: "Strava isn't configured yet.",
      full: false,
    });
  });

  it("tells the eleventh athlete the app is full, and reports nothing", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const full = fakeApi({
      exchangeCode: () =>
        Promise.reject(
          new StravaApiError(
            "Strava responded 403",
            403,
            "Limit of connected athletes exceeded",
          ),
        ),
    });

    const spy = captureExceptionSpy();
    const result = await connectFromCallback(
      db,
      full,
      userId,
      GOOD,
      spy.captureException,
    );

    expect(result).toStrictEqual({
      ok: false,
      reason: "Strava is full for now.",
      full: true,
    });
    // Expected, not a fault: capacity is a known limit of the friends stage.
    expect(spy.reports).toHaveLength(0);
    expect(await getStravaConnection(db, userId)).toBeUndefined();
  });

  it("answers any other exchange failure as a result, and reports it", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const down = fakeApi({
      exchangeCode: () =>
        Promise.reject(new StravaApiError("Strava responded 500", 500)),
    });

    const spy = captureExceptionSpy();
    const result = await connectFromCallback(
      db,
      down,
      userId,
      GOOD,
      spy.captureException,
    );

    expect(result).toStrictEqual({
      ok: false,
      reason: "Strava didn't connect.",
      full: false,
    });
    expect(spy.reports).toHaveLength(1);
    expect(spy.reports[0]?.context).toStrictEqual({
      userId,
      surface: "strava-connect",
    });
  });
});

describe("stravaConnectRedirect (STR-7: the official button is a link)", () => {
  const CONFIG = { clientId: "client-1", clientSecret: "secret" };

  it("sends a runner to Strava with a fresh nonce in a cookie", () => {
    const response = stravaConnectRedirect({
      userId: newUlid(),
      config: CONFIG,
      origin: "https://dialed.run",
      state: "nonce-1",
    });

    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.origin + location.pathname).toBe(
      "https://www.strava.com/oauth/authorize",
    );
    expect(location.searchParams.get("client_id")).toBe("client-1");
    expect(location.searchParams.get("state")).toBe("nonce-1");
    expect(location.searchParams.get("redirect_uri")).toBe(
      "https://dialed.run/runs/strava-callback",
    );
    expect(response.headers.get("set-cookie")).toBe(
      `${STRAVA_STATE_COOKIE}=nonce-1; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
    );
    // Only this host can set it (SA-L17).
    expect(STRAVA_STATE_COOKIE).toBe("__Host-strava_oauth_state");
  });

  it("clears the cookie as a __Host- cookie must be: Secure, at Path=/", () => {
    // The serializer refuses to clear a __Host- cookie without both.
    expect(STRAVA_STATE_COOKIE_CLEAR).toStrictEqual({
      path: "/",
      secure: true,
    });
  });

  it("sends a signed-out visitor to log in, coming back to T1, with no nonce", () => {
    const response = stravaConnectRedirect({
      userId: undefined,
      config: CONFIG,
      origin: "https://dialed.run",
      state: "nonce-1",
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://dialed.run/auth/login?redirect=%2Fruns%2Fstrava",
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });

  it("sends a runner back to Strava settings when Strava is not configured", () => {
    const response = stravaConnectRedirect({
      userId: newUlid(),
      config: undefined,
      origin: "https://dialed.run",
      state: "nonce-1",
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      "https://dialed.run/runs/strava",
    );
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});

describe("the trip's origin, beside the nonce (round 39 #66, design 172)", () => {
  const CONFIG = { clientId: "client-1", clientSecret: "secret" };

  function cookieFor(from: unknown): string | null {
    return stravaConnectRedirect({
      userId: newUlid(),
      config: CONFIG,
      origin: "https://dialed.run",
      state: "nonce-1",
      from,
    }).headers.get("set-cookie");
  }

  it("rides the state cookie after a dot, and Strava sees only the nonce", () => {
    const response = stravaConnectRedirect({
      userId: newUlid(),
      config: CONFIG,
      origin: "https://dialed.run",
      state: "nonce-1",
      from: "onboarding",
    });

    expect(response.headers.get("set-cookie")).toBe(
      `${STRAVA_STATE_COOKIE}=nonce-1.onboarding; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
    );
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("state")).toBe("nonce-1");
  });

  it("drops a from that is not an origin, never echoing it", () => {
    // What the route passes for a link with no `?from=`: the query's own
    // answer for a missing key.
    const absent = new URLSearchParams().get("from");
    for (const from of [absent, "", "settings", "onboarding; Domain=evil", 1]) {
      expect(cookieFor(from)).toBe(
        `${STRAVA_STATE_COOKIE}=nonce-1; Path=/; Max-Age=600; HttpOnly; Secure; SameSite=Lax`,
      );
    }
  });

  it("reads the nonce and the origin back", () => {
    expect(readStateCookie("nonce-1.onboarding")).toEqual({
      nonce: "nonce-1",
      from: "onboarding",
    });
    expect(readStateCookie("nonce-1")).toEqual({
      nonce: "nonce-1",
      from: undefined,
    });
    // Strict: no cookie still names both halves, as the type promises.
    expect(readStateCookie(undefined)).toStrictEqual({
      nonce: undefined,
      from: undefined,
    });
  });

  it("reads an origin it does not know as T1, and keeps the nonce exact", () => {
    expect(readStateCookie("nonce-1.settings")).toEqual({
      nonce: "nonce-1",
      from: undefined,
    });
    // The first dot ends the nonce; what follows is parsed whole.
    expect(readStateCookie("nonce-1.onboarding.x")).toEqual({
      nonce: "nonce-1",
      from: undefined,
    });
    expect(readStateCookie(".onboarding")).toEqual({
      nonce: "",
      from: "onboarding",
    });
  });

  it("matches the callback's state against the nonce alone", () => {
    const { nonce } = readStateCookie("nonce-1.onboarding");
    expect(
      stravaCallbackOutcome({
        expectedState: nonce,
        code: "c",
        state: "nonce-1",
      }),
    ).toEqual({ ok: true, code: "c" });
    expect(
      stravaCallbackOutcome({
        expectedState: nonce,
        code: "c",
        state: "nonce-1.onboarding",
      }).ok,
    ).toBe(false);
  });
});

describe("stravaStatusOf (T1 and T3a)", () => {
  it("is not connected for a runner who never connected", async () => {
    expect(await stravaStatusOf(primaryCoreDb(), newUlid())).toStrictEqual({
      connected: false,
    });
  });

  it("is connected once the grant is made, and says nothing of reminders", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    await completeStravaConnect(db, uncounted(), fakeApi(), userId, "code");

    // With when, for T3's Disconnect to hold to (#1408).
    const row = await getStravaConnection(db, userId);
    expect(await stravaStatusOf(db, userId)).toStrictEqual({
      connected: true,
      connectedAt: row?.connectedAt,
    });
    expect(row?.connectedAt).toBeGreaterThan(0);
  });
});

describe("completeStravaConnect: a grant made now", () => {
  it("stamps when the grant was made", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const before = nowS();

    await completeStravaConnect(db, uncounted(), fakeApi(), userId, "code");

    const connection = await getStravaConnection(db, userId);
    expect(connection?.connectedAt).toBeGreaterThanOrEqual(before);
    expect(connection?.connectedAt).toBeLessThanOrEqual(nowS());
  });

  it("cancels a revocation still owed for the grant it reconnects", async () => {
    // Strava may return the refresh token it issued before; a stale
    // revocation would then revoke the grant just made.
    const db = primaryCoreDb();
    const userId = newUlid();
    const refreshToken = `refresh-${newUlid()}`;
    const otherToken = `refresh-${newUlid()}`;
    await db.insert(stravaRevocations).values([
      { id: newUlid(), refreshToken, createdAt: 1 },
      { id: newUlid(), refreshToken: otherToken, createdAt: 1 },
    ]);

    await completeStravaConnect(
      db,
      uncounted(),
      fakeApi({
        exchangeCode: () =>
          Promise.resolve({
            athleteId: newUlid(),
            refreshToken,
          }),
      }),
      userId,
      "code",
    );

    const owed = await db
      .select({ token: stravaRevocations.refreshToken })
      .from(stravaRevocations)
      .where(
        inArray(stravaRevocations.refreshToken, [refreshToken, otherToken]),
      );
    expect(owed).toStrictEqual([{ token: otherToken }]);
  });
});

describe("a revoke is of the grant the batch removes", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("revokes the grant a disconnect deletes, when a reconnect replaced the one it read", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const read = `refresh-read-${userId}`;
    const replacing = `refresh-replacing-${userId}`;
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(newUlid(), read),
      userId,
      "c1",
    );
    beforeNextWriteBatch(() =>
      completeStravaConnect(
        db,
        uncounted(),
        exchanging(newUlid(), replacing),
        userId,
        "c2",
      ),
    );

    await disconnectStrava(
      db,
      fakeRevokeQueue(),
      userId,
      captureExceptionSpy().captureException,
    );

    expect(await getStravaConnection(db, userId)).toBeUndefined();
    expect(await owedFor(replacing)).toHaveLength(1);
    expect(await owedFor(read)).toHaveLength(1);
  });

  it("revokes the grant a connect overwrites, when another connect landed first", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const first = `refresh-first-${userId}`;
    const between = `refresh-between-${userId}`;
    const last = `refresh-last-${userId}`;
    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(newUlid(), first),
      userId,
      "c1",
    );
    beforeNextWriteBatch(() =>
      completeStravaConnect(
        db,
        uncounted(),
        exchanging(newUlid(), between),
        userId,
        "c2",
      ),
    );

    await completeStravaConnect(
      db,
      uncounted(),
      exchanging(newUlid(), last),
      userId,
      "c3",
    );

    expect(await owedFor(first)).toHaveLength(1);
    expect(await owedFor(between)).toHaveLength(1);
    expect(await owedFor(last)).toStrictEqual([]);
    const connection = await getStravaConnection(db, userId);
    expect(connection?.refreshToken).toBe(last);
  });
});
