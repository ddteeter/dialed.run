import { and, desc, eq, exists, gt, gte, or, sql, type SQL } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import {
  dlqBatchHandler,
  gaveUpClear,
  gaveUpUpsert,
  shortRawError,
} from "../ops/gave-up";
import { productLinks, products, productSnapshots } from "../../db/schema-core";
import type { PrimaryCoreDb } from "../../env";
import { nowSeconds } from "../../lib/now";
import { firstRowWhere } from "../../lib/sql/keyed-read";
import { consumeEach } from "../../lib/sql/queue-batch";
import type { ExtractedProduct } from "../../lib/contracts";
import { applyExtraction, type ApplyReport } from "../products";
import {
  dropProductLink,
  recordLinkRead,
  type ProductRef,
} from "../products/links";
import {
  mapPageCodes,
  pageAgreement,
  takeBrandName,
  type PageCheck,
} from "../products/matching";
import { abandonedBefore } from "./abandon";
import { beforeStored, PageFetchError, pageFailureReason } from "./bounds";
import { rereadIfOwed } from "./enqueue";
import { fetchProductPage } from "./fetch-page";
import { isHomeLanding } from "./home-landing";
import { runLadder, type LadderResult } from "./ladder";
import { UnreadableAnswerError } from "./model/chat-completions";
import { isTerminalFailure, rungAfterModel } from "./model-turn";
import { markReadFailed, processReadJob } from "./link-reads";
import {
  enrichmentMessageSchema,
  type EnrichJob,
  type EnrichmentMessage,
} from "./queue-messages";
import { putSnapshot, readSnapshot, recordSnapshot } from "./snapshot";
import type { EnrichmentDeps } from "./deps";
import { Uncounted, type ReceiptFor } from "../ops/limits";
import type { ModelTurn } from "./model/counted";
import { claimModelTurn, claimPageFetch, claimProxyFor } from "./spend-limit";

/**
 * The concrete handle `coreDb()` returns, spelled out:
 * `lib/sql/keyed-read` takes the un-parameterised `DrizzleD1Database`, and the
 * generic `ReturnType<typeof drizzle>` other modules use is wider than it —
 * so this names the one type both sides accept.
 */
type Db = DrizzleD1Database & { $client: D1Database };

/**
 * The `dialed-enrichment` consumer: fetch → snapshot → ladder → write-back,
 * once per product, and safely more than once.
 *
 * **What a redelivery must not do is fetch again.** Fetching is the step
 * with a bill and a blocklist behind it, so a job that got as far as
 * storing the page and then failed — a D1 hiccup on the write-back, say —
 * must resume from the snapshot it already has. A snapshot fetched inside
 * `REUSE_WINDOW_MS` is therefore reused rather than refetched, which is the
 * idempotency the packet asks for ("dedupe on productId + snapshot") and
 * also what makes a duplicate message from the sweep cost nothing. A
 * snapshot whose `rung` is still `none` is reused whatever its age: stored
 * and not yet read to a write-back, or read with nothing found. So a job
 * put off with its page stored reads that page when it next runs, however
 * long it waited.
 *
 * **A person's ask is the exception.** A paste or the Desk's Retry sends
 * `askedAt`, and that job reuses only a page stored since: one its own
 * earlier delivery stored. Anything older is fetched fresh.
 *
 * **Only a `pending` row is work.** `requestEnrichment` flips the row to
 * `pending` before sending, so `pending` is the claim: a message for a
 * `done` product is a redelivery after success, and a message for a `none`
 * one was sent without the row having flipped. Both are acked, and nothing
 * is read for them, but a `done` product whose `source_url` is a link it
 * has never read is asked for once more (`rereadIfOwed`): a delivery that
 * finished it and ended before asking leaves exactly that behind.
 *
 * **Which errors are terminal is the one judgement here.** A
 * `PageFetchError` is the page itself refusing — a 403 with no proxy, a
 * private host, an oversized body, a 404 — and no retry changes that, so
 * the row goes to `failed` and the message is acked (law 6: the failure is
 * on the row, where the closet can show it). So is an
 * `UnreadableAnswerError`: no model answer to read (not an object, no
 * content, or none in time), one try on the product, and the hourly
 * sweep's re-drive is the next one. So is anything thrown while the page
 * is fetched and stored — a network throw, a timeout, a D1 or R2 error
 * there — which `beforeStored` makes a `PageFetchError`, so each try is
 * one counted fetch. A D1 error in the reads before the fetch (the
 * product, its stored page, the counts) is thrown as itself, as is
 * anything else — a write-back conflict, a model HTTP or network error —
 * so the queue's own retry machinery owns it (law 3) and the DLQ handler
 * below marks the row when it gives up.
 */

