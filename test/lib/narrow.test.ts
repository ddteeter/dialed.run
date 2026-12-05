import { describe, expect, it } from "vitest";

import { isOneOf, keysOf, nonEmpty } from "../../src/lib/narrow";

/**
 * The checks that stand where `src/` used to assert a type (#1527): each
 * answers from the value, so the type it gives is earned.
 */
describe("isOneOf", () => {
  const sizes = ["small", "large"] as const;

  it.each(["small", "large"])("knows %s is a member", (value) => {
    expect(isOneOf(sizes, value)).toBe(true);
  });

  it("knows a string that is not one", () => {
    expect(isOneOf(sizes, "medium")).toBe(false);
  });

  it("finds nothing in an empty list", () => {
    expect(isOneOf([], "small")).toBe(false);
  });
});

describe("keysOf", () => {
  it("reads a record's keys in the order it was written", () => {
    expect(keysOf({ zebra: 1, apple: 2, mango: 3 })).toStrictEqual([
      "zebra",
      "apple",
      "mango",
    ]);
  });

  it("reads no keys from an empty record", () => {
    expect(keysOf({})).toStrictEqual([]);
  });
});

describe("nonEmpty", () => {
  it("keeps every member, in order", () => {
    expect(nonEmpty(["a", "b", "c"])).toStrictEqual(["a", "b", "c"]);
  });

  it("keeps a list of one", () => {
    expect(nonEmpty(["a"])).toStrictEqual(["a"]);
  });

  it("refuses an empty list, which is a broken constant", () => {
    expect(() => nonEmpty([])).toThrow(
      new Error("expected a list of at least one"),
    );
  });
});
