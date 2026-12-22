import { eq } from "drizzle-orm";
import { describe, expect, it, vi, type Mock } from "vitest";

import { session } from "../../src/db/schema-auth";
import { accountDeletions, userProfiles } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { API_ORIGIN } from "../../src/lib/api-origin";
import { apiDeps, serveApi } from "../../src/modules/api";
import {
  FORWARDED_HEADERS,
  FORWARDED_PATHS,
  forwardedRequest,
  forwardSignIn,
  refusalOf,
  retryAfterOf,
  type ForwardTarget,
} from "../../src/modules/api/auth-forward";
import { Refused, WithBearer } from "../../src/modules/api/answers";
import { operationRows } from "../../src/modules/api/operation-rows";
import { isJsonType, openOperation } from "../../src/modules/api/operations";
import type { ApiDeps } from "../../src/modules/api/serve";
import { sessionView } from "../../src/modules/api/session-view";
import { apiSignedOutSchema } from "../../src/lib/contracts/api-v1/auth";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { endApiSessionOf } from "../../src/modules/auth/api-sessions";
import {
  SIGN_IN_TRIES,
  SIGN_IN_WINDOW_S,
} from "../../src/lib/contracts/access";
import { CLOSED_AUTH_PATHS } from "../../src/modules/auth/closed-paths";
import { account, PASSWORD, rowOf, signedIn } from "../auth/app-sessions";
import { z } from "zod";

/**
 * The app's session rows through the real frame and the API's own
 * instance (design 370 §A3): sign-in's forwarder and what it hands back,
 * its refusals and its limits, `GET /v1/session`, sign-out, the alike
 * answers, and what a 500 reports.
 */
const db = primaryCoreDb();

const DAY_MS = 24 * 60 * 60 * 1000;

/**
The Worker's deps, with the reporter watched.
*/
function deps(): ApiDeps & { report: Mock<ApiDeps["report"]> } {
  return { ...apiDeps(), report: vi.fn<ApiDeps["report"]>() };
}

/**
A sign-in on the API's host, from `ip` as Cloudflare's edge names it.
*/
function signInRequest(
  body: unknown,
  headers: Readonly<Record<string, string>> = {},
): Request {
  return new Request(`${API_ORIGIN}/v1/auth/sign-in/email`, {
    method: "POST",
    // An address of its own, as Cloudflare's edge always names one: with
    // none, every sign-in in the file would share one limiter count.
    headers: {
      "content-type": "application/json",
      "cf-connecting-ip": anAddress(),
      ...headers,
    },
    body: JSON.stringify(body),
  });
}

/**
A request to `path` on the API's host with `bearer`.
*/
function withBearer(path: string, method: string, bearer: string): Request {
  return new Request(`${API_ORIGIN}${path}`, {
    method,
    headers: { authorization: `Bearer ${bearer}` },
  });
}

/**
Everything a caller can read of an answer.
*/
async function seen(response: Response) {
  return {
    status: response.status,
    challenge: response.headers.get("www-authenticate"),
    type: response.headers.get("content-type"),
    body: await response.text(),
  };
}

/**
A fresh address for the limiter, so no other test's tries count.
*/
function anAddress(): string {
  const parts = Array.from(crypto.getRandomValues(new Uint8Array(3)), String);
  return dotted("10", ...parts);
}

/**
An address a caller claims in X-Forwarded-For.
*/
function claimed(last: string): string {
  return dotted("1", "1", "1", last);
}

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

/**
Four parts as a dotted address, built so no literal address sits in a test.
*/
function dotted(...parts: readonly string[]): string {
  return parts.join(".");
}

/**
The status of a sign-in for a nobody, from `ip` with `forwarded` as the
X-Forwarded-For it claims.
*/
async function statusFrom(ip: string, forwarded: string): Promise<number> {
  const answered = await serveApi(
    signInRequest(
      { email: `nobody-${forwarded}@example.test`, password: PASSWORD },
      { "cf-connecting-ip": ip, "x-forwarded-for": forwarded },
    ),
    deps(),
  );
  return answered.status;
}

/**
What a caller sees of `method path` with `bearer`.
*/
async function seenWith(path: string, method: string, bearer: string) {
  const answered = await serveApi(withBearer(path, method, bearer), deps());
  return seen(answered);
}

/**
The id of the session row `bearer` names.
*/
async function rowIdOf(bearer: string): Promise<string> {
  const row = await rowOf(bearer);
  return row?.id ?? "";
}

