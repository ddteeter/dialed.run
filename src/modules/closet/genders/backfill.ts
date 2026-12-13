import { and, eq, exists, isNull, lte, sql } from "drizzle-orm";

import { products, wardrobeItems } from "../../../db/schema-core";
import type { PrimaryCoreDb } from "../../../env";
import {
  backfillProductGenders,
  genderCutoff,
  type FilledWith,
} from "../../products/genders";

/**
 * The gender backfill (design 369 §5), from the daily upkeep: the products
 * made before the gender column get theirs, and in the same batch each
 * garment of that time takes its product's. That happens once, when its
 * product is filled: a garment the runner saved since, none included,
 * keeps the choice its save stored. Re-runnable (law 1): a filled product
 * is never read again, and each write fills only what has no gender yet.
 */
export async function backfillGenders(db: PrimaryCoreDb): Promise<void> {
  const cutoff = await genderCutoff(db);
  await backfillProductGenders(db, garmentsFilled(db, cutoff));
}

/**
 * The fill of a product's garments made before `cutoff` with no gender,
 * held to the product having been given `gender` in the same batch.
 */
function garmentsFilled(db: PrimaryCoreDb, cutoff: number): FilledWith {
  return (productId, gender) => {
    const given = and(eq(products.id, productId), eq(products.gender, gender));
    const filled = exists(
      db
        .select({ one: sql`1` })
        .from(products)
        .where(given),
    );
    return [
      // batch-unguarded -- a product left as it is, or garments saved since the column arrived, rightly change nothing
      db
        .update(wardrobeItems)
        .set({ gender })
        .where(
          and(
            eq(wardrobeItems.productId, productId),
            isNull(wardrobeItems.gender),
            lte(wardrobeItems.createdAt, cutoff),
            filled,
          ),
        ),
    ];
  };
}
