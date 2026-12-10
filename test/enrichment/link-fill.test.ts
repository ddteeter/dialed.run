import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  fillFromExtracted,
  fillFromProduct,
  storedExtraction,
  type ProductFacts,
} from "../../src/modules/enrichment/link-reads/fill";
import { READ_DEADLINE_S } from "../../src/lib/contracts";
import {
  isWithinDeadline,
  readStateOf,
} from "../../src/modules/enrichment/link-reads/state";

const NO_CLAIM = z.null().parse(JSON.parse("null"));

/**
 * What a link fills on F and on a draft (design 318): one mapping from a
 * read's extraction or a product row, and the rule that says whether the
 * read is still worth waiting for.
 */

const BLANK_PRODUCT: ProductFacts = {
  brand: "Janji",
  name: "Repeat Merino Tech Tee",
};

describe("fillFromExtracted", () => {
  it("fills the brand's name for the product, not the page's title (design 364 §6)", () => {
    expect(
      fillFromExtracted({
        name: "Path Projects Graves PX Shell Jacket | Running Warehouse",
        brand: "Path Projects",
      }),
    ).toStrictEqual({
      name: "Graves PX Shell Jacket",
      brand: "Path Projects",
    });
    expect(fillFromExtracted({ brand: "Path Projects" })).toStrictEqual({
      brand: "Path Projects",
    });
  });

  it("fills the page's fields and nothing it did not state", () => {
    expect(
      fillFromExtracted({
        name: "Graves PX Shell Jacket",
        brand: "Path Projects",
        categoryHint: "top",
        type: "jacket",
        layer: "outer",
        weight: "light",
        fabric: "synthetic",
        windResistant: true,
        waterResistant: false,
        fabricComposition: { verbatim: "100% polyester" },
        imageUrl: "https://cdn.example.com/a.jpg",
      }),
    ).toStrictEqual({
      name: "Graves PX Shell Jacket",
      brand: "Path Projects",
      category: "top",
      type: "jacket",
      layer: "outer",
      weight: "light",
      fabric: "synthetic",
      windResistant: true,
      waterResistant: false,
    });
  });

  it("names the category from the type when the page gave only the type", () => {
    expect(fillFromExtracted({ type: "halfTights" })).toStrictEqual({
      category: "bottom",
      type: "halfTights",
    });
  });

  it("keeps a stated category over a type of another one, and drops the type", () => {
    expect(
      fillFromExtracted({ categoryHint: " Bottom ", type: "tee" }),
    ).toStrictEqual({ category: "bottom" });
  });

  it("drops a category hint that is not a category", () => {
    expect(
      fillFromExtracted({ categoryHint: "men's pants/jogger" }),
    ).toStrictEqual({});
  });

  it("fills nothing from nothing", () => {
    expect(fillFromExtracted({})).toStrictEqual({});
  });
});

describe("fillFromProduct", () => {
  it("fills the product's own words, and leaves its blanks blank", () => {
    expect(fillFromProduct(BLANK_PRODUCT)).toStrictEqual({
      brand: "Janji",
      name: "Repeat Merino Tech Tee",
    });
  });

  it("drops a stored value the closet does not know", () => {
    expect(
      fillFromProduct({
        ...BLANK_PRODUCT,
        categoryHint: "socks",
        type: "socks",
        layer: "skin",
        weight: "mid",
        windResistant: false,
      }),
    ).toStrictEqual({
      brand: "Janji",
      name: "Repeat Merino Tech Tee",
      category: "socks",
      type: "socks",
      weight: "mid",
      windResistant: false,
    });
  });
});

describe("storedExtraction", () => {
  it("reads a stored extraction back through the contract", () => {
    expect(storedExtraction('{"brand":"Janji","layer":"base"}')).toStrictEqual({
      brand: "Janji",
      layer: "base",
    });
  });

  it.each([
    ["a stored JSON null", "null"],
    ["text that is not JSON", "{not json"],
    ["JSON of the wrong shape", '{"layer":"skin"}'],
  ])("reads %s as nothing", (_, raw) => {
    expect(storedExtraction(raw)).toStrictEqual({});
  });
});

describe("readStateOf", () => {
  const claimedAt = 1_000_000;

  it("is filled whenever there is something to fill, whatever the read's status", () => {
    expect(
      readStateOf(
        { status: "failed", claimedAt },
        { brand: "Janji" },
        claimedAt + READ_DEADLINE_S * 10,
      ),
    ).toBe("filled");
  });

  it("is pending only while a pending read is inside its deadline", () => {
    const pending = { status: "pending" as const, claimedAt };
    expect(readStateOf(pending, {}, claimedAt)).toBe("pending");
    expect(readStateOf(pending, {}, claimedAt + READ_DEADLINE_S)).toBe(
      "missed",
    );
    expect(readStateOf({ ...pending, status: "done" }, {}, claimedAt)).toBe(
      "missed",
    );
  });

  it("has no deadline to be inside without a claim", () => {
    expect(isWithinDeadline(undefined, 0)).toBe(false);
    // A null claim, as the column reads, is no claim, not one at the
    // epoch's start.
    expect(isWithinDeadline(NO_CLAIM, 0)).toBe(false);
  });
});
