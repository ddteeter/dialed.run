import { env, type PrimaryCoreDb } from "../../env";
import { readRowOf, useReadOnSave } from "./link-reads";
import {
  isClaimable,
  requestEnrichment,
  requestReread,
  type RequestOutcome,
} from "./request";
import type { RequestDeps } from "./request";
import { canSpendRunnerRequest } from "./spend-limit";

/**
 * `requestEnrichment` with this Worker's bindings, and the promise that it
 * cannot fail the thing that called it.
 *
 * The queue binding stops here rather than at the call site so that a paste
 * path in another module does not have to know what a queue is — and so
 * `request.ts` itself stays importable by a test without them.
 *
 * **The reporter is the caller's**, which is not squeamishness about
 * bindings: `modules/ops` imports this module to route the queue batch, so
 * reaching back into it for `captureException` is a cycle
 * (`ops -> enrichment -> ops`) and dependency-cruiser says so. Every other
 * dependency in this lane is injected for testability; this one is injected
 * because the graph requires it.
 *
 * **Never throws** (law 5). `requestEnrichment` already swallows a failed
 * send, because the row is the durable half; this also swallows a failed
 * *claim*, which is the remaining way a D1 hiccup could take a garment save
 * down with it. A failed send leaves the row `pending` for the
 * `enrichment-retry` cron to find; a failed claim leaves it as it was,
 * which no cron reads, so the next save that links the product asks again.
 *
 * **Counted against the runner who asked** (`spend-limit.ts`): only a
 * request that could claim the product is counted, so re-saving a garment
 * whose product is done or in flight spends nothing. Over the day's count
 * nothing is asked; the garment saves all the same.
 *
 * **A link that was read first is not read again** (design 318): when the
 * save's `link` is the product's source and has a read, the read is
 * applied to the product, or waits to be, and nothing is queued or
 * counted (`useReadOnSave`).
 */
export async function enqueueEnrichment(
  db: PrimaryCoreDb,
  product: Parameters<typeof isClaimable>[0] & Readonly<{ id: string }>,
  requestedBy: string,
  captureException: RequestDeps["captureException"],
  link?: string,
): Promise<RequestOutcome> {
  const productId = product.id;
  try {
    // Only the product's own page: a link pasted under the name of a
    // product another page already sources reads some other piece. A save
    // without a link is "undefined" here, which no source (a URL) can be.
    if (String(link) === product.sourceUrl) {
      const read = await readRowOf(db, product.sourceUrl);
      if ((await useReadOnSave(db, read, productId)) !== "none") {
        return "skipped";
      }
      // A product read already, whose page is now one it has never read:
      // a brand's link that arrived after a retailer's (design 364 §3).
      if (product.extractionStatus === "done") {
        return await rereadIfOwed(db, productId, captureException);
      }
    }
    // In this order: a request that could not go is never counted.
    if (
      !isClaimable(product) ||
      !(await canSpendRunnerRequest(db, requestedBy))
    ) {
      return "skipped";
    }
    return await requestEnrichment(db, productId, {
      queue: env.ENRICHMENT_QUEUE,
      captureException,
    });
  } catch (error) {
    captureException(error, { surface: "enrichment-enqueue", productId });
    return "skipped";
  }
}

/**
 * `requestReread` with this Worker's queue: a `done` product whose
 * `source_url` is a link it has never read is read once more (design 364
 * §3). For a save that names that link, and for the consumer, which finds
 * one after a save moved `source_url` while its read was in flight.
 *
 * Throws what the claim throws: the save's caller swallows it, and the
 * consumer's queue retries it.
 */
export function rereadIfOwed(
  db: PrimaryCoreDb,
  productId: string,
  captureException: RequestDeps["captureException"],
): Promise<RequestOutcome> {
  return requestReread(db, productId, {
    queue: env.ENRICHMENT_QUEUE,
    captureException,
  });
}
