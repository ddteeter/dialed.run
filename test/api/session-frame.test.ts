import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { env, primaryCoreDb } from "../../src/env";
import { API_TOKEN_PREFIX } from "../../src/lib/contracts/api-tokens";
import {
  API_PROBLEMS,
  apiProblemSchema,
  problemType,
  type ApiProblemCode,
} from "../../src/lib/contracts/api-v1/problems";
import type {
  SessionAnswer,
  SessionGateName,
  SessionRefusal,
} from "../../src/lib/contracts/api-v1/sessions";
import { apiDeps } from "../../src/modules/api/deps";
import { operations } from "../../src/modules/api/operation-table";
import {
  openOperation,
  sessionOperation,
  tokenOperation,
  type Operation,
} from "../../src/modules/api/operations";
import { serveApi, type ApiDeps } from "../../src/modules/api/serve";
import { refusalMemory, tokenHolder } from "../../src/modules/auth/api-tokens";
import { mintApiToken } from "../../src/modules/auth/api-tokens/token";
import {
  AUTH_BODY_LIMIT,
  OTHER_BODY_LIMIT,
} from "../../src/modules/ops/edge/body-cap";
import { streamOf, watchedBody } from "../body-streams";
import { ANY_BODY, ANY_SCOPED } from "./helpers";

/**
 * The session frame (design 370 §A2): the path, then the method, then the
 * row's gate, then its parameters, query and body, then its handler. A
 * row names its method; a token row is a `GET`; a `session` row asks the
 * session gate, which answers by value; a body is read only by a row that
 * takes one, under the API's ceiling, and never echoed.
 */
afterEach(() => {
  vi.restoreAllMocks();
});

const ORIGIN = "https://api.dialed.run";

/**
A value no answer may carry, whatever it refuses.
*/
const SENTINEL = "sentinel-7f3a9c";

const noteSchema = z.strictObject({ text: z.string().max(5) });

/**
 * Rows for the frame's cases, built in each test: rows built as the file
 * loads make what they reach static mutants.
 */
function rows(): readonly Operation[] {
  return [
    openOperation({
      id: "note-read",
      method: "GET",
      path: "/v1/notes/:noteId",
      params: z.strictObject({ noteId: z.string().regex(/^[a-z]+$/u) }),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: ({ params }) => ({ read: params.noteId }),
    }),
    openOperation({
      id: "note-write",
      method: "POST",
      path: "/v1/notes/:noteId",
      params: z.strictObject({ noteId: z.string().regex(/^[a-z]+$/u) }),
      query: z.strictObject({ dry: z.literal("1").optional() }),
      body: noteSchema,
      response: ANY_BODY,
      run: ({ params, query, body }) => ({ params, query, body }),
    }),
    openOperation({
      id: "sign",
      method: "POST",
      path: "/v1/auth/sign",
      params: z.strictObject({}),
      query: z.strictObject({}),
      body: z.strictObject({ text: z.string() }),
      response: ANY_BODY,
      run: ({ body }) => ({ length: body.text.length }),
    }),
    openOperation({
      id: "ping",
      method: "POST",
      path: "/v1/ping",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => "pong",
    }),
    sessionOperation({
      id: "mine",
      method: "POST",
      gate: "verifiedUserId",
      path: "/v1/mine/:noteId",
      params: z.strictObject({ noteId: z.string().regex(/^[a-z]+$/u) }),
      query: z.strictObject({ dry: z.literal("1").optional() }),
      body: noteSchema,
      response: ANY_BODY,
      run: ({ session, params, query, body }) => ({
        session,
        params,
        query,
        body,
      }),
    }),
    sessionOperation({
      id: "me",
      method: "GET",
      gate: "requireUserIdBeforeTerms",
      path: "/v1/me",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: ({ session }) => session,
    }),
    sessionOperation({
      id: "me-boom",
      method: "GET",
      gate: "requireUserId",
      path: "/v1/me-boom",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => {
        throw new Error("the operation's own secret detail");
      },
    }),
    tokenOperation({
      id: "pieces-ish",
      path: "/v1/token-row",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_SCOPED,
      run: () => "read",
    }),
  ];
}

const HELD: SessionAnswer = {
  held: true,
  session: { userId: "u1", sessionId: "session-1" },
};

function refused(
  refusal: SessionRefusal,
  hasCredentials = true,
): SessionAnswer {
  return { held: false, refusal, hasCredentials };
}

/**
 * Fakes for everything but the table: the token gate fails the test if
 * asked, and the session gate holds `u1`.
 */
