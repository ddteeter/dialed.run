import { and, eq, isNull, sql } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import {
  linkReads,
  productMatchDecisions,
  productSnapshots,
  products,
} from "../../../db/schema-core";
import { firstColumnWhere } from "../../../lib/sql/keyed-read";
import { applyExtraction, fillPiecesSavedSince } from "../../products";
import { isReadsPick, recordLinkRead } from "../../products/links";
import {
  mapPageCodes,
  pageAgreement,
  takeBrandName,
} from "../../products/matching";
import { recordSnapshot } from "../snapshot";
import { storedExtraction } from "./fill";
import { isWithinDeadline } from "./state";

type ReadRow = typeof linkReads.$inferSelect;

/**
 * A finished read, applied to the product a save named (design 318): its
 * page recorded against the product, so the page is not fetched twice, and
 * what it found written through `applyExtraction`, whose ledger keeps
 * every field a person typed or corrected.
 *
 * The snapshot's time is the read's claim: the fetch followed it within
 * the deadline, and `product_snapshots` wants a time for its order, not a
 * receipt.
 *
 * **A page is applied only when it agrees with the product** (owner,
 * 2026-12-11; `pageAgreement`): `apart` when it does not, and its link is
 * recorded as read but not this product's (`read_ok` false), so the
 * `reads` pick moves to a link that read OK. No name, fact or code
 * changes. A product nothing had read is `done` then, as it is when the
 * queue's own read sets a page aside, so the piece says the page doesn't
 * match rather than that it is still being read (#2133).
 *
 * **Where the page landed decides what it may say for the brand** (design
 * 364 §3–4): only a landing on the brand's list names the product or maps
 * its style numbers; its GTINs are mapped from any page. The landing is
 * the read's own (`landed_url`, design 364 §4), so a save, a redelivery
 * and a page read back from R2 know it as a fresh fetch does. A read
 * finished before it was kept has none, and an unknown landing is no
 * brand's page, so a retailer a brand's link redirected to never names
 * the product or vouches for a code.
 *
 * **A code is mapped only when the names agree** (owner, 2026-12-11): the
 * page's cleaned name is near the product's, or the read was matched to
 * this product (`matchPage`) rather than named by a save.
 *
 * **The snapshot goes last**, so it says the read was applied whole
 * (`applyIfOwed`): an apply that throws first (`ExtractionConflictError`,
 * safe to run again) leaves none, and the queue's retry applies it.
 */
export async function applyReadTo(
  db: PrimaryCoreDb,
  read: ReadRow,
  productId: string,
): Promise<"applied" | "apart"> {
  const rung = read.rung ?? "none";
  const extracted = storedExtraction(read.extracted);
  const landed = read.landedUrl ?? undefined;
  const check = await pageAgreement(db, productId, {
    landed,
    name: extracted.name,
    codes: extracted.codes ?? [],
    gender: extracted.gender,
  });
  if (!check.agrees) {
    await recordLinkRead(db, check.product, read.url, { ok: false });
    // Only from `none`: a product already read or being read keeps its
    // status, which its own read ends.
    await db
      .update(products)
      .set({ extractionStatus: "done" })
      .where(
        and(eq(products.id, productId), eq(products.extractionStatus, "none")),
      );
    return "apart";
  }
  await applyExtraction(db, productId, extracted, rung, read.url);
  // The brand's own page names the product (design 364 §3).
  if (landed !== undefined) {
    await takeBrandName(db, productId, landed, extracted.name);
  }
  // Its trusted codes are the product's, so the next page carrying one
  // finds it (rule 1).
  if (check.isNear || (await matchedProductOf(db, read)) === productId) {
    await mapPageCodes(db, check);
  }
  // The read is its link's too (design 364 §2): read OK, and what its
  // offers said, so the link can be shown.
  await recordLinkRead(db, check.product, read.url, {
    ok: true,
    availability: extracted.availability,
  });
  if (read.snapshotR2Key !== null) {
    await recordSnapshot(db, {
      productId,
      url: read.url,
      r2Key: read.snapshotR2Key,
      rung,
      fetchedAt: (read.claimedAt ?? read.createdAt) * 1000,
    });
  }
  return "applied";
}

/**
The id of the match decision a read's claim logs (`matchPage`).
*/
export function decisionIdOf(row: ReadRow): string {
  return `${row.id}.${String(row.claimedAt)}`;
}

/**
 * The product this claim of the read was matched to (`matchPage`), if
 * any: the product its match decision names.
 */