const REUSE_WINDOW_MS = 60 * 60 * 1000;

/**
 * A page that refused us: the row goes to `failed`, and what the Desk's
 * Gave up will need is kept (R-119). One try, because a terminal failure
 * is not retried by the queue; the sweep's re-drives each add one more.
 *
 * **Listed only once the system stops retrying** (Operator Screens D6).
 * Inside its first day the sweep re-drives a failed product every hour,
 * so the failure is parked on the product (`extraction_error`, a try on
 * `extraction_tries`) and the sweep lists it when the day runs out
 * (`listAbandonedEnrichments`). Past the day — a fresh paste, an
 * operator's Retry — nothing will retry it, so it is listed now, in the
 * batch that fails it.
 */
async function markFailed(
  db: Db,
  product: { id: string; createdAt: number },
  error: PageFetchError | UnreadableAnswerError,
): Promise<void> {
  const failed = stillPending(product.id);
  if (product.createdAt > abandonedBefore()) {
    await db
      .update(products)
      .set({
        extractionStatus: "failed",
        extractionError: shortRawError(error.message),
        extractionTries: sql`coalesce(${products.extractionTries}, 0) + 1`,
      })
      .where(failed);
    return;
  }
  // The row first, so its condition reads the product before the update
  // fails it.
  await db.batch([
    gaveUpUpsert(
      db,
      {
        kind: "enrichment",
        subjectId: product.id,
        reason: pageFailureReason(error.message),
        rawError: error.message,
        tries: 1,
      },
      nowSeconds(),
      whilePending(db, product.id),
    ),
    // batch-unguarded -- a product another message finished is not failed, and
    // the Gave-up row before it is held to the same `pending` (`whilePending`)
    db.update(products).set({ extractionStatus: "failed" }).where(failed),
  ]);
}

/**
 * The product, while it is still `pending`: a failure decided from a read
 * lands only if no other message for it finished in between.
 */
function stillPending(productId: string): SQL | undefined {
  return and(
    eq(products.id, productId),
    eq(products.extractionStatus, "pending"),
  );
}

/**
 * Whether the product is still `pending` as the statement runs: the
 * condition a Gave-up row for it is written under, so the Desk never lists
 * a product another message finished (`giveUpEach`).
 */
function whilePending(db: Db, productId: string): SQL {
  return exists(
    db
      .select({ one: sql`1` })
      .from(products)
      .where(stillPending(productId)),
  );
}

/**
 * Which of a product's snapshots a job may read: one stored at or after
 * `askedAt` (epoch ms) when a person asked, else one fetched after `since`
 * or whose rung is still `none`.
 */
function reusableSnapshot(
  since: number,
  askedAt: number | undefined,
): SQL | undefined {
  return askedAt === undefined
    ? or(
        gt(productSnapshots.fetchedAt, since),
        eq(productSnapshots.rung, "none"),
      )
    : gte(productSnapshots.fetchedAt, askedAt);
}

/**
The newest snapshot of a product `reusableSnapshot` allows, if any.
*/
async function latestSnapshot(
  db: Db,
  productId: string,
  since: number,
  askedAt?: number,
  also?: SQL,
) {
  const reusable = reusableSnapshot(since, askedAt);
  const [row] = await db
    .select()
    .from(productSnapshots)
    .where(and(eq(productSnapshots.productId, productId), reusable, also))
    .orderBy(desc(productSnapshots.fetchedAt))
    .limit(1);
  return row;
}

/**
 * Run the ladder over a stored page and write the result back, updating
 * the snapshot's rung to what this run found — the column's job is to say
 * whether re-running would help, and after a re-run that is a new answer.
 */
