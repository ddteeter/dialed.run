import { describe, expect, it } from "vitest";

import { saidGarmentWords } from "../../src/lib/said-garment-words";
import {
  garmentTypeLabels,
  garmentTypeSaid,
} from "../../src/modules/closet/type-labels";

/**
 * #1124: the closet's words said as words, where a reader would read the
 * marks (owner, 2026-12-03). Drawn words are never changed here.
 */
describe("saidGarmentWords", () => {
  it.each([
    ["L/S crew", "long-sleeve crew"],
    ["No L/S crews yet.", "No long-sleeve crews yet."],
    ["Top · L/S crew · M", "Top · long-sleeve crew · M"],
    ['5" shorts', "5-inch shorts"],
    ['7" shorts', "7-inch shorts"],
    ['Bandit 10" split short', "Bandit 10-inch split short"],
  ])("says %j as %j", (drawn, said) => {
    expect(saidGarmentWords(drawn)).toBe(said);
  });

  it.each(["Tee", "Half-zip", 'The "fast" shorts', "L / S", ""])(
    "says %j as it is drawn",
    (drawn) => {
      expect(saidGarmentWords(drawn)).toBeUndefined();
    },
  );
});

describe("garmentTypeSaid", () => {
  it("is read from the labels: only L/S crew is said differently", () => {
    expect(garmentTypeSaid).toStrictEqual({ longSleeve: "long-sleeve crew" });
    expect(garmentTypeLabels.longSleeve).toBe("L/S crew");
  });
});
