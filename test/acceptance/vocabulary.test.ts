import { describe, expectTypeOf, it } from "vitest";

import type { PieceCategory, Verdict } from "../../acceptance/dsl";
import type { Garment, VerdictValue } from "../../src/lib/contracts";

/**
 * The DSL restates the product's words because it may import nothing from
 * `src/`. These pin each one to its source, and tsc is what checks them:
 * a word added or dropped on either side fails the type check.
 */
describe("the DSL's vocabulary", () => {
  it("has the verdict scale's values", () => {
    expectTypeOf<Verdict>().toEqualTypeOf<VerdictValue>();
  });

  it("has the closet's categories", () => {
    expectTypeOf<PieceCategory>().toEqualTypeOf<Garment["category"]>();
  });
});