async function extractStored(
  deps: EnrichmentDeps,
  turn: ModelTurn | undefined,
  productId: string,
  snapshot: { id: string; url: string },
  html: string,
  link?: ReadLink,
): Promise<ApplyReport | undefined> {
  return extractFrom(
    deps,
    turn,
    productId,
    snapshot,
    html,
    runLadder(new URL(snapshot.url), html),
    link,
  );
}

/**
 * The product a job reads, and the link it read it from: `source_url` as
 * the job found it, which is the `product_links` row the read is recorded
 * on.
 */
interface ReadLink {
  product: ProductRef;
  url: string;
}

/**
 * Everything after the ladder: the model's turn, the recorded rung, the
 * page weighed against the product, the brand's name, the read and the
 * codes on the link, then the write-back.
 *
 * Takes the ladder's result rather than the page alone, because the fetch
 * path already has one — and running the ladder twice over the same
 * megabytes to avoid passing it would be a strange saving.
 *
 * **A page is applied only when it agrees with the product** (owner,
 * 2026-12-11; `pageAgreement`). One that does not changes no name, fact
 * or code: its link is recorded as read but not this product's, so the
 * `reads` pick moves to a link that read OK, and the product is `done`
 * again. Undefined then, as nothing was applied.
 *
 * **The write-back is last**, because it is what marks the product `done`
 * and a redelivery of a `done` product reads nothing. Everything before it
 * is safe to run twice (the rename, the link's read, the codes' insert),
 * so a delivery that fails part-way leaves the product `pending` and the
 * next one does it all again.
 */
async function extractFrom(
  deps: EnrichmentDeps,
  turn: ModelTurn | undefined,
  productId: string,
  snapshot: { id: string; url: string },
  html: string,
  result: LadderResult,
  link?: ReadLink,
): Promise<ApplyReport | undefined> {
  // The model runs last and only over a blank the deterministic rungs left
  // — see `model/rung.ts`. Unconfigured, it does not run at all and the
  // deterministic answer is the answer, which is the same degradation the
  // proxy fetch makes (law 5).
  // **Always, when one is configured.** There used to be a
  // `requiresModel(result.extracted)` gate here — ask only where the
  // deterministic rungs left the composition blank — and it stopped meaning
  // anything when the last of those rungs gave the field up
  // (2026-09-14): the ladder cannot fill it, so the gate was a condition
  // no input could make false.
  const rung = await rungAfterModel(turn, result, {
    html,
    url: snapshot.url,
  });
  await deps.db
    .update(productSnapshots)
    .set({ rung })
    .where(eq(productSnapshots.id, snapshot.id));
  const { extracted } = result;
  const check = await pageAgreement(deps.db, productId, {
    landed: snapshot.url,
    name: extracted.name,
    codes: extracted.codes ?? [],
    gender: extracted.gender,
  });
  if (!check.agrees) {
    await setPageAside(deps.db, check.product, link?.url);
    return undefined;
  }
  // The brand's own page names the product (design 364 §3).
  await takeBrandName(deps.db, productId, snapshot.url, extracted.name);
  if (link !== undefined) {
    await keepRead(deps.db, link, check, extracted.availability);
  }
  return applyExtraction(deps.db, productId, extracted, rung, snapshot.url);
}

/**
 * A page that does not agree with the product: its link read, but not
 * this product's (`read_ok` false), so the `reads` pick moves to a link
 * that read OK; then the product `done` again, while it is still
 * `pending`. A re-read on the Desk (`reextract`) has no link and no claim,
 * and changes nothing.
 */
async function setPageAside(
  db: PrimaryCoreDb,
  product: ProductRef,
  url: string | undefined,
): Promise<void> {
  if (url !== undefined) {
    await recordLinkRead(db, product, url, { ok: false });
  }
  await db
    .update(products)
    .set({ extractionStatus: "done" })
    .where(stillPending(product.id));
}

/**
 * What a read found, on the link it read (design 364 §2), so a page that
 * answered keeps its place in the link's roles; and the page's trusted
 * codes mapped to the product (§4), so the next page carrying one finds
 * it. A code is mapped only when the page's name is near the product's
 * (owner, 2026-12-11), and a style number counts only from a page on the
 * brand's own list, judged by where the page landed (`pageAgreement`).
 */
