import { describe, expect, it } from "vitest";

import { brandDomains } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import type { ProductCode } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { pageAgreement } from "../../src/modules/products/matching";
import { mapCodes } from "../../src/modules/products/matching/codes";
import {
  createOrGetBrand,
  createOrGetProduct,
} from "../../src/modules/products/service";

function db() {
  return primaryCoreDb();
}

async function roverTee() {
  const brand = await createOrGetBrand(db(), `Brand ${newUlid()}`);
  const domain = `${newUlid().toLowerCase()}.example`;
  await db()
    .insert(brandDomains)
    .values({ domain, brandId: brand.id, addedBy: "test", createdAt: 1 });
  const product = await createOrGetProduct(db(), {
    brandId: brand.id,
    name: "Rover Tee",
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
    });
    expect(check).toMatchObject({ agrees: true, isNear: false });
  });

  it("does not agree with a product that is not there", async () => {
    const missing = newUlid();
    const check = await pageAgreement(db(), missing, {
      landed: "https://shop.example/rover",
      name: "Rover Tee",
      codes: [gtin],
    });
    expect(check).toMatchObject({
      product: { id: missing },
      agrees: false,
      isNear: false,
      source: "other",
    });
  });
});
