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
 * Each type the closet knows, as `category:type` beside the category it
 * belongs to, read from the garment contract: a type fits a piece only
 * when its pair is here.
 */
const TYPE_PAIRS = garmentCategoriesInOrder.flatMap((category) =>
  garmentTypesFor(category).map((type) => `${category}:${type}`),
);

/**
 * The product's type and layer, onto the pieces saved since `since` that
 * have none (design 318, Design 390.2: saved while its link was read, a
 * piece keeps filling its empty fields). Weight, fabric and the switches
 * reach a piece as the product's defaults (D-27); type and layer are the
 * piece's own columns, so they are written. A type goes only on a piece
 * of its category, and a layer only where the category has one. Never
 * over a value: each column keeps what it holds (`coalesce`), so one
 * statement fills either, both or neither. The product is read inside
 * the statement, so a product that is not there fills nothing.
 */
export async function fillPiecesSavedSince(
  db: PrimaryCoreDb,
  productId: string,
  since: number,
): Promise<void> {
  const own = (column: typeof products.type | typeof products.layer) =>
    sql`(SELECT ${column} FROM ${products} WHERE ${products.id} = ${productId})`;
  const typeFits = inArray(
    sql`${wardrobeItems.category} || ':' || ${own(products.type)}`,
    TYPE_PAIRS,
  );
  const layerFits = inArray(wardrobeItems.category, LAYERED);
  await db
    .update(wardrobeItems)
    .set({
      type: sql`coalesce(${wardrobeItems.type}, CASE WHEN ${typeFits} THEN ${own(products.type)} END)`,
      layer: sql`coalesce(${wardrobeItems.layer}, CASE WHEN ${layerFits} THEN ${own(products.layer)} END)`,
    })
    .where(
      and(
        eq(wardrobeItems.productId, productId),
        gte(wardrobeItems.createdAt, since),
      ),
    );
}