async function keepRead(
  db: PrimaryCoreDb,
  link: ReadLink,
  check: PageCheck,
  availability: ExtractedProduct["availability"],
): Promise<void> {
  await recordLinkRead(db, link.product, link.url, { ok: true, availability });
  if (check.isNear) await mapPageCodes(db, check);
}

/**
 * A read that landed somewhere denied (R-176, design 171), or on the
 * shop's home page (`isHomeLanding`): nothing it found is kept, and the
 * product lets go of the link (design 364 §2). Back to `none`, so the next
 * save asks again — of the next link, which `source_url` now names, or of
 * the next runner's when this was the only one — and not `failed`, which
 * the sweep would re-drive into the same page every hour for a day.
 *
 * `none` first: a delivery that ends between the two writes leaves the
 * link for the next read to drop again, where the other order would leave
 * a `pending` product with no link, which fails.
 */
async function dropSource(
  db: PrimaryCoreDb,
  product: ProductRef,
  sourceUrl: string,
): Promise<void> {
  await db
    .update(products)
    .set({ extractionStatus: "none" })
    .where(eq(products.id, product.id));
  await dropProductLink(db, product, sourceUrl);
}

/**
 * Fetch, store, record, extract, write back — the bytes go to R2 before
 * anything tries to understand them (D-31), and the row is written before
 * the ladder reads them (SA-M32), as `none` until `extractFrom` records
 * the rung that read it. A delivery that ends inside the ladder leaves a
 * stored page the next one reads again, rather than fetching it again.
 *
 * **Where the page landed is checked before anything is kept** (R-176): a
 * link that redirected to a denied site leaves no snapshot and no specs
 * behind, and is denied wherever it would show. One that landed on the
 * shop's home page (`isHomeLanding`) is let go the same way, before the
 * model is asked about a page of other products.
 */
async function fetchAndExtract(
  deps: EnrichmentDeps,
  receipt: ReceiptFor<"page-fetch">,
  product: ProductRef,
  sourceUrl: string,
): Promise<"deferred" | undefined> {
  const productId = product.id;
  const stored = await beforeStored(() =>
    fetchAndStore(deps, receipt, product, sourceUrl),
  );
  if (stored === undefined) return undefined;
  const { page, id } = stored;
  // After the page is stored, so the sweep's next try reads it again
  // rather than fetching it again: its rung is still `none`, which keeps
  // it reusable at any age.
  const turn = await claimModelTurn(deps.db, deps.model);
  if (turn === "spent") return "deferred";
  const ladder = deps.ladder ?? runLadder;
  const result = ladder(new URL(page.finalUrl), page.html);
  await extractFrom(
    deps,
    turn,
    productId,
    { id, url: page.finalUrl },
    page.html,
    result,
    { product, url: sourceUrl },
  );
  return undefined;
}

/**
 * The fetch and the stored page, or nothing when the page landed
 * somewhere denied.
 */
async function fetchAndStore(
  deps: EnrichmentDeps,
  receipt: ReceiptFor<"page-fetch">,
  product: ProductRef,
  sourceUrl: string,
): Promise<
  { page: Awaited<ReturnType<typeof fetchProductPage>>; id: string } | undefined
> {
  const page = await fetchProductPage(sourceUrl, receipt, {
    fetchImpl: deps.fetchImpl,
    proxyApiKey: deps.proxyApiKey,
    claimProxy: () => claimProxyFor(deps.db, product.id),
  });
  // Denied first, so a denied landing is recorded wherever it lands.
  if (
    (await deps.isLandingDenied(sourceUrl, page.finalUrl)) ||
    isHomeLanding(page.finalUrl)
  ) {
    await dropSource(deps.db, product, sourceUrl);
    return;
  }
  const fetchedAt = Date.now();
  const r2Key = await putSnapshot(product.id, page.html, fetchedAt);
  const id = await recordSnapshot(deps.db, {
    productId: product.id,
    url: page.finalUrl,
    r2Key,
    rung: "none",
    fetchedAt,
  });
  return { page, id };
}

/**
 * No page fetched before the one the product reads was added (design 364
 * §3): a re-read of a brand's link that the sweep re-sends, with no
 * `askedAt`, must not read the retailer's page stored an hour before.
 *
 * **From the second after it was added.** `first_seen_at` is in seconds,
 * rounded down, and a snapshot's `fetched_at` in milliseconds, so a page
 * stored in the same second could be from before the link or after it.
 * Such a page is fetched again rather than trusted.
 */
