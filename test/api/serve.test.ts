import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import {
  API_PROBLEMS,
  apiProblemSchema,
  problemType,
  type ApiProblemCode,
} from "../../src/lib/contracts/api-v1/problems";
import { requestCache } from "../../src/lib/sql/d1-session";
import {
  OPERATIONS,
  operation,
  type Operation,
} from "../../src/modules/api/operations";
import { serveApi, type ApiDeps } from "../../src/modules/api/serve";

/**
 * The API host's one entry (design 346): the method first, then the
 * operation table, every answer JSON or an RFC 9457 problem, and every
 * one `private, no-store`.
 */
const ORIGIN = "https://api.dialed.run";

const NEVER_STORED = "private, no-store";

/**
Rows for the cases the real table has no row for yet.
*/
const ROWS: readonly Operation[] = [
  ...OPERATIONS,
  operation({
    id: "things",
    path: "/v1/things/:thingId",
    scheme: "none",
    params: z.strictObject({ thingId: z.string().regex(/^[a-z0-9 é]+$/u) }),
    query: z.strictObject({ limit: z.string().regex(/^\d+$/u).optional() }),
    run: ({ params, query }) => ({ params, query }),
  }),
  operation({
    id: "range",
    path: "/v1/range",
    scheme: "none",
    params: z.strictObject({}),
    // A rule over the whole query (a range's ends) raises an issue with no
    // path, before the one naming a parameter.
    query: z.strictObject({ to: z.string().optional() }).check((context) => {
      context.issues.push(
        { code: "custom", message: "ends", input: context.value, path: [] },
        { code: "custom", message: "to", input: context.value, path: ["to"] },
      );
    }),
    run: () => "ran",
  }),
  operation({
    id: "scoped",
    path: "/v1/scoped",
    scheme: "none",
    params: z.strictObject({}),
    query: z.strictObject({}),
    run: () => {
      // A request cache holds only inside a D1 scope.
      const held = requestCache<{ value: string }>();
      held.set("k", { value: "v" });
      return { inScope: held.get("k") !== undefined };
    },
  }),
  operation({
    id: "boom",
    path: "/v1/boom",
    scheme: "none",
    params: z.strictObject({}),
    query: z.strictObject({}),
    run: () => {
      throw new Error("the operation's own secret detail");
    },
  }),
];

function depsWith(report: ApiDeps["report"] = vi.fn()): ApiDeps {
  return { operations: ROWS, report };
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
    await expect(response.json()).resolves.toStrictEqual({ apiVersion: 1 });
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
    expect(OPERATIONS.length).toBeGreaterThan(0);
    for (const { path } of OPERATIONS) {
      const response = await served(`${path}?zzz=1`, {
        deps: { operations: OPERATIONS, report: vi.fn() },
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
    const response = await served("/v1/boom", { deps: depsWith(report) });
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
      await served(path, { deps: depsWith(report) });
    }
    await served("/v1/meta", {
      init: { method: "POST" },
      deps: depsWith(report),
    });
    expect(report).not.toHaveBeenCalled();
  });
});
