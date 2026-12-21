import { APIError } from "better-auth/api";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { session } from "../../src/db/schema-auth";
import { accountDeletions } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import { runInD1Scope } from "../../src/lib/sql/d1-session";
import * as authErrors from "../../src/modules/auth/auth-error";
import { auth } from "../../src/modules/auth/instance";
import { apiAuth, apiSessionGate } from "../../src/modules/auth/api-sessions";
import {
  cappedSessions,
  sessionGateOver,
} from "../../src/modules/auth/api-sessions/gate";
import {
  apiAuthBindings,
  apiAuthOrigin,
  buildApiAuth,
} from "../../src/modules/auth/api-sessions/instance";
import { refusalOf } from "../../src/modules/auth/api-sessions/refusals";
import {
  apiSessionSecret,
  SESSION_SECRET_MIN_BYTES,
} from "../../src/modules/auth/api-sessions/secret";
import { API_SESSION, WEB_SESSION } from "../../src/modules/auth/session-life";
import { requestSession } from "../../src/modules/auth/session";
import {
  account,
  asBearer,
  makeAccounts,
  PASSWORD,
  rowOf,
  signedIn,
  webCookie,
  type Signed,
} from "./app-sessions";

/**
 * The app's sessions on the API's host (design 370 §A3): the error map,
 * the secret, the instance, the bearer through the gate, the lifetime
 * and the one-year cap, and the two transports kept apart by signature.
 *
 * The accounts and sessions are `./app-sessions`'.
 */
const db = primaryCoreDb();

const DAY_MS = 24 * 60 * 60 * 1000;

/**
What the gate answers for a runner it holds: who, and the session's row.
*/
async function heldBy(runner: Signed) {
  const row = await rowOf(runner.bearer);
  return {
    held: true,
    session: { userId: runner.userId, sessionId: row?.id },
  } as const;
}

function gate(headers: Headers, name: Parameters<typeof apiSessionGate>[1]) {
  return runInD1Scope(undefined, () => apiSessionGate(headers, name));
}

const SIGNED_OUT = {
  held: false,
  refusal: "AUTH_REQUIRED",
  hasCredentials: true,
} as const;