describe("POST /v1/auth/sign-in/email", () => {
  it("signs in: the user in the body, the bearer in set-auth-token, no cookie", async () => {
    const { userId, email } = await account();
    const answered = await serveApi(
      signInRequest({ email, password: PASSWORD }),
      deps(),
    );
    expect(answered.status).toBe(200);
    const bearer = answered.headers.get("set-auth-token");
    expect(bearer).toMatch(/\./u);
    expect(answered.headers.get("set-cookie")).toBeNull();
    const body: unknown = await answered.json();
    expect(body).toStrictEqual({
      user: { id: userId, email, emailConfirmed: false },
    });
    // The raw token is no member of the body.
    const raw = decodeURIComponent(bearer ?? "").split(".", 1)[0] ?? "";
    expect(JSON.stringify(body)).not.toContain(raw);
  });

  it("hands back a bearer GET /v1/session holds", async () => {
    const { userId, email } = await account();
    const signed = await serveApi(
      signInRequest({ email, password: PASSWORD }),
      deps(),
    );
    const bearer = signed.headers.get("set-auth-token") ?? "";
    const answered = await serveApi(
      withBearer("/v1/session", "GET", bearer),
      deps(),
    );
    expect(answered.status).toBe(200);
    await expect(answered.json()).resolves.toStrictEqual({
      user: { id: userId, email, emailConfirmed: false, hasPassword: true },
    });
  });

  it("answers an unknown address and a wrong password alike", async () => {
    const { email } = await account();
    const unknown = await serveApi(
      signInRequest({ email: `nobody-${email}`, password: PASSWORD }),
      deps(),
    );
    const wrong = await serveApi(
      signInRequest({ email, password: `${PASSWORD}-not` }),
      deps(),
    );
    const [one, other] = [await seen(unknown), await seen(wrong)];
    expect(one).toStrictEqual(other);
    expect(one.status).toBe(401);
    expect(one.challenge).toBe("Bearer");
    expect(JSON.parse(one.body)).toMatchObject({ code: "CREDENTIALS_REFUSED" });
  });

  it("answers an account whose purge has started as a wrong password", async () => {
    const { userId, email } = await account();
    await db.insert(accountDeletions).values({
      userId,
      requestedAt: 1,
      purgeAfter: 2,
      purgeStartedAt: 3,
    });
    const answered = await serveApi(
      signInRequest({ email, password: PASSWORD }),
      deps(),
    );
    expect(answered.status).toBe(401);
    await expect(answered.json()).resolves.toMatchObject({
      code: "CREDENTIALS_REFUSED",
    });
  });

  it("says a banned account is closed only once its password is right", async () => {
    const { userId, email } = await account();
    await db
      .insert(userProfiles)
      .values({ userId, bannedAt: 1 })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { bannedAt: 1 },
      });
    const wrong = await serveApi(
      signInRequest({ email, password: `${PASSWORD}-not` }),
      deps(),
    );
    await expect(wrong.json()).resolves.toMatchObject({
      code: "CREDENTIALS_REFUSED",
    });
    const right = await serveApi(
      signInRequest({ email, password: PASSWORD }),
      deps(),
    );
    expect(right.status).toBe(403);
    await expect(right.json()).resolves.toMatchObject({
      code: "ACCOUNT_UNAVAILABLE",
    });
    expect(right.headers.get("set-auth-token")).toBeNull();
  });

  it("refuses a body with any other member, and reads none past its fields", async () => {
    const { email } = await account();
    const answered = await serveApi(
      signInRequest({ email, password: PASSWORD, rememberMe: false }),
      deps(),
    );
    expect(answered.status).toBe(400);
    await expect(answered.json()).resolves.toMatchObject({
      code: "INVALID_REQUEST",
    });
  });

  it("counts tries per address, Cloudflare's, whatever X-Forwarded-For says", async () => {
    const first = anAddress();
    const second = anAddress();
    // Better Auth's limit on sign-in: three in ten seconds an address.
    const fromFirst = [
      await statusFrom(first, claimed("1")),
      await statusFrom(first, claimed("2")),
      await statusFrom(first, claimed("3")),
      await statusFrom(first, claimed("4")),
    ];
    expect(fromFirst).toStrictEqual([401, 401, 401, 429]);
    // Another address is counted apart.
    expect(await statusFrom(second, claimed("4"))).toBe(401);
  });

  it("answers the limit as the catalog's RATE_LIMITED", async () => {
    const ip = anAddress();
    let last = new Response();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      last = await serveApi(
        signInRequest(
          { email: "nobody@example.test", password: PASSWORD },
          { "cf-connecting-ip": ip },
        ),
        deps(),
      );
    }
    expect(last.status).toBe(429);
    await expect(last.json()).resolves.toMatchObject({ code: "RATE_LIMITED" });
    // Better Auth's window on sign-in is ten seconds, not the minute.
    const wait = Number(last.headers.get("retry-after"));
    expect(wait).toBeGreaterThanOrEqual(1);
    expect(wait).toBeLessThanOrEqual(10);
  });

  it("answers a limit that says no wait with the token limiter's minute", async () => {
    const row = openOperation({
      id: "sign-in",
      method: "GET",
      path: "/v1/limited",
      params: z.strictObject({}),
      query: z.strictObject({}),
      problems: ["RATE_LIMITED"],
      response: z.unknown(),
      run: () => new Refused("RATE_LIMITED"),
    });
    const answered = await serveApi(new Request(`${API_ORIGIN}/v1/limited`), {
      ...deps(),
      operations: [row],
    });
    expect(answered.status).toBe(429);
    expect(answered.headers.get("retry-after")).toBe("60");
  });

  it("answers the account's own limit with the rest of its window (#2034)", async () => {
    const email = `nobody-${newUlid().toLowerCase()}@example.test`;
    let last = new Response();
    // An address of its own each time, so only the account's count fills.
    for (let attempt = 0; attempt <= SIGN_IN_TRIES; attempt += 1) {
      last = await serveApi(
        signInRequest({ email, password: PASSWORD }),
        deps(),
      );
    }
    expect(last.status).toBe(429);
    const wait = Number(last.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(60);
    expect(wait).toBeLessThanOrEqual(SIGN_IN_WINDOW_S);
  });
});

