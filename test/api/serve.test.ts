import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  API_PROBLEMS,
  apiProblemSchema,
  problemType,
  type ApiProblemCode,
} from "../../src/lib/contracts/api-v1/problems";
import { accountDeletions, userProfiles } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { ulidSchema } from "../../src/lib/ids";
import { requestCache } from "../../src/lib/sql/d1-session";
import {
  refusalMemory,
  tokenHolder,
  type TokenHolder,
} from "../../src/modules/auth/api-tokens";
import { operations } from "../../src/modules/api/operation-table";
import {
  ISSUES_MAX,
  NOT_FOUND,
  openOperation,
  tokenOperation,
  type Operation,
  type TokenOperation,
} from "../../src/modules/api/operations";
import { apiMeta } from "../../src/modules/api/meta";
import { ANY_BODY, ANY_SCOPED, apiGet, liveToken } from "./helpers";
import { serveApi, type ApiDeps } from "../../src/modules/api/serve";
import { UpstreamUnavailable } from "../../src/modules/api/unavailable";

/**
 * The API host's one entry (design 346): the method first, then the
 * operation table, every answer JSON or an RFC 9457 problem, and every
 * one `private, no-store`.
 */
const ORIGIN = "https://api.dialed.run";

const NEVER_STORED = "private, no-store";

/**
Rows for the cases the real table has no row for yet. Built when a test
runs, not while the file is collected (#1844).
*/
function rows(): readonly Operation[] {
  return [
    ...operations(),
    openOperation({
      id: "things",
      method: "GET",
      path: "/v1/things/:thingId",
      params: z.strictObject({ thingId: z.string().regex(/^[a-z0-9 é]+$/u) }),
      query: z.strictObject({ limit: z.string().regex(/^\d+$/u).optional() }),
      response: ANY_BODY,
      run: ({ params, query }) => ({ params, query }),
    }),
    openOperation({
      id: "range",
      method: "GET",
      path: "/v1/range",
      params: z.strictObject({}),
      // A rule over the whole query (a range's ends) raises an issue with no
      // path, before the one naming a parameter.
      query: z.strictObject({ to: z.string().optional() }).check((context) => {
        context.issues.push(
          { code: "custom", message: "ends", input: context.value, path: [] },
          { code: "custom", message: "to", input: context.value, path: ["to"] },
        );
      }),
      response: ANY_BODY,
      run: () => "ran",
    }),
    openOperation({
      id: "many",
      method: "GET",
      path: "/v1/many",
      params: z.strictObject({}),
      // One issue past what a 400 lists, each naming its own parameter.
      query: z.strictObject({}).check((context) => {
        for (let index = 0; index <= ISSUES_MAX; index += 1) {
          context.issues.push({
            code: "custom",
            message: "many",
            input: context.value,
            path: [`p${String(index)}`],
          });
        }
      }),
      response: ANY_BODY,
      run: () => "ran",
    }),
    openOperation({
      id: "scoped",
      method: "GET",
      path: "/v1/scoped",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => {
        // A request cache holds only inside a D1 scope.
        const held = requestCache<{ value: string }>();
        held.set("k", { value: "v" });
        return { inScope: held.get("k") !== undefined };
      },
    }),
    tokenOperation({
      id: "mine",
      path: "/v1/mine/:thingId",
      params: z.strictObject({ thingId: ulidSchema }),
      query: z.strictObject({ limit: z.string().regex(/^\d+$/u).optional() }),
      response: ANY_SCOPED,
      run: ({ params, query, holder }) => ({ params, query, holder }),
    }),
    tokenOperation({
      id: "hidden",
      path: "/v1/hidden",
      params: z.strictObject({}),
      query: z.strictObject({}),
      problems: ["NOT_FOUND"],
      response: ANY_SCOPED,
      run: () => NOT_FOUND,
    }),
    // A row that answers a not-found it does not name.
    tokenOperation({
      id: "unnamed-hidden",
      path: "/v1/unnamed-hidden",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_SCOPED,
      run: () => NOT_FOUND,
    }),
    tokenOperation({
      id: "weather",
      path: "/v1/weather",
      params: z.strictObject({}),
      query: z.strictObject({}),
      problems: ["UPSTREAM_UNAVAILABLE"],
      response: ANY_SCOPED,
      run: () => {
        throw new UpstreamUnavailable(WEATHER_FAILURE);
      },
    }),
    // A row whose weather read fails, and that does not name the code.
    tokenOperation({
      id: "unnamed-weather",
      path: "/v1/unnamed-weather",
      params: z.strictObject({}),
      query: z.strictObject({}),
      problems: ["NOT_FOUND"],
      response: ANY_SCOPED,
      run: () => {
        throw new UpstreamUnavailable(WEATHER_FAILURE);
      },
    }),
    // A weather read that fails on a row that takes no token.
    openOperation({
      id: "open-weather",
      method: "GET",
      path: "/v1/open-weather",
      params: z.strictObject({}),
      query: z.strictObject({}),
      problems: ["UPSTREAM_UNAVAILABLE"],
      response: ANY_BODY,
      run: () => {
        throw new UpstreamUnavailable(WEATHER_FAILURE);
      },
    }),
    tokenOperation({
      id: "token-boom",
      path: "/v1/token-boom",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_SCOPED,
      run: () => {
        throw new Error("the operation's own secret detail");
      },
    }),
    openOperation({
      id: "boom",
      method: "GET",
      path: "/v1/boom",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: ANY_BODY,
      run: () => {
        throw new Error("the operation's own secret detail");
      },
    }),
  ];
}