describe("refusalOf, the map from a gate's refusal to its code", () => {
  const classes: { name: string; made: unknown }[] = [];
  for (const [name, value] of Object.entries(authErrors)) {
    if (typeof value === "function" && value.prototype instanceof Error) {
      classes.push({ name, made: Reflect.construct(value, []) });
    }
  }

  it("finds the classes auth-error.ts declares", () => {
    expect(
      classes.map(({ name }) => name).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual([
      "AccountLeavingError",
      "AuthRequiredError",
      "EmailUnconfirmedError",
      "SystemAccountError",
      "TermsNotAcceptedError",
    ]);
  });

  it("maps every class auth-error.ts declares, so a new one fails here first", () => {
    for (const { name, made } of classes) {
      expect(refusalOf(made), name).toBeDefined();
    }
  });

  it("maps each to its own code", () => {
    expect(
      Object.fromEntries(
        classes.map(({ name, made }) => [name, refusalOf(made)]),
      ),
    ).toStrictEqual({
      AccountLeavingError: "ACCOUNT_LEAVING",
      AuthRequiredError: "AUTH_REQUIRED",
      EmailUnconfirmedError: "EMAIL_UNCONFIRMED",
      SystemAccountError: "FORBIDDEN",
      TermsNotAcceptedError: "TERMS_NOT_ACCEPTED",
    });
  });

  it("maps nothing else, a lookalike carrying a refusal's code included", () => {
    const lookalike = Object.assign(new Error("Sign in required."), {
      code: "AUTH_REQUIRED",
    });
    expect(refusalOf(lookalike)).toBeUndefined();
    expect(refusalOf(new Error("boom"))).toBeUndefined();
    expect(refusalOf("AUTH_REQUIRED")).toBeUndefined();
    expect(refusalOf(undefined)).toBeUndefined();
  });
});

describe("apiSessionSecret", () => {
  const long = "s".repeat(SESSION_SECRET_MIN_BYTES);
  const others = { web: "w".repeat(40), token: "t".repeat(40) };

  it("is 32 bytes at least", () => {
    expect(SESSION_SECRET_MIN_BYTES).toBe(32);
  });

  it("takes a secret of 32 bytes or more that is neither other key", () => {
    expect(apiSessionSecret(long, others)).toBe(long);
    expect(apiSessionSecret(`${long}x`, others)).toBe(`${long}x`);
  });

  it("refuses an unset secret", () => {
    expect(() => apiSessionSecret(undefined, others)).toThrow(
      "API_SESSION_SECRET is not set: the API's auth will not start",
    );
  });

  it("refuses one under 32 bytes, counted as bytes rather than characters", () => {
    const short = "s".repeat(SESSION_SECRET_MIN_BYTES - 1);
    expect(() => apiSessionSecret(short, others)).toThrow(
      "API_SESSION_SECRET is shorter than 32 bytes: the API's auth will not start",
    );
    expect(() => apiSessionSecret("", others)).toThrow("shorter than 32");
    // Sixteen two-byte characters are 32 bytes; fifteen and a letter, 31.
    expect(apiSessionSecret("é".repeat(16), others)).toBe("é".repeat(16));
    expect(() => apiSessionSecret(`${"é".repeat(15)}e`, others)).toThrow(
      "shorter than 32",
    );
  });

  it("refuses the web's secret, and the read tokens'", () => {
    expect(() =>
      apiSessionSecret(others.web, { web: others.web, token: undefined }),
    ).toThrow(
      "API_SESSION_SECRET is BETTER_AUTH_SECRET: the API's auth will not start",
    );
    expect(() =>
      apiSessionSecret(others.token, { web: undefined, token: others.token }),
    ).toThrow(
      "API_SESSION_SECRET is API_TOKEN_SECRET: the API's auth will not start",
    );
  });

  it("names no value in a refusal", () => {
    const secrets = [others.web, others.token, "tiny"];
    for (const secret of secrets) {
      expect(() => apiSessionSecret(secret, others)).toThrow(
        expect.objectContaining({
          message: expect.not.stringContaining(secret) as unknown,
        }),
      );
    }
  });
});

describe("the API's instance", () => {
  it("is built on the isolate's bindings, held apart from the other two keys", () => {
    // The web's key and the read tokens' are what its own is checked
    // against (`./secret`): a missing one would check against nothing.
    expect(apiAuthBindings()).toStrictEqual({
      secret: env.API_SESSION_SECRET,
      others: { web: env.BETTER_AUTH_SECRET, token: env.API_TOKEN_SECRET },
      configuredOrigin: env.BETTER_AUTH_URL,
    });
  });

  it("runs on the API's host, or on a local origin's own", () => {
    expect(apiAuthOrigin("https://dialed.run")).toBe(API_ORIGIN);
    expect(apiAuthOrigin(undefined)).toBe(API_ORIGIN);
    expect(apiAuthOrigin("http://localhost:3000")).toBe(
      "http://localhost:3000",
    );
    expect(apiAuthOrigin("http://example.test")).toBe(API_ORIGIN);
    expect(apiAuth().options.baseURL).toBe(API_ORIGIN);
  });

  it("carries the bearer plugin, signed tokens only, and no cookie plugin", () => {
    const ids = apiAuth().options.plugins.map((plugin) => plugin.id);
    expect(ids).toStrictEqual(["bearer", "ban-gate", "deletion-gate"]);
    const [carried] = apiAuth().options.plugins;
    expect(carried?.options).toStrictEqual({ requireSignature: true });
  });

  it("has no social provider", () => {
    expect(apiAuth().options.socialProviders).toBeUndefined();
  });

  it("lives thirty days, renews daily, and is capped at a year", () => {
    expect(apiAuth().options.session).toStrictEqual({
      expiresIn: 30 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
    });
    expect(API_SESSION.cap).toBe(365 * 24 * 60 * 60);
  });

  it("is built on none of the other keys, and not on a short one", () => {
    const bindings = apiAuthBindings();
    // Keys long enough to be taken, so it is the sameness that refuses.
    const others = { web: "w".repeat(40), token: "t".repeat(40) };
    expect(() =>
      buildApiAuth({ ...bindings, others, secret: others.web }),
    ).toThrow("is BETTER_AUTH_SECRET");
    expect(() =>
      buildApiAuth({ ...bindings, others, secret: others.token }),
    ).toThrow("is API_TOKEN_SECRET");
    expect(() => buildApiAuth({ ...bindings, secret: "tiny" })).toThrow(
      "shorter than 32",
    );
    expect(() => buildApiAuth({ ...bindings, secret: undefined })).toThrow(
      "is not set",
    );
  });

  it("is built once an isolate", () => {
    expect(apiAuth()).toBe(apiAuth());
  });
});

describe("the web's instance", () => {
  it("never carries the bearer plugin", () => {
    const ids = auth.options.plugins.map((plugin) => plugin.id);
    expect(ids).not.toContain("bearer");
    expect(ids).toStrictEqual([
      "tanstack-start-cookies",
      "ban-gate",
      "deletion-gate",
    ]);
  });

  it("lives a week and renews daily, said rather than defaulted", () => {
    expect(auth.options.session).toStrictEqual({
      expiresIn: WEB_SESSION.expiresIn,
      updateAge: WEB_SESSION.updateAge,
    });
    expect(WEB_SESSION).toStrictEqual({
      expiresIn: 7 * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
    });
  });

  it("hands no set-auth-token to a sign-in", async () => {
    const { email } = await account();
    const answered = await makeAccounts().api.signInEmail({
      body: { email, password: PASSWORD },
      asResponse: true,
    });
    expect(answered.status).toBe(200);
    expect(answered.headers.get("set-auth-token")).toBeNull();
  });
});

describe("the session gate, over a bearer", () => {
  it("holds a signed-in runner's bearer", async () => {
    const runner = await signedIn();
    for (const name of [
      "requireUserId",
      "verifiedUserId",
      "requireUserIdBeforeTerms",
      "requireUserIdWhileLeaving",
    ] as const) {
      const answer = await gate(asBearer(runner.bearer), name);
      if (name === "verifiedUserId") {
        // Its address is not confirmed.
        expect(answer).toStrictEqual({
          held: false,
          refusal: "EMAIL_UNCONFIRMED",
          hasCredentials: true,
        });
      } else {
        expect(answer, name).toStrictEqual(await heldBy(runner));
      }
    }
  });

  it("answers each refusal by its code, as the gate the row names decides", async () => {
    const runner = await signedIn();
    await db
      .insert(accountDeletions)
      .values({ userId: runner.userId, requestedAt: 1, purgeAfter: 2 });
    await expect(
      gate(asBearer(runner.bearer), "requireUserId"),
    ).resolves.toStrictEqual({
      held: false,
      refusal: "ACCOUNT_LEAVING",
      hasCredentials: true,
    });
    await expect(
      gate(asBearer(runner.bearer), "requireUserIdWhileLeaving"),
    ).resolves.toStrictEqual(await heldBy(runner));
  });

  it("is a bare challenge with no Authorization at all", async () => {
    await expect(gate(new Headers(), "requireUserId")).resolves.toStrictEqual({
      held: false,
      refusal: "AUTH_REQUIRED",
      hasCredentials: false,
    });
  });

  it("refuses the raw token on an instance built afresh, as well as the isolate's", async () => {
    // A fresh build, never the isolate's kept one, so this reads the
    // instance as `buildApiAuth` makes it now.
    const fresh = buildApiAuth(apiAuthBindings());
    const runner = await signedIn();
    const raw = decodeURIComponent(runner.bearer).split(".", 1)[0] ?? "";
    expect(raw).not.toBe("");
    const unsigned = await fresh.api.getSession({ headers: asBearer(raw) });
    expect(unsigned).toBeNull();
    // The signed bearer it was cut from is a session on the same instance.
    const signed = await fresh.api.getSession({
      headers: asBearer(runner.bearer),
    });
    expect(signed?.session.token).toBe(raw);
  });

  it("refuses the raw token, unsigned", async () => {
    const runner = await signedIn();
    const raw = decodeURIComponent(runner.bearer).split(".", 1)[0] ?? "";
    expect(raw).not.toBe("");
    await expect(gate(asBearer(raw), "requireUserId")).resolves.toStrictEqual(
      SIGNED_OUT,
    );
  });

  it("reads no cookie, even the web's own", async () => {
    const { cookie } = await webCookie();
    await expect(
      gate(new Headers({ cookie }), "requireUserId"),
    ).resolves.toStrictEqual({
      held: false,
      refusal: "AUTH_REQUIRED",
      hasCredentials: false,
    });
    // Beside a bearer that is no session, the cookie still counts for nothing.
    await expect(
      gate(
        new Headers({ cookie, authorization: "Bearer a.b" }),
        "requireUserId",
      ),
    ).resolves.toStrictEqual(SIGNED_OUT);
  });

  it("refuses a web cookie's value sent as a bearer: the keys differ", async () => {
    const { cookie } = await webCookie();
    const value = cookie.slice(cookie.indexOf("=") + 1);
    expect(value).toContain(".");
    await expect(gate(asBearer(value), "requireUserId")).resolves.toStrictEqual(
      SIGNED_OUT,
    );
  });

  it("is no web cookie: a bearer's value as the web's session cookie reads as signed out", async () => {
    const runner = await signedIn();
    const { cookie } = await webCookie();
    const name = cookie.slice(0, cookie.indexOf("="));
    const asCookie = new Headers({ cookie: `${name}=${runner.bearer}` });
    await expect(
      runInD1Scope(undefined, () => requestSession(asCookie)),
    ).resolves.toBeNull();
  });

  it("lives thirty days from its sign-in", async () => {
    const runner = await signedIn();
    const row = await rowOf(runner.bearer);
    expect(row).toBeDefined();
    const lived =
      (row?.expiresAt.getTime() ?? 0) - (row?.createdAt.getTime() ?? 0);
    expect(Math.abs(lived - 30 * DAY_MS)).toBeLessThanOrEqual(1000);
  });

  it("refuses a session made over a year ago, used yesterday, and ends its row", async () => {
    const runner = await signedIn();
    const row = await rowOf(runner.bearer);
    const now = Date.now();
    await db
      .update(session)
      .set({
        createdAt: new Date(now - 366 * DAY_MS),
        updatedAt: new Date(now - DAY_MS),
        expiresAt: new Date(now + 29 * DAY_MS),
      })
      .where(eq(session.id, row?.id ?? ""));
    await expect(
      gate(asBearer(runner.bearer), "requireUserId"),
    ).resolves.toStrictEqual(SIGNED_OUT);
    await expect(rowOf(runner.bearer)).resolves.toBeUndefined();
  });

  it("renews a session at 364 days only to its cap", async () => {
    const runner = await signedIn();
    const row = await rowOf(runner.bearer);
    const made = new Date(
      Math.floor((Date.now() - 364 * DAY_MS) / 1000) * 1000,
    );
    // Due for renewal: a renewal would otherwise run thirty days from now.
    await db
      .update(session)
      .set({ createdAt: made, expiresAt: new Date(Date.now() + DAY_MS / 2) })
      .where(eq(session.id, row?.id ?? ""));
    await expect(
      gate(asBearer(runner.bearer), "requireUserId"),
    ).resolves.toStrictEqual(await heldBy(runner));
    const renewed = await rowOf(runner.bearer);
    expect(renewed?.expiresAt.getTime()).toBe(made.getTime() + 365 * DAY_MS);
  });

  it("answers a gone row, a wrong signature, an expired row and one past the cap alike", async () => {
    const answers = [];
    const gone = await signedIn();
    const goneRow = await rowOf(gone.bearer);
    await db.delete(session).where(eq(session.id, goneRow?.id ?? ""));
    answers.push(await gate(asBearer(gone.bearer), "requireUserId"));

    const forged = await signedIn();
    const [token = ""] = decodeURIComponent(forged.bearer).split(".", 1);
    answers.push(await gate(asBearer(`${token}.forged`), "requireUserId"));

    const expired = await signedIn();
    const expiredRow = await rowOf(expired.bearer);
    await db
      .update(session)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(session.id, expiredRow?.id ?? ""));
    answers.push(await gate(asBearer(expired.bearer), "requireUserId"));

    const capped = await signedIn();
    const cappedRow = await rowOf(capped.bearer);
    await db
      .update(session)
      .set({ createdAt: new Date(Date.now() - 366 * DAY_MS) })
      .where(eq(session.id, cappedRow?.id ?? ""));
    answers.push(await gate(asBearer(capped.bearer), "requireUserId"));

    expect(answers).toStrictEqual([
      SIGNED_OUT,
      SIGNED_OUT,
      SIGNED_OUT,
      SIGNED_OUT,
    ]);
  });
});

