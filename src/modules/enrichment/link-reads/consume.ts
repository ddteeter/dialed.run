import { and, eq, isNull, sql } from "drizzle-orm";

import { env, type PrimaryCoreDb } from "../../../env";
import { linkReads } from "../../../db/schema-core";
import { validExtracted } from "../../../lib/contracts";
import { nowSeconds } from "../../../lib/now";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import type { ReceiptFor } from "../../ops/limits";
import { beforeStored } from "../bounds";
import type { EnrichmentDeps } from "../deps";
import { fetchProductPage } from "../fetch-page";
import { isHomeLanding } from "../home-landing";
import { runLadder, type LadderResult } from "../ladder";
import { isTerminalFailure, rungAfterModel } from "../model-turn";
import type { ReadLinkJob } from "../queue-messages";
import { requestEnrichment } from "../request";
import { putPage, readSnapshot, readSnapshotKey } from "../snapshot";
import type { ModelTurn } from "../model/counted";
import { claimModelTurn, claimPageFetch, claimProxyFor } from "../spend-limit";
import { matchPage } from "../../products/matching";
import { applyIfOwed, decisionIdOf, matchedProductOf } from "./attach";
import { isWithinDeadline } from "./state";

type ReadRow = typeof linkReads.$inferSelect;
interface Page {
  html: string;
  url: string;
  /**
   * Where the fetch landed, kept on the row with the page (design 364
   * §4), so a page read back from R2 knows it too. Undefined for a page
   * stored before the landing was kept: an unknown landing is no brand's
   * page (`matchPage`, `applyReadTo`).
   */
  landed: string | undefined;
  /**
  Where it is kept, which the finished read names with what it found.
  */
  key: string;
}

/**
 * A pasted link's read (design 318): the page, the ladder and the model,
 * as a product's enrichment reads them (`consume.ts`), with the answer
 * kept on the read's own row until a save names the product.
 *
 * **Only a `pending` read is work**, as only a `pending` product is: the
 * paste's claim made it so, and a message for a read already `done` or
 * `failed` is a redelivery and is acked. A `done` one first applies what
 * it owes (`applyIfOwed`), for a delivery whose apply threw after the
 * read was marked `done`.
 *
 * **A redelivery does not fetch again.** The page's key is on the row as
 * soon as it is stored, so a try that stored it and failed after reads
 * it back.
 *
 * **The deadline** (`READ_DEADLINE_S`): a read that lands inside it is
 * applied to the product a save named while it ran, so a piece saved
 * mid-read fills (Design 390.2). One that lands after is kept on the row
 * alone, for the next paste of the link, and fills no piece (390.3).
 *
 * **A read that ends with nothing for the product a save named hands it
 * on** (`ownReadOwed`, #2278): one that failed, or landed late.
 *
 * Errors are the product job's: a page that refuses or a model with no
 * readable answer fails the read (`failed`, one try); anything else is
 * thrown for the queue's retries (law 3).
 */
export async function processReadJob(
  deps: EnrichmentDeps,
  job: ReadLinkJob,
): Promise<void> {
  const row = await firstRowWhere(
    deps.db,
    linkReads,
    eq(linkReads.id, job.readId),
  );
  if (row === undefined) return;
  if (row.status === "done") {
    // A redelivery: the apply after `done` threw, or this is a duplicate.
    await applyOrHandOn(deps, row, await productASaveNamed(deps.db, row));
    return;
  }
  if (row.status === "failed") {
    // A redelivery of a read that failed: what it owed the product a
    // save named, if the delivery that failed it ended first.
    await ownReadOwed(deps, row.productId);
    return;
  }
  try {
    const page = await pageFor(deps, row);
    if (page === "deferred") return;
    if (page === "miss") {
      await markReadFailed(deps, row.id);
      return;
    }
    // After the page is stored, so the next try reads it rather than
    // fetching it again.
    const turn = await claimModelTurn(deps.db, deps.model);
    if (turn === "spent") return;
    await finishRead(deps, turn, row, page);
  } catch (error) {
    if (!isTerminalFailure(error)) throw error;
    deps.captureException(error, { surface: "link-read", readId: row.id });
    await markReadFailed(deps, row.id);
  }
}

