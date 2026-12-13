import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  amountUpTo,
  celsius,
  COUNT_MAX,
  LAST_MILLISECOND,
  LAST_SECOND,
  listUpTo,
  PROVIDER_ID_MAX,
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

describe("a list past its maximum", () => {
  it("is refused before any of its items is read", () => {
    // What makes the maximum a limit on the work and not only on the
    // answer: a list of any length costs one refusal, whatever is in it.
    let read = 0;
    const item = z.string().refine(() => {
      read += 1;
      return true;
    });
    const schema = listUpTo(item, 2);

    expect(schema.safeParse(["a", "b"]).success).toBe(true);
    expect(read).toBe(2);
    expect(schema.safeParse(["a", "b", "c"]).success).toBe(false);
    expect(read).toBe(2);
    // One issue, the list's own, and none for items that are not text.
    const malformed = Array.from({ length: 10_000 }, () => 1);
    expect(schema.safeParse(malformed).error?.issues).toHaveLength(1);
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

describe("PROVIDER_ID_MAX", () => {
  it("is sixteen digits, each of which a number holds", () => {
    expect(String(PROVIDER_ID_MAX)).toBe("1000000000000000");
    expect(Number.isSafeInteger(PROVIDER_ID_MAX + 1)).toBe(true);
  });
});

describe("LAST_SECOND", () => {
  it("ends where a Date does", () => {
    expect(new Date(LAST_SECOND * 1000).getTime()).toBe(LAST_SECOND * 1000);
    expect(new Date((LAST_SECOND + 1) * 1000).getTime()).toBeNaN();
  });
});

describe("LAST_MILLISECOND", () => {
  it("ends where a Date does, a millisecond at a time", () => {
    expect(new Date(LAST_MILLISECOND).getTime()).toBe(LAST_MILLISECOND);
    expect(new Date(LAST_MILLISECOND + 1).getTime()).toBeNaN();
    expect(LAST_MILLISECOND).toBe(LAST_SECOND * 1000);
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
