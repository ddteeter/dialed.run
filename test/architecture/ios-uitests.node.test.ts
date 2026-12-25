/**
 * **UI tests touch the app through page objects, and never wait blindly**
 * (design 394, TEST-04; `docs/ios/workplan/05-testing.md`, sections 5
 * and 9):
 *
 * - element queries live in `UITests/Support/`, where the page objects and
 *   the harness are;
 * - nothing sleeps;
 * - Apple's audit is asked for in `Support/Audit.swift` alone, which asks for
 *   contrast first;
 * - no static text or other element is tapped, so tappable text with no
 *   button trait is a failure and not a pass;
 * - every test plan has a time allowance;
 * - every state a test records has its transcript file.
 *
 * In the `node` project because it reads the files from disk.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { IOS, swift, swiftFiles, walk, type SourceFile } from "./ios-source";
import { codeOnly, withoutComments } from "./source-text";

const UITESTS = `${IOS}/UITests`;
const SUPPORT = `${UITESTS}/Support/`;

const ELEMENT_QUERIES = [
  "buttons",
  "links",
  "switches",
  "cells",
  "textFields",
  "textViews",
  "secureTextFields",
  "searchFields",
  "tabBars",
  "navigationBars",
  "staticTexts",
  "otherElements",
  "images",
  "collectionViews",
  "tables",
  "scrollViews",
  "alerts",
  "sheets",
  "pickers",
  "datePickers",
  "menus",
  "segmentedControls",
  "sliders",
  "menuItems",
  "toggles",
  "descendants",
];
const QUERY = new RegExp(
  String.raw`\.(?:${ELEMENT_QUERIES.join("|")})\b|\.children\(`,
  "u",
);
const SLEEP = /\bu?sleep\(|\bTask\.sleep\b|\bThread\.sleep\b/u;
const APPLES_AUDIT = /\bperformAccessibilityAudit\b/u;
const AUDIT_FILE = `${SUPPORT}Audit.swift`;
const TEXT_QUERY = /\.(?:staticTexts|otherElements)\b/u;
const TAP = /\.(?:tap|doubleTap|press)\(/u;

/**
Whether a line taps what a text query found.
*/
function doesTapText(line: string): boolean {
  const at = line.search(TEXT_QUERY);
  return at !== -1 && TAP.test(line.slice(at));
}

function testProblems(file: SourceFile): readonly string[] {
  // A call chain broken over lines reads as one.
  const code = codeOnly(file.text)
    .split("\n")
    .map((line) => line.trim())
    .join("\n")
    .replaceAll("\n.", ".");
  return [
    ...(QUERY.test(code) && !file.path.startsWith(SUPPORT)
      ? [`${file.path} queries elements outside Support/`]
      : []),
    ...(SLEEP.test(code) ? [`${file.path} sleeps`] : []),
    ...(APPLES_AUDIT.test(code) && file.path !== AUDIT_FILE
      ? [`${file.path} asks for Apple's audit itself, not app.audit(for:)`]
      : []),
    ...(code.split("\n").some((line) => doesTapText(line))
      ? [`${file.path} taps a static text or other element`]
      : []),
  ];
}

const allowanceSchema = z.object({
  testTimeoutsEnabled: z.literal(true),
  defaultTestExecutionTimeAllowance: z.literal(120),
  maximumTestExecutionTimeAllowance: z.literal(300),
});
const planSchema = z.object({ defaultOptions: allowanceSchema });

function hasAllowance(plan: string): boolean {
  return planSchema.safeParse(JSON.parse(plan)).success;
}

/**
The transcript of each `checkScreen(…, state: "…")` in a test file: `Transcripts/<Suite>/<test>/<state>.txt`.
*/
function transcriptsOf(file: SourceFile): readonly string[] {
  const code = withoutComments(file.text);
  return code
    .split(/^(?=.*\bclass\s+\w+)/mu)
    .flatMap((suiteText) => {
      const suite = /\bclass\s+(\w+)/u.exec(suiteText)?.[1];
      return suite === undefined
        ? []
        : suiteText
            .split(/^(?=.*\bfunc\s+test\w+)/mu)
            .slice(1)
            .map((text) => ({ suite, text }));
    })
    .flatMap(({ suite, text }) => {
      const test = /\bfunc\s+(test\w+)/u.exec(text)?.[1] ?? "";
      const states = text.matchAll(
        /\bcheckScreen\([^)]*\bstate:\s*"([^"]+)"/gu,
      );
      return [...states].map((match) =>
        path.join(suite, test, `${match[1] ?? ""}.txt`),
      );
    });
}

function plan(defaultOptions: object): string {
  return JSON.stringify({ defaultOptions });
}

