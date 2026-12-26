import { describe, expect, it } from "vitest";

import * as copy from "../../src/lib/copy";

import { wordProblems } from "./copy-rules";

/**
 * Not a test that each string equals itself — that would restate the
 * constant and catch nothing.
 *
 * What is worth pinning is the **copy rules** from `product.md` §Forms &
 * failure, which are binding and easy to break without noticing. They apply
 * to every user-facing sentence, so this iterates the module rather than
 * naming its exports: a constant added later is covered the day it lands.
 */

describe("shared user-facing copy", () => {
  const entries: [string, string][] = Object.entries(copy).flatMap(
    ([name, value]) => (typeof value === "string" ? [[name, value]] : []),
  );

  it("has something to check", () => {
    // Guards the loops below: if the module ever exports nothing that is a
    // string, every `it.each` under it passes vacuously.
    expect(entries.length).toBeGreaterThan(0);
  });

  it.each(entries)("%s is one short sentence", (_name, text) => {
    expect(text.length).toBeGreaterThan(0);
    expect(text.split(" ").length).toBeLessThan(10);
  });

  it.each(entries)(
    "%s is sentence case and ends in a period",
    (_name, text) => {
      expect(text).toMatch(/[.?]$/);
      expect(text[0]).toBe(text[0]?.toUpperCase());
    },
  );

  it.each(entries)("%s avoids the banned words", (_name, text) => {
    expect(wordProblems(text)).toStrictEqual([]);
  });
});

describe("the word rules themselves", () => {
  it.each([
    ["Please try again.", 'says "Please"'],
    ["An invalid date.", 'says "invalid"'],
    ["An error.", 'says "error"'],
    ["Oops.", 'says "Oops"'],
    ["Runners like this.", 'says "like"'],
    ["Saved!", "has an exclamation mark"],
  ])("refuses %j", (text, problem) => {
    expect(wordProblems(text)).toStrictEqual([problem]);
  });

  it("accepts a word that only contains one", () => {
    expect(wordProblems("Terrors are unlikely.")).toStrictEqual([]);
  });

  it("accepts what something looks like", () => {
    expect(wordProblems("That does not look like a date.")).toStrictEqual([]);
  });
});

describe("outboxBehindSentence (design 168)", () => {
  it("counts in the singular and the plural, by the copy rules", () => {
    expect(copy.outboxBehindSentence(1)).toBe(
      "1 queued job was still due after this morning's run.",
    );
    expect(copy.outboxBehindSentence(12)).toBe(
      "12 queued jobs were still due after this morning's run.",
    );
    expect(wordProblems(copy.outboxBehindSentence(12))).toStrictEqual([]);
  });
});
