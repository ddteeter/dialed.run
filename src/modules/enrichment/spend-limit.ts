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
 * Each count is one upsert (`countWithin`), so two requests at
 * once cannot both read the last one free; the daily sweep and the purge
 * treat them as they treat the send limits.
 */
import type { drizzle } from "drizzle-orm/d1";

import {
  GLOBAL_SUBJECT,
  type RateLimitKind,
} from "../../lib/contracts/rate-limits";
import { nowSeconds } from "../../lib/now";
import {
  claimRateLimit,
  countWithin,
  forgetRateLimit,
  type ReceiptFor,
  type SendClaim,
} from "../ops/limits";
import { CountFailedError } from "./bounds";
import type { CountedExtractionModel, ModelTurn } from "./model/counted";

type Db = ReturnType<typeof drizzle>;

const HOUR_S = 60 * 60;
const DAY_S = 24 * HOUR_S;

export const ENRICHMENT_REQUESTS_PER_RUNNER_PER_DAY = 50;
export const PAGE_FETCHES_PER_HOUR = 200;
export const PROXY_CALLS_PER_DAY = 150;
export const PROXY_CALLS_PER_PRODUCT_PER_DAY = 1;
export const MODEL_CALLS_PER_HOUR = 200;

/**
 * One more of `kind` spent at `now` for `subject`, with the receipt the
 * call it pays for spends when it was within `limit` for the window.
 * Called on each use, never to build a closure at module scope, where
 * Stryker counts its code as static (design 283).
 */
function claimWithin<K extends RateLimitKind>(
  db: Db,
  count: Readonly<{ kind: K; subject: string; limit: number; windowS: number }>,
  now: number,
) {
  const { kind, subject, limit, windowS } = count;
  return countWithin(db, kind, subject, limit, windowS, now);
}

/**
 * One more of `kind` across everyone: the count whose subject is the
 * global one.
 */
function claimGlobal<K extends RateLimitKind>(
  db: Db,
  kind: K,
  limit: number,
  windowS: number,
  now: number,
) {
  return claimWithin(
    db,
    { kind, subject: GLOBAL_SUBJECT, limit, windowS },
    now,
  );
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
One page fetch this hour, if any is left: the receipt `fetchProductPage` spends.
*/
export function claimPageFetch(
  db: Db,
  now = nowSeconds(),
): Promise<ReceiptFor<"page-fetch"> | undefined> {
  return claimGlobal(db, "page-fetch", PAGE_FETCHES_PER_HOUR, HOUR_S, now);
}

/**
One proxy call today, if any is left: the receipt the proxy spends.
*/
export function claimProxyCall(
  db: Db,
  now = nowSeconds(),
): Promise<ReceiptFor<"proxy-call"> | undefined> {
  return claimGlobal(db, "proxy-call", PROXY_CALLS_PER_DAY, DAY_S, now);
}

/**
One proxy call today for this product, if it has not had one.
*/
export async function canSpendProductProxyCall(
  db: Db,
  productId: string,
  now = nowSeconds(),
): Promise<boolean> {
  const counted = await claimWithin(
    db,
    {
      kind: "proxy-product",
      subject: productId,
      limit: PROXY_CALLS_PER_PRODUCT_PER_DAY,
      windowS: DAY_S,
    },
    now,
  );
  return counted !== undefined;
}

/**
 * The product's proxy count, forgotten: one statement, for a call the
 * shared count refused, so the product has not had its call.
 */
export function forgetProductProxyCall(db: Db, productId: string) {
  return forgetRateLimit(db, "proxy-product", productId);
}

/**
One model call this hour, if any is left: the receipt the model spends.
*/
export function claimModelCall(
  db: Db,
  now = nowSeconds(),
): Promise<ReceiptFor<"model-call"> | undefined> {
  return claimGlobal(db, "model-call", MODEL_CALLS_PER_HOUR, HOUR_S, now);
}

/**
 * The model's turn for a page the consumer is about to read: `spent` when
 * one is configured and the hour's model calls are spent, else the model
 * with the receipt its one call spends, or nothing when there is no model.
 * Asked before the ladder reads the page, and over it nothing is written
 * to the product: it stays `pending` for the hourly sweep. Writing the
 * deterministic answer alone would mark the product `done`, which is
 * never claimed again. The Desk's re-run is the operator's own press and
 * does not ask (owner, 2026-11-21): `operatorTurn`.
 */
export async function claimModelTurn(
  db: Db,
  model: CountedExtractionModel | undefined,
): Promise<ModelTurn | "spent" | undefined> {
  if (model === undefined) return undefined;
  const receipt = await claimModelCall(db);
  return receipt === undefined ? "spent" : { model, receipt };
}

/**
 * One proxy call for this product, or this link's read (design 318, its
 * id as the subject): the product's own count for the day
 * first, so a product that has had its call spends nothing shared, then
 * the day's count across everyone, whose receipt the call spends. When
 * the day's count refuses, the product's count is forgotten, so the
 * product has its call still when the day's count has room again. It is
 * forgotten when the day's count fails too, so the queue's retry has it.
 *
 * Throws a `CountFailedError` when the database fails: that is no verdict
 * on the page, and the queue retries the job (#1883).
 */
export async function claimProxyFor(
  db: Db,
  productId: string,
): Promise<ReceiptFor<"proxy-call"> | undefined> {
  try {
    return (await canSpendProductProxyCall(db, productId))
      ? await claimSharedProxyCall(db, productId)
      : undefined;
  } catch (error) {
    throw new CountFailedError(error);
  }
}

/**
One of the day's proxy calls for a product just counted, whose own count is
forgotten when there is none to have.
*/
async function claimSharedProxyCall(
  db: Db,
  productId: string,
): Promise<ReceiptFor<"proxy-call"> | undefined> {
  let receipt: ReceiptFor<"proxy-call"> | undefined;
  try {
    receipt = await claimProxyCall(db);
  } finally {
    if (receipt === undefined) await forgetProductProxyCall(db, productId);
  }
  return receipt;
}