/**
What the test rows' weather read failed on.
*/
const WEATHER_FAILURE = new Error("the weather database is away");

const HOLDER: TokenHolder = {
  userId: "u1",
  tokenId: "t1",
  scope: "everything",
  lastUsedAt: 1_700_000_000,
};

/**
A ULID, for a row's id parameter.
*/
const AN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * Fakes for everything but the table: a gate that lets `HOLDER` through,
 * a limiter that allows, and a `last_used_at` write that succeeds, each
 * kept where the test can wait on it.
 */
function depsWith(
  overrides: Partial<ApiDeps> = {},
): ApiDeps & { kept: Promise<unknown>[] } {
  const kept: Promise<unknown>[] = [];
  return {
    operations: rows(),
    report: vi.fn(),
    gate: vi.fn(() => Promise.resolve({ held: true as const, holder: HOLDER })),
    withinLimit: vi.fn(() => Promise.resolve(true)),
    touch: vi.fn(() => Promise.resolve()),
    keepAlive: (promise) => {
      kept.push(promise);
    },
    sessionGate: vi.fn(() =>
      Promise.reject(new Error("a row with no session asked for one")),
    ),
    kept,
    ...overrides,
  };
}

/**
 * The real gate over the test pool's primary, under the pool's own
 * `API_TOKEN_SECRET`, which `liveToken` signs with.
 */
const realGate: ApiDeps["gate"] = (headers) =>
  tokenHolder(headers, {
    db: primaryCoreDb(),
    secret: env.API_TOKEN_SECRET,
    now: 1_800_000_000,
    memory: refusalMemory(),
    keepAlive: vi.fn(),
    report: vi.fn(),
  });

/**
A row's path with each parameter given a value its schema takes.
*/
function samplePath(path: string): string {
  return path.replaceAll(/:(\w+)/gu, (_, name: string) =>
    // A photo's size is a word its schema reads, not an id.
    name === "size" ? "card" : AN_ID,
  );
}

async function served(
  path: string,
  { init = {}, deps = depsWith() }: { init?: RequestInit; deps?: ApiDeps } = {},
): Promise<Response> {
  return serveApi(new Request(`${ORIGIN}${path}`, init), deps);
}

