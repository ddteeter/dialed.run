import { describe, expect, expectTypeOf, it } from "vitest";

import { AUDIENCE_OF } from "../../acceptance/drivers/api/runs";
import type { Audience, PieceCategory, Verdict } from "../../acceptance/dsl";
import {
  audienceWord,
  type Garment,
  type VerdictValue,
  type WritableAudience,
} from "../../src/lib/contracts";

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

  it("stores every writable audience, one for each word", () => {
    expectTypeOf<
      (typeof AUDIENCE_OF)[Audience]
    >().toEqualTypeOf<WritableAudience>();
  });

  it("stores each word as the audience the product says it as", () => {
    expect({
      private: audienceWord[AUDIENCE_OF.private],
      shared: audienceWord[AUDIENCE_OF.shared],
      public: audienceWord[AUDIENCE_OF.public],
    }).toStrictEqual({
      private: "private",
      shared: "shared",
      public: "public",
    });
  });
});
