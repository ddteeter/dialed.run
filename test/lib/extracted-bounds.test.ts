import { describe, expect, it } from "vitest";

import {
  EXTRACTED_LIST_MAX,
  EXTRACTED_TEXT_MAX,
  extractedProductSchema,
  fabricPartsSchema,
  httpsUrlSchema,
  MAX_PRODUCT_LINK_LENGTH,
} from "../../src/lib/contracts";

/**
 * What an extraction may hold: every text and list states its size, well
 * past what any field is stored at, so a row an earlier deploy wrote reads
 * back.
 */

const part = { materials: [{ material: "merino" }] };

describe("an extraction's sizes", () => {
  it("takes text as long as its limit, and no longer", () => {
    const longest = "a".repeat(EXTRACTED_TEXT_MAX);
    for (const field of ["name", "brand", "categoryHint"] as const) {
      expect(
        extractedProductSchema.safeParse({ [field]: longest }).success,
      ).toBe(true);
      expect(
        extractedProductSchema.safeParse({ [field]: `${longest}a` }).success,
      ).toBe(false);
    }
    expect(
      extractedProductSchema.safeParse({
        fabricComposition: { verbatim: `${longest}a` },
      }).success,
    ).toBe(false);
  });

  it("takes as many parts and materials as its limit, and no more", () => {
    const parts = Array.from({ length: EXTRACTED_LIST_MAX }, () => part);
    expect(fabricPartsSchema.safeParse(parts).success).toBe(true);
    expect(fabricPartsSchema.safeParse([...parts, part]).success).toBe(false);
    const materials = Array.from({ length: EXTRACTED_LIST_MAX + 1 }, () => ({
      material: "merino",
    }));
    expect(fabricPartsSchema.safeParse([{ materials }]).success).toBe(false);
  });

  it("reads an extraction that carried extras, without them", () => {
    expect(
      extractedProductSchema.parse({ name: "Rover", extras: { sku: "RHZ-1" } }),
    ).toStrictEqual({ name: "Rover" });
  });
});

describe("httpsUrlSchema", () => {
  it("takes a link as long as a product link, and no longer", () => {
    const start = "https://example.com/";
    const longest = start.padEnd(MAX_PRODUCT_LINK_LENGTH, "a");
    expect(httpsUrlSchema.safeParse(longest).success).toBe(true);
    expect(httpsUrlSchema.safeParse(`${longest}a`).success).toBe(false);
  });
});
