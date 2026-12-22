/**
 * **A view lays out primitives and nothing else** (design 394, TEST-04;
 * `docs/ios/workplan/05-testing.md`, sections 2, 3 and 5). Under
 * `FeatureUI/`: no networking, clock, formatter, `#if DEBUG` or literal
 * text, and none of the raw SwiftUI calls whose accessible version is a
 * design-system primitive. In `DialedDesignSystem`, a `lineLimit` says why
 * on its own line (`// a11y: <reason>`), because it clips large text.
 *
 * A `ScreenID` names one screen, so views use each case once. Until the
 * `Screen` scaffold exists (TEST-05) no view can, so a case used nowhere is
 * refused only from then on.
 *
 * In the `node` project because it reads the files from disk.
 */
import { describe, expect, it } from "vitest";

import {
  enumCases,
  IOS,
  swift,
  swiftFiles,
  type SourceFile,
} from "./ios-source";
import { codeOnly } from "./source-text";

const FEATURE_UI = `${IOS}/Packages/FeatureUI`;
const DESIGN_SYSTEM = `${IOS}/Packages/DialedDesignSystem`;
const SCREEN_IDS = `${IOS}/Packages/DialedDomain/Sources/DialedDomain/ScreenID.swift`;

/**
Each ban, and what to use instead. Matched on code with its strings emptied.
*/
const BANNED: readonly (readonly [string, RegExp, string])[] = [
  ["URLSession", /\bURLSession\b/u, "an intent on the model"],
  ["the clock", /\bDate(?:\(\)|\.now\b)/u, "a Clock in the model"],
  [
    "a formatter",
    /\b\w*Formatter\b|\.formatted\(|\bformat:|\bString\(format:/u,
    "text from the model",
  ],
  ["#if DEBUG", /#(?:else)?if\b.*\bDEBUG\b/u, "DialedDebugHooks"],
  ["literal text", /\bText\(\s*(?:verbatim:\s*)?"/u, "a CopyKey"],
  ["Button(", /\bButton\s*[({]/u, "the design system's button"],
  ["Menu(", /\bMenu\s*[({]/u, "the design system's menu"],
  [".onTapGesture", /\.onTapGesture\b/u, "the design system's button"],
  [".font(", /\.font\(/u, "a text primitive"],
  [".lineLimit(", /\.lineLimit\(/u, "text that wraps"],
  [
    ".minimumScaleFactor(",
    /\.minimumScaleFactor\(/u,
    "text at the size the runner chose",
  ],
  [".fixedSize(", /\.fixedSize\(/u, "a layout that grows"],
];

function viewProblems(file: SourceFile): readonly string[] {
  const code = codeOnly(file.text);
  return BANNED.filter(([, pattern]) => pattern.test(code)).map(
    ([name, , instead]) => `${file.path} uses ${name}; use ${instead}`,
  );
}

function lineLimitProblems(file: SourceFile): readonly string[] {
  return file.text
    .split("\n")
    .filter(
      (line) =>
        codeOnly(line).includes(".lineLimit(") && !/\/\/ a11y: \S/u.test(line),
    )
    .map(() => `${file.path} limits lines with no // a11y: <reason>`);
}

function hasScaffold(designSystem: readonly SourceFile[]): boolean {
  return designSystem.some((file) =>
    /\bstruct\s+Screen\b/u.test(codeOnly(file.text)),
  );
}

interface ScreenUse {
  readonly ids: readonly string[];
  readonly views: readonly SourceFile[];
  /**
  Whether a view can name its screen yet.
  */
  readonly isScaffolded: boolean;
}

function screenProblems(use: ScreenUse): readonly string[] {
  const code = use.views.map((file) => codeOnly(file.text)).join("\n");
  const used = Array.from(
    code.matchAll(/\bScreenID\.(\w+)|\bScreen\(\s*\.(\w+)/gu),
    (match) => match[1] ?? match[2],
  );
  return use.ids
    .map((id) => ({ id, count: used.filter((name) => name === id).length }))
    .filter(({ count }) => count > 1 || (count === 0 && use.isScaffolded))
    .map(({ id, count }) => `ScreenID.${id} is used ${String(count)} times`);
}

describe("the rules themselves", () => {
  it.each([
    ["URLSession", "URLSession.shared.data(from: url)"],
    ["the clock", "let now = Date()"],
    ["the clock", "let now = Date.now"],
    ["a formatter", "let f = DateFormatter()"],
    ["a formatter", "MonoText(run.date.formatted(.dateTime))"],
    ["a formatter", 'Mono(value, format: "x")'],
    ["#if DEBUG", "#if DEBUG\n#endif"],
    ["#if DEBUG", "#if !DEBUG\n#endif"],
    ["literal text", 'Text("Add a shoe")'],
    ["literal text", 'Text(verbatim: "Add a shoe")'],
    ["Button(", "Button(action: go) {}"],
    ["Button(", "Button { go() } label: {}"],
    ["Menu(", "Menu(title) {}"],
    [".onTapGesture", "row.onTapGesture { go() }"],
    [".font(", "row.font(.body)"],
    [".lineLimit(", "row.lineLimit(1)"],
    [".minimumScaleFactor(", "row.minimumScaleFactor(0.5)"],
    [".fixedSize(", "row.fixedSize()"],
  ])("refuses %s: %s", (name, code) => {
    expect(viewProblems(swift(code))).toStrictEqual([
      expect.stringContaining(`Planted.swift uses ${name};`),
    ]);
  });

  it("accepts primitives, and a banned name in a comment", () => {
    const view = [
      '// Not Text("Add"), nor Button( or .font(.',
      "ScreenTitle(model.title)",
      "IconButton(.plus, label: .addShoe) { model.add() }",
      "Text(key.text)",
    ].join("\n");
    expect(viewProblems(swift(view))).toStrictEqual([]);
  });

  it("wants a reason beside a line limit in the design system", () => {
    expect(
      lineLimitProblems(swift("a.lineLimit(1) // a11y: a two-digit number")),
    ).toStrictEqual([]);
    expect(
      lineLimitProblems(swift("a.lineLimit(1)\nb.lineLimit(2) // a11y:")),
    ).toStrictEqual([
      "Planted.swift limits lines with no // a11y: <reason>",
      "Planted.swift limits lines with no // a11y: <reason>",
    ]);
  });

  it("wants each screen used once, and used at all once there is a scaffold", () => {
    const views = [swift("Screen(.feed) {}"), swift("Screen(.feed) {}")];
    const ids = ["feed", "closet"];
    expect(screenProblems({ ids, views, isScaffolded: false })).toStrictEqual([
      "ScreenID.feed is used 2 times",
    ]);
    expect(
      screenProblems({ ids, views: views.slice(1), isScaffolded: true }),
    ).toStrictEqual(["ScreenID.closet is used 0 times"]);
    expect(hasScaffold([swift("public struct Screen<Content>: View {}")])).toBe(
      true,
    );
    expect(hasScaffold([swift("public struct ScreenTitle: View {}")])).toBe(
      false,
    );
  });

  it("reads an enum's cases, and not a switch's", () => {
    const source =
      'enum E: String {\n  case feed, closet\n  case runDetail = "run"\n  var x: Int {\n    switch self {\n    case .feed: 1\n    }\n  }\n}';
    expect(enumCases(codeOnly(source))).toStrictEqual([
      "feed",
      "closet",
      "runDetail",
    ]);
  });
});

describe("ios/", () => {
  const views = swiftFiles(FEATURE_UI);
  const designSystem = swiftFiles(DESIGN_SYSTEM);
  const ids = swiftFiles(`${IOS}/Packages/DialedDomain/Sources`)
    .filter((file) => file.path === SCREEN_IDS)
    .flatMap((file) => enumCases(codeOnly(file.text)));

  it("has views, a design system and screens to read", () => {
    expect(views.length).toBeGreaterThan(0);
    expect(designSystem.length).toBeGreaterThan(0);
    expect(ids).toContain("placeholder");
  });

  it("keeps the banned calls out of the feature views", () => {
    expect(views.flatMap((file) => viewProblems(file))).toStrictEqual([]);
  });

  it("explains each line limit in the design system", () => {
    expect(
      designSystem.flatMap((file) => lineLimitProblems(file)),
    ).toStrictEqual([]);
  });

  it("uses each ScreenID once", () => {
    expect(
      screenProblems({ ids, views, isScaffolded: hasScaffold(designSystem) }),
    ).toStrictEqual([]);
  });
});
