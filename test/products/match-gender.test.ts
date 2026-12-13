import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { productMatchDecisions } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import type { ProductCode } from "../../src/lib/contracts";
import type { ProductGender } from "../../src/lib/contracts/product-genders";
import { newUlid } from "../../src/lib/ids";
import { matchPage, matchProduct } from "../../src/modules/products/matching";
import { mapCodes } from "../../src/modules/products/matching/codes";
import type {
  MatchFacts,
  MatchModel,
} from "../../src/modules/products/matching/decide";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";

/**
 * Matching across genders (design 369 §3): a product with a gender
 * matches only a read of that gender, none only none, and unisex only
 * unisex, by every rule.
 */

function db() {
  return primaryCoreDb();
}

async function brandWith(
  ...cuts: readonly (readonly [string, ProductGender | undefined])[]
) {
  const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
  const ids: string[] = [];
  for (const [name, gender] of cuts) {
    const made = await createOrGetProduct(db(), {
      brandId: brand.id,
      name,
      gender,
      createdBy: newUlid(),
    });
    ids.push(made.id);
  }
  return { brand, ids };
}

function factsFor(
  brand: { id: string; name: string },
  name: string,
  extra: Partial<MatchFacts> = {},
): MatchFacts {
  return {
    brandId: brand.id,
    brandName: brand.name,
    name,
    isBrandPage: false,
    codes: [],
    ...extra,
  };
}

const OFF = { path: "save", model: undefined, timeoutMs: 3000 } as const;

async function logOf(brandId: string) {
  return db()
    .select()
    .from(productMatchDecisions)
    .where(eq(productMatchDecisions.brandId, brandId));
}

describe("rule 2 by gender", () => {
  it("matches a women's read to the women's product, by its name without the word", async () => {
    const { brand, ids } = await brandWith(["Women's Clifton 11", "women"]);
    for (const name of ["Clifton 11", "Women's Clifton 11"]) {
      const decision = await matchProduct(
        db(),
        factsFor(brand, name, { gender: "women" }),
        OFF,
      );
      expect(decision).toMatchObject({
        rule: "exact",
        product: { id: ids[0] },
      });
    }
  });

  it("never matches a stated gender to a product with none, nor none to a gendered one", async () => {
    const { brand } = await brandWith(
      ["Rover Tee", undefined],
      ["Van Cortlandt Singlet", "women"],
    );
    expect(
      await matchProduct(
        db(),
        factsFor(brand, "Women's Rover Tee", { gender: "women" }),
        OFF,
      ),
    ).toStrictEqual({ rule: "far", product: undefined });
    expect(
      await matchProduct(db(), factsFor(brand, "Van Cortlandt Singlet"), OFF),
    ).toStrictEqual({ rule: "far", product: undefined });
  });

  it("matches none to none, as before", async () => {
    const { brand, ids } = await brandWith(["Rover Tee", undefined]);
    expect(
      await matchProduct(db(), factsFor(brand, "Rover Tee"), OFF),
    ).toMatchObject({ rule: "exact", product: { id: ids[0] } });
  });

  it("matches unisex only to unisex", async () => {
    const { brand, ids } = await brandWith(
      ["Rover Tee", "unisex"],
      ["Bislett Pants", "men"],
    );
    expect(
      await matchProduct(
        db(),
        factsFor(brand, "Rover Tee", { gender: "unisex" }),
        OFF,
      ),
    ).toMatchObject({ rule: "exact", product: { id: ids[0] } });
    expect(
      await matchProduct(
        db(),
        factsFor(brand, "Rover Tee", { gender: "men" }),
        OFF,
      ),
    ).toMatchObject({ product: undefined });
    expect(
      await matchProduct(
        db(),
        factsFor(brand, "Bislett Pants", { gender: "unisex" }),
        OFF,
      ),
    ).toMatchObject({ product: undefined });
  });

  it("finds a gendered product stored under its name as given, of its gender only", async () => {
    const { brand, ids } = await brandWith(["Janji Rover Tee", "men"]);
    // Cleaned, the read is "Rover Tee"; the product holds the brand too.
    expect(
      await matchProduct(
        db(),
        factsFor(brand, "Janji Rover Tee", { gender: "men" }),
        OFF,
      ),
    ).toMatchObject({ rule: "exact", product: { id: ids[0] } });
  });
});