/**
The problem a response carries, parsed as a caller parses it.
*/
async function problemOf(response: Response, code: ApiProblemCode) {
  expect(response.status).toBe(API_PROBLEMS[code].status);
  expect(response.headers.get("content-type")).toBe("application/problem+json");
  expect(response.headers.get("cache-control")).toBe(NEVER_STORED);
  const body: unknown = await response.json();
  const problem = apiProblemSchema.parse(body);
  // The schema drops what it does not name, so this says the server sent
  // nothing beyond the contract.
  expect(body).toStrictEqual(problem);
  expect(problem).toMatchObject({
    type: problemType(code),
    title: API_PROBLEMS[code].title,
    status: API_PROBLEMS[code].status,
    code,
  });
  return problem;
}

describe("serveApi", () => {
  it("answers GET /v1/meta with the API's version, as JSON, never stored", async () => {
    const response = await served("/v1/meta");
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe(NEVER_STORED);
    await expect(response.json()).resolves.toStrictEqual(apiMeta());
  });

  it("refuses any method but GET with Allow: GET, before reading its body", async () => {
    for (const method of [
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "HEAD",
      "OPTIONS",
    ]) {
      const body = ["POST", "PUT", "PATCH", "DELETE"].includes(method)
        ? "a body"
        : undefined;
      const request = new Request(`${ORIGIN}/v1/meta`, {
        method,
        ...(body !== undefined && { body }),
      });
      const response = await serveApi(request, depsWith());
      const problem = await problemOf(response, "METHOD_NOT_ALLOWED");
      expect(problem.detail).toBeUndefined();
      expect(response.headers.get("allow")).toBe("GET");
      expect(request.bodyUsed).toBe(false);
    }
  });

  it("answers a path no row names as not found", async () => {
    for (const path of [
      "/v1/nothing",
      "/v1/meta/",
      "/v2/meta",
      "/",
      "/v1/things",
    ]) {
      const problem = await problemOf(await served(path), "NOT_FOUND");
      expect(problem.issues).toBeUndefined();
    }
  });

  it("hands a row its path's parameters and its parsed query", async () => {
    const response = await served("/v1/things/abc123?limit=5");
    await expect(response.json()).resolves.toStrictEqual({
      params: { thingId: "abc123" },
      query: { limit: "5" },
    });
  });

  it("hands a row its path's parameters percent-decoded", async () => {
    const response = await served("/v1/things/a%20b%C3%A9");
    await expect(response.json()).resolves.toStrictEqual({
      params: { thingId: "a bé" },
      query: {},
    });
  });

  it("answers a path parameter its row refuses as not found, before the query", async () => {
    for (const path of [
      "/v1/things/ABC",
      "/v1/things/a%2Fb",
      "/v1/things/%E0%A4%A",
      "/v1/things/%zz?limit=five",
      "/v1/things/ABC?sneaky=1",
    ]) {
      const response = await served(path);
      const text = await response.clone().text();
      const problem = await problemOf(response, "NOT_FOUND");
      expect(problem.detail).toBeUndefined();
      expect(problem.issues).toBeUndefined();
      expect(text).not.toContain("sneaky");
    }
  });

  it("refuses a parameter that fails its schema, naming it in the detail", async () => {
    const problem = await problemOf(
      await served("/v1/things/a?limit=five"),
      "INVALID_REQUEST",
    );
    expect(problem.detail).toBe("limit isn’t a value we can read.");
    expect(problem.issues).toStrictEqual([
      { path: ["limit"], code: "invalid_format" },
    ]);
  });

  it("names the first issue that has a parameter, past one over the whole query", async () => {
    const problem = await problemOf(
      await served("/v1/range?to=1"),
      "INVALID_REQUEST",
    );
    expect(problem.detail).toBe("to isn’t a value we can read.");
    expect(problem.issues).toStrictEqual([
      { path: [], code: "custom" },
      { path: ["to"], code: "custom" },
    ]);
  });

  it("refuses a parameter given twice", async () => {
    const problem = await problemOf(
      await served("/v1/things/a?limit=1&limit=2"),
      "INVALID_REQUEST",
    );
    expect(problem.detail).toBe("limit isn’t a value we can read.");
    expect(problem.issues).toStrictEqual([
      { path: ["limit"], code: "invalid_type" },
    ]);
  });

  it("lists the first ISSUES_MAX issues of a query that fails more", async () => {
    const problem = await problemOf(
      await served("/v1/many"),
      "INVALID_REQUEST",
    );
    expect(problem.issues).toStrictEqual(
      Array.from({ length: ISSUES_MAX }, (_, index) => ({
        path: [`p${String(index)}`],
        code: "custom",
      })),
    );
  });

  it("refuses an unknown parameter without echoing a word of it", async () => {
    for (const name of ["sneaky", "constructor", "__proto__"]) {
      const response = await served(`/v1/meta?${name}=1&${name}=2`);
      const text = await response.clone().text();
      const problem = await problemOf(response, "INVALID_REQUEST");
      expect(problem.detail).toBeUndefined();
      expect(problem.issues).toStrictEqual([
        { path: [], code: "unrecognized_keys" },
      ]);
      expect(text).not.toContain(name);
    }
  });

  it("refuses an unknown parameter on every row of the table, echoing none of it", async () => {
    expect(operations().length).toBeGreaterThan(0);
    for (const { path, method } of operations()) {
      // Each gate lets its fake caller through; the parameters take a
      // value their schema reads, so the query is what is asked, before
      // any body.
      const response = await served(`${samplePath(path)}?zzz=1`, {
        init: { method },
        deps: depsWith({
          operations: operations(),
          sessionGate: () =>
            Promise.resolve({
              held: true,
              session: { userId: "u1", sessionId: "session-1" },
            }),
        }),
      });
      const text = await response.clone().text();
      const problem = await problemOf(response, "INVALID_REQUEST");
      expect(problem.issues).toContainEqual({
        path: [],
        code: "unrecognized_keys",
      });
      expect(text).not.toContain("zzz");
    }
  });

  it("runs each operation inside a D1 scope of its own", async () => {
    const response = await served("/v1/scoped");
    await expect(response.json()).resolves.toStrictEqual({ inScope: true });
  });

  it("answers an unexpected throw as a reported 500 that says nothing of it", async () => {
    const report = vi.fn();
    const response = await served("/v1/boom", { deps: depsWith({ report }) });
    const text = await response.clone().text();
    const problem = await problemOf(response, "INTERNAL");
    expect(problem.detail).toBeUndefined();
    expect(text).not.toContain("secret");
    expect(report).toHaveBeenCalledOnce();
    expect(report).toHaveBeenCalledWith(expect.any(Error), {
      surface: "api",
      operation: "boom",
    });
  });

  it("reports nothing for an answer it meant to give", async () => {
    const report = vi.fn();
    for (const path of ["/v1/meta", "/v1/nothing", "/v1/meta?x=1"]) {
      await served(path, { deps: depsWith({ report }) });
    }
    await served("/v1/meta", {
      init: { method: "POST" },
      deps: depsWith({ report }),
    });
    expect(report).not.toHaveBeenCalled();
  });
});

