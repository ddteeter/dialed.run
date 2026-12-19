import { APIError } from "better-auth/api";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authErrors, authLogger } from "../../src/modules/auth/auth-logs";
import { makeAccounts } from "./app-sessions";

/**
 * What Better Auth writes to the log keeps no bound value of a failed
 * statement: an address, a session token, an IP.
 */
const VALUES = ["runner@example.test", "session-token-value", "203.0.113.9"];

function failedSelect(): DrizzleQueryError {
  return new DrizzleQueryError(
    'select "id" from "session" where "token" = ? and "ip_address" = ?',
    VALUES,
    new Error("D1_ERROR: no such column: ip_address"),
  );
}

/**
A sink that keeps what it was handed, as text.
*/
function kept() {
  const lines: string[] = [];
  return {
    lines,
    sink: (level: string, message: string, args: unknown[]) => {
      lines.push([level, message, ...args.map(String)].join(" | "));
    },
  };
}

function expectNoValues(text: string): void {
  for (const value of VALUES) expect(text).not.toContain(value);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Better Auth's logger", () => {
  it("writes a failed statement's reason and words, without its values", () => {
    const { lines, sink } = kept();
    authLogger(sink).log("error", "Failed to get session", failedSelect());
    expect(lines).toHaveLength(1);
    const [line = ""] = lines;
    expect(line).toContain("error | Failed to get session");
    expect(line).toContain('select "id"');
    expect(line).toContain("no such column");
    expectNoValues(line);
  });

  it("hands other values on as they are", () => {
    const { lines, sink } = kept();
    authLogger(sink).log("warn", "plain", "a reason", 3);
    expect(lines).toStrictEqual(["warn | plain | a reason | 3"]);
  });
});

describe("Better Auth's endpoint errors", () => {
  it("are written scrubbed when they are no APIError, or a 500", () => {
    const { lines, sink } = kept();
    const errors = authErrors(sink);
    errors.onError(failedSelect());
    errors.onError(
      new APIError("INTERNAL_SERVER_ERROR", { message: "server broke" }),
    );
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain("auth endpoint failed");
    expect(lines[0]).toContain("no such column");
    expect(lines[1]).toContain("server broke");
    expectNoValues(lines.join("\n"));
  });

  it("are not written when Better Auth refused on purpose", () => {
    const { lines, sink } = kept();
    const errors = authErrors(sink);
    errors.onError(new APIError("UNAUTHORIZED"));
    errors.onError(new APIError("BAD_REQUEST"));
    errors.onError(new APIError("TOO_MANY_REQUESTS"));
    expect(lines).toStrictEqual([]);
  });
});

describe("an instance createAuth builds", () => {
  it("logs through both, to the console, without the values", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {
      // kept, not printed
    });
    makeAccounts().options.logger.log("error", "Failed", failedSelect());
    makeAccounts().options.onAPIError.onError(failedSelect());
    expect(error).toHaveBeenCalledTimes(2);
    const written = error.mock.calls.flat().map(String).join("\n");
    expect(written).toContain("no such column");
    expectNoValues(written);
  });

  it("logs to warn and to the console's plain line by level", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {
      // kept
    });
    const log = vi.spyOn(console, "log").mockImplementation(() => {
      // kept
    });
    makeAccounts().options.logger.log("warn", "careful");
    makeAccounts().options.logger.log("info", "noted");
    makeAccounts().options.logger.log("debug", "traced");
    expect(warn.mock.calls).toStrictEqual([["careful"]]);
    expect(log.mock.calls).toStrictEqual([["noted"], ["traced"]]);
  });
});