describe("the rules themselves", () => {
  const SCREEN_TEST = `${UITESTS}/Screens/FeedScreenTests.swift`;

  it.each([
    'app.buttons["Add"].tap()',
    "app\n      .cells\n      .firstMatch",
    "app.descendants(matching: .any)",
  ])("keeps an element query in Support/: %s", (code) => {
    expect(testProblems(swift(code, SCREEN_TEST))).toStrictEqual([
      `${SCREEN_TEST} queries elements outside Support/`,
    ]);
    expect(
      testProblems(swift(code, `${SUPPORT}Screens/FeedScreen.swift`)),
    ).toStrictEqual([]);
  });

  it.each([
    "sleep(1)",
    "usleep(100)",
    "try await Task.sleep(for: .seconds(1))",
  ])("refuses %s", (code) => {
    const planted = swift(code, `${SUPPORT}Settle.swift`);
    expect(testProblems(planted)).toStrictEqual([
      `${SUPPORT}Settle.swift sleeps`,
    ]);
  });

  it("keeps Apple's audit in one file", () => {
    const code = "try app.performAccessibilityAudit(for: .contrast)";
    expect(testProblems(swift(code, SCREEN_TEST))).toStrictEqual([
      `${SCREEN_TEST} asks for Apple's audit itself, not app.audit(for:)`,
    ]);
    expect(testProblems(swift(code, AUDIT_FILE))).toStrictEqual([]);
  });

  it("refuses a tap on text, even in a page object", () => {
    const file = `${SUPPORT}Screens/FeedScreen.swift`;
    const message = `${file} taps a static text or other element`;
    expect(
      testProblems(swift('app.staticTexts["Add"].tap()', file)),
    ).toStrictEqual([message]);
    expect(
      testProblems(swift("app.otherElements\n  .firstMatch\n  .tap()", file)),
    ).toStrictEqual([message]);
    expect(
      testProblems(swift('app.staticTexts["Add"].exists', file)),
    ).toStrictEqual([]);
  });

  it("accepts a test that goes through its page object", () => {
    const code =
      "let feed = FeedScreen(app)\nfeed.openFirstRun() // not app.cells\n";
    expect(testProblems(swift(code, SCREEN_TEST))).toStrictEqual([]);
  });

  it("refuses a plan with no allowance, or one switched off", () => {
    const allowance = {
      testTimeoutsEnabled: true,
      defaultTestExecutionTimeAllowance: 120,
      maximumTestExecutionTimeAllowance: 300,
    };
    expect(hasAllowance(plan(allowance))).toBe(true);
    expect(hasAllowance(plan({}))).toBe(false);
    expect(
      hasAllowance(plan({ ...allowance, testTimeoutsEnabled: false })),
    ).toBe(false);
  });

  it("names the transcript of each state, by suite and test", () => {
    const code = [
      "final class FeedScreenTests: XCTestCase {",
      "  func testEmpty() {",
      '    checkScreen(app, .feed, state: "empty")',
      '    // checkScreen(app, .feed, state: "not this")',
      "  }",
      "  func testMore() {",
      '    checkScreen(app, .feed, state: "one-run")',
      '    checkScreen(app, .feed, state: "two-runs")',
      "  }",
      "}",
      "final class ClosetScreenTests: XCTestCase {",
      '  func testEmpty() { checkScreen(app, .closet, state: "empty") }',
      "}",
    ].join("\n");
    expect(transcriptsOf(swift(code))).toStrictEqual([
      "FeedScreenTests/testEmpty/empty.txt",
      "FeedScreenTests/testMore/one-run.txt",
      "FeedScreenTests/testMore/two-runs.txt",
      "ClosetScreenTests/testEmpty/empty.txt",
    ]);
  });
});

describe("ios/UITests", () => {
  const tests = swiftFiles(UITESTS).filter(
    (file) => !file.path.startsWith(`${UITESTS}/Scratch/`),
  );
  const plans = walk(UITESTS)
    .map((entry) => entry.path)
    .filter((file) => file.endsWith(".xctestplan"));

  it("has tests and plans to read", () => {
    expect(tests.length).toBeGreaterThan(0);
    expect(plans.length).toBeGreaterThan(0);
  });

  it("queries, waits and taps as the rules say", () => {
    expect(tests.flatMap((file) => testProblems(file))).toStrictEqual([]);
  });

  it("gives every plan a time allowance", () => {
    expect(
      plans.filter((file) => !hasAllowance(readFileSync(file, "utf8"))),
    ).toStrictEqual([]);
  });

  it("has the transcript of every state a test records", () => {
    const missing = tests
      .flatMap((file) => transcriptsOf(file))
      .filter((file) => !existsSync(path.join(UITESTS, "Transcripts", file)));
    expect(missing).toStrictEqual([]);
  });
});
