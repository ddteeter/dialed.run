import { describe, expect, it } from "vitest";

import {
  API_PROBLEMS,
  apiProblemCodes,
  apiProblemSchema,
  problemType,
} from "../../src/lib/contracts/api-v1/problems";
import { jsonResponse, problemResponse } from "../../src/modules/api/problems";

/**
 * The API's errors (designs 346 and 370): a code table every caller
 * switches on, each code with its status, its title (Round 70's, or a
 * placeholder until Design words it) and a `type` made from it.
 */
describe("the problem codes", () => {
  it("are the codes designs 346 and 370 name, each with its status", () => {
    expect(
      Object.fromEntries(
        apiProblemCodes.map((code) => [code, API_PROBLEMS[code].status]),
      ),
    ).toStrictEqual({
      INVALID_REQUEST: 400,
      INVALID_TOKEN: 401,
      TOKEN_REVOKED: 401,
      TOKEN_EXPIRED: 401,
      AUTH_REQUIRED: 401,
      CREDENTIALS_REFUSED: 401,
      ACCOUNT_UNAVAILABLE: 403,
      TERMS_NOT_ACCEPTED: 403,
      EMAIL_UNCONFIRMED: 403,
      ACCOUNT_LEAVING: 403,
      FORBIDDEN: 403,
      NOT_FOUND: 404,
      METHOD_NOT_ALLOWED: 405,
      CONFLICT: 409,
      PAYLOAD_TOO_LARGE: 413,
      LINK_DENIED: 422,
      RATE_LIMITED: 429,
      DAILY_LIMIT: 429,
      INTERNAL: 500,
      UPSTREAM_UNAVAILABLE: 503,
    });
    expect(Object.keys(API_PROBLEMS)).toStrictEqual([...apiProblemCodes]);
  });

  it("carry Round 70's titles word for word, and design 370's placeholders", () => {
    expect(
      Object.fromEntries(
        apiProblemCodes.map((code) => [code, API_PROBLEMS[code].title]),
      ),
    ).toStrictEqual({
      INVALID_REQUEST: "That isn’t a value we can read.",
      INVALID_TOKEN: "No token, or one we don’t know.",
      TOKEN_REVOKED: "This token was revoked.",
      TOKEN_EXPIRED: "This token expired.",
      AUTH_REQUIRED: "Sign in to do this.",
      CREDENTIALS_REFUSED: "That email and password don’t match.",
      ACCOUNT_UNAVAILABLE: "This account is closed.",
      TERMS_NOT_ACCEPTED: "Accept the current terms first.",
      EMAIL_UNCONFIRMED: "Confirm your email address first.",
      ACCOUNT_LEAVING: "This account is set to be deleted.",
      FORBIDDEN: "This account can’t do that.",
      NOT_FOUND: "Nothing here.",
      METHOD_NOT_ALLOWED: "This API only reads.",
      CONFLICT: "This changed since you loaded it.",
      PAYLOAD_TOO_LARGE: "That request is too large.",
      LINK_DENIED: "That link isn’t allowed here.",
      RATE_LIMITED: "Too many requests. Try again in a minute.",
      DAILY_LIMIT: "That’s all for today.",
      INTERNAL: "Something broke on our side.",
      UPSTREAM_UNAVAILABLE: "Conditions aren’t available right now.",
    });
  });

  it("make each type from the code, in kebab case, under the API's origin", () => {
    expect(problemType("NOT_FOUND")).toBe(
      "https://api.dialed.run/problems/not-found",
    );
    expect(problemType("UPSTREAM_UNAVAILABLE")).toBe(
      "https://api.dialed.run/problems/upstream-unavailable",
    );
    expect(problemType("INTERNAL")).toBe(
      "https://api.dialed.run/problems/internal",
    );
  });
});

