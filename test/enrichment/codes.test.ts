import { describe, expect, it } from "vitest";

import { MAX_PRODUCT_CODES } from "../../src/lib/contracts";
import {
  distinctCodes,
  gtinOf,
  jsonLdAvailability,
  jsonLdCodes,
  shopifyAvailability,
  shopifyCodes,
  styleCodeOf,
} from "../../src/modules/enrichment/rungs/codes";

describe("gtinOf", () => {
  it("keeps a GTIN whose check digit holds, written as 14 digits", () => {
    expect(gtinOf("4006381333931")).toBe("04006381333931");
    expect(gtinOf("036000291452")).toBe("00036000291452");
    expect(gtinOf("96385074")).toBe("00000096385074");
    expect(gtinOf("00036000291452")).toBe("00036000291452");
  });

  it("finds the UPC and its EAN to be one GTIN", () => {
    expect(gtinOf("036000291452")).toBe(gtinOf("0036000291452"));
  });

  it("reads one published as a number, or with spaces and dashes", () => {
    expect(gtinOf(4_006_381_333_931)).toBe("04006381333931");
    expect(gtinOf("4006381 333931")).toBe("04006381333931");
    expect(gtinOf("400-6381333931")).toBe("04006381333931");
  });

  it("refuses a wrong check digit, a wrong length and anything not digits", () => {
    expect(gtinOf("4006381333932")).toBeUndefined();
    expect(gtinOf("1234567")).toBeUndefined();
    expect(gtinOf("12345678901")).toBeUndefined();
    expect(gtinOf("123456789012345")).toBeUndefined();
    expect(gtinOf("40063813339a1")).toBeUndefined();
    expect(gtinOf(1.5)).toBeUndefined();
    expect(gtinOf(undefined)).toBeUndefined();
  });

  it("refuses a run of digits of the wrong length even when its check digit would hold", () => {
    // Each passes the check once padded or cut to 14 digits.
    expect(gtinOf("1234565")).toBeUndefined();
    expect(gtinOf("12345678905")).toBeUndefined();
    expect(gtinOf("040063813339317")).toBeUndefined();
  });

  it("weights from the right, so a body read the other way fails", () => {
    // 5901234123457: the check digit is 7 only with 3,1,3… from the right.
    expect(gtinOf("5901234123457")).toBe("05901234123457");
    expect(gtinOf("5901234123450")).toBeUndefined();
  });
});

describe("styleCodeOf", () => {
  it("makes a style number one string in upper case", () => {
    expect(styleCodeOf("  ib0a57  lw0n1 ")).toBe("IB0A57 LW0N1");
    expect(styleCodeOf(24_142)).toBe("24142");
  });

  it("refuses a blank or one past the contract's length", () => {
    expect(styleCodeOf(" ".repeat(3))).toBeUndefined();
    expect(styleCodeOf("x".repeat(65))).toBeUndefined();
    expect(styleCodeOf("x".repeat(64))).toBe("X".repeat(64));
    expect(styleCodeOf({ sku: "A" })).toBeUndefined();
  });

  it("reads a whole number only, not a fraction or a number past exact", () => {
    expect(styleCodeOf(1.5)).toBeUndefined();
    expect(styleCodeOf(NaN)).toBeUndefined();
    expect(styleCodeOf(2 ** 53)).toBeUndefined();
  });
});

describe("jsonLdCodes", () => {
  it("reads the product's own codes, its offers' and every variant's", () => {
    const product = {
      "@type": "ProductGroup",
      productGroupID: "ms-tee",
      mpn: "M-1",
      offers: { "@type": "Offer", sku: "ms-tee-blk" },
      hasVariant: [
        {
          "@type": "Product",
          gtin13: "4006381333931",
          offers: [{ gtin12: "036000291452", availability: "InStock" }],
        },
        { "@type": "Product", gtin: "4006381333932", sku: "MS-TEE-NVY" },
      ],
    };
    expect(jsonLdCodes(product)).toEqual([
      { kind: "mpn", code: "M-1" },
      { kind: "group", code: "MS-TEE" },
      { kind: "sku", code: "MS-TEE-BLK" },
      { kind: "gtin", code: "04006381333931" },
      { kind: "gtin", code: "00036000291452" },
      { kind: "sku", code: "MS-TEE-NVY" },
    ]);
  });

  it("reads a GTIN under each of schema.org's GTIN keys", () => {
    expect(
      jsonLdCodes({
        gtin: "4006381333931",
        gtin8: "96385074",
        gtin12: "036000291452",
        gtin13: "5901234123457",
        gtin14: "10036000291459",
      }),
    ).toEqual([
      { kind: "gtin", code: "04006381333931" },
      { kind: "gtin", code: "00000096385074" },
      { kind: "gtin", code: "00036000291452" },
      { kind: "gtin", code: "05901234123457" },
      { kind: "gtin", code: "10036000291459" },
    ]);
  });

  it("skips an offer or a variant that is null", () => {
    // A page's JSON writes the hole out as a null.
    expect(
      jsonLdCodes(
        pageObject('{"offers":null,"hasVariant":[null,{"sku":"v"}]}'),
      ),
    ).toEqual([{ kind: "sku", code: "V" }]);
  });

  it("reads a variant's product group as a group code", () => {
    expect(jsonLdCodes({ inProductGroupWithID: "g1" })).toEqual([
      { kind: "group", code: "G1" },
    ]);
  });

  it("reads the node and two levels under it, no deeper", () => {
    expect(
      jsonLdCodes({ hasVariant: { offers: { sku: "two-down" } } }),
    ).toEqual([{ kind: "sku", code: "TWO-DOWN" }]);
    expect(
      jsonLdCodes({ hasVariant: { offers: { offers: { sku: "three" } } } }),
    ).toEqual([]);
  });
});