describe("sessionGateOver", () => {
  it("throws on what is not a refusal, for the frame to report", async () => {
    const broken = sessionGateOver(() => {
      throw new Error("API_SESSION_SECRET is not set");
    });
    await expect(broken(asBearer("a.b"), "requireUserId")).rejects.toThrow(
      "API_SESSION_SECRET is not set",
    );

    const failing = sessionGateOver(() => ({
      session: () => Promise.reject(new Error("D1 is down")),
      auth: apiAuth(),
    }));
    await expect(failing(asBearer("a.b"), "requireUserId")).rejects.toThrow(
      "D1 is down",
    );
  });

  it("hands the side the bearer alone", async () => {
    const seen: Headers[] = [];
    const watched = sessionGateOver(() => ({
      session: (headers) => {
        seen.push(headers);
        // A bearer no session answers: the instance's own "none".
        return apiAuth().api.getSession({ headers });
      },
      auth: apiAuth(),
    }));
    await watched(
      new Headers({
        authorization: "Bearer a.b",
        cookie: "c=d",
        "x-other": "e",
      }),
      "requireUserId",
    );
    // No bearer at all: the side is handed no Authorization either.
    await watched(new Headers({ cookie: "c=d" }), "requireUserId");
    expect(seen.map((headers) => Object.fromEntries(headers))).toStrictEqual([
      { authorization: "Bearer a.b" },
      {},
    ]);
  });

  it("throws on a session gone between its gate and its id, for the frame to report", async () => {
    const runner = await signedIn();
    let reads = 0;
    const vanishing = sessionGateOver(() => ({
      // The gate's read finds the session; the next, for its id, a bearer
      // no session answers.
      session: (headers) => {
        reads += 1;
        return apiAuth().api.getSession({
          headers: reads === 1 ? headers : new Headers(),
        });
      },
      auth: apiAuth(),
    }));
    await expect(
      vanishing(asBearer(runner.bearer), "requireUserId"),
    ).rejects.toThrow("a gate held a session that has no id");
    expect(reads).toBe(2);
  });
});

