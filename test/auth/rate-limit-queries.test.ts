import { describe, expect, it } from "vitest";

import { env } from "../../src/env";
import { AUTH_RATE_LIMIT_QUERIES } from "../../src/lib/query-report";
import {
  primaryDb,
  runInD1Scope,
  scopeOutcome,
} from "../../src/lib/sql/d1-session";
import { createAuth } from "../../src/modules/auth/create-auth";
import { recordingMail } from "./mail-recorder";
import { OPEN_ACCESS } from "./open-access";

/**
 * #565 part 4: what Better Auth's rate limiter adds to each `/api/auth/*`
 * request. It runs only on an https origin (`deploymentPosture`), so the
 * e2e run, on http, never counts it; the query report states it instead,
 * as `AUTH_RATE_LIMIT_QUERIES`, and this holds that figure to the limiter.
 *
 * Two instances alike but for the origin: what the https one asks D1
 * beyond the http one is the limiter. A signed-out session read asks
 * nothing else, so the difference is the whole of it.
 */

function authOn(baseUrl: string) {
  return createAuth({
    db: primaryDb(env.DIALED_CORE),
    secret: "test-secret-not-for-production",
    baseUrl,
    mail: recordingMail(),
    access: OPEN_ACCESS,
    passwordScreen: {
      verdict: () => Promise.resolve("clean" as const),
      report: () => {
        // nothing to report: this screen always answers
      },
    },
  });
}

/**
What one signed-out session read from `address` asks D1, on `baseUrl`.
*/
async function oneRequest(baseUrl: string, address: string) {
  const auth = authOn(baseUrl);
  const request = new Request(`${baseUrl}/api/auth/get-session`, {
    headers: { "cf-connecting-ip": address },
  });
  const outcome = await runInD1Scope(
    undefined,
    async () => {
      const response = await auth.handler(request);
      expect(response.status).toBe(200);
      return scopeOutcome();
    },
    { tallyAs: "/api/auth/get-session" },
  );
  return {
    statements: outcome.queries?.statements ?? -1,
    roundTrips: outcome.queries?.roundTrips ?? -1,
  };
}

describe("the rate limiter's queries", () => {
  it("are none on an http origin, where it is off", async () => {
    expect(await oneRequest("http://localhost", "192.0.2.1")).toEqual({
      statements: 0,
      roundTrips: 0,
    });
  });

  it("are AUTH_RATE_LIMIT_QUERIES on an https origin, for an address's first request and its next", async () => {
    const address = "192.0.2.2";
    const first = await oneRequest("https://dialed.run", address);
    const next = await oneRequest("https://dialed.run", address);
    expect([first, next]).toEqual([
      AUTH_RATE_LIMIT_QUERIES,
      AUTH_RATE_LIMIT_QUERIES,
    ]);
  });
});