describe("a body that is not sent as JSON", () => {
  it("is refused before it is read, and sign-in is never asked", async () => {
    const { email } = await account();
    const run = vi.fn(() => Promise.resolve({}));
    const row = openOperation({
      id: "sign-in",
      method: "POST",
      path: "/v1/auth/sign-in/email",
      params: z.strictObject({}),
      query: z.strictObject({}),
      body: z.strictObject({ email: z.string(), password: z.string() }),
      response: z.unknown(),
      run,
    });
    const credentials = JSON.stringify({ email, password: PASSWORD });
    for (const type of [
      "text/plain",
      "text/plain;charset=UTF-8",
      "application/x-www-form-urlencoded",
      "multipart/form-data; boundary=x",
      "application/jsonx",
    ]) {
      const answered = await serveApi(
        new Request(`${API_ORIGIN}/v1/auth/sign-in/email`, {
          method: "POST",
          headers: { "content-type": type },
          body: credentials,
        }),
        { ...deps(), operations: [row] },
      );
      expect(answered.status, type).toBe(400);
      await expect(answered.json()).resolves.toMatchObject({
        code: "INVALID_REQUEST",
        issues: [{ path: [], code: "invalid_type" }],
      });
    }
    // With no type at all, too.
    const untyped = await serveApi(
      new Request(`${API_ORIGIN}/v1/auth/sign-in/email`, {
        method: "POST",
        body: new Blob([credentials]),
      }),
      { ...deps(), operations: [row] },
    );
    expect(untyped.status).toBe(400);
    expect(run).not.toHaveBeenCalled();
  });

  it("makes no session through the real row", async () => {
    const { userId, email } = await account();
    const answered = await serveApi(
      new Request(`${API_ORIGIN}/v1/auth/sign-in/email`, {
        method: "POST",
        headers: { "content-type": "text/plain" },
        body: JSON.stringify({ email, password: PASSWORD }),
      }),
      deps(),
    );
    expect(answered.status).toBe(400);
    expect(answered.headers.get("set-auth-token")).toBeNull();
    const rows = await db
      .select({ id: session.id })
      .from(session)
      .where(eq(session.userId, userId));
    expect(rows).toStrictEqual([]);
  });

  it("is told apart by its media type alone, in any case, whatever its parameters", () => {
    for (const type of [
      "application/json",
      "Application/JSON",
      "application/json; charset=utf-8",
      " application/json ;charset=UTF-8",
    ]) {
      expect(isJsonType(type), type).toBe(true);
    }
    for (const type of [
      undefined,
      "",
      "text/plain",
      "application/jsonx",
      "application/json-patch+json",
      "text/json",
      "application/x-json; application/json",
    ]) {
      expect(isJsonType(type), String(type)).toBe(false);
    }
  });
});

