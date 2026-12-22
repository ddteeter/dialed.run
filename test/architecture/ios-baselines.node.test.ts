/**
 * **The lists that let a UI check pass stay small and explained** (design
 * 394, TEST-04; `docs/ios/workplan/05-testing.md`, sections 5 and 9). Each
 * file in `ios/UITests/` is a JSON array, held to its schema once it exists:
 *
 * - `a11y-audit-baseline.json` (TEST-05): audit findings a stock Apple
 *   control raises. Only the two descriptions such a control is known to
 *   raise, an exact count, a reason and an issue. The owner adds entries.
 * - `a11y-coverage.json` (TEST-05): screens no test visits yet, and why.
 * - `quarantine.json` (TEST-11): one test, an issue, and an expiry at most
 *   14 days ahead. An expired entry fails this test on purpose: the test is
 *   fixed or the entry is argued for again.
 *
 * In the `node` project because it reads the files from disk.
 */
import { existsSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { enumCases, IOS } from "./ios-source";
import { codeOnly } from "./source-text";

const UITESTS = `${IOS}/UITests`;
const SCREEN_IDS = `${IOS}/Packages/DialedDomain/Sources/DialedDomain/ScreenID.swift`;
const DAY_MS = 86_400_000;
const LONGEST_QUARANTINE_DAYS = 14;

const issueSchema = z.int().positive();
const reasonSchema = z.string().trim().min(1);

function baselineSchema(screens: readonly string[]) {
  const entry = z.strictObject({
    screen: z.enum(screens),
    state: z.string().min(1),
    type: z.string().min(1),
    description: z.enum([
      "Contrast nearly passed",
      "Dynamic Type font sizes are partially unsupported",
    ]),
    label: z.string().nullable(),
    count: z.int().positive(),
    component: z.string().min(1),
    reason: reasonSchema,
    issue: issueSchema,
  });
  return z.array(entry).refine(
    (entries) => {
      const keys = entries.map((each) =>
        JSON.stringify([
          each.screen,
          each.state,
          each.type,
          each.description,
          each.label,
        ]),
      );
      return new Set(keys).size === keys.length;
    },
    { error: "two entries for one finding: raise the count instead" },
  );
}

function coverageSchema(screens: readonly string[]) {
  const entry = z.strictObject({
    screen: z.enum(screens),
    reason: reasonSchema,
  });
  return z.strictObject({
    unvisited: z
      .array(entry)
      .refine(
        (entries) =>
          new Set(entries.map((each) => each.screen)).size === entries.length,
        { error: "a screen is listed twice" },
      ),
  });
}

function quarantineSchema(today: Date) {
  const start = Date.parse(today.toISOString().slice(0, 10));
  const entry = z.strictObject({
    test: z.string().regex(/^\w+\/test\w+$/u),
    issue: issueSchema,
    expires: z.iso.date().refine(
      (date) => {
        const days = (Date.parse(date) - start) / DAY_MS;
        return days >= 0 && days <= LONGEST_QUARANTINE_DAYS;
      },
      { error: "expired, or more than 14 days ahead" },
    ),
  });
  return z.array(entry);
}

describe("the rules themselves", () => {
  const finding = {
    screen: "feed",
    state: "empty",
    type: "contrast",
    description: "Contrast nearly passed",
    label: "Add",
    count: 1,
    component: "Form",
    reason: "a stock form's section header",
    issue: 1927,
  };
  const baseline = baselineSchema(["feed"]);

  it("accepts one explained finding, with or without a label", () => {
    // Spelled as JSON, where a finding with no label says null.
    const text = JSON.stringify([finding, { ...finding, label: "" }]);
    const both: unknown = JSON.parse(
      text.replace('"label":""', '"label":null'),
    );
    expect(baseline.safeParse(both).success).toBe(true);
    expect(baseline.safeParse([]).success).toBe(true);
  });

  it.each([
    ["another description", { description: "Contrast failed" }],
    ["no such screen", { screen: "nowhere" }],
    ["a count of none", { count: 0 }],
    ["an empty reason", { reason: " " }],
    ["no issue", { issue: undefined }],
    ["a field of its own", { note: "x" }],
  ])("refuses a finding with %s", (_name, change) => {
    expect(baseline.safeParse([{ ...finding, ...change }]).success).toBe(false);
  });

  it("refuses the same finding twice", () => {
    expect(baseline.safeParse([finding, finding]).success).toBe(false);
  });

  it("wants a reason for each unvisited screen, once", () => {
    const coverage = coverageSchema(["feed"]);
    const entry = { screen: "feed", reason: "FEED-02 builds it" };
    expect(coverage.safeParse({ unvisited: [entry] }).success).toBe(true);
    expect(coverage.safeParse({ unvisited: [entry, entry] }).success).toBe(
      false,
    );
    expect(
      coverage.safeParse({ unvisited: [{ screen: "feed", reason: "" }] })
        .success,
    ).toBe(false);
  });

  it.each([
    ["2026-12-22", true],
    ["2027-01-05", true],
    ["2027-01-06", false],
    ["2026-12-21", false],
    ["soon", false],
  ])("on 22 December, an expiry of %s passes: %s", (expires, isAllowed) => {
    const quarantine = quarantineSchema(new Date("2026-12-22T23:59:00Z"));
    const entry = { test: "FeedJourneyTests/testPosts", issue: 1, expires };
    expect(quarantine.safeParse([entry]).success).toBe(isAllowed);
  });

  it("quarantines one test at a time, never a suite", () => {
    const quarantine = quarantineSchema(new Date("2026-12-22T00:00:00Z"));
    const entry = { test: "FeedTests", issue: 1, expires: "2026-12-23" };
    expect(quarantine.safeParse([entry]).success).toBe(false);
  });
});

describe("ios/UITests", () => {
  const screens = enumCases(codeOnly(readFileSync(SCREEN_IDS, "utf8")));

  it.each([
    ["a11y-audit-baseline.json", baselineSchema(screens)],
    ["a11y-coverage.json", coverageSchema(screens)],
    ["quarantine.json", quarantineSchema(new Date())],
  ])("%s follows its schema, once it exists", (name, schema) => {
    const file = `${UITESTS}/${name}`;
    const problems = existsSync(file)
      ? schema.safeParse(JSON.parse(readFileSync(file, "utf8"))).error?.issues
      : undefined;
    expect(problems).toBeUndefined();
  });
});
