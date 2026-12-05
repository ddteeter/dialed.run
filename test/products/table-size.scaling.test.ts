import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { describe, expect, it } from "vitest";

import { brands, products, wardrobeItems } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { normalizeIdentity } from "../../src/lib/normalize";
import {
  createOrGetBrand,
  createOrGetProduct,
  productsForBrand,
  searchBrands,
} from "../../src/modules/products/service";
import { makeItem, makeUser, NOW } from "../feed/helpers";
import {
  aloneThenBeside,
  expectUnmoved,
  insertInChunks,
} from "../feed/table-size";

/**
 * Design 334 part 2 (#565): the catalogue's autocomplete beside other
 * runners' catalogue rows — a brand each of them typed, a model under it,
 * and their garment of it. Each test names the index it rides on; each
 * was checked once with that index dropped, and failed.
 *
 * `brands` and `products` are shared catalogues no test resets, so each
 * world is a brand stem nobody else typed.
 */

function db() {
  return drizzle(env.DIALED_CORE);
}

/**
`count` other runners, each with a brand of their own, a model, and the garment.
*/
async function otherCatalogues(count: number): Promise<void> {
  const rows = Array.from({ length: count }, () => {
    const name = `Other ${newUlid()}`;
    return {
      userId: newUlid(),
      brandId: newUlid(),
      productId: newUlid(),
      name,
    };
  });
  await insertInChunks(
    brands,
    rows.map((row) => ({
      id: row.brandId,
      name: row.name,
      normalized: normalizeIdentity(row.name),
    })),
  );
  await insertInChunks(
    products,
    rows.map((row) => ({
      id: row.productId,
      brandId: row.brandId,
      name: "Racer",
      normalizedName: normalizeIdentity("Racer"),
      createdBy: row.userId,
      createdAt: NOW,
    })),
  );
  await insertInChunks(
    wardrobeItems,
    rows.map((row) => ({
      id: newUlid(),
      userId: row.userId,
      category: "top" as const,
      name: "Racer",
      productId: row.productId,
      origin: "manual" as const,
      createdAt: NOW,
    })),
  );
}

describe("the catalogue's autocomplete beside a thousand other brands", () => {
  it("searchBrands reads the same rows (brands_normalized)", async () => {
    const stem = `zz${newUlid()}`;
    await createOrGetBrand(db(), `${stem} 0`);
    await createOrGetBrand(db(), `${stem} 1`);

    const measured = await aloneThenBeside(
      async () => searchBrands(db(), stem),
      otherCatalogues,
    );

    expect(measured.alone.result).toHaveLength(2);
    expectUnmoved(measured);
  });

  it("productsForBrand reads the same rows (products_brand_name, wardrobe_product)", async () => {
    const name = `Scaling ${newUlid()}`;
    const brand = await createOrGetBrand(db(), name);
    const maker = await makeUser();
    const worn = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Worn",
      createdBy: maker,
    });
    for (const model of ["Alpha", "Beta"]) {
      await createOrGetProduct(db(), {
        brandId: brand.id,
        name: model,
        createdBy: maker,
      });
    }
    // Another runner wears one, so the "worn beyond its maker" probe
    // finds a row and sorts it first.
    const itemId = await makeItem({ userId: await makeUser() });
    await db()
      .update(wardrobeItems)
      .set({ productId: worn.id })
      .where(eq(wardrobeItems.id, itemId));

    const measured = await aloneThenBeside(
      async () => productsForBrand(db(), name),
      otherCatalogues,
    );

    expect(measured.alone.result.map((product) => product.name)).toStrictEqual([
      "Worn",
      "Alpha",
      "Beta",
    ]);
    expectUnmoved(measured);
  });
});
