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
import { orSqlNull } from "../../src/lib/sql/sql-null";
import { backfillGenders } from "../../src/modules/closet/genders";
import { createItem } from "../../src/modules/closet/service";
import { GENDER_BACKFILL } from "../../src/modules/products/genders/backfill";

/**
 * The garments' half of the gender backfill (design 369 §5): a garment
 * made before the gender column takes its product's gender, once, in the
 * batch that gives the product one. A garment saved since keeps what its
 * save stored.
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

async function legacyProduct(
  name: string,
  brandId: string = newUlid(),
): Promise<string> {
  const id = newUlid();
  await db()
    .insert(products)
    .values({
      id,
      brandId,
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

  it("fills a garment once: a None saved after its product's fill stays None", async () => {
    const product = await legacyProduct("Women's Rover Tee");
    const id = await garment(product, BEFORE);
    await backfillGenders(db());
    expect(await gendersOf([id])).toStrictEqual(["women"]);
    // The runner edits it and leaves Gender at None, which the save
    // stores as F's does.
    await db()
      .update(wardrobeItems)
      .set({ gender: orSqlNull<"men">(undefined) })
      .where(eq(wardrobeItems.id, id));
    await backfillGenders(db());
    expect(await gendersOf([id])).toStrictEqual(["none"]);
  });

  it("leaves the garments of a product the backfill leaves", async () => {
    const brand = newUlid();
    await legacyProduct("Rover Tee", brand);
    const left = await legacyProduct("Men's Rover Tee", brand);
    const id = await garment(left, BEFORE);
    await backfillGenders(db());
    expect(await gendersOf([id])).toStrictEqual(["none"]);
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
