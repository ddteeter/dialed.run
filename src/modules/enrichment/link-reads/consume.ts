import { and, eq, sql } from "drizzle-orm";

import { linkReads } from "../../../db/schema-core";
import { validExtracted } from "../../../lib/contracts";
import { nowSeconds } from "../../../lib/now";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import { beforeStored } from "../bounds";
import type { EnrichmentDeps } from "../deps";
import { fetchProductPage } from "../fetch-page";
import { isHomeLanding } from "../home-landing";
import { runLadder } from "../ladder";
import { isTerminalFailure, rungAfterModel } from "../model-turn";
import type { ReadLinkJob } from "../queue-messages";
import { putPage, readSnapshot, readSnapshotKey } from "../snapshot";
import {
  canSpendPageFetch,
  canSpendProxyFor,
  isModelCallSpent,
} from "../spend-limit";
import { matchPage } from "../../products/matching";
import { applyIfOwed } from "./attach";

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
  if (row?.status === "done") {
    // A redelivery: the apply after `done` threw, or this is a duplicate.
    await applyIfOwed(deps.db, row, nowSeconds());
    return;
  }
  if (row?.status !== "pending") return;
  try {
    const page = await pageFor(deps, row);
    if (page === "deferred") return;
    if (page === "miss") {
      await markReadFailed(deps, row.id);
      return;
    }
    // After the page is stored, so the next try reads it rather than
    // fetching it again.
    if (await isModelCallSpent(deps.db, deps.model)) return;
    await finishRead(deps, row, page);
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
  return (await canSpendPageFetch(deps.db))
    ? beforeStored(() => fetchAndStore(deps, row))
    : "deferred";
}

async function fetchAndStore(
  deps: EnrichmentDeps,
  row: ReadRow,
): Promise<Page | "miss"> {
  const page = await fetchProductPage(row.url, {
    fetchImpl: deps.fetchImpl ?? fetch,
    proxyApiKey: deps.proxyApiKey,
    claimProxy: () => canSpendProxyFor(deps.db, row.id),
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
 */
async function finishRead(
  deps: EnrichmentDeps,
  row: ReadRow,
  page: Page,
): Promise<void> {
  const result = (deps.ladder ?? runLadder)(new URL(page.url), page.html);
  const rung = await rungAfterModel(deps.model, result, page);
  // An existing product the page is, unless a save named one while it ran
  // (design 364 §5): F then fills from that product, a catalogue hit. The
  // decision's id is the claim's, so a redelivery logs it once, and a read
  // claimed again after it failed logs its own.
  const matched =
    row.productId === null
      ? await matchPage(deps.db, {
          landed: page.landed,
          extracted: result.extracted,
          decisionId: `${row.id}.${String(row.claimedAt)}`,
        })
      : undefined;
  const [done] = await deps.db
    .update(linkReads)
    .set({
      status: "done",
      extracted: JSON.stringify(validExtracted(result.extracted)),
      snapshotR2Key: page.key,
      // With its own page's landing, as the page's key is.
      landedUrl: page.landed,
      rung,
      tries: sql`NULL`,
      // A save's naming since the row was read stays: it is the runner's.
      productId:
        matched === undefined
          ? undefined
          : sql`coalesce(${linkReads.productId}, ${matched.id})`,
    })
    .where(and(eq(linkReads.id, row.id), eq(linkReads.status, "pending")))
    .returning();
  if (done !== undefined) {
    await applyIfOwed(deps.db, done, nowSeconds());
  }
}

/**
 * A read that will not answer: `failed`, its try counted, while it is
 * still `pending` — a read another delivery finished is left alone.
 */
export async function markReadFailed(
  deps: Pick<EnrichmentDeps, "db">,
  readId: string,
): Promise<void> {
  await deps.db
    .update(linkReads)
    .set({
      status: "failed",
      tries: sql`coalesce(${linkReads.tries}, 0) + 1`,
    })
    .where(and(eq(linkReads.id, readId), eq(linkReads.status, "pending")));
}