describe("an apiToken row", () => {
  it("refuses every token row of the table with no Authorization: a bare challenge, its handler never called", async () => {
    const tokenRows = [...operations(), ...rows()].filter(
      (row): row is TokenOperation => row.scheme === "apiToken",
    );
    expect(tokenRows.length).toBeGreaterThan(0);
    for (const row of tokenRows) {
      const handle = vi.fn(row.handle);
      const watched: Operation = { ...row, handle };
      const response = await served(`${samplePath(row.path)}?zzz=1`, {
        deps: depsWith({ operations: [watched], gate: realGate }),
      });
      const problem = await problemOf(response, "INVALID_TOKEN");
      expect(response.headers.get("www-authenticate"), row.id).toBe("Bearer");
      expect(problem.issues).toBeUndefined();
      expect(handle).not.toHaveBeenCalled();
    }
  });

  it("answers an empty Authorization header with the error challenge: credentials came", async () => {
    const response = await served("/v1/hidden", {
      init: { headers: { authorization: "" } },
      deps: depsWith({ gate: realGate }),
    });
    await problemOf(response, "INVALID_TOKEN");
    expect(response.headers.get("www-authenticate")).toBe(
      'Bearer error="invalid_token"',
    );
  });

  it("answers a banned runner's token and a leaving runner's with byte-identical responses", async () => {
    const db = primaryCoreDb();
    const banned = await liveToken();
    await db
      .insert(userProfiles)
      .values({ userId: banned.userId, bannedAt: 1_700_000_000 });
    const leaving = await liveToken();
    await db.insert(accountDeletions).values({
      userId: leaving.userId,
      requestedAt: 1_700_000_000,
      purgeAfter: 1_900_000_000,
    });
    const [first, second] = await Promise.all(
      [banned, leaving].map(({ token }) =>
        serveApi(apiGet("/v1/pieces", token), depsWith({ gate: realGate })),
      ),
    );
    if (first === undefined || second === undefined) throw new Error("none");
    await problemOf(first.clone(), "ACCOUNT_UNAVAILABLE");
    expect(second.status).toBe(first.status);
    expect([...second.headers]).toEqual([...first.headers]);
    expect(await second.text()).toBe(await first.text());
  });

  it("asks the gate before the path's parameters and the query: a refusal is a 401, never a 400 or 404", async () => {
    const gate = vi.fn<ApiDeps["gate"]>(() =>
      Promise.resolve({
        held: false as const,
        refusal: "TOKEN_REVOKED" as const,
        hasCredentials: true,
      }),
    );
    for (const path of [
      `/v1/mine/${AN_ID}?limit=five`,
      "/v1/mine/not-an-id",
      "/v1/hidden",
    ]) {
      const deps = depsWith({ gate });
      const response = await served(path, {
        init: { headers: { authorization: "Bearer drn_x" } },
        deps,
      });
      await problemOf(response, "TOKEN_REVOKED");
      expect(response.headers.get("www-authenticate")).toBe(
        'Bearer error="invalid_token"',
      );
      // A refused token is not limited and not marked used.
      expect(deps.withinLimit).not.toHaveBeenCalled();
      expect(deps.touch).not.toHaveBeenCalled();
    }
    expect(gate.mock.calls[0]?.[0].get("authorization")).toBe("Bearer drn_x");
  });

  it("answers a closed account with a 403 that asks for no token", async () => {
    const response = await served("/v1/hidden", {
      deps: depsWith({
        gate: () =>
          Promise.resolve({
            held: false,
            refusal: "ACCOUNT_UNAVAILABLE",
            hasCredentials: true,
          }),
      }),
    });
    await problemOf(response, "ACCOUNT_UNAVAILABLE");
    expect(response.headers.has("www-authenticate")).toBe(false);
  });

  it("hands the handler the holder, after the limiter allowed its token, then marks it used", async () => {
    const deps = depsWith();
    const response = await served(`/v1/mine/${AN_ID}?limit=5`, { deps });
    await expect(response.json()).resolves.toStrictEqual({
      params: { thingId: AN_ID },
      query: { limit: "5" },
      holder: HOLDER,
    });
    expect(deps.withinLimit).toHaveBeenCalledExactlyOnceWith("t1");
    expect(deps.touch).toHaveBeenCalledExactlyOnceWith(HOLDER);
    expect(deps.kept).toHaveLength(1);
  });

  it("answers a thing the holder may not read as a made-up id's 404", async () => {
    await problemOf(await served("/v1/hidden"), "NOT_FOUND");
  });

  it("puts an ETag on a token row's 200, and answers 304 to a caller that holds it", async () => {
    const first = await served(`/v1/mine/${AN_ID}`);
    expect(first.status).toBe(200);
    const etag = String(first.headers.get("etag"));
    expect(etag).toMatch(/^"[\w-]{43}"$/u);
    const deps = depsWith();
    const again = await served(`/v1/mine/${AN_ID}`, {
      init: { headers: { "if-none-match": `W/${etag}` } },
      deps,
    });
    expect(again.status).toBe(304);
    await expect(again.text()).resolves.toBe("");
    expect(again.headers.get("etag")).toBe(etag);
    expect(again.headers.get("cache-control")).toBe(NEVER_STORED);
    // A 304 is an answer like any other: the token is marked used.
    expect(deps.touch).toHaveBeenCalledExactlyOnceWith(HOLDER);
    const other = await served(`/v1/mine/${AN_ID}?limit=5`, {
      init: { headers: { "if-none-match": etag } },
    });
    expect(other.status).toBe(200);
    expect(other.headers.get("etag")).not.toBe(etag);
  });

  it("asks the gate before it reads If-None-Match: a refused token is a 401 whatever tag it sends", async () => {
    const deps = depsWith({
      gate: () =>
        Promise.resolve({
          held: false,
          refusal: "TOKEN_REVOKED",
          hasCredentials: true,
        }),
    });
    const response = await served(`/v1/mine/${AN_ID}`, {
      init: { headers: { "if-none-match": "*" } },
      deps,
    });
    await problemOf(response, "TOKEN_REVOKED");
    expect(response.headers.get("etag")).toBeNull();
  });

  it("puts no ETag on a problem or on a row that takes no token", async () => {
    for (const path of [
      "/v1/hidden",
      "/v1/meta",
      `/v1/mine/${AN_ID}?limit=x`,
    ]) {
      const response = await served(path, {
        init: { headers: { "if-none-match": "*" } },
      });
      expect(response.status, path).not.toBe(304);
      expect(response.headers.get("etag"), path).toBeNull();
    }
  });

  it("answers a not-found its row does not name as a reported 500", async () => {
    const report = vi.fn();
    await problemOf(
      await served("/v1/unnamed-hidden", { deps: depsWith({ report }) }),
      "INTERNAL",
    );
    expect(report).toHaveBeenCalledExactlyOnceWith(
      new Error("unnamed-hidden answered a NOT_FOUND it does not name"),
      expect.objectContaining({ operation: "unnamed-hidden" }),
    );
  });

  it("answers a weather read that failed as a 503, reports its cause, and marks the token used", async () => {
    const deps = depsWith();
    const response = await served("/v1/weather", { deps });
    await problemOf(response, "UPSTREAM_UNAVAILABLE");
    expect(response.headers.get("www-authenticate")).toBeNull();
    expect(response.headers.get("etag")).toBeNull();
    expect(deps.report).toHaveBeenCalledExactlyOnceWith(WEATHER_FAILURE, {
      surface: "api",
      operation: "weather",
      userId: "u1",
      tokenId: "t1",
    });
    expect(deps.touch).toHaveBeenCalledExactlyOnceWith(HOLDER);
  });

  it("reports only the class of what a weather read failed on, off a token's row", async () => {
    const report = vi.fn();
    await problemOf(
      await served("/v1/open-weather", { deps: depsWith({ report }) }),
      "UPSTREAM_UNAVAILABLE",
    );
    expect(report).toHaveBeenCalledExactlyOnceWith(
      new Error("Error on an API row"),
      { surface: "api", operation: "open-weather" },
    );
    expect(report.mock.calls[0]?.[0]).not.toBe(WEATHER_FAILURE);
  });

  it("answers a weather read that failed on a row that does not name it as a reported 500", async () => {
    const report = vi.fn();
    await problemOf(
      await served("/v1/unnamed-weather", { deps: depsWith({ report }) }),
      "INTERNAL",
    );
    expect(report).toHaveBeenCalledExactlyOnceWith(
      expect.any(UpstreamUnavailable),
      expect.objectContaining({ operation: "unnamed-weather" }),
    );
  });

  it("marks the token used whatever it answered: a 400, a 404 and a 429 too", async () => {
    for (const [path, code, allowed] of [
      [`/v1/mine/${AN_ID}?limit=five`, "INVALID_REQUEST", true],
      ["/v1/mine/not-an-id", "NOT_FOUND", true],
      ["/v1/hidden", "NOT_FOUND", true],
      [`/v1/mine/${AN_ID}`, "RATE_LIMITED", false],
    ] as const) {
      const deps = depsWith({
        withinLimit: () => Promise.resolve(allowed),
      });
      await problemOf(await served(path, { deps }), code);
      expect(deps.touch, path).toHaveBeenCalledExactlyOnceWith(HOLDER);
    }
  });

  it("refuses a token past its limit with a 429 and Retry-After, its handler never called", async () => {
    const handle = vi.fn();
    const row = rows().find(({ id }) => id === "mine");
    expect(row).toBeDefined();
    const deps = depsWith({
      operations: row === undefined ? [] : [{ ...row, handle }],
      withinLimit: () => Promise.resolve(false),
    });
    const response = await served(`/v1/mine/${AN_ID}`, { deps });
    await problemOf(response, "RATE_LIMITED");
    expect(response.headers.get("retry-after")).toBe("60");
    expect(handle).not.toHaveBeenCalled();
  });

  it("keeps its answer when marking it used fails, and reports that", async () => {
    const report = vi.fn();
    const failure = new Error("write failed");
    const deps = depsWith({ report, touch: () => Promise.reject(failure) });
    const response = await served(`/v1/mine/${AN_ID}`, { deps });
    expect(response.status).toBe(200);
    await Promise.all(deps.kept);
    expect(report).toHaveBeenCalledExactlyOnceWith(failure, {
      surface: "api",
      operation: "last-used",
      tokenId: "t1",
    });
  });

  it("reports a throw after the gate with the holder's ids, and before it without", async () => {
    const report = vi.fn();
    await problemOf(
      await served("/v1/token-boom", { deps: depsWith({ report }) }),
      "INTERNAL",
    );
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: "api",
      operation: "token-boom",
      userId: "u1",
      tokenId: "t1",
    });
    // Off a token's row the throw is reported as it was thrown, not by
    // its class alone as a session's or sign-in's is.
    expect(report.mock.calls[0]?.[0]).toMatchObject({
      message: "the operation's own secret detail",
    });
    const unset = vi.fn();
    const response = await served("/v1/hidden", {
      deps: depsWith({
        report: unset,
        gate: () => Promise.reject(new Error("API_TOKEN_SECRET is not set")),
      }),
    });
    await problemOf(response, "INTERNAL");
    expect(unset).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      surface: "api",
      operation: "hidden",
    });
  });

  it("never asks the gate for a row that takes no token", async () => {
    const deps = depsWith();
    await served("/v1/meta", { deps });
    expect(deps.gate).not.toHaveBeenCalled();
    expect(deps.touch).not.toHaveBeenCalled();
  });

  it("sends no Access-Control header on any answer", async () => {
    const answers = await Promise.all(
      [
        "/v1/meta",
        `/v1/mine/${AN_ID}`,
        "/v1/hidden",
        "/v1/nothing",
        "/v1/boom",
      ].map((path) => served(path)),
    );
    answers.push(await served("/v1/meta", { init: { method: "OPTIONS" } }));
    for (const response of answers) {
      for (const [name] of response.headers) {
        expect(name).not.toMatch(/^access-control-/u);
      }
    }
  });
});
