import { describe, expect, it } from "vitest";

import { callAskSchema } from "../../../src/modules/call/ask";

/**
 * `/call`'s search params (design 361): a param that parses is kept, and
 * one that does not is dropped, so a stale or edited link still opens
 * the tab at its defaults.
 */
describe("callAskSchema", () => {
  it("keeps a day, a quarter hour and an effort", () => {
    expect(
      callAskSchema().parse({ day: "tomorrow", at: "06:15", effort: "race" }),
    ).toStrictEqual({ day: "tomorrow", at: "06:15", effort: "race" });
    expect(callAskSchema().parse({ day: "today", at: "now" })).toEqual({
      day: "today",
      at: "now",
    });
  });

  it("asks nothing when nothing is given", () => {
    expect(callAskSchema().parse({})).toEqual({});
  });

  it.each(["00:00", "09:45", "19:30", "23:45"])(
    "takes %s, a quarter hour",
    (at) => {
      expect(callAskSchema().parse({ at }).at).toBe(at);
    },
  );

  it.each([
    "24:00",
    "6:15",
    "06:10",
    "06:15:00",
    `06:15${" ".repeat(500)}`,
    "x06:15",
    "06:15x",
    "29:00",
    "20:60",
    "later",
  ])("drops %s, which is not a quarter hour", (at) => {
    expect(callAskSchema().parse({ at }).at).toBeUndefined();
  });

  it("drops a day and an effort it does not know, and keeps the rest", () => {
    expect(
      callAskSchema().parse({ day: "yesterday", at: "06:15", effort: "jog" }),
    ).toEqual({ at: "06:15" });
  });
});
