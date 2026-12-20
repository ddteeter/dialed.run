import { describe, expect, it } from "vitest";

import { cleanName } from "../../src/modules/products/matching/names";

describe("cleanName (design 364 §6)", () => {
  it.each([
    ["Rover Tee | Janji", "Janji", "Rover Tee"],
    ["Rover Tee – Running Warehouse", "Janji", "Rover Tee"],
    ["Rover Tee — Shop", undefined, "Rover Tee"],
    ["Janji Rover Tee", "Janji", "Rover Tee"],
    ["janji  Rover Tee", "Janji", "Rover Tee"],
    ["Janji: Rover Tee", "Janji", "Rover Tee"],
    ["Janji® Rover Tee", "Janji", "Rover Tee"],
    ["Janji - Rover Tee", "Janji", "Rover Tee"],
    ["Janji™ Rover Tee", "Janji", "Rover Tee"],
    ["Rover Tee  | Janji", "Janji", "Rover Tee"],
    ["Janji Rover Tee | Running Warehouse", "Janji", "Rover Tee"],
    ["  Rover Tee  ", "Janji", "Rover Tee"],
    ["Janji Rover Tee", " Janji ", "Rover Tee"],
    ["Rover\nTee | Shop", undefined, "Rover\nTee"],
  ])("cleans %j (brand %j) to %j", (name, brand, cleaned) => {
    expect(cleanName(name, brand)).toBe(cleaned);
  });

  it.each([
    ["ORTShirt - WWM 026", "Ciele", "a hyphen is not a shop's separator"],
    ["Rover Half-Zip", "Janji", "nor is a hyphenated word"],
    ["Men's Rover Tee", "Janji", "gender words stay"],
    ["Onyx Tee", "On", "a brand only as a whole word"],
    ["Janji", "Janji", "never the whole name"],
    ["Rover|Tee", "Janji", "a bar with no spaces is the name's own"],
    ["Rover Tee", "", "a blank brand is no brand"],
    ["Rover Tee", "  ", "nor is one of spaces"],
    ["- Rover Tee", "", "a blank brand strips no separator"],
    ["™ Rover Tee", "  ", "nor does one of spaces"],
    ["Janji ™", "Janji", "never the whole name, its separator only left"],
    ["Onyx-Tee", "On", "nor a brand a hyphenated word starts with"],
  ])("keeps %j (brand %j): %s", (name, brand) => {
    expect(cleanName(name, brand)).toBe(name);
  });

  it("cuts at the last separator only", () => {
    expect(cleanName("Rover | Tee | Janji", undefined)).toBe("Rover | Tee");
  });

  it.each([
    ["Men's | ASICS Novablast 3", "ASICS", "Men's Novablast 3"],
    [
      "Women's | ASICS Novablast 3 | Fleet Feet",
      "ASICS",
      "Women's Novablast 3",
    ],
    ["mens – Rover Tee", "Janji", "mens Rover Tee"],
    ["Men’s — Janji Rover Tee", "Janji", "Men’s Rover Tee"],
    ["Unisex | Rover Tee", undefined, "Unisex Rover Tee"],
    ["Kids' | Rover Tee | Shop", "Janji", "Kids' Rover Tee"],
  ])(
    "keeps a gender a shop leads with, in front: %j (brand %j) to %j",
    (name, brand, cleaned) => {
      expect(cleanName(name, brand)).toBe(cleaned);
    },
  );

  it.each([
    ["Rover Tee | Men's", "Janji", "Men's Rover Tee"],
    ["Rover Tee | Men's | Shop", "Janji", "Men's Rover Tee"],
    ["Janji Rover Tee – Women's", "Janji", "Women's Rover Tee"],
    ["Rover Tee |  Unisex", undefined, "Unisex Rover Tee"],
    ["Rover Tee  | Kids' — Shop", "Janji", "Kids' Rover Tee"],
  ])(
    "keeps a gender a shop puts last, in front: %j (brand %j) to %j",
    (name, brand, cleaned) => {
      expect(cleanName(name, brand)).toBe(cleaned);
    },
  );

  it("keeps men's and women's cuts apart (owner, 2026-12-10)", () => {
    const mens = cleanName("Rover Tee | Men's | Shop", "Janji");
    const womens = cleanName("Rover Tee | Women's | Shop", "Janji");
    expect(mens).toBe("Men's Rover Tee");
    expect(womens).toBe("Women's Rover Tee");
    expect(mens).not.toBe(womens);
  });

  it.each([
    ["Men's Rover | Janji", "Men's Rover"],
    ["Mensa | Rover Tee", "Mensa"],
    ["xMen's | Rover Tee", "xMen's"],
    ["Men's |Rover Tee", "Men's |Rover Tee"],
  ])(
    "leads with a gender only when it is a whole segment: %j to %j",
    (name, cleaned) => {
      expect(cleanName(name, "Janji")).toBe(cleaned);
    },
  );

  it("keeps a lone separator's name when the brand is all that is left", () => {
    expect(cleanName("Janji | Shop", "Janji")).toBe("Janji");
  });

  it("reads a long name with no separator once, not again from each character", () => {
    const name = "a".repeat(100_000);
    const started = performance.now();
    expect(cleanName(name, undefined)).toBe(name);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
