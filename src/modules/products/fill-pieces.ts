import { and, eq, gte, inArray, sql } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../env";
import { products, wardrobeItems } from "../../db/schema-core";
import {
  garmentCategoriesInOrder,
  garmentTypesFor,
  hasGarmentAttribute,
} from "../../lib/contracts/garment-fields";

/**
 * The categories that carry a layer, read from the garment contract.
 */
const LAYERED = garmentCategoriesInOrder.filter((category) =>
  hasGarmentAttribute(category, "layer"),
);

/**
 * The category a stored type is one of, as the list a statement reads:
 * none for no type, or one the closet does not know.
 */
function categoriesOf(type: string | null) {
  return garmentCategoriesInOrder.filter((category) =>
    garmentTypesFor(category).some((known) => known === type),
  );
}

/**
 * The product's type and layer, onto the pieces saved since `since` that
 * have none (design 318, Design 390.2: saved while its link was read, a
 * piece keeps filling its empty fields). Weight, fabric and the switches
 * reach a piece as the product's defaults (D-27); type and layer are the
 * piece's own columns, so they are written. A type goes only on a piece
 * of its category, and a layer only where the category has one. Never
 * over a value: each column keeps what it holds (`coalesce`), so one
 * statement fills either, both or neither.
 */
export async function fillPiecesSavedSince(
  db: PrimaryCoreDb,
  productId: string,
  since: number,
): Promise<void> {
  const [product] = await db
    .select({ type: products.type, layer: products.layer })
    .from(products)
    .where(eq(products.id, productId));
  if (product === undefined) return;
  const typeFits = inArray(wardrobeItems.category, categoriesOf(product.type));
  const layerFits = inArray(wardrobeItems.category, LAYERED);
  await db
    .update(wardrobeItems)
    .set({
      type: sql`coalesce(${wardrobeItems.type}, CASE WHEN ${typeFits} THEN ${product.type} END)`,
      layer: sql`coalesce(${wardrobeItems.layer}, CASE WHEN ${layerFits} THEN ${product.layer} END)`,
    })
    .where(
      and(
        eq(wardrobeItems.productId, productId),
        gte(wardrobeItems.createdAt, since),
      ),
    );
}