function fetchedSinceAdded(db: Db, productId: string, sourceUrl: string) {
  const addedMs = db
    .select({ ms: sql<number>`(${productLinks.firstSeenAt} + 1) * 1000` })
    .from(productLinks)
    .where(
      and(
        eq(productLinks.productId, productId),
        eq(productLinks.url, sourceUrl),
      ),
    );
  return gte(productSnapshots.fetchedAt, sql`coalesce((${addedMs}), 0)`);
}

/**
 * The work for a `pending` product: a stored page `latestSnapshot` allows,
 * or a fresh fetch — `deferred` when the hour's fetches or model calls are
 * spent (`spend-limit.ts`), and the row stays `pending` for the hourly
 * sweep.
 */
async function extractPending(
  deps: EnrichmentDeps,
  job: EnrichJob,
  product: ProductRef,
  sourceUrl: string,
): Promise<"deferred" | undefined> {
  const { productId } = job;
  const recent = await latestSnapshot(
    deps.db,
    productId,
    Date.now() - REUSE_WINDOW_MS,
    job.askedAt,
    fetchedSinceAdded(deps.db, productId, sourceUrl),
  );
  if (recent !== undefined) {
    const stored = await readSnapshot(recent.r2Key);
    if (stored !== undefined) {
      const turn = await claimModelTurn(deps.db, deps.model);
      if (turn === "spent") return "deferred";
      await extractStored(deps, turn, productId, recent, stored, {
        product,
        url: sourceUrl,
      });
      return undefined;
    }
  }
  const receipt = await claimPageFetch(deps.db);
  return receipt === undefined
    ? "deferred"
    : fetchAndExtract(deps, receipt, product, sourceUrl);
}

async function processEnrichJob(
  deps: EnrichmentDeps,
  job: EnrichJob,
): Promise<void> {
  const { productId } = job;
  const row = await firstRowWhere(
    deps.db,
    products,
    eq(products.id, productId),
  );
  if (row?.extractionStatus === "done") {
    await rereadIfOwed(deps.db, productId, deps.captureException);
    return;
  }
  if (row?.extractionStatus !== "pending") return;

  try {
    // `String(null)` is "null", which is not a URL. A pending row with no
    // URL cannot come from `requestEnrichment`, which requires one to flip
    // the row; a hand-edited one goes through the same door as any other
    // bad URL — a terminal `PageFetchError`, reported, and the row failed —
    // rather than a private branch that fails it silently.
    const outcome = await extractPending(deps, job, row, String(row.sourceUrl));
    if (outcome === "deferred") return;
  } catch (error) {
    if (!isTerminalFailure(error)) throw error;
    deps.captureException(error, { surface: "enrichment-fetch", productId });
    await markFailed(deps.db, row, error);
    // A page that would not come is a link that did not read (design 364
    // §2), so the product's roles move to a link that did, and the sweep's
    // next try reads that one. A model that could not answer says nothing
    // of the link.
    if (error instanceof PageFetchError) {
      await recordLinkRead(deps.db, row, String(row.sourceUrl), { ok: false });
    }
    return;
  }
  // A product the Desk listed as given up is off it, and one with a
  // failure parked for listing has nothing left to list: the sweep's
  // re-drive, or the queue's own retry, got there (R-119). After the
  // write-back rather than in its batch, because `applyExtraction` is the
  // products module's own write; a clear that fails throws, and the
  // redelivery finds the product `done` and stops — leaving a row whose
  // Retry finds nothing to claim and goes, which is the operator's to press.
  await deps.db.batch([
    gaveUpClear(deps.db, "enrichment", productId),
    deps.db
      .update(products)
      .set({ extractionError: sql`NULL`, extractionTries: sql`NULL` })
      .where(eq(products.id, productId)),
  ]);
  // A save that added the brand's link while this read the retailer's
  // moved `source_url` to it, and could not ask for its read: the product
  // was `pending` then. The brand's page is read now (design 364 §3). Only
  // after the product is `done`, which is what the claim takes; a delivery
  // that ends before it is redelivered, finds the product `done` and asks
  // above.
  await rereadIfOwed(deps.db, productId, deps.captureException);
}

