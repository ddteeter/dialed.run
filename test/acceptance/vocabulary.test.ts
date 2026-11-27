import { describe, expect, expectTypeOf, it } from "vitest";

import { AUDIENCE_OF } from "../../acceptance/drivers/api/runs";
import {
  type Audience,
  CALL_THRESHOLD,
  type Confidence,
  type ItemFlag,
  type PieceCategory,
  type Precip,
  type Verdict,
} from "../../acceptance/dsl";
import type { z } from "zod";

import {
  audienceWord,
  CALL_VERDICT_THRESHOLD,
  type Garment,
  type itemFlagSchema,
  type VerdictValue,
  type WritableAudience,
} from "../../src/lib/contracts";
import type { PrecipClass } from "../../src/lib/contracts/temperature";
import type { CONFIDENCES } from "../../src/modules/call/contract";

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

  it("has the per-item flags", () => {
    expectTypeOf<ItemFlag>().toEqualTypeOf<z.infer<typeof itemFlagSchema>>();
  });

  it("has the condition classes", () => {
    expectTypeOf<Precip>().toEqualTypeOf<PrecipClass>();
  });

  it("has the Call's confidences", () => {
    expectTypeOf<Confidence>().toEqualTypeOf<(typeof CONFIDENCES)[number]>();
  });

  it("has the Call's verdict threshold", () => {
    expect(CALL_THRESHOLD).toBe(CALL_VERDICT_THRESHOLD);
  });
});