describe("jsonLdAvailability", () => {
  it("is in stock when any offer is, in any schema.org spelling", () => {
    expect(
      jsonLdAvailability({
        offers: [
          { availability: "https://schema.org/OutOfStock" },
          { availability: "schema:InStock" },
        ],
      }),
    ).toBe("in_stock");
    expect(jsonLdAvailability({ offers: { availability: "PreOrder" } })).toBe(
      "in_stock",
    );
  });

  it("is out of stock when every offer that says says so", () => {
    expect(
      jsonLdAvailability({
        hasVariant: [
          { offers: { availability: "https://schema.org/SoldOut" } },
          { offers: { availability: "Discontinued" } },
          { offers: { price: 10 } },
        ],
      }),
    ).toBe("out_of_stock");
  });

  it("says nothing when no offer does", () => {
    expect(jsonLdAvailability({ offers: { price: 10 } })).toBeUndefined();
    expect(
      jsonLdAvailability({ offers: { availability: "" } }),
    ).toBeUndefined();
    expect(jsonLdAvailability({})).toBeUndefined();
  });

  it("reads a variant's own availability beside its offers'", () => {
    expect(
      jsonLdAvailability({
        hasVariant: [
          { availability: "InStock", offers: { availability: "OutOfStock" } },
        ],
      }),
    ).toBe("in_stock");
  });

  it("reads a product's own availability only when it has no offers", () => {
    expect(jsonLdAvailability({ availability: "OutOfStock" })).toBe(
      "out_of_stock",
    );
    expect(
      jsonLdAvailability({
        availability: "InStock",
        offers: { availability: "OutOfStock" },
      }),
    ).toBe("out_of_stock");
  });
});

describe("shopify codes and stock", () => {
  const product = {
    variants: [
      { barcode: "4006381333931", sku: "tee-s", available: false },
      { barcode: "not-a-gtin", sku: "tee-m", available: true },
      { barcode: "4006381333931", sku: "tee-s" },
    ],
  };

  it("reads each variant's barcode when it is a GTIN, and its SKU", () => {
    expect(shopifyCodes(product)).toEqual([
      { kind: "gtin", code: "04006381333931" },
      { kind: "sku", code: "TEE-S" },
      { kind: "sku", code: "TEE-M" },
    ]);
  });

  it("is in stock when any variant is available", () => {
    expect(shopifyAvailability(product)).toBe("in_stock");
    expect(shopifyAvailability({ variants: [{ available: false }, {}] })).toBe(
      "out_of_stock",
    );
    expect(shopifyAvailability({ variants: [{}] })).toBeUndefined();
    expect(shopifyAvailability(undefined)).toBeUndefined();
    expect(shopifyCodes("not a product")).toEqual([]);
  });

  it("reads nothing from a null product", () => {
    const nothing: unknown = JSON.parse("null");
    expect(shopifyCodes(nothing)).toEqual([]);
    expect(shopifyAvailability(nothing)).toBeUndefined();
  });

  it("adds no SKU for a variant without one", () => {
    expect(shopifyCodes({ variants: [{ barcode: "4006381333931" }] })).toEqual([
      { kind: "gtin", code: "04006381333931" },
    ]);
  });
});

describe("distinctCodes", () => {
  it("keeps each code once, in order, up to the contract's cap", () => {
    const many = Array.from({ length: MAX_PRODUCT_CODES + 5 }, (_, index) => ({
      kind: "sku" as const,
      code: String(index),
    }));
    const kept = distinctCodes(
      [many[1], ...many].filter((code) => code !== undefined),
    );
    expect(kept).toHaveLength(MAX_PRODUCT_CODES);
    expect(kept[0]).toEqual({ kind: "sku", code: "1" });
    expect(kept[1]).toEqual({ kind: "sku", code: "0" });
    expect(kept.at(-1)).toEqual({
      kind: "sku",
      code: String(MAX_PRODUCT_CODES - 1),
    });
    expect(
      distinctCodes([
        { kind: "sku", code: "A" },
        { kind: "mpn", code: "A" },
      ]),
    ).toHaveLength(2);
  });
});

/**
A page's JSON as the rungs get it: parsed, with its nulls written out.
*/
function pageObject(json: string): object {
  const value: unknown = JSON.parse(json);
  if (typeof value !== "object" || value === null) {
    throw new TypeError(`not an object: ${json}`);
  }
  return value;
}