function depsWith(overrides: Partial<ApiDeps> = {}): ApiDeps {
  return {
    operations: rows(),
    report: vi.fn(),
    gate: vi.fn(() => Promise.reject(new Error("the token gate was asked"))),
    withinLimit: vi.fn(() => Promise.resolve(true)),
    touch: vi.fn(() => Promise.resolve()),
    keepAlive: vi.fn(),
    sessionGate: vi.fn<ApiDeps["sessionGate"]>(() => Promise.resolve(HELD)),
    ...overrides,
  };
}

function request(
  path: string,
  init: RequestInit & { readonly bearer?: string } = {},
): Request {
  const { bearer, headers, ...rest } = init;
  const sent = new Headers(headers);
  if (bearer !== undefined) sent.set("authorization", bearer);
  return new Request(`${ORIGIN}${path}`, { ...rest, headers: sent });
}

function post(path: string, body: BodyInit, bearer?: string): Request {
  return request(path, {
    method: "POST",
    body,
    headers: { "content-type": "application/json" },
    ...(bearer !== undefined && { bearer }),
  });
}

/**
The problem a response carries, parsed as a caller parses it.
*/
async function problemOf(response: Response, code: ApiProblemCode) {
  expect(response.status).toBe(API_PROBLEMS[code].status);
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  const body: unknown = await response.json();
  const problem = apiProblemSchema.parse(body);
  expect(body).toStrictEqual(problem);
  expect(problem).toMatchObject({
    type: problemType(code),
    title: API_PROBLEMS[code].title,
    code,
  });
  return problem;
}

/**
A response's status, headers and body, for comparing two byte for byte.
*/
async function bytesOf(response: Response) {
  return {
    status: response.status,
    headers: [...response.headers],
    body: await response.text(),
  };
}

