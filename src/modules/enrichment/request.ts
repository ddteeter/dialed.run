import {
  and,
  eq,
  exists,
  isNotNull,
  isNull,
  lte,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { productLinks, products } from "../../db/schema-core";
import { nowSeconds } from "../../lib/now";
import { didClaim } from "../../lib/sql/claim";
import { firstColumnWhere } from "../../lib/sql/keyed-read";
import { qualified } from "../../lib/sql/qualified";
import { abandonedBefore } from "./abandon";
import type { EnrichmentMessage } from "./queue-messages";

type Db = ReturnType<typeof drizzle>;

export interface RequestDeps {
  /**
  The shape of `env.ENRICHMENT_QUEUE.send` and nothing more, so a test can
  hand in a spy without restating a queue's response type.
  */
  queue: { send: (message: EnrichmentMessage) => Promise<unknown> };
  captureException: (error: unknown, context: Record<string, string>) => void;
}

/**
The work is now owed (`queued`), or nothing changed (`skipped`).
*/
export type RequestOutcome = "queued" | "skipped";

/**
 * Ask for a product to be enriched. Called from the paste path after the
 * product row exists.
 *
 * **Reconciliation, not a transaction** (law 8c). Nothing spans D1 and a
 * queue, so this is two steps in the order that fails safely: the row is
 * marked `pending` first — that column is the durable "this product owes an
 * extraction" — and the send is a fast path. A send that fails leaves a
 * `pending` row the hourly sweep re-dispatches; a send that succeeds
 * without the row having flipped is a message the consumer ignores. The
 * failure is reported and swallowed, because enrichment must never fail
 * the garment save that asked for it (law 5).
 *
 * **A person's ask fetches a fresh page.** The job carries `askedAt`, so
 * the consumer reads no page stored before it, however recent and whether
 * or not a rung read it.
 *
 * The flip is the dedupe: only `none` and `failed` become `pending`, so a
 * second paste of the same URL while a job is in flight sends nothing, and
 * `done` is `reextract`'s business rather than a refetch.
 *
 * **A `failed` product only once its first day is over.** Inside the day
 * the hourly sweep owns its retry (`ENRICHMENT_RETRY_WINDOW_S`), so a
 * paste then would only fetch the same page again sooner. Past it, a paste
 * is what asks again. `isClaimable` is the same rule for a row in hand; a
 * test holds the two together. The Desk's Retry is `retryFailedEnrichment`.
 */
export async function requestEnrichment(
  db: Db,
  productId: string,
  deps: RequestDeps,
  now = nowSeconds(),
): Promise<RequestOutcome> {
  const neverTriedOrDayOver = or(
    eq(products.extractionStatus, "none"),
    lte(products.createdAt, abandonedBefore(now)),
  );
  return claimAndSend(db, productId, deps, neverTriedOrDayOver);
}

/**
 * A product's first read, for the reads that owe one (#2278): claimed only
 * while nothing has read it, so a product whose own read failed keeps to
 * the sweep's tries and the Desk's Retry.
 */
export async function requestFirstRead(
  db: Db,
  productId: string,
  deps: RequestDeps,
): Promise<RequestOutcome> {
  return claimAndSend(db, productId, deps, undefined, ["none"]);
}

/**
 * The Desk's Retry (Operator Screens D6): an operator asked for this one,
 * so a `failed` product is claimed whatever its age.
 */
export async function retryFailedEnrichment(
  db: Db,
  productId: string,
  deps: RequestDeps,
): Promise<RequestOutcome> {
  return claimAndSend(db, productId, deps);
}

/**
 * Read a product once more, from a link it has never read (design 364
 * §3): a brand's link that arrived after a retailer's page was read, and
 * is now what the product reads (`linkRoles`). Claimed `done` to
 * `pending` only while that link has no read, so it happens once a link,
 * and counted against the hour's fetches and model calls when the
 * consumer runs. A save counts it against its runner first
 * (`enqueueEnrichment`), once `isRereadOwed` says one is owed.
 */
export async function requestReread(
  db: Db,
  productId: string,
  deps: RequestDeps,
): Promise<RequestOutcome> {
  return claimAndSend(db, productId, deps, sourceUnread(db), ["done"]);
}

/**
 * Whether `requestReread` would claim this product now: it is `done`, and
 * the link its `source_url` names has no read. Asked without claiming, so
 * a save can count its runner only for a re-read that is owed.
 */
export async function isRereadOwed(
  db: Db,
  productId: string,
): Promise<boolean> {
  const owed = await firstColumnWhere(
    db,
    products,
    products.id,
    and(
      eq(products.id, productId),
      eq(products.extractionStatus, "done"),
      sourceUnread(db),
    ),
  );
  return owed !== undefined;
}

/**
 * The product's `source_url` is one of its links with no read: one
 * condition for the claim and for the question asked before it.
 */
function sourceUnread(db: Db): SQL {
  // Qualified: in the subquery an unqualified `id` is the link's own.
  const itsUnreadSource = and(
    eq(productLinks.productId, qualified(products, products.id)),
    eq(productLinks.url, qualified(products, products.sourceUrl)),
    // fallow-ignore-next-line code-duplication -- an unread-source EXISTS over product_links; it rhymes with rename.ts's name-taken EXISTS only in query shape, another table
    isNull(productLinks.lastReadAt),
  );
  return exists(
    db
      .select({ one: sql`1` })
      .from(productLinks)
      .where(itsUnreadSource),
  );
}

async function claimAndSend(
  db: Db,
  productId: string,
  deps: RequestDeps,
  also?: SQL,
  from: readonly ("none" | "failed" | "done")[] = ["none", "failed"],
): Promise<RequestOutcome> {
  const wasClaimed = await didClaim(
    db,
    products,
    { id: products.id, status: products.extractionStatus },
    productId,
    from,
    { extractionStatus: "pending" },
    and(isNotNull(products.sourceUrl), also),
  );
  if (!wasClaimed) return "skipped";

  try {
    await deps.queue.send({ type: "enrich", productId, askedAt: Date.now() });
  } catch (error) {
    deps.captureException(error, { surface: "enrichment-request", productId });
  }
  // Queued even when the send failed: the row is `pending`, which is the
  // durable half, and the hourly sweep sends what this could not.
  return "queued";
}

/**
 * Whether `requestEnrichment` would claim this product row: a link, and
 * either never tried or failed and past the sweep's day. For a caller
 * that must decide before claiming (the per-runner count is spent only on
 * a request that can go).
 */
export function isClaimable(
  product: Readonly<{
    sourceUrl: string | null;
    extractionStatus: string;
    createdAt: number;
  }>,
  now = nowSeconds(),
): boolean {
  if (product.sourceUrl === null) return false;
  if (product.extractionStatus === "none") return true;
  return (
    product.extractionStatus === "failed" &&
    product.createdAt <= abandonedBefore(now)
  );
}
