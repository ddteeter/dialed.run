import { describe, expect, it } from "vitest";
import { z } from "zod";

import { refusalOf } from "../../acceptance/drivers/api/refusals";
import { verdictOf } from "../../acceptance/drivers/api/verdicts";
import { ForbiddenError, NotFoundError } from "../../src/lib/errors";

describe("the API driver's reading of a refusal", () => {
  it("reads a schema's refusal as invalid, at the field it names", () => {
    const parsed = z
      .object({ garment: z.object({ name: z.string().min(1) }) })
      .safeParse({ garment: { name: "" } });

    expect(parsed.success).toBe(false);
    expect(refusalOf(parsed.error)).toStrictEqual({
      ok: false,
      reason: "invalid",
      field: "name",
    });
  });

  it("reads a row the runner does not own as not found", () => {
    expect(refusalOf(new NotFoundError("piece"))).toStrictEqual({
      ok: false,
      reason: "not-found",
    });
  });

  it("reads a forbidden act as forbidden", () => {
    expect(refusalOf(new ForbiddenError("not yours"))).toStrictEqual({
      ok: false,
      reason: "forbidden",
    });
  });

  it("reads anything else as no refusal, so it fails the spec as itself", () => {
    expect(refusalOf(new Error("the database is gone"))).toBeUndefined();
  });
});

describe("the API driver's reading of a stored verdict", () => {
  it("is the verdict on the scale", () => {
    expect([-2, -1, 0, 1, 2].map((value) => verdictOf(value))).toStrictEqual([
      -2, -1, 0, 1, 2,
    ]);
  });

  it("is none for no verdict or one off the scale", () => {
    expect([undefined, 3, 0.5].map((value) => verdictOf(value))).toStrictEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });
});
