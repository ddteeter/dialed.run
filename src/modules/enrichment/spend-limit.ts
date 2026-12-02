/**
 * The bounds on what enrichment spends: a page fetch, a proxy credit, a
 * model call and a stored snapshot are each paid for, so each has a
 * fixed-window count in `rate_limits` (owner, 2026-11-15):
 *
 * - one runner's enrichment requests, 50 a day, counted where a garment
 *   save asks for one (`closet`'s `productLinkFor`). Over it the garment
 *   still saves and links to its product, unenriched (law 5);
 * - page fetches across everyone, 200 an hour, counted in the consumer
 *   before a fetch. Over it the job stays `pending` for the hourly sweep;
 * - proxy calls for one product, one a day, counted before the shared
 *   count below, so a product's later tries that day go direct only and
 *   spend nothing shared (owner, 2026-11-21). A product whose call the
 *   shared count refuses is given its count back;
 * - proxy calls across everyone, 150 a day, counted before each one. Over
 *   either, a refused page is a failed fetch, as it is with no proxy key;
 * - model calls across everyone, 200 an hour, counted before each one the
 *   consumer makes (owner, 2026-11-21). Over it the job stays `pending`
 *   for the hourly sweep, as it does when fetches are spent. The Desk's
 *   "Re-run extraction" is the operator's own press and is not counted.
 *
 * Each count is one upsert (`isWithinRateLimit`), so two requests at
 * once cannot both read the last one free; the daily sweep and the purge
 * treat them as they treat the send limits.
 */
import type { drizzle } from "drizzle-orm/d1";

import {
  GLOBAL_SUBJECT,
  type RateLimitKind,
} from "../../lib/contracts/rate-limits";
import type { ExtractionModel } from "../../lib/contracts";
import { nowSeconds } from "../../lib/now";
import {
  claimRateLimit,
  forgetRateLimit,
  isWithinRateLimit,
  type SendClaim,
} from "../ops/limits";

type Db = ReturnType<typeof drizzle>;

const HOUR_S = 60 * 60;
const DAY_S = 24 * HOUR_S;

export const ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY = 50;
export const PAGE_FETCHES_PER_HOUR = 200;
export const PROXY_CALLS_PER_DAY = 150;
export const PROXY_CALLS_PER_PRODUCT_PER_DAY = 1;
export const MODEL_CALLS_PER_HOUR = 200;

/**
 * A count with a subject of its own (a runner, a product): one more spent
 * at `now`, answering whether it was within `limit` for the window.
 */
function perSubject(kind: RateLimitKind, limit: number, windowS: number) {
  return (db: Db, subject: string, now = nowSeconds()): Promise<boolean> =>
    isWithinRateLimit(db, kind, subject, limit, windowS, now);
}

/**
A count across everyone, under `GLOBAL_SUBJECT`.
*/
function acrossEveryone(kind: RateLimitKind, limit: number, windowS: number) {
  const isWithinForSubject = perSubject(kind, limit, windowS);
  return (db: Db, now = nowSeconds()): Promise<boolean> =>
    isWithinForSubject(db, GLOBAL_SUBJECT, now);
}

/**
 * One of a runner's enrichment requests or link reads, if they have one
 * left, and when they have more if not: the window is a day from their
 * first, not a calendar day, so bulk paste can say "You can read these at
 * {time}" (owner, 2026-12-01, on #1421).
 */
export function claimRunnerRequest(
  db: Db,
  userId: string,
  now = nowSeconds(),
): Promise<SendClaim> {
  return claimRateLimit(
    db,
    "enrich-runner",
    userId,
    ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY,
    DAY_S,
    now,
  );
}

/**
`claimRunnerRequest`'s answer as yes or no, for a save that only needs that.
*/
export async function canSpendRunnerRequest(
  db: Db,
  userId: string,
  now = nowSeconds(),
): Promise<boolean> {
  const claim = await claimRunnerRequest(db, userId, now);
  return claim.isAllowed;
}

/**
One page fetch this hour, if any is left.
*/
export const canSpendPageFetch = acrossEveryone(
  "page-fetch",
  PAGE_FETCHES_PER_HOUR,
  HOUR_S,
);

/**
One proxy call today, if any is left.
*/
export const canSpendProxyCall = acrossEveryone(
  "proxy-call",
  PROXY_CALLS_PER_DAY,
  DAY_S,
);

/**
One proxy call today for this product, if it has not had one.
*/
export const canSpendProductProxyCall = perSubject(
  "proxy-product",
  PROXY_CALLS_PER_PRODUCT_PER_DAY,
  DAY_S,
);

/**
 * The product's proxy count, forgotten: one statement, for a call the
 * shared count refused, so the product has not had its call.
 */
export function forgetProductProxyCall(db: Db, productId: string) {
  return forgetRateLimit(db, "proxy-product", productId);
}

/**
One model call this hour, if any is left.
*/
export const canSpendModelCall = acrossEveryone(
  "model-call",
  MODEL_CALLS_PER_HOUR,
  HOUR_S,
);

/**
 * Whether the consumer may not ask the model now: one is configured and
 * the hour's model calls are spent (`spend-limit.ts`). Asked before the
 * ladder reads the page, and over it nothing is written to the product: it
 * stays `pending` for the hourly sweep. Writing the deterministic answer
 * alone would mark the product `done`, which is never claimed again. The Desk's re-run is
 * the operator's own press and does not ask (owner, 2026-11-21).
 */
export async function isModelCallSpent(
  db: Db,
  model: ExtractionModel | undefined,
): Promise<boolean> {
  return model !== undefined && !(await canSpendModelCall(db));
}

/**
 * One proxy call for this product, or this link's read (design 318, its
 * id as the subject): the product's own count for the day
 * first, so a product that has had its call spends nothing shared, then
 * the day's count across everyone. When the day's count refuses, the
 * product's count is forgotten, so the product has its call still when
 * the day's count has room again.
 */
export async function canSpendProxyFor(
  db: Db,
  productId: string,
): Promise<boolean> {
  if (!(await canSpendProductProxyCall(db, productId))) return false;
  if (await canSpendProxyCall(db)) return true;
  await forgetProductProxyCall(db, productId);
  return false;
}
