import { and, eq, isNull } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { linkReads } from "../../../db/schema-core";
import { applyExtraction } from "../../products";
import { recordSnapshot } from "../snapshot";
import { storedExtraction } from "./fill";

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
 */
export async function applyReadTo(
  db: PrimaryCoreDb,
  read: ReadRow,
  productId: string,
): Promise<void> {
  const rung = read.rung ?? "none";
  if (read.snapshotR2Key !== null) {
    await recordSnapshot(db, {
      productId,
      url: read.url,
      r2Key: read.snapshotR2Key,
      rung,
      fetchedAt: (read.claimedAt ?? read.createdAt) * 1000,
    });
  }
  await applyExtraction(db, productId, storedExtraction(read.extracted), rung);
}

/**
 * What a save does with its link's read: `applied` when the read had
 * finished with an answer (named and applied now), `waiting` when it is
 * still running (named; the consumer applies it if it lands inside the
 * deadline), and `none` when there is no read to use, so the product's own
 * enrichment is asked for as it always was.
 *
 * A read that finished with no extraction (the seeded rows, which only
 * point at a product) is `none`: applying an empty answer would mark the
 * product read and stop its own enrichment ever running.
 */
export async function useReadOnSave(
  db: PrimaryCoreDb,
  read: ReadRow | undefined,
  productId: string,
): Promise<"applied" | "waiting" | "none"> {
  if (read === undefined || read.status === "failed") return "none";
  const isRunning = read.status === "pending";
  if (!isRunning && read.extracted === null) return "none";
  // The read's first product stays: it is the shared row a later paste of
  // the link fills from.
  await db
    .update(linkReads)
    .set({ productId })
    .where(and(eq(linkReads.id, read.id), isNull(linkReads.productId)));
  if (isRunning) return "waiting";
  await applyReadTo(db, read, productId);
  return "applied";
}