/**
An API instance that answers sign-in with `body` as text, at `status`.
*/
function answering(body: string, status: number): ForwardTarget {
  return {
    handler: () => Promise.resolve(new Response(body, { status })),
    options: { baseURL: API_ORIGIN },
  };
}

/**
Ends no session: for an answer that made none, or none a test asks about.
*/
const ended = () => Promise.resolve();

/**
Signs in through an instance that answers `id` and `email` as its user.
*/
function signInAs(id: string, email: string) {
  return forwardSignIn(
    {
      handler: () =>
        Promise.resolve(
          Response.json(
            { user: { id, email, emailVerified: true } },
            { headers: { "set-auth-token": "raw-token.sig" } },
          ),
        ),
      options: { baseURL: API_ORIGIN },
    },
    { email: "runner@example.test", password: PASSWORD },
    undefined,
    ended,
  );
}

/**
The session rows `userId` has.
*/
async function sessionsOf(userId: string) {
  return db.select().from(session).where(eq(session.userId, userId));
}

describe("the forwarder", () => {
  const target: ForwardTarget = {
    handler: () => Promise.reject(new Error("not sent")),
    options: { baseURL: API_ORIGIN },
  };
  const credentials = { email: "runner@example.test", password: PASSWORD };
  const waiting = (code: string, status: number) =>
    forwardSignIn(
      {
        ...target,
        handler: () =>
          Promise.resolve(
            Response.json(
              { code },
              { status, headers: { "x-retry-after": "30" } },
            ),
          ),
      },
      credentials,
      undefined,
      ended,
    );

  it("reaches sign-in alone, a path the web's router also serves", () => {
    expect(FORWARDED_PATHS).toStrictEqual(["/sign-in/email"]);
    for (const path of FORWARDED_PATHS) {
      expect(CLOSED_AUTH_PATHS).not.toContain(path);
    }
  });

  it("sends a fixed path, the fixed headers and the parsed fields alone", async () => {
    const edge = dotted("10", "0", "0", "1");
    const sent = forwardedRequest(target, "/sign-in/email", credentials, edge);
    expect(sent.method).toBe("POST");
    expect(sent.url).toBe(`${API_ORIGIN}/api/auth/sign-in/email`);
    const fields = Object.fromEntries(sent.headers);
    expect(fields).toStrictEqual({
      "content-type": "application/json",
      "cf-connecting-ip": edge,
    });
    expect(Object.keys(fields).toSorted(byName)).toStrictEqual(
      [...FORWARDED_HEADERS].toSorted(byName),
    );
    await expect(sent.json()).resolves.toStrictEqual(credentials);
  });

  it("sends no address when the edge named none, and never an Origin", () => {
    const sent = forwardedRequest(
      target,
      "/sign-in/email",
      credentials,
      undefined,
    );
    expect(Object.fromEntries(sent.headers)).toStrictEqual({
      "content-type": "application/json",
    });
    expect(sent.headers.has("origin")).toBe(false);
  });

  it("takes back the user and the bearer, and nothing else of the answer", async () => {
    const answer = Response.json(
      {
        redirect: false,
        token: "raw-token",
        url: undefined,
        user: {
          id: "u1",
          email: "runner@example.test",
          emailVerified: true,
          name: "",
          image: "avatar.png",
        },
      },
      { headers: { "set-auth-token": "raw-token.sig", "set-cookie": "a=b" } },
    );
    const answered = await forwardSignIn(
      { ...target, handler: () => Promise.resolve(answer) },
      credentials,
      undefined,
      ended,
    );
    expect(answered).toStrictEqual(
      new WithBearer(
        {
          user: {
            id: "u1",
            email: "runner@example.test",
            emailConfirmed: true,
          },
        },
        "raw-token.sig",
      ),
    );
  });

  it("reads the user's id and address no further than the contract takes", async () => {
    const id = "u".repeat(64);
    const email = `${"a".repeat(254 - 13)}@example.test`;
    await expect(signInAs(id, email)).resolves.toBeInstanceOf(WithBearer);
    await expect(signInAs(`${id}u`, email)).rejects.toBeInstanceOf(z.ZodError);
    await expect(signInAs(id, `a${email}`)).rejects.toBeInstanceOf(z.ZodError);
  });

  it("throws on a sign-in that answers no bearer", async () => {
    const answer = Response.json({
      user: { id: "u1", email: "runner@example.test", emailVerified: true },
    });
    await expect(
      forwardSignIn(
        { ...target, handler: () => Promise.resolve(answer) },
        credentials,
        undefined,
        ended,
      ),
    ).rejects.toThrow("sign-in answered no bearer");
  });

  it("throws on a refusal its table does not know, naming the status alone", async () => {
    const answer = Response.json(
      { code: "SOMETHING_ELSE", message: PASSWORD },
      { status: 400 },
    );
    const thrown = forwardSignIn(
      { ...target, handler: () => Promise.resolve(answer) },
      credentials,
      undefined,
      ended,
    );
    await expect(thrown).rejects.toThrow("sign-in answered 400");
    await expect(thrown).rejects.not.toThrow(PASSWORD);
  });

  it("hands on a wait for the limit alone, never another refusal's", async () => {
    await expect(waiting("ANY", 429)).resolves.toStrictEqual(
      new Refused("RATE_LIMITED", 30),
    );
    await expect(
      waiting("INVALID_EMAIL_OR_PASSWORD", 401),
    ).resolves.toStrictEqual(new Refused("CREDENTIALS_REFUSED"));
  });

  it("reads a refusal whose body is not JSON by its status alone", async () => {
    await expect(
      forwardSignIn(answering("busy", 429), credentials, undefined, ended),
    ).resolves.toStrictEqual(new Refused("RATE_LIMITED"));
    await expect(
      forwardSignIn(answering("<html>", 401), credentials, undefined, ended),
    ).rejects.toThrow("sign-in answered 401");
  });

  it.each([
    {
      what: "no bearer, by the token its body names",
      body: {
        token: "raw-token",
        user: { id: "u1", email: "a@example.test", emailVerified: true },
      },
      headers: {},
      thrown: "sign-in answered no bearer",
    },
    {
      what: "a body that is no user, by its bearer's token",
      body: { token: "another" },
      headers: { "set-auth-token": "raw-token.sig" },
      thrown: "user",
    },
    {
      what: "a user with no id",
      body: { user: { id: "", email: "a@example.test", emailVerified: true } },
      headers: { "set-auth-token": "raw-token.sig" },
      thrown: "id",
    },
    {
      what: "a user with no address",
      body: { user: { id: "u1", email: "", emailVerified: true } },
      headers: { "set-auth-token": "raw-token.sig" },
      thrown: "email",
    },
  ])("ends the session of $what, then throws", async (answer) => {
    const endSession = vi.fn<(token: string) => Promise<void>>(ended);
    await expect(
      forwardSignIn(
        {
          ...target,
          handler: () =>
            Promise.resolve(
              Response.json(answer.body, { headers: answer.headers }),
            ),
        },
        credentials,
        undefined,
        endSession,
      ),
    ).rejects.toThrow(answer.thrown);
    expect(endSession.mock.calls).toStrictEqual([["raw-token"]]);
  });

  it("ends nothing when the answer names no session", async () => {
    const endSession = vi.fn<(token: string) => Promise<void>>(ended);
    await expect(
      forwardSignIn(answering("{}", 200), credentials, undefined, endSession),
    ).rejects.toBeInstanceOf(z.ZodError);
    expect(endSession).not.toHaveBeenCalled();
  });

  it("leaves no row of a session it could not hand on, and no other's gone (#2035)", async () => {
    const runner = await signedIn();
    const other = await signedIn();
    await expect(
      forwardSignIn(
        {
          ...target,
          handler: () =>
            Promise.resolve(
              Response.json(
                {},
                { headers: { "set-auth-token": runner.bearer } },
              ),
            ),
        },
        credentials,
        undefined,
        endApiSessionOf,
      ),
    ).rejects.toBeInstanceOf(z.ZodError);
    expect(await sessionsOf(runner.userId)).toStrictEqual([]);
    expect(await sessionsOf(other.userId)).toHaveLength(1);
  });

  it("says when a limit lets a try through, as the limit that refused says", () => {
    const said = (wait: string) => new Headers({ "x-retry-after": wait });
    expect(retryAfterOf(said("7"), {})).toBe(7);
    expect(retryAfterOf(said("0"), {})).toBe(1);
    expect(retryAfterOf(said("999999"), {})).toBe(999_999);
    expect(retryAfterOf(said("1000000"), {})).toBeUndefined();
    expect(retryAfterOf(said("7s"), {})).toBeUndefined();
    expect(retryAfterOf(said("s7"), {})).toBeUndefined();
    expect(retryAfterOf(new Headers(), undefined)).toBeUndefined();
    const until = nowSeconds() + 600;
    const wait = retryAfterOf(new Headers(), { until });
    expect(wait).toBeGreaterThan(590);
    expect(wait).toBeLessThanOrEqual(600);
    expect(retryAfterOf(new Headers(), { until: 1 })).toBe(1);
  });

  it("maps each refusal by status and code", () => {
    expect(refusalOf(401, { code: "INVALID_EMAIL_OR_PASSWORD" })).toBe(
      "CREDENTIALS_REFUSED",
    );
    expect(refusalOf(403, { code: "ACCOUNT_CLOSED" })).toBe(
      "ACCOUNT_UNAVAILABLE",
    );
    expect(refusalOf(429, undefined)).toBe("RATE_LIMITED");
    expect(refusalOf(429, { code: "SIGN_IN_LIMITED" })).toBe("RATE_LIMITED");
    expect(refusalOf(401, { code: "ACCOUNT_CLOSED" })).toBeUndefined();
    expect(
      refusalOf(403, { code: "INVALID_EMAIL_OR_PASSWORD" }),
    ).toBeUndefined();
    expect(refusalOf(401, {})).toBeUndefined();
    expect(refusalOf(401, "INVALID_EMAIL_OR_PASSWORD")).toBeUndefined();
    expect(new Refused("RATE_LIMITED").code).toBe("RATE_LIMITED");
  });
});

