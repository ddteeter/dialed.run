import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import { productMatchDecisions, products } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";

/**
 * Create-if-missing once the contract step has dropped
 * `products_brand_name` (design 369 §6): this file's D1 is its own, so
 * the old index goes for the whole file, and what is left is the
 * identity on brand, name and gender. PR 3's code must work here too: a
 * Worker rolled back to it runs against this schema.
 */

function db() {
  return primaryCoreDb();
}

beforeAll(async () => {
  await env.DIALED_CORE.prepare("DROP INDEX products_brand_name").run();
});

describe("createOrGetProduct with only the new identity index", () => {
  it("makes two cuts of one name, and finds each again by its gender", async () => {
    const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
    const cut = (gender?: "women" | "men") =>
      createOrGetProduct(db(), {
        brandId: brand.id,
        name: "Van Cortlandt Singlet",
        gender,
        createdBy: newUlid(),
      });
    const none = await cut();
    const women = await cut("women");
    const men = await cut("men");
    expect(new Set([none.id, women.id, men.id]).size).toBe(3);
    expect(await cut()).toMatchObject({ id: none.id });
    expect(await cut("women")).toMatchObject({ id: women.id });
    const rows = await db()
      .select({ id: products.id })
      .from(products)
      .where(
        and(
          eq(products.brandId, brand.id),
          eq(products.normalizedName, "van cortlandt singlet"),
        ),
      );
    expect(rows).toHaveLength(3);
    // Nothing was held: every cut was made.
    expect(
      await db()
        .select()
        .from(productMatchDecisions)
        .where(eq(productMatchDecisions.brandId, brand.id)),
    ).toEqual([]);
  });

  it("converges two callers racing on one cut on one row", async () => {
    const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
    const input = {
      brandId: brand.id,
      name: "Rover Tee",
      gender: "kids" as const,
      createdBy: newUlid(),
    };
    const [a, b] = await Promise.all([
      createOrGetProduct(db(), input),
      createOrGetProduct(db(), input),
    ]);
    expect(a.id).toBe(b.id);
  });
});
