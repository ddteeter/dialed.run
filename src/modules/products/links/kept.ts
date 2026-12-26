import { eq } from "drizzle-orm";

import { products } from "../../../db/schema-core";
import type { PrimaryCoreDb } from "../../../env";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import { addProductLink } from "./store";

/**
 * The product a garment already links, for an edit that names the garment
 * as it was named (#2277): read by its id and never matched again by the
 * typed name, since a brand's page or the Desk may have renamed it since
 * and the old name would make a second product. The edit's link is added
 * as any save's is. Undefined for a product that is not there.
 */
export async function keptProduct(
  db: PrimaryCoreDb,
  productId: string,
  sourceUrl: string | undefined,
): Promise<typeof products.$inferSelect | undefined> {
  const row = await firstRowWhere(db, products, eq(products.id, productId));
  if (row === undefined || sourceUrl === undefined) return row;
  const followed = await addProductLink(db, row, sourceUrl);
  return { ...row, sourceUrl: followed ?? row.sourceUrl };
}
