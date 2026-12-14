import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { productMatchDecisions, products } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  createOrGetBrand,
  createOrGetProduct,
  newRowsFor,
  resolveProduct,
} from "../../src/modules/products/service";

/**
 * A product's gender at create-if-missing (design 369 §4, §6), while the
 * old identity index `products_brand_name` still stands, as it does
 * between the expand and the contract.
 */

function db() {
  return primaryCoreDb();
}

async function newBrand() {
  return createOrGetBrand(db(), `Brand ${newUlid()}`);
}

async function logOf(brandId: string) {
  return db()
    .select()
    .from(productMatchDecisions)
    .where(eq(productMatchDecisions.brandId, brandId));
}

describe("createOrGetProduct with a gender", () => {
  it("makes the product with its gender, and its identity without the word", async () => {
    const brand = await newBrand();
    const made = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: " Women's Clifton 11 ",
      gender: "women",
      createdBy: newUlid(),
    });
    expect(made).toMatchObject({
      name: "Women's Clifton 11",
      normalizedName: "clifton 11",
      gender: "women",
    });
    const again = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Clifton 11",
      gender: "women",
      createdBy: newUlid(),
    });
    expect(again.id).toBe(made.id);
    expect(await logOf(brand.id)).toEqual([]);
  });

  it("makes a product with none as none", async () => {
    const brand = await newBrand();
    const made = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Rover Tee",
      createdBy: newUlid(),
    });
    expect(made.gender).toBeNull();
  });

  it("falls back to today's product when the old index refuses a second cut, and logs it held", async () => {
    const brand = await newBrand();
    const today = await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Van Cortlandt Singlet",
      createdBy: newUlid(),
    });
    const decisionId = newUlid();
    const second = {
      brandId: brand.id,
      name: "Van Cortlandt Singlet",
      gender: "women" as const,
      createdBy: newUlid(),
      decisionId,
    };
    expect(await createOrGetProduct(db(), second)).toMatchObject({
      id: today.id,
    });
    // Sent again, it logs once.
    expect(await createOrGetProduct(db(), second)).toMatchObject({
      id: today.id,
    });
    const logged = await logOf(brand.id);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({
      id: `gender_held:${decisionId}`,
      path: "save",
      rule: "gender_held",
      productId: today.id,
      candidates: "[]",
    });
    expect(JSON.parse(logged[0]?.facts ?? "")).toStrictEqual({
      name: "Van Cortlandt Singlet",
      gender: "women",
    });
    const rows = await db()
      .select({ id: products.id })
      .from(products)
      .where(eq(products.brandId, brand.id));
    expect(rows).toEqual([{ id: today.id }]);
  });

  it("logs each held fallback of a call with no decision id under its own id", async () => {
    const brand = await newBrand();
    await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Rover Tee",
      gender: "men",
      createdBy: newUlid(),
    });
    const second = {
      brandId: brand.id,
      name: "Rover Tee",
      createdBy: newUlid(),
    };
    await createOrGetProduct(db(), second);
    await createOrGetProduct(db(), second);
    const logged = await logOf(brand.id);
    expect(logged).toHaveLength(2);
    expect(logged.map((row) => row.id.startsWith("gender_held:"))).toEqual([
      false,
      false,
    ]);
  });

  it.each(["D1 is down", "UNIQUE constraint failed: products.id"])(
    "throws %j, which is not the old index's refusal, though a product of the name stands",
    async (message) => {
      const brand = await newBrand();
      await createOrGetProduct(db(), {
        brandId: brand.id,
        name: "Rover Tee",
        createdBy: newUlid(),
      });
      const refusal = new Error("Failed query", { cause: new Error(message) });
      await expect(
        createOrGetProduct(insertFailing(refusal), {
          brandId: brand.id,
          name: "Rover Tee",
          gender: "men",
          createdBy: newUlid(),
        }),
      ).rejects.toBe(refusal);
      expect(await logOf(brand.id)).toEqual([]);
    },
  );

  it("throws the old index's refusal when no product of the name stands", async () => {
    const brand = await newBrand();
    const refusal = new Error("Failed query", {
      cause: new Error(
        "UNIQUE constraint failed: products.brand_id, products.normalized_name",
      ),
    });
    await expect(
      createOrGetProduct(insertFailing(refusal), {
        brandId: brand.id,
        name: "Rover Tee",
        gender: "men",
        createdBy: newUlid(),
      }),
    ).rejects.toBe(refusal);
    expect(await logOf(brand.id)).toEqual([]);
  });
});