describe("rule 1 by gender", () => {
  const gtin: ProductCode = { kind: "gtin", code: "04006381333931" };

  it("takes a coded product of the read's gender", async () => {
    const { brand, ids } = await brandWith(["Rover Tee", "women"]);
    await mapCodes(db(), brand.id, ids[0] ?? "", [gtin], "other");
    expect(
      await matchProduct(
        db(),
        factsFor(brand, "Rover Tee", { codes: [gtin], gender: "women" }),
        OFF,
      ),
    ).toMatchObject({ rule: "code", product: { id: ids[0] } });
  });

  it("does not answer for a coded product of another gender, and logs it", async () => {
    const { brand, ids } = await brandWith(["Rover Tee", "men"]);
    await mapCodes(db(), brand.id, ids[0] ?? "", [gtin], "other");
    const decision = await matchProduct(
      db(),
      factsFor(brand, "Rover Tee", { codes: [gtin], gender: "women" }),
      OFF,
    );
    expect(decision).toStrictEqual({ rule: "far", product: undefined });
    const [logged] = await logOf(brand.id);
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({
      gender: "women",
      codeProduct: ids[0],
    });
  });

  it("does not answer for a coded gendered product to a read with none", async () => {
    const { brand, ids } = await brandWith(["Rover Tee", "men"]);
    await mapCodes(db(), brand.id, ids[0] ?? "", [gtin], "other");
    expect(
      await matchProduct(
        db(),
        factsFor(brand, "Rover Tee", { codes: [gtin] }),
        OFF,
      ),
    ).toStrictEqual({ rule: "far", product: undefined });
  });
});

describe("rules 3 and 4 by gender", () => {
  it("scores and asks about only the brand's products of the read's gender", async () => {
    const { brand, ids } = await brandWith(
      ["Rover Tee Long Sleeve", undefined],
      ["Rover Tee Hoodie", "women"],
      ["Rover Tee Crop", "men"],
    );
    const ask = vi.fn(() => Promise.resolve({ choice: "new", probability: 1 }));
    const model: MatchModel = { name: "fake-model", threshold: 0.9, ask };
    await matchProduct(
      db(),
      factsFor(brand, "Women's Rover Tee", { gender: "women" }),
      { ...OFF, model },
    );
    expect(ask).toHaveBeenCalledWith(
      expect.objectContaining({
        candidates: [expect.objectContaining({ id: ids[1] })],
      }),
      expect.any(AbortSignal),
    );
    await matchProduct(db(), factsFor(brand, "Rover Tee"), {
      ...OFF,
      model,
    });
    expect(ask).toHaveBeenLastCalledWith(
      expect.objectContaining({
        candidates: [expect.objectContaining({ id: ids[0] })],
      }),
      expect.any(AbortSignal),
    );
  });

  it("logs the gender with the facts", async () => {
    const { brand } = await brandWith(["Bislett Pants", undefined]);
    await matchProduct(
      db(),
      factsFor(brand, "Rover Tee", { gender: "kids" }),
      OFF,
    );
    const [logged] = await logOf(brand.id);
    expect(JSON.parse(logged?.facts ?? "")).toMatchObject({ gender: "kids" });
  });
});

describe("matchPage reads the page's gender (design 369 §2)", () => {
  it("takes it from the address, the data or the name, and matches that cut", async () => {
    const { brand, ids } = await brandWith(
      ["Van Cortlandt Singlet", "women"],
      ["Bislett Pants", "men"],
      ["Rover Tee", "kids"],
    );
    const read = (landed: string, extracted: object) =>
      matchPage(db(), {
        landed,
        extracted: { brand: brand.name, ...extracted },
        decisionId: newUlid(),
      });
    expect(
      await read("https://shop.example/womens/vc-singlet", {
        name: "Van Cortlandt Singlet",
      }),
    ).toMatchObject({ id: ids[0] });
    expect(
      await read("https://shop.example/p/bislett", {
        name: "Bislett Pants",
        gender: "men",
      }),
    ).toMatchObject({ id: ids[1] });
    expect(
      await read("https://shop.example/p/rover", { name: "Rover Tee | Kids'" }),
    ).toMatchObject({ id: ids[2] });
    // No gender at all: none, which matches none of them.
    expect(
      await read("https://shop.example/p/vc", {
        name: "Van Cortlandt Singlet",
      }),
    ).toBeUndefined();
    // Two sources that disagree: none.
    expect(
      await read("https://shop.example/mens/vc", {
        name: "Van Cortlandt Singlet",
        gender: "women",
      }),
    ).toBeUndefined();
  });
});
