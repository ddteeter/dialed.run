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
  ])("keeps %j (brand %j): %s", (name, brand) => {
    expect(cleanName(name, brand)).toBe(name);
  });

  it("cuts at the last separator only", () => {
    expect(cleanName("Rover | Tee | Janji", undefined)).toBe("Rover | Tee");
  });

  it("keeps a lone separator's name when the brand is all that is left", () => {
    expect(cleanName("Janji | Shop", "Janji")).toBe("Janji");
  });
});
