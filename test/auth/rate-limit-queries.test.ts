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
import { inBackground } from "./background";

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
    background: inBackground,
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
What one signed-out session read from `address` asks D1, and its status.
*/
async function oneRequest(
  auth: ReturnType<typeof authOn>,
  baseUrl: string,
  address: string,
) {
  const request = new Request(`${baseUrl}/api/auth/get-session`, {
    headers: { "cf-connecting-ip": address },
  });
  const { status, outcome } = await runInD1Scope(
    undefined,
    async () => {
      const response = await auth.handler(request);
      return { status: response.status, outcome: scopeOutcome() };
    },
    { tallyAs: "/api/auth/get-session" },
  );
  return {
    status,
    statements: outcome.queries?.statements ?? -1,
    roundTrips: outcome.queries?.roundTrips ?? -1,
  };
}

const HTTPS = "https://dialed.run";

describe("the rate limiter's queries", () => {
  it("are none on an http origin, where it is off", async () => {
    const http = "http://localhost";
    expect(await oneRequest(authOn(http), http, "192.0.2.1")).toEqual({
      status: 200,
      statements: 0,
      roundTrips: 0,
    });
  });

  it("are AUTH_RATE_LIMIT_QUERIES.allowed on an https origin, for an address's first request and its next", async () => {
    const auth = authOn(HTTPS);
    const allowed = { status: 200, ...AUTH_RATE_LIMIT_QUERIES.allowed };
    expect([
      await oneRequest(auth, HTTPS, "192.0.2.2"),
      await oneRequest(auth, HTTPS, "192.0.2.2"),
    ]).toEqual([allowed, allowed]);
  });

  it("are AUTH_RATE_LIMIT_QUERIES.refused for a request past the allowance", async () => {
    const auth = authOn(HTTPS);
    const address = "192.0.2.3";
    // The allowance as `create-auth.ts` sets it, for every path Better
    // Auth's special rules do not name: the session read is one.
    const allowance = auth.options.rateLimit.max;
    expect(allowance).toBeGreaterThan(0);
    for (let index = 0; index < allowance; index += 1) {
      const { status } = await oneRequest(auth, HTTPS, address);
      expect(status).toBe(200);
    }
    expect(await oneRequest(auth, HTTPS, address)).toEqual({
      status: 429,
      ...AUTH_RATE_LIMIT_QUERIES.refused,
    });
  });
});