describe("problemResponse", () => {
  it("answers each code as a problem a caller can parse, never stored", async () => {
    for (const code of apiProblemCodes) {
      const response = problemResponse(code);
      expect(response.status).toBe(API_PROBLEMS[code].status);
      expect(response.headers.get("content-type")).toBe(
        "application/problem+json",
      );
      expect(response.headers.get("cache-control")).toBe("private, no-store");
      const body: unknown = await response.json();
      expect(apiProblemSchema.parse(body)).toStrictEqual(body);
      expect(body).toStrictEqual({
        type: problemType(code),
        title: API_PROBLEMS[code].title,
        status: API_PROBLEMS[code].status,
        code,
      });
    }
  });

  it("adds a detail, issues and headers when given, and cannot be told to cache", async () => {
    const response = problemResponse("INVALID_REQUEST", {
      detail: "limit isn’t a value we can read.",
      issues: [{ path: ["limit"], code: "invalid_type" }],
      headers: { "retry-after": "60", "cache-control": "public" },
    });
    expect(response.headers.get("retry-after")).toBe("60");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-type")).toBe(
      "application/problem+json",
    );
    expect(await response.json()).toStrictEqual({
      type: problemType("INVALID_REQUEST"),
      title: API_PROBLEMS.INVALID_REQUEST.title,
      status: 400,
      code: "INVALID_REQUEST",
      detail: "limit isn’t a value we can read.",
      issues: [{ path: ["limit"], code: "invalid_type" }],
    });
  });

  it("adds a day's limit when given", async () => {
    const response = problemResponse("DAILY_LIMIT", { limit: 30 });
    const body: unknown = await response.json();
    expect(body).toStrictEqual({
      type: problemType("DAILY_LIMIT"),
      title: API_PROBLEMS.DAILY_LIMIT.title,
      status: 429,
      code: "DAILY_LIMIT",
      limit: 30,
    });
    expect(apiProblemSchema.parse(body)).toStrictEqual(body);
  });

  it("sets its own content type and caching over a caller's, in any case", () => {
    const response = problemResponse("RATE_LIMITED", {
      headers: {
        "Cache-Control": "public, max-age=600",
        "CONTENT-TYPE": "text/html",
        "Retry-After": "60",
      },
    });
    expect([...response.headers]).toStrictEqual([
      ["cache-control", "private, no-store"],
      ["content-type", "application/problem+json"],
      ["retry-after", "60"],
    ]);
  });

  it("challenges for a bearer token on every 401 and on nothing else", () => {
    for (const code of apiProblemCodes) {
      const { headers } = problemResponse(code);
      if (API_PROBLEMS[code].status === 401) {
        expect(headers.get("www-authenticate")).toBe(
          'Bearer error="invalid_token"',
        );
      } else {
        expect(headers.has("www-authenticate")).toBe(false);
      }
    }
    expect(
      apiProblemCodes.filter((code) => API_PROBLEMS[code].status === 401),
    ).toStrictEqual([
      "INVALID_TOKEN",
      "TOKEN_REVOKED",
      "TOKEN_EXPIRED",
      "AUTH_REQUIRED",
      "CREDENTIALS_REFUSED",
    ]);
  });

  it("challenges with a bare Bearer when no credentials came", () => {
    for (const code of [
      "INVALID_TOKEN",
      "TOKEN_REVOKED",
      "TOKEN_EXPIRED",
      "AUTH_REQUIRED",
    ] as const) {
      expect(
        problemResponse(code, { hasCredentials: false }).headers.get(
          "www-authenticate",
        ),
      ).toBe("Bearer");
      expect(
        problemResponse(code, { hasCredentials: true }).headers.get(
          "www-authenticate",
        ),
      ).toBe('Bearer error="invalid_token"');
    }
  });

  it("leaves detail out when it is undefined", async () => {
    const response = problemResponse("NOT_FOUND", { detail: undefined });
    expect(Object.keys(await response.json())).not.toContain("detail");
  });
});

describe("jsonResponse", () => {
  it("answers a 200 JSON body, never stored", async () => {
    const response = jsonResponse({ a: 1 });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toStrictEqual({ a: 1 });
  });
});

describe("apiProblemSchema", () => {
  it("drops a member the contract does not name, and refuses an unknown code", () => {
    const valid = {
      type: problemType("NOT_FOUND"),
      title: "Nothing here.",
      status: 404,
      code: "NOT_FOUND",
    };
    expect(apiProblemSchema.safeParse(valid).success).toBe(true);
    expect(apiProblemSchema.parse({ ...valid, extra: 1 })).toStrictEqual(valid);
    expect(apiProblemSchema.safeParse({ ...valid, code: "NOPE" }).success).toBe(
      false,
    );
    expect(
      apiProblemSchema.parse({
        ...valid,
        issues: [{ path: ["a"], code: "x", message: "m" }],
      }),
    ).toStrictEqual({ ...valid, issues: [{ path: ["a"], code: "x" }] });
    expect(
      apiProblemSchema.safeParse({
        ...valid,
        issues: [{ path: [1], code: "x" }],
      }).success,
    ).toBe(false);
  });
});
