import { eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import {
  cronCheckpoints,
  products,
  wardrobeItems,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { normalizeIdentity } from "../../src/lib/normalize";
import { backfillGenders } from "../../src/modules/closet/genders";
import { createItem } from "../../src/modules/closet/service";
import { GENDER_BACKFILL } from "../../src/modules/products/genders/backfill";

/**
 * The garments' half of the gender backfill (design 369 §5): a garment
 * made before the gender column takes its product's gender once the
 * product has one. A garment saved since keeps what its save stored.
 */

const CUTOFF = 1000;
const BEFORE = 500;

function db() {
  return primaryCoreDb();
}

beforeEach(async () => {
  await db()
    .insert(cronCheckpoints)
    .values({ cronName: GENDER_BACKFILL, lastRunAt: CUTOFF })
    .onConflictDoUpdate({
      target: cronCheckpoints.cronName,
      set: { lastRunAt: CUTOFF },
    });
});

async function legacyProduct(name: string): Promise<string> {
  const id = newUlid();
  await db()
    .insert(products)
    .values({
      id,
      brandId: newUlid(),
      name,
      normalizedName: normalizeIdentity(name),
      createdBy: "u",
      createdAt: BEFORE,
    });
  return id;
}

/**
A garment of `productId`, made at `createdAt`, with the gender given.
*/
async function garment(
  productId: string | undefined,
  createdAt: number,
  gender?: "kids",
): Promise<string> {
  const item = await createItem(
    db(),
    newUlid(),
    { category: "top", name: "Tee", gender },
    "manual",
  );
  await db()
    .update(wardrobeItems)
    .set({ productId, createdAt })
    .where(eq(wardrobeItems.id, item.id));
  return item.id;
}

async function gendersOf(ids: string[]): Promise<string[]> {
  const found = await db()
    .select({ id: wardrobeItems.id, gender: wardrobeItems.gender })
    .from(wardrobeItems)
    .where(inArray(wardrobeItems.id, ids));
  return ids.map((id) => found.find((row) => row.id === id)?.gender ?? "none");
}

describe("backfillGenders", () => {
  it("fills the products, then gives each garment of that time its product's gender", async () => {
    const women = await legacyProduct("Women's Rover Tee");
    const men = await legacyProduct("Harrier");
    const ids = [
      await garment(women, BEFORE),
      await garment(men, CUTOFF),
      await garment(men, CUTOFF + 1),
      await garment(undefined, BEFORE),
      await garment(women, BEFORE, "kids"),
    ];
    await backfillGenders(db());
    expect(await gendersOf(ids)).toStrictEqual([
      "women",
      "men",
      "none",
      "none",
      "kids",
    ]);
  });

  it("fills nothing where the migration's row is missing", async () => {
    const product = await legacyProduct("Women's Bislett");
    await db()
      .update(products)
      .set({ gender: "women" })
      .where(eq(products.id, product));
    const id = await garment(product, BEFORE);
    await db()
      .delete(cronCheckpoints)
      .where(eq(cronCheckpoints.cronName, GENDER_BACKFILL));
    await backfillGenders(db());
    expect(await gendersOf([id])).toStrictEqual(["none"]);
  });
});