const made = (ago: number) => ({
  session: { id: "row", createdAt: new Date(Date.now() - ago) },
});

/**
 * The instance's own "no session", as a read with no bearer answers it.
 * Read inside a test, never as the file loads: an instance that will not
 * build then fails the test rather than the file.
 */
async function none() {
  const found = await apiAuth().api.getSession({ headers: new Headers() });
  if (found !== null) throw new Error("a session with no bearer");
  return found;
}

/**
 * A read that throws `thrown`, then finds a session inside its cap: a
 * second read would answer it rather than the throw.
 */
function throwsOnce(thrown: Error) {
  const reads: Headers[] = [];
  return {
    reads,
    read: (headers: Headers) => {
      reads.push(headers);
      return reads.length === 1
        ? Promise.reject(thrown)
        : Promise.resolve(made(0));
    },
  };
}

describe("cappedSessions", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("passes a session inside its cap, and none at all, without ending anything", async () => {
    const ended: string[] = [];
    const end = (id: string) => {
      ended.push(id);
      return Promise.resolve();
    };
    const inside = made(1000);
    await expect(
      cappedSessions(() => Promise.resolve(inside), 10, end)(asBearer("a")),
    ).resolves.toBe(inside);
    await expect(
      cappedSessions(none, 10, end)(asBearer("a")),
    ).resolves.toBeNull();
    expect(ended).toStrictEqual([]);
  });

  it("ends a session at its cap to the millisecond, then answers what a read finds", async () => {
    // One moment for the session's age and the gate's check: on a running
    // clock the boundary is met only when both land in one millisecond.
    vi.spyOn(Date, "now").mockReturnValue(Date.now());
    const ended: string[] = [];
    const end = (id: string) => {
      ended.push(id);
      return Promise.resolve();
    };
    // The row is there until it is ended, and gone after.
    const read = () =>
      ended.length === 0 ? Promise.resolve(made(10_000)) : none();
    await expect(
      cappedSessions(read, 10, end)(asBearer("a")),
    ).resolves.toBeNull();
    expect(ended).toStrictEqual(["row"]);
  });

  it("reads again a session ended while it was renewed, and finds none", async () => {
    let reads = 0;
    const read = () => {
      reads += 1;
      // Better Auth's answer when the row went between its read and its
      // renewal, then a read that finds none.
      return reads === 1
        ? Promise.reject(new APIError("UNAUTHORIZED"))
        : none();
    };
    await expect(
      cappedSessions(read, 10, () => Promise.resolve())(asBearer("a")),
    ).resolves.toBeNull();
    expect(reads).toBe(2);
  });

  it("throws anything else a read throws, a 401 that is no APIError among it, and reads no more", async () => {
    for (const thrown of [
      new APIError("FORBIDDEN"),
      new APIError("INTERNAL_SERVER_ERROR"),
      Object.assign(new Error("not Better Auth's"), { status: "UNAUTHORIZED" }),
    ]) {
      const once = throwsOnce(thrown);
      await expect(
        cappedSessions(once.read, 10, () => Promise.resolve())(asBearer("a")),
      ).rejects.toBe(thrown);
      expect(once.reads).toHaveLength(1);
    }
  });

  it("is held once per request by its bearer", async () => {
    let reads = 0;
    const read = cappedSessions(
      () => {
        reads += 1;
        return Promise.resolve(made(0));
      },
      10,
      () => Promise.resolve(),
    );
    await runInD1Scope(undefined, async () => {
      await read(asBearer("a"));
      await read(asBearer("a"));
    });
    expect(reads).toBe(1);
  });
});