describe("what a 500 off a token's row reports", () => {
  it("is the row and the error's class: no password, no bearer, no body", async () => {
    const leaky = new Error(`refused ${PASSWORD} with Bearer abc.def`);
    const row = openOperation({
      id: "sign-in",
      method: "POST",
      path: "/v1/auth/sign-in/email",
      params: z.strictObject({}),
      query: z.strictObject({}),
      body: z.strictObject({ email: z.string(), password: z.string() }),
      response: z.unknown(),
      run: ({ body, connectingIp }) =>
        forwardSignIn(
          {
            handler: () => Promise.reject(leaky),
            options: { baseURL: API_ORIGIN },
          },
          body,
          connectingIp,
          ended,
        ),
    });
    const watched = { ...deps(), operations: [row] };
    const answered = await serveApi(
      signInRequest(
        { email: "runner@example.test", password: PASSWORD },
        { authorization: "Bearer abc.def" },
      ),
      watched,
    );
    expect(answered.status).toBe(500);
    expect(watched.report).toHaveBeenCalledTimes(1);
    const [reported, context] = watched.report.mock.calls[0] ?? [];
    expect(reported).toBeInstanceOf(Error);
    expect(reported).not.toBe(leaky);
    expect(reported).toMatchObject({ message: "Error on an API row" });
    expect(context).toStrictEqual({ surface: "api", operation: "sign-in" });
    const text = JSON.stringify([String(reported), context]);
    for (const secret of [PASSWORD, "abc.def", "runner@example.test"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("names a thrown value that is not an Error by its type", async () => {
    const row = openOperation({
      id: "meta-like",
      method: "GET",
      path: "/v1/thrown",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: z.unknown(),
      // An abort's reason is thrown as it is, here a string: a non-Error
      // from the platform, as far code can throw one.
      run: () => {
        AbortSignal.abort(PASSWORD).throwIfAborted();
        return {};
      },
    });
    const watched = { ...deps(), operations: [row] };
    await serveApi(new Request(`${API_ORIGIN}/v1/thrown`), watched);
    expect(watched.report.mock.calls[0]?.[0]).toMatchObject({
      message: "string on an API row",
    });
  });
});

describe("GET /v1/session and POST /v1/auth/sign-out", () => {
  it("are the session rows, with the gates they name", () => {
    const rows = operationRows().filter(({ id }) =>
      ["sign-in", "sign-out", "session"].includes(id),
    );
    expect(
      rows.map((row) => ({
        id: row.id,
        method: row.method,
        path: row.path,
        scheme: row.scheme,
        gate: row.scheme === "session" ? row.gate : undefined,
        takesBody: row.body !== undefined,
      })),
    ).toStrictEqual([
      {
        id: "sign-in",
        method: "POST",
        path: "/v1/auth/sign-in/email",
        scheme: "none",
        gate: undefined,
        takesBody: true,
      },
      {
        id: "sign-out",
        method: "POST",
        path: "/v1/auth/sign-out",
        scheme: "session",
        gate: "requireUserIdWhileLeaving",
        takesBody: false,
      },
      {
        id: "session",
        method: "GET",
        path: "/v1/session",
        scheme: "session",
        gate: "requireUserIdBeforeTerms",
        takesBody: false,
      },
    ]);
  });

  it("answers sign-out as signedOut: true, and nothing else", () => {
    const schema = apiSignedOutSchema();
    expect(schema.parse({ signedOut: true })).toStrictEqual({
      signedOut: true,
    });
    for (const body of [{ signedOut: false }, {}, { signedOut: true, x: 1 }]) {
      expect(schema.safeParse(body).success, JSON.stringify(body)).toBe(false);
    }
  });

  it("throws on a session whose account is gone, never answering it", async () => {
    await expect(
      sessionView({
        session: { userId: "no-such-runner", sessionId: "no-such-session" },
      }),
    ).rejects.toThrow("a session whose account is gone");
  });

  it("signs out the bearer's session alone; the next call is AUTH_REQUIRED", async () => {
    const runner = await signedIn();
    const elsewhere = await signedIn();
    const out = await serveApi(
      withBearer("/v1/auth/sign-out", "POST", runner.bearer),
      deps(),
    );
    expect(out.status).toBe(200);
    await expect(out.json()).resolves.toStrictEqual({ signedOut: true });
    await expect(rowOf(runner.bearer)).resolves.toBeUndefined();
    const after = await serveApi(
      withBearer("/v1/session", "GET", runner.bearer),
      deps(),
    );
    expect(after.status).toBe(401);
    await expect(after.json()).resolves.toMatchObject({
      code: "AUTH_REQUIRED",
    });
    // Another session goes on.
    const other = await serveApi(
      withBearer("/v1/session", "GET", elsewhere.bearer),
      deps(),
    );
    expect(other.status).toBe(200);
  });

  it("lets a leaving runner sign out, and tells them so on /v1/session", async () => {
    const runner = await signedIn();
    await db
      .insert(accountDeletions)
      .values({ userId: runner.userId, requestedAt: 1, purgeAfter: 2 });
    const viewed = await serveApi(
      withBearer("/v1/session", "GET", runner.bearer),
      deps(),
    );
    expect(viewed.status).toBe(403);
    await expect(viewed.json()).resolves.toMatchObject({
      code: "ACCOUNT_LEAVING",
    });
    const out = await serveApi(
      withBearer("/v1/auth/sign-out", "POST", runner.bearer),
      deps(),
    );
    expect(out.status).toBe(200);
  });

  it.each([
    ["GET", "/v1/session"],
    ["POST", "/v1/auth/sign-out"],
  ])(
    "%s %s answers a gone row, a wrong signature, an expired row and one past the cap alike",
    async (method, path) => {
      const answers = [];
      const gone = await signedIn();
      const goneId = await rowIdOf(gone.bearer);
      await db.delete(session).where(eq(session.id, goneId));
      answers.push(await seenWith(path, method, gone.bearer));

      const forged = await signedIn();
      const [token = ""] = decodeURIComponent(forged.bearer).split(".", 1);
      answers.push(await seenWith(path, method, `${token}.forged`));

      const expired = await signedIn();
      const expiredId = await rowIdOf(expired.bearer);
      await db
        .update(session)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(session.id, expiredId));
      answers.push(await seenWith(path, method, expired.bearer));

      const capped = await signedIn();
      const cappedId = await rowIdOf(capped.bearer);
      await db
        .update(session)
        .set({ createdAt: new Date(Date.now() - 366 * DAY_MS) })
        .where(eq(session.id, cappedId));
      answers.push(await seenWith(path, method, capped.bearer));

      const [first] = answers;
      expect(first?.status).toBe(401);
      expect(first?.challenge).toBe('Bearer error="invalid_token"');
      expect(answers).toStrictEqual([first, first, first, first]);
    },
  );
});
