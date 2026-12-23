/**
 * What `serveApi` runs on in the Worker (design 346): the operation table,
 * the `apiToken` gate over the primary and `API_TOKEN_SECRET`, the
 * `session` gate over the API's own auth instance (design 370 §A3), the
 * limiter, `last_used_at`, and the reporters. Built per request, so each
 * reads the clock once; the token gate's remembered refusals are the
 * isolate's, made on the first request that asks.
 */
import { env, primaryCoreDb, waitUntil } from "../../env";
import { nowSeconds } from "../../lib/now";
import {
  refusalMemory,
  tokenHolder,
  touchApiToken,
  type RefusalMemory,
} from "../auth/api-tokens";
import { apiSessionGate } from "../auth/api-sessions";
import { captureException, captureReport } from "../ops/sentry";
import { operations } from "./operation-table";
import { isWithinReadLimit } from "./rate-limit";
import type { ApiDeps } from "./serve";

/**
The isolate's own state, made on first use.
*/
const isolate: { refusals?: RefusalMemory } = {};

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
    sessionGate: apiSessionGate,
  };
}