/**
 * The page to read: the one this read already stored, or a fresh fetch —
 * `deferred` when the hour's fetches are spent (the read stays `pending`
 * for the sweep), `miss` when the link landed somewhere denied (R-176) or
 * on the shop's home page (`isHomeLanding`), which keeps nothing.
 */
async function pageFor(
  deps: EnrichmentDeps,
  row: ReadRow,
): Promise<Page | "deferred" | "miss"> {
  if (row.snapshotR2Key !== null) {
    const html = await readSnapshot(row.snapshotR2Key);
    if (html !== undefined) {
      return {
        html,
        url: row.url,
        landed: row.landedUrl ?? undefined,
        key: row.snapshotR2Key,
      };
    }
  }
  const receipt = await claimPageFetch(deps.db);
  return receipt === undefined
    ? "deferred"
    : beforeStored(() => fetchAndStore(deps, receipt, row));
}

async function fetchAndStore(
  deps: EnrichmentDeps,
  receipt: ReceiptFor<"page-fetch">,
  row: ReadRow,
): Promise<Page | "miss"> {
  const page = await fetchProductPage(row.url, receipt, {
    fetchImpl: deps.fetchImpl,
    proxyApiKey: deps.proxyApiKey,
    claimProxy: () => claimProxyFor(deps.db, row.id),
  });
  // Denied first, so a denied landing is recorded wherever it lands.
  if (
    (await deps.isLandingDenied(row.url, page.finalUrl)) ||
    isHomeLanding(page.finalUrl)
  )
    return "miss";
  const key = await putPage(readSnapshotKey(row.id, Date.now()), page.html);
  await deps.db
    .update(linkReads)
    // Where it landed, with the page, so a try that reads it back knows
    // whether it was the brand's (design 364 §4).
    .set({ snapshotR2Key: key, landedUrl: page.finalUrl })
    .where(and(eq(linkReads.id, row.id), eq(linkReads.status, "pending")));
  return {
    html: page.html,
    url: page.finalUrl,
    landed: page.finalUrl,
    key,
  };
}

/**
 * The ladder and the model over the page, the answer on the row with the
 * page it came from, and, inside the deadline, on the product a save
 * named while it ran. Two deliveries at once each keep their own page, so
 * the one that finishes first names the page its answer read.
 *
 * **Applied only to a product a save named.** The row's product as the
 * finishing write returns it is a save's: the product the page matched is
 * named after it, in the same batch, for F to fill from, and changes no
 * product (design 364 §5). A save of the link applies it then.
 */
async function finishRead(
  deps: EnrichmentDeps,
  turn: ModelTurn | undefined,
  row: ReadRow,
  page: Page,
): Promise<void> {
  const result = (deps.ladder ?? runLadder)(new URL(page.url), page.html);
  const rung = await rungAfterModel(turn, result, page);
  // An existing product the page is, unless a save named one while it ran
  // (design 364 §5). The decision's id is the claim's, so a redelivery
  // logs it once, and a read claimed again after it failed logs its own.
  const matched =
    row.productId === null
      ? await matchPage(deps.db, {
          landed: page.landed,
          extracted: result.extracted,
          decisionId: decisionIdOf(row),
        })
      : undefined;
  const finished = markDone(deps.db, row.id, page, { ...result, rung });
  const [rows] =
    matched === undefined
      ? [await finished]
      : await deps.db.batch([
          finished,
          nameMatched(deps.db, row.id, matched.id),
        ]);
  const [done] = rows;
  if (done !== undefined) {
    await applyOrHandOn(deps, done, done.productId ?? undefined);
  }
}

/**
 * A finished read and the product a save named while it ran: applied
 * inside the deadline (`applyIfOwed`). Past it the read is a miss for
 * the piece and nothing it found is applied (design 318 §5), so the
 * product is handed to its own enrichment.
 */