/**
The primary, but an insert into products throws `refusal`.
*/
function insertFailing(refusal: Error) {
  const real = db();
  return new Proxy(real, {
    get(target, key, receiver): unknown {
      if (key === "insert") {
        return (table: Parameters<typeof real.insert>[0]) => {
          if (table === products) throw refusal;
          return real.insert(table);
        };
      }
      return Reflect.get(target, key, receiver);
    },
  });
}

describe("resolveProduct's gender (design 369 §4)", () => {
  it("makes the product of the runner's choice", async () => {
    const brand = await newBrand();
    const { product } = await resolveProduct(db(), {
      brandName: brand.name,
      productName: "Clifton 11",
      gender: "kids",
      createdBy: newUlid(),
    });
    expect(product).toMatchObject({ name: "Clifton 11", gender: "kids" });
  });

  it("reads a typed name's gender word when the choice is none", async () => {
    const brand = await newBrand();
    const { product } = await resolveProduct(db(), {
      brandName: brand.name,
      productName: `${brand.name} Rover Tee | Women's`,
      createdBy: newUlid(),
    });
    expect(product).toMatchObject({
      name: "Women's Rover Tee",
      normalizedName: "rover tee",
      gender: "women",
    });
    const [logged] = await logOf(brand.id);
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({ gender: "women" });
  });

  it("takes the runner's choice over the name's word", async () => {
    const brand = await newBrand();
    const { product } = await resolveProduct(db(), {
      brandName: brand.name,
      productName: "Men's Rover Tee",
      gender: "unisex",
      createdBy: newUlid(),
    });
    expect(product.gender).toBe("unisex");
  });

  it("finds the product of its gender, never another cut's", async () => {
    const brand = await newBrand();
    const first = await resolveProduct(db(), {
      brandName: brand.name,
      productName: "Rover Tee",
      gender: "men",
      createdBy: newUlid(),
    });
    const again = await resolveProduct(db(), {
      brandName: brand.name,
      productName: "Men's Rover Tee",
      createdBy: newUlid(),
    });
    expect(again.product.id).toBe(first.product.id);
    const save = { garmentId: newUlid() };
    const women = await resolveProduct(db(), {
      brandName: brand.name,
      productName: "Rover Tee",
      gender: "women",
      createdBy: newUlid(),
      save,
    });
    // The old index still stands: held to today's, and logged so.
    expect(women.product.id).toBe(first.product.id);
    const logged = await logOf(brand.id);
    const held = logged.filter((row) => row.rule === "gender_held");
    expect(held).toHaveLength(1);
    expect(held[0]?.id).toMatch(/^gender_held:[0-9a-f]{64}$/u);
  });
});

describe("newRowsFor counts a second cut as a new row (design 369 §4)", () => {
  it("counts by the name without its word, of the save's gender", async () => {
    const brand = await newBrand();
    await createOrGetProduct(db(), {
      brandId: brand.id,
      name: "Rover Tee",
      gender: "men",
      createdBy: newUlid(),
    });
    expect(await newRowsFor(db(), brand.name, "Men's Rover Tee")).toBe(0);
    expect(await newRowsFor(db(), brand.name, "Rover Tee", "men")).toBe(0);
    expect(await newRowsFor(db(), brand.name, "Rover Tee")).toBe(1);
    expect(await newRowsFor(db(), brand.name, "Women's Rover Tee")).toBe(1);
    expect(await newRowsFor(db(), brand.name, "Men's Rover Tee", "kids")).toBe(
      1,
    );
  });
});