describe("a row's method", () => {
  it("answers each method of a path from its own row", async () => {
    const read = await serveApi(request("/v1/notes/abc"), depsWith());
    await expect(read.json()).resolves.toStrictEqual({ read: "abc" });
    const written = await serveApi(
      post("/v1/notes/abc?dry=1", JSON.stringify({ text: "hi" })),
      depsWith(),
    );
    await expect(written.json()).resolves.toStrictEqual({
      params: { noteId: "abc" },
      query: { dry: "1" },
      body: { text: "hi" },
    });
  });

  it("refuses a method a known path has no row for, naming the methods it has, before reading the body", async () => {
    for (const method of ["PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]) {
      const watched = watchedBody("{}");
      const sent = request("/v1/notes/abc", {
        method,
        ...(["PUT", "PATCH", "DELETE"].includes(method) && {
          body: watched.body,
        }),
      });
      const response = await serveApi(sent, depsWith());
      const problem = await problemOf(response, "METHOD_NOT_ALLOWED");
      expect(problem.detail).toBeUndefined();
      expect(response.headers.get("allow"), method).toBe("GET, POST");
      expect(watched.pulls()).toBe(0);
    }
    const ping = await serveApi(request("/v1/ping"), depsWith());
    await problemOf(ping, "METHOD_NOT_ALLOWED");
    expect(ping.headers.get("allow")).toBe("POST");
  });

  it("answers a path no row has as not found, under any method, without reading the body", async () => {
    for (const method of ["GET", "POST"]) {
      const watched = watchedBody("{}");
      const response = await serveApi(
        request("/v1/nothing", {
          method,
          ...(method === "POST" && { body: watched.body }),
        }),
        depsWith(),
      );
      await problemOf(response, "NOT_FOUND");
      expect(response.headers.has("allow")).toBe(false);
      expect(watched.pulls()).toBe(0);
    }
  });

  it("serves every token row as a GET, and every row of the table under its own method", async () => {
    const table = operations();
    expect(table.length).toBeGreaterThan(0);
    for (const row of [...table, ...rows()]) {
      if (row.scheme !== "apiToken") {
        continue;
      }

      expect(row.method, row.id).toBe("GET");
      expect(row.body, row.id).toBeUndefined();
    }
    // A token's rows read; the app's session rows sign in and out, and
    // read the account and the closet, and add to it.
    expect(table.map(({ id, method }) => [id, method])).toStrictEqual([
      ["meta", "GET"],
      ["pieces", "GET"],
      ["piece", "GET"],
      ["pieceRuns", "GET"],
      ["runs", "GET"],
      ["bands", "GET"],
      ["sign-in", "POST"],
      ["sign-out", "POST"],
      ["session", "GET"],
      ["account", "GET"],
      ["accountGate", "GET"],
      ["accountOnboarding", "GET"],
      ["accountPreferences", "GET"],
      ["startLinkRead", "POST"],
      ["linkRead", "GET"],
      ["addClosetPiece", "POST"],
      ["closetPieceBands", "GET"],
      ["call", "GET"],
      ["closet", "GET"],
      ["closetPiece", "GET"],
      ["closetPhoto", "GET"],
      ["kitOptions", "GET"],
      ["suggestedKit", "GET"],
      ["runRemovals", "GET"],
      ["attachKit", "POST"],
      ["kit", "GET"],
      ["submitVerdict", "POST"],
      ["kitSignals", "GET"],
      ["bandRuns", "GET"],
      ["bandVerdicts", "GET"],
      ["closetPieceWear", "GET"],
      ["accountTotals", "GET"],
      ["feed", "GET"],
      ["feedPlace", "GET"],
      ["feedConditions", "GET"],
      ["savedConditions", "GET"],
      ["kitPhoto", "GET"],
      ["run", "GET"],
      ["healthRun", "POST"],
    ]);
    const refused = await serveApi(
      request("/v1/pieces", { method: "POST", body: "{}" }),
      depsWith({ operations: table }),
    );
    await problemOf(refused, "METHOD_NOT_ALLOWED");
    expect(refused.headers.get("allow")).toBe("GET");
  });
});

describe("a row's body", () => {
  it("is refused when it is not JSON, with no issue but its place", async () => {
    for (const body of ["", "not json", "{", "ÿ"]) {
      const problem = await problemOf(
        await serveApi(post("/v1/notes/abc", body), depsWith()),
        "INVALID_REQUEST",
      );
      expect(problem.detail, body).toBeUndefined();
      expect(problem.issues).toStrictEqual([
        { path: [], code: "invalid_type" },
      ]);
    }
    // `{"text":"<0xff>"}`: read loosely, a replacement character the
    // schema would take; read strictly, not UTF-8 at all.
    const notUtf8 = new Uint8Array([
      ...new TextEncoder().encode('{"text":"'),
      0xff,
      ...new TextEncoder().encode('"}'),
    ]);
    const invalidUtf8 = await serveApi(
      post("/v1/notes/abc", notUtf8),
      depsWith(),
    );
    const problem = await problemOf(invalidUtf8, "INVALID_REQUEST");
    expect(problem.issues).toStrictEqual([{ path: [], code: "invalid_type" }]);
  });

  it("is refused by its row's schema with each issue's path and code, and never a value it carried", async () => {
    for (const [body, issues] of [
      [{ text: SENTINEL }, [{ path: ["text"], code: "too_big" }]],
      [{ text: 7 }, [{ path: ["text"], code: "invalid_type" }]],
      [
        { text: "ok", [SENTINEL]: SENTINEL },
        [{ path: [], code: "unrecognized_keys" }],
      ],
      [[SENTINEL], [{ path: [], code: "invalid_type" }]],
    ] as const) {
      const response = await serveApi(
        post("/v1/notes/abc", JSON.stringify(body)),
        depsWith(),
      );
      const text = await response.clone().text();
      const problem = await problemOf(response, "INVALID_REQUEST");
      expect(problem.issues).toStrictEqual(issues);
      expect(text).not.toContain(SENTINEL);
      expect(text).not.toContain("Too big");
    }
  });

  it("is read past the row's parameters and query only: a 404 or a 400 there reads none", async () => {
    for (const [path, code] of [
      ["/v1/notes/ABC", "NOT_FOUND"],
      ["/v1/notes/abc?dry=2", "INVALID_REQUEST"],
      ["/v1/mine/ABC", "NOT_FOUND"],
      ["/v1/mine/abc?zzz=1", "INVALID_REQUEST"],
    ] as const) {
      const watched = watchedBody(JSON.stringify({ text: "hi" }));
      await problemOf(
        await serveApi(post(path, watched.body), depsWith()),
        code,
      );
      expect(watched.pulls(), path).toBe(0);
    }
  });

  it("is never read by a row that takes none, even once its gate holds", async () => {
    const ping = watchedBody(SENTINEL);
    const pong = await serveApi(post("/v1/ping", ping.body), depsWith());
    await expect(pong.json()).resolves.toBe("pong");
    expect(ping.pulls()).toBe(0);
    const me = watchedBody(SENTINEL);
    const deps = depsWith({
      operations: [
        sessionOperation({
          id: "me-post",
          method: "POST",
          gate: "requireUserId",
          path: "/v1/me",
          params: z.strictObject({}),
          query: z.strictObject({}),
          response: ANY_BODY,
          run: ({ session }) => session,
        }),
      ],
    });
    const answered = await serveApi(post("/v1/me", me.body, "Bearer s"), deps);
    await expect(answered.json()).resolves.toStrictEqual({
      userId: "u1",
      sessionId: "session-1",
    });
    expect(deps.sessionGate).toHaveBeenCalledOnce();
    expect(me.pulls()).toBe(0);
  });

  it("is a 413 past the API's ceiling: streamed with no length, longer than it said, or declaring more", async () => {
    const refusedBodies = [
      post("/v1/notes/abc", streamOf(OTHER_BODY_LIMIT + 1)),
      post("/v1/auth/sign", streamOf(AUTH_BODY_LIMIT + 1)),
      request("/v1/notes/abc", {
        method: "POST",
        body: "{}",
        headers: {
          "content-type": "application/json",
          "content-length": String(OTHER_BODY_LIMIT + 1),
        },
      }),
    ];
    for (const sent of refusedBodies) {
      const problem = await problemOf(
        await serveApi(sent, depsWith()),
        "PAYLOAD_TOO_LARGE",
      );
      expect(problem.detail).toBeUndefined();
    }
  });

  it("holds a body under /v1/auth/ to auth's ceiling and lets another run to its own", async () => {
    const over = post(
      "/v1/auth/sign",
      JSON.stringify({ text: "x".repeat(AUTH_BODY_LIMIT) }),
    );
    await problemOf(await serveApi(over, depsWith()), "PAYLOAD_TOO_LARGE");
    const hundred = JSON.stringify({ text: "x".repeat(100) });
    const under = await serveApi(post("/v1/auth/sign", hundred), depsWith());
    await expect(under.json()).resolves.toStrictEqual({ length: 100 });
  });
});

describe("a session row", () => {
  it("asks the gate its row names over the request's headers, then hands the handler the session and what its schemas parsed", async () => {
    const deps = depsWith();
    const response = await serveApi(
      post("/v1/mine/abc?dry=1", JSON.stringify({ text: "hi" }), "Bearer s"),
      deps,
    );
    await expect(response.json()).resolves.toStrictEqual({
      session: { userId: "u1", sessionId: "session-1" },
      params: { noteId: "abc" },
      query: { dry: "1" },
      body: { text: "hi" },
    });
    expect(deps.sessionGate).toHaveBeenCalledOnce();
    const [headers, gate] = vi.mocked(deps.sessionGate).mock.calls[0] ?? [];
    expect(headers?.get("authorization")).toBe("Bearer s");
    expect(gate).toBe<SessionGateName>("verifiedUserId");
    expect(deps.gate).not.toHaveBeenCalled();
  });

  it("answers each refusal with its code, asking for a bearer on the 401 alone", async () => {
    for (const [refusal, challenge] of [
      ["AUTH_REQUIRED", 'Bearer error="invalid_token"'],
      ["TERMS_NOT_ACCEPTED", undefined],
      ["EMAIL_UNCONFIRMED", undefined],
      ["ACCOUNT_LEAVING", undefined],
      ["FORBIDDEN", undefined],
    ] as const) {
      const response = await serveApi(
        request("/v1/me", { bearer: "Bearer s" }),
        depsWith({ sessionGate: () => Promise.resolve(refused(refusal)) }),
      );
      const problem = await problemOf(response, refusal);
      expect(problem.issues).toBeUndefined();
      expect(
        response.headers.get("www-authenticate") ?? undefined,
        refusal,
      ).toBe(challenge);
    }
    const bare = await serveApi(
      request("/v1/me"),
      depsWith({
        sessionGate: () => Promise.resolve(refused("AUTH_REQUIRED", false)),
      }),
    );
    await problemOf(bare, "AUTH_REQUIRED");
    expect(bare.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("asks the gate before anything else of the request: a refusal is a 401 or 403, its body never read", async () => {
    for (const path of ["/v1/mine/abc", "/v1/mine/ABC", "/v1/mine/abc?zzz=1"]) {
      const watched = watchedBody(JSON.stringify({ text: SENTINEL }));
      const response = await serveApi(
        post(path, watched.body, "Bearer s"),
        depsWith({
          sessionGate: () => Promise.resolve(refused("AUTH_REQUIRED")),
        }),
      );
      await problemOf(response, "AUTH_REQUIRED");
      expect(watched.pulls(), path).toBe(0);
    }
    const large = request("/v1/mine/abc", {
      method: "POST",
      body: streamOf(OTHER_BODY_LIMIT * 2),
      headers: { "content-length": String(OTHER_BODY_LIMIT * 2) },
    });
    const refusedLarge = await serveApi(
      large,
      depsWith({
        sessionGate: () => Promise.resolve(refused("AUTH_REQUIRED")),
      }),
    );
    await problemOf(refusedLarge, "AUTH_REQUIRED");
    expect(large.bodyUsed).toBe(false);
  });

  it("refuses a personal token by its shape before the gate is asked, as it refuses a session it does not know", async () => {
    const { token } = await mintApiToken("a-test-secret-for-read-tokens");
    const unknown = await bytesOf(
      await serveApi(
        request("/v1/me", { bearer: "Bearer made-up-session" }),
        depsWith({
          sessionGate: () => Promise.resolve(refused("AUTH_REQUIRED")),
        }),
      ),
    );
    expect(unknown.status).toBe(401);
    for (const bearer of [
      `Bearer ${token}`,
      `bearer ${token}`,
      `  BEARER   ${token}`,
      `Bearer ${API_TOKEN_PREFIX}not-even-a-token`,
    ]) {
      const sessionGate = vi.fn(() =>
        Promise.reject(new Error("the session gate was asked")),
      );
      const response = await serveApi(
        request("/v1/me", { bearer }),
        depsWith({ sessionGate }),
      );
      expect(await bytesOf(response), bearer).toStrictEqual(unknown);
      expect(sessionGate).not.toHaveBeenCalled();
    }
  });

  it("reports a throw after the gate with the runner's id, and nothing of the throw", async () => {
    const report = vi.fn();
    const response = await serveApi(
      request("/v1/me-boom", { bearer: "Bearer s" }),
      depsWith({ report }),
    );
    const text = await response.clone().text();
    await problemOf(response, "INTERNAL");
    expect(text).not.toContain("secret");
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: "api",
      operation: "me-boom",
      userId: "u1",
    });
  });

  it("answers a gate that throws as a reported 500, never as a refusal", async () => {
    const report = vi.fn();
    const response = await serveApi(
      request("/v1/me", { bearer: "Bearer s" }),
      depsWith({
        report,
        sessionGate: () => Promise.reject(new Error("API_SESSION_SECRET")),
      }),
    );
    await problemOf(response, "INTERNAL");
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: "api",
      operation: "me",
    });
  });
});

