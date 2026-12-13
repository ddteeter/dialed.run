/**
 * What `serveApi` runs on in the Worker (design 346): the operation table,
 * the `apiToken` gate over the primary and `API_TOKEN_SECRET`, the
 * limiter, `last_used_at`, and the reporters. Built per request, so each
 * reads the clock once; the gate's remembered refusals are the isolate's,
 * made on the first request that asks.
 *
 * No session is held on the API side yet (design 370 §A2): the `session`
 * gate refuses every request until the API's own auth instance (A3) is
 * built, so the scheme fails closed in the deploy between the two.
 */
import { env, primaryCoreDb, waitUntil } from "../../env";
import type { SessionAnswer } from "../../lib/contracts/api-v1/sessions";
import { nowSeconds } from "../../lib/now";
import {
  refusalMemory,
  tokenHolder,
  touchApiToken,
  type RefusalMemory,
} from "../auth/api-tokens";
import { captureException, captureReport } from "../ops/sentry";
import { operations } from "./operations";
import { isWithinReadLimit } from "./rate-limit";
import type { ApiDeps } from "./serve";

/**
The isolate's own state, made on first use.
*/
const isolate: { refusals?: RefusalMemory } = {};

/**
 * The `session` gate until A3: every request is refused as one with no
 * session is, whatever it carried.
 */
function noSessionYet(headers: Headers): Promise<SessionAnswer> {
  return Promise.resolve({
    held: false,
    refusal: "AUTH_REQUIRED",
    hasCredentials: headers.has("authorization"),
  });
}

export function apiDeps(now = nowSeconds()): ApiDeps {
  isolate.refusals ??= refusalMemory();
  const memory = isolate.refusals;
  return {
    operations: operations(),
    report: captureException,
    gate: (headers) =>
      tokenHolder(headers, {
        db: primaryCoreDb(),
        secret: env.API_TOKEN_SECRET,
        now,
        memory,
        keepAlive: waitUntil,
        report: captureReport,
      }),
    withinLimit: (tokenId) => isWithinReadLimit(tokenId),
    touch: (holder) => touchApiToken(primaryCoreDb(), holder, now),
    keepAlive: waitUntil,
    sessionGate: noSessionYet,
  };
}
