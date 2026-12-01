import { and, eq, isNull } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { linkReads, productSnapshots } from "../../../db/schema-core";
import { firstColumnWhere } from "../../../lib/sql/keyed-read";
import { applyExtraction } from "../../products";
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
 * **The snapshot goes last**, so it says the read was applied whole
 * (`applyIfOwed`): an apply that throws first (`ExtractionConflictError`,
 * safe to run again) leaves none, and the queue's retry applies it.
 */
export async function applyReadTo(
  db: PrimaryCoreDb,
  read: ReadRow,
  productId: string,
): Promise<void> {
  const rung = read.rung ?? "none";
  await applyExtraction(db, productId, storedExtraction(read.extracted), rung);
  if (read.snapshotR2Key !== null) {
    await recordSnapshot(db, {
      productId,
      url: read.url,
      r2Key: read.snapshotR2Key,
      rung,
      fetchedAt: (read.claimedAt ?? read.createdAt) * 1000,
    });
  }
}

/**
 * A finished read, applied to the product a save named while it ran, if
 * it is still inside its deadline and not applied already: the consumer's
 * last step, and a redelivery's whole job when the apply threw after the
 * read was marked `done`. Applied is its page recorded against the
 * product, which `applyReadTo` writes last. A read with no stored page
 * has no such mark, and only the delivery that finished it applies it.
 */
export async function applyIfOwed(
  db: PrimaryCoreDb,
  read: ReadRow,
  now: number,
): Promise<void> {
  const { productId, snapshotR2Key } = read;
  if (
    productId === null ||
    snapshotR2Key === null ||
    !isWithinDeadline(read.claimedAt, now)
  )
    return;
  const recorded = await firstColumnWhere(
    db,
    productSnapshots,
    productSnapshots.id,
    and(
      eq(productSnapshots.productId, productId),
      eq(productSnapshots.r2Key, snapshotR2Key),
    ),
  );
  if (recorded !== undefined) return;
  await applyReadTo(db, read, productId);
}

/**
 * What a save does with its link's read: `applied` when the read had
 * finished with an answer (named and applied now), `waiting` when it is
 * still running and names this product (the consumer applies it if it
 * lands inside the deadline), and `none` when there is no read to use, so
 * the product's own enrichment is asked for as it always was. A running
 * read that names another product is `none`: the consumer applies only to
 * the product it names.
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
  const [named] = await db
    .update(linkReads)
    .set({ productId })
    .where(and(eq(linkReads.id, read.id), isNull(linkReads.productId)))
    .returning({ id: linkReads.id });
  if (isRunning) {
    return named !== undefined || read.productId === productId
      ? "waiting"
      : "none";
  }
  await applyReadTo(db, read, productId);
  return "applied";
}
