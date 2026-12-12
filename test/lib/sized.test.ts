import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  amountUpTo,
  celsius,
  COUNT_MAX,
  LAST_SECOND,
  listUpTo,
  textUpTo,
} from "../../src/lib/sized";

/**
The messages of a failed parse, in order.
*/
function refusals(schema: z.ZodType, value: unknown): string[] {
  return (
    schema.safeParse(value).error?.issues.map(({ message }) => message) ?? []
  );
}

describe("textUpTo", () => {
  it("takes text up to its maximum and none past it", () => {
    const schema = textUpTo(3);
    expect(schema.safeParse("").success).toBe(true);
    expect(schema.safeParse("abc").success).toBe(true);
    expect(schema.safeParse("abcd").success).toBe(false);
    expect(schema.safeParse(3).success).toBe(false);
  });

  it("says the sentence it is given, or zod's own", () => {
    expect(refusals(textUpTo(3, "Keep it short."), "abcd")).toEqual([
      "Keep it short.",
    ]);
    expect(refusals(textUpTo(3), "abcd")).toEqual([
      "Too big: expected string to have <=3 characters",
    ]);
  });

  it("asks nothing else of text past its maximum", () => {
    let asked = 0;
    const schema = textUpTo(3, "Keep it short.").refine(() => {
      asked += 1;
      return false;
    }, "Not that.");
    expect(refusals(schema, "abcd")).toEqual(["Keep it short."]);
    expect(asked).toBe(0);
    expect(refusals(schema, "abc")).toEqual(["Not that."]);
    expect(asked).toBe(1);
  });
});

describe("listUpTo", () => {
  it("takes a list up to its maximum of its item, and none past it", () => {
    const schema = listUpTo(z.literal("a"), 2);
    expect(schema.safeParse([]).success).toBe(true);
    expect(schema.safeParse(["a", "a"]).success).toBe(true);
    expect(schema.safeParse(["a", "a", "a"]).success).toBe(false);
    expect(schema.safeParse(["b"]).success).toBe(false);
  });

  it("says the sentence it is given, or zod's own", () => {
    const withSentence = listUpTo(z.string(), 1, "One at most.");
    expect(refusals(withSentence, ["a", "b"])).toEqual(["One at most."]);
    const withoutSentence = listUpTo(z.string(), 1);
    expect(refusals(withoutSentence, ["a", "b"])).toEqual([
      "Too big: expected array to have <=1 items",
    ]);
  });
});

describe("amountUpTo", () => {
  it("takes an amount from zero to its maximum, and none outside", () => {
    const schema = amountUpTo(10);
    expect(schema.safeParse(0).success).toBe(true);
    expect(schema.safeParse(2.5).success).toBe(true);
    expect(schema.safeParse(10).success).toBe(true);
    expect(schema.safeParse(10.5).success).toBe(false);
    expect(schema.safeParse(-0.5).success).toBe(false);
    expect(schema.safeParse("5").success).toBe(false);
  });

  it("says the sentence it is given, or zod's own", () => {
    expect(refusals(amountUpTo(10, "Too much."), 11)).toEqual(["Too much."]);
    expect(refusals(amountUpTo(10), 11)).toEqual([
      "Too big: expected number to be <=10",
    ]);
  });

  it("asks nothing else of an amount past its maximum", () => {
    let asked = 0;
    const schema = amountUpTo(10, "Too much.").refine(() => {
      asked += 1;
      return false;
    }, "Not that.");
    expect(refusals(schema, 11)).toEqual(["Too much."]);
    expect(asked).toBe(0);
    expect(refusals(schema, 10)).toEqual(["Not that."]);
    expect(asked).toBe(1);
  });
});

describe("COUNT_MAX", () => {
  it("is a billion, which a whole number holds exactly", () => {
    expect(COUNT_MAX).toBe(1_000_000_000);
    expect(Number.isSafeInteger(COUNT_MAX + 1)).toBe(true);
  });
});

describe("LAST_SECOND", () => {
  it("ends where a Date does", () => {
    expect(new Date(LAST_SECOND * 1000).getTime()).toBe(LAST_SECOND * 1000);
    expect(new Date((LAST_SECOND + 1) * 1000).getTime()).toBeNaN();
  });
});

describe("celsius", () => {
  it("takes a reading from -150 to 150", () => {
    const schema = celsius();
    expect(schema.safeParse(-150).success).toBe(true);
    expect(schema.safeParse(150).success).toBe(true);
    expect(schema.safeParse(-20.5).success).toBe(true);
    expect(schema.safeParse(-150.1).success).toBe(false);
    expect(schema.safeParse(150.1).success).toBe(false);
  });
});