async function applyOrHandOn(
  deps: EnrichmentDeps,
  read: ReadRow,
  productId: string | undefined,
): Promise<void> {
  const now = nowSeconds();
  await applyIfOwed(deps.db, read, productId, now);
  if (!isWithinDeadline(read.claimedAt, now)) {
    await ownReadOwed(deps, productId);
  }
}

/**
 * The product a save named, handed to its own enrichment when the read
 * it waited on ends with nothing for it (#2278). The save asked for no
 * enrichment of its own while the read ran (`enqueueEnrichment`), so the
 * product is still `none`, which no sweep reads: its piece would say the
 * page is being read until it was saved again. Only a product never read
 * is claimed (`requestEnrichment`), so a redelivery asks once, and a
 * product the read did fill is left alone. Not counted against a runner:
 * the consumer has none, as its re-read has none (`rereadIfOwed`).
 *
 * `String(null)` and `String(undefined)` are no product's id, so a read
 * no save named claims nothing and needs no branch of its own.
 */
async function ownReadOwed(
  deps: Pick<EnrichmentDeps, "db" | "captureException">,
  productId: string | null | undefined,
): Promise<void> {
  await requestEnrichment(deps.db, String(productId), {
    queue: env.ENRICHMENT_QUEUE,
    captureException: deps.captureException,
  });
}

/**
 * The read `done`, with its answer and its own page's key and landing,
 * while it is still `pending`: the row as it is then, with the product a
 * save named, if one did.
 */
function markDone(
  db: PrimaryCoreDb,
  readId: string,
  page: Page,
  { extracted, rung }: LadderResult,
) {
  // batch-unguarded -- a read another delivery finished is left as it
  // finished it, and naming its match then is that delivery's
  return db
    .update(linkReads)
    .set({
      status: "done",
      extracted: JSON.stringify(validExtracted(extracted)),
      snapshotR2Key: page.key,
      // With its own page's landing, as the page's key is.
      landedUrl: page.landed,
      rung,
      tries: sql`NULL`,
    })
    .where(and(eq(linkReads.id, readId), eq(linkReads.status, "pending")))
    .returning();
}

/**
The product the page matched, named on a read no save named: what F fills from, a catalogue hit.
*/
// fallow-ignore-next-line code-duplication -- a set-if-unset update of a read's product; it rhymes with runs' pairRunWith only in query shape, another table and module
function nameMatched(db: PrimaryCoreDb, readId: string, productId: string) {
  // batch-unguarded -- a read a save named keeps the save's product
  return db
    .update(linkReads)
    .set({ productId })
    .where(and(eq(linkReads.id, readId), isNull(linkReads.productId)));
}

/**
 * The product a save named on a finished read, or undefined for none:
 * the read's product, unless it is the one its claim's match named, which
 * a paste names for F's fill and only a save applies.
 */
async function productASaveNamed(
  db: PrimaryCoreDb,
  row: ReadRow,
): Promise<string | undefined> {
  const matched = await matchedProductOf(db, row);
  const named = row.productId ?? undefined;
  return named === matched ? undefined : named;
}

/**
 * A read that will not answer: `failed`, its try counted, while it is
 * still `pending` — a read another delivery finished is left alone. The
 * product a save named while it ran is handed to its own enrichment
 * (`ownReadOwed`), by the row as the write found it, so a save that
 * named it during the fetch is not missed.
 */
export async function markReadFailed(
  deps: Pick<EnrichmentDeps, "db" | "captureException">,
  readId: string,
): Promise<void> {
  const [failed] = await deps.db
    .update(linkReads)
    .set({
      status: "failed",
      tries: sql`coalesce(${linkReads.tries}, 0) + 1`,
    })
    .where(and(eq(linkReads.id, readId), eq(linkReads.status, "pending")))
    .returning({ productId: linkReads.productId });
  await ownReadOwed(deps, failed?.productId);
}
