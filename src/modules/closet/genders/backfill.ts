import { and, isNotNull, isNull, lte, sql } from "drizzle-orm";

import { products, wardrobeItems } from "../../../db/schema-core";
import type { PrimaryCoreDb } from "../../../env";
import { backfillProductGenders, genderCutoff } from "../../products/genders";

/**
 * The gender backfill (design 369 §5), from the daily upkeep: the products
 * made before the gender column get theirs, then each garment of that time
 * takes its product's. A garment made since keeps the choice its save
 * stored, none included. Re-runnable (law 1): each step fills only what
 * has no gender yet.
 */
export async function backfillGenders(db: PrimaryCoreDb): Promise<void> {
  await backfillProductGenders(db);
  const cutoff = await genderCutoff(db);
  const productGender = sql`(select ${products.gender} from ${products} where ${products.id} = ${wardrobeItems.productId})`;
  await db
    .update(wardrobeItems)
    .set({ gender: productGender })
    .where(
      and(
        isNull(wardrobeItems.gender),
        isNotNull(wardrobeItems.productId),
        lte(wardrobeItems.createdAt, cutoff),
      ),
    );
}