describe("a token row and a session's bearer", () => {
  it("refuses a bearer that is not a personal token as it refuses an unknown token, with no read", async () => {
    const realGate: ApiDeps["gate"] = (headers) =>
      tokenHolder(headers, {
        db: primaryCoreDb(),
        secret: "a-test-secret-for-read-tokens",
        now: 1_800_000_000,
        memory: refusalMemory(),
        keepAlive: vi.fn(),
        report: vi.fn(),
      });
    const deps = () =>
      depsWith({
        gate: realGate,
        sessionGate: () => Promise.reject(new Error("asked")),
      });
    const { token: forged } = await mintApiToken("another-secret-entirely");
    const unknown = await bytesOf(
      await serveApi(
        request("/v1/token-row", { bearer: `Bearer ${forged}` }),
        deps(),
      ),
    );
    expect(unknown.status).toBe(401);
    const opened = vi.spyOn(env.DIALED_CORE, "withSession");
    const prepared = vi.spyOn(env.DIALED_CORE, "prepare");
    for (const bearer of ["Bearer made-up-session", "Bearer a.b"]) {
      const response = await serveApi(
        request("/v1/token-row", { bearer }),
        deps(),
      );
      expect(await bytesOf(response), bearer).toStrictEqual(unknown);
    }
    expect(opened).not.toHaveBeenCalled();
    expect(prepared).not.toHaveBeenCalled();
  });
});

describe("the Worker's own deps", () => {
  it("hold no session yet: the session gate refuses every request, as one with none", async () => {
    const deps = apiDeps();
    await expect(
      deps.sessionGate(
        new Headers({ authorization: "Bearer anything" }),
        "requireUserId",
      ),
    ).resolves.toStrictEqual(refused("AUTH_REQUIRED", true));
    await expect(
      deps.sessionGate(new Headers(), "verifiedUserId"),
    ).resolves.toStrictEqual(refused("AUTH_REQUIRED", false));
    const response = await serveApi(request("/v1/me", { bearer: "Bearer s" }), {
      ...deps,
      operations: rows(),
    });
    await problemOf(response, "AUTH_REQUIRED");
    expect(response.headers.get("www-authenticate")).toBe(
      'Bearer error="invalid_token"',
    );
  });
});

describe("the read token's prefix", () => {
  it("is drn_, and every minted token begins with it", async () => {
    expect(API_TOKEN_PREFIX).toBe("drn_");
    const { token } = await mintApiToken("a-test-secret-for-read-tokens");
    expect(token.startsWith(API_TOKEN_PREFIX)).toBe(true);
  });
});