export async function matchedProductOf(
  db: PrimaryCoreDb,
  read: ReadRow,
): Promise<string | undefined> {
  const matched = await firstColumnWhere(
    db,
    productMatchDecisions,
    productMatchDecisions.productId,
    eq(productMatchDecisions.id, decisionIdOf(read)),
  );
  return matched ?? undefined;
}

/**
 * A finished read, applied to `productId`, the product a save named while
 * it ran, and the type and layer of the pieces saved meanwhile filled, if
 * it is still inside its deadline and not applied already: the consumer's
 * last step, and a redelivery's whole job when the apply threw after the
 * read was marked `done`. Undefined is no save's product, and applies nothing:
 * the product a paste's match named is applied by a save. Applied is its
 * page recorded against the product, which `applyReadTo` writes last. A
 * read with no stored page has no such mark, and only the delivery that
 * finished it applies it.
 */
export async function applyIfOwed(
  db: PrimaryCoreDb,
  read: ReadRow,
  productId: string | undefined,
  now: number,
): Promise<void> {
  const { snapshotR2Key } = read;
  if (
    productId === undefined ||
    snapshotR2Key === null ||
    !isWithinDeadline(read.claimedAt, now)
  )
    return;
  await applyUnlessRecorded(db, read, productId);
  // The pieces saved while it ran take what has no default (390.2).
  await fillPiecesSavedSince(db, productId, read.claimedAt ?? read.createdAt);
}

/**
 * `applyReadTo`, unless the read's page is already recorded against the
 * product, which it writes last: a redelivery, or a save replayed under
 * its key, applies nothing twice. A read with no stored page has no mark
 * and is applied.
 *
 * **Only from the page the product reads** (design 364 §2, `isReadsPick`):
 * a retailer's page read for a product whose brand page reads is not
 * applied, so it never overwrites the brand's facts: `none` then,
 * `applied` when the read is the product's, applied now or before, and
 * `apart` when its page does not agree with the product (`applyReadTo`).
 */
async function applyUnlessRecorded(
  db: PrimaryCoreDb,
  read: ReadRow,
  productId: string,
): Promise<"applied" | "apart" | "none"> {
  // `IS`, not `=`, so a read with no page needs no branch of its own: a
  // snapshot's key is never null, so `IS NULL` finds nothing and the read
  // is applied.
  const thisPage = and(
    eq(productSnapshots.productId, productId),
    sql`${productSnapshots.r2Key} IS ${read.snapshotR2Key}`,
  );
  const recorded = await firstColumnWhere(
    db,
    productSnapshots,
    productSnapshots.id,
    thisPage,
  );
  if (recorded !== undefined) return "applied";
  if (!(await isReadsPick(db, productId, read.url))) return "none";
  return applyReadTo(db, read, productId);
}

/**
 * What a save does with its link's read: `applied` when the read had
 * finished with an answer (named and applied now, or before), `apart`
 * when that answer's page does not agree with the product, so nothing of
 * it was applied and the link is recorded as not the product's, `none` too
 * when the product reads another of its links, `waiting` when it is
 * still running and names this product (the consumer applies it if it
 * lands inside the deadline), and `none` when there is no read to use, so
 * the product's own enrichment is asked for as it always was. A running
 * read that names another product is `none`: the consumer applies only to
 * the product it names.
 *
 * A read that finished with no extraction (the seeded rows, which only
 * point at a product) is `none`: applying an empty answer would mark the
 * product read and stop its own enrichment ever running.
 *
 * **What the naming returns decides**, not the row read before it: a read
 * the consumer finished in between had no product to apply to, so the
 * save applies it.
 */
export async function useReadOnSave(
  db: PrimaryCoreDb,
  read: ReadRow | undefined,
  productId: string,
): Promise<"applied" | "apart" | "waiting" | "none"> {
  if (read === undefined || read.status === "failed") return "none";
  if (read.status === "done" && read.extracted === null) return "none";
  // The read's first product stays: it is the shared row a later paste of
  // the link fills from.
  const [named] = await db
    .update(linkReads)
    .set({ productId })
    .where(and(eq(linkReads.id, read.id), isNull(linkReads.productId)))
    .returning();
  const latest = named ?? read;
  if (latest.status === "failed") return "none";
  if (latest.status === "pending") {
    return latest.productId === productId ? "waiting" : "none";
  }
  // The read's row says where its page landed (design 364 §4).
  return applyUnlessRecorded(db, latest, productId);
}
