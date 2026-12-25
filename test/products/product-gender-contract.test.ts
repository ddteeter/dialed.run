import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";

import {
  productMatchDecisions,
  products,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { applyCorrection } from "../../src/modules/products/correction-queue";
import { fileCorrection } from "../../src/modules/products/corrections";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";
import { makeItem, makeUser } from "../feed/helpers";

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

async function genderOf(productId: string) {
  const [row] = await db()
    .select({ gender: products.gender })
    .from(products)
    .where(eq(products.id, productId));
  return row?.gender;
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

describe("a gender correction with only the new identity index (#2015)", () => {
  it("refuses the gender of the name's other cut, and applies a free one", async () => {
    const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
    const cut = (name: string, gender: "women" | "men" | "unisex") =>
      createOrGetProduct(db(), {
        brandId: brand.id,
        name,
        gender,
        createdBy: newUlid(),
      });
    const wrong = await cut("Harrier Tee", "men");
    await cut("Harrier Tee", "women");
    // The same gender on another name is no clash.
    await cut("Rover Tee", "unisex");
    const userId = await makeUser();
    const garmentId = await makeItem({ userId, category: "top" });
    await db()
      .update(wardrobeItems)
      .set({ productId: wrong.id })
      .where(eq(wardrobeItems.id, garmentId));
    const correctTo = async (value: string) => {
      const key = { productId: wrong.id, field: "gender", value } as const;
      await fileCorrection(userId, {
        ...key,
        garmentId,
        idempotencyKey: newUlid(),
      });
      return applyCorrection({ actorId: "op", key });
    };

    expect(await correctTo("women")).toStrictEqual({ outcome: "name_taken" });
    expect(await genderOf(wrong.id)).toBe("men");
    expect(await correctTo("unisex")).toStrictEqual({ outcome: "applied" });
    expect(await genderOf(wrong.id)).toBe("unisex");
  });
});