export async function handleEnrichmentBatch(
  batch: MessageBatch,
  deps: EnrichmentDeps,
): Promise<void> {
  await consumeEach(batch, enrichmentMessageSchema, {
    process: (job) =>
      job.type === "enrich"
        ? processEnrichJob(deps, job)
        : processReadJob(deps, job),
    invalidMessage: "invalid enrichment queue message",
    context: contextOf,
    captureException: deps.captureException,
  });
}

/**
The id a message is about, for Sentry.
*/
function contextOf(job: EnrichmentMessage): Record<string, string> {
  return job.type === "enrich"
    ? { productId: job.productId }
    : { readId: job.readId };
}

/**
 * Law 6: a job that exhausted its retries lands on the row, where the
 * closet can show that enrichment gave up, in Sentry, and — once the
 * system stops retrying it — on the Desk's Gave up. Only a row still
 * `pending` is marked — a retry that finally succeeded before the DLQ
 * caught up must not be un-succeeded, nor listed as a failure. The read
 * decides; the update re-checks, in case the product finished in between.
 *
 * Inside the product's first day the sweep will re-drive it, so the dead
 * letter is parked like `markFailed`'s refusal — its tries counted, no
 * error, since the DLQ is not handed one — and listed when the day runs
 * out. Past it, it is listed in the batch that fails it.
 */
export async function handleEnrichmentDlqBatch(
  batch: MessageBatch,
  deps: EnrichmentDeps,
  tries: number,
): Promise<void> {
  await dlqBatchHandler(
    batch,
    enrichmentMessageSchema,
    deps,
    tries,
    `dead-lettered job on ${batch.queue}`,
    async (job) => {
      // A read that gave up is a miss: its row says so, and nothing waits
      // on it past its deadline to be listed (design 318).
      if (job.type === "read-link") {
        await markReadFailed(deps, job.readId);
        return;
      }
      const { productId } = job;
      const row = await firstRowWhere(
        deps.db,
        products,
        eq(products.id, productId),
      );
      if (row?.extractionStatus !== "pending") return;
      // Parked here and nothing returned: one statement, so no batch to
      // join, and no row to write yet.
      if (row.createdAt > abandonedBefore()) {
        await deps.db
          .update(products)
          .set({
            extractionStatus: "failed",
            extractionError: sql`NULL`,
            extractionTries: sql`coalesce(${products.extractionTries}, 0) + ${tries}`,
          })
          .where(stillPending(productId));
        return;
      }
      return {
        subject: { kind: "enrichment", subjectId: productId },
        onlyIf: whilePending(deps.db, productId),
        writes: [
          // batch-unguarded -- a product no longer pending is not failed, and
          // the Gave-up row this write rides with is held to the same condition
          // (`onlyIf`)
          deps.db
            .update(products)
            .set({ extractionStatus: "failed" })
            .where(stillPending(productId)),
        ],
      };
    },
  );
}

/**
 * Re-run the ladder over the latest stored page without refetching — the
 * mechanism that makes a better parser or a promoted fibre retroactive
 * (D-31, packet §6). Nothing when the product has never been snapshotted,
 * when the snapshot row points at an object that is not there, or when
 * the stored page is one the ladder refuses to read (a `PageFetchError`).
 *
 * The operator's own press, so its model call is not counted against the
 * hour's (owner, 2026-11-21).
 */
export async function reextract(
  deps: EnrichmentDeps,
  productId: string,
): Promise<ApplyReport | undefined> {
  const latest = await latestSnapshot(deps.db, productId, 0);
  if (latest === undefined) return undefined;
  const html = await readSnapshot(latest.r2Key);
  if (html === undefined) return undefined;
  try {
    return await extractStored(
      deps,
      operatorTurn(deps.model),
      productId,
      latest,
      html,
    );
  } catch (error) {
    if (error instanceof PageFetchError) return undefined;
    throw error;
  }
}

/**
 * The model's turn on the Desk's re-run: the operator's own press, so its
 * one call is not counted against the hour's (owner, 2026-11-21).
 */
function operatorTurn(model: EnrichmentDeps["model"]): ModelTurn | undefined {
  return model === undefined
    ? undefined
    : { model, receipt: new Uncounted("operator") };
}
