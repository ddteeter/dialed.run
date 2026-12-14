import { describe, expect, it } from "vitest";

import { brandDomains } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import type { ProductCode } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import type { ProductGender } from "../../src/lib/contracts/product-genders";
import { pageAgreement } from "../../src/modules/products/matching";
import { mapCodes } from "../../src/modules/products/matching/codes";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";

function db() {
  return primaryCoreDb();
}

async function roverTee(gender?: ProductGender) {
  const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
  const domain = `${newUlid().toLowerCase()}.example`;
  await db()
    .insert(brandDomains)
    .values({ domain, brandId: brand.id, addedBy: "test", createdAt: 1 });
  const product = await createOrGetProduct(db(), {
    brandId: brand.id,
    name: "Rover Tee",
    gender,
    createdBy: newUlid(),
  });
  return { brand, domain, productId: product.id };
}

const gtin: ProductCode = { kind: "gtin", code: "04006381333931" };
const sku: ProductCode = { kind: "sku", code: "RT-1" };

describe("pageAgreement", () => {
  it("agrees by a shop page's name near the product's, its brand's word cleaned off", async () => {
    const { brand, productId } = await roverTee();
    const check = await pageAgreement(db(), productId, {
      landed: "https://shop.example/rover",
      name: `${brand.name} Rover Tee | Shop`,
      codes: [gtin, sku],
      gender: undefined,
    });
    expect(check).toEqual({
      product: { id: productId, brandId: brand.id },
      agrees: true,
      isNear: true,
      codes: [gtin],
      source: "other",
    });
  });

  it("trusts a style number from the brand's own page, and says so", async () => {
    const { brand, domain, productId } = await roverTee();
    const check = await pageAgreement(db(), productId, {
      landed: `https://${domain}/rover`,
      name: "Rover Tee",
      codes: [gtin, sku],
      gender: undefined,
    });
    expect(check).toMatchObject({
      product: { id: productId, brandId: brand.id },
      agrees: true,
      codes: [gtin, sku],
      source: "brand",
    });
  });

  it("does not agree by the name of a page that gives none", async () => {
    const { productId } = await roverTee();
    const check = await pageAgreement(db(), productId, {
      landed: "https://shop.example/rover",
      name: undefined,
      codes: [],
      gender: undefined,
    });
    expect(check).toMatchObject({ agrees: false, isNear: false });
  });

  it("agrees by a mapped code when the page gives no name", async () => {
    const { brand, productId } = await roverTee();
    await mapCodes(db(), brand.id, productId, [gtin], "other");
    const check = await pageAgreement(db(), productId, {
      landed: "https://shop.example/rover",
      name: undefined,
      codes: [gtin],
      gender: undefined,
    });
    expect(check).toMatchObject({ agrees: true, isNear: false });
  });

  it("does not agree with a product that is not there", async () => {
    const missing = newUlid();
    const check = await pageAgreement(db(), missing, {
      landed: "https://shop.example/rover",
      name: "Rover Tee",
      codes: [gtin],
      gender: undefined,
    });
    expect(check).toMatchObject({
      product: { id: missing },
      agrees: false,
      isNear: false,
      source: "other",
    });
  });
});

describe("pageAgreement by gender (design 369 §2)", () => {
  it("does not agree with a product that is not there, for a page that states a gender", async () => {
    const missing = newUlid();
    const check = await pageAgreement(db(), missing, {
      landed: "https://shop.example/womens/rover",
      name: "Rover Tee",
      codes: [],
      gender: "women",
    });
    expect(check).toMatchObject({
      product: { id: missing },
      agrees: false,
      isNear: false,
    });
  });

  it("agrees with a page of the product's own gender", async () => {
    const { productId } = await roverTee("women");
    const check = await pageAgreement(db(), productId, {
      landed: "https://shop.example/womens/rover",
      name: "Rover Tee",
      codes: [],
      gender: "women",
    });
    expect(check).toMatchObject({ agrees: true, isNear: true });
  });

  it("does not agree with a page of another cut, by its name, data or address", async () => {
    const { brand, productId } = await roverTee("men");
    await mapCodes(db(), brand.id, productId, [gtin], "other");
    for (const page of [
      { landed: "https://shop.example/rover", name: "Women's Rover Tee" },
      { landed: "https://shop.example/rover", gender: "women" as const },
      { landed: "https://shop.example/kids/rover" },
    ]) {
      const check = await pageAgreement(db(), productId, {
        name: "Rover Tee",
        codes: [gtin],
        gender: undefined,
        ...page,
      });
      // Near by name, and coded: another cut all the same.
      expect(check).toMatchObject({ agrees: false });
    }
  });

  it("does not agree with a gendered page for a product with none", async () => {
    const { productId } = await roverTee();
    const check = await pageAgreement(db(), productId, {
      landed: "https://shop.example/rover",
      name: "Rover Tee",
      codes: [],
      gender: "unisex",
    });
    expect(check).toMatchObject({ agrees: false, isNear: true });
  });

  it("agrees with a page that states no gender, or two that disagree", async () => {
    const { productId } = await roverTee("men");
    for (const page of [
      { landed: "https://shop.example/rover", gender: undefined },
      { landed: "https://shop.example/womens/rover", gender: "men" as const },
    ]) {
      const check = await pageAgreement(db(), productId, {
        name: "Rover Tee",
        codes: [],
        ...page,
      });
      expect(check).toMatchObject({ agrees: true });
    }
  });
});
