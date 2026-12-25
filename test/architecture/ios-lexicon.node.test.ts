/**
 * **The iOS app's words are in one place and keep the web's rules** (design
 * 394, TEST-04; design 402). Every user-facing string is a `CopyKey`'s
 * text, written in `DialedDomain/Copy/`, so:
 *
 * - no SwiftUI call in the app, the views, the design system or the
 *   adapters takes a literal string that a runner would read or hear;
 * - there is no second string catalogue;
 * - each `CopyKey` text, and each permission prompt in Info.plist, passes
 *   the word rules `test/lib/copy.test.ts` applies to the web's.
 *
 * The web's "one short sentence" rule is not applied: `CopyKey` holds titles
 * and labels too.
 *
 * In the `node` project because it reads the files from disk.
 */
import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { wordProblems } from "../lib/copy-rules";
import { IOS, swift, swiftFiles, walk, type SourceFile } from "./ios-source";
import { withoutComments } from "./source-text";

const COPY = `${IOS}/Packages/DialedDomain/Sources/DialedDomain/Copy`;
const PLIST = `${IOS}/App/Info.plist`;

/**
Where code can put a string on screen or in VoiceOver's mouth.
*/
const SHOWS_TEXT = [
  `${IOS}/App`,
  `${IOS}/Packages/FeatureUI`,
  `${IOS}/Packages/DialedDesignSystem`,
  `${IOS}/Packages/DialedAdapters`,
];

/**
Each call whose first string a runner reads or hears. An SF Symbol's name (`systemImage:`) is not one.
*/
const SHOWING_CALLS = [
  "Text",
  "Label",
  "Button",
  "Toggle",
  "Picker",
  "Menu",
  "Link",
  "Section",
  "TextField",
  "SecureField",
  "Stepper",
  "DatePicker",
  "ProgressView",
  "ContentUnavailableView",
  "String",
  "LocalizedStringKey",
  "LocalizedStringResource",
  "navigationTitle",
  "navigationSubtitle",
  "alert",
  "help",
  "confirmationDialog",
  "accessibilityLabel",
  "accessibilityHint",
  "accessibilityValue",
];
const LITERAL = new RegExp(
  String.raw`\b(?:${SHOWING_CALLS.join("|")})\(\s*(?:verbatim:\s*|localized:\s*)?"`,
  "u",
);

function literalProblems(file: SourceFile): readonly string[] {
  return LITERAL.test(withoutComments(file.text))
    ? [`${file.path} shows a literal string; add a CopyKey`]
    : [];
}

/**
Every string in a file of words. Each is a case's raw value; anywhere else, a string there is a runner's to read too.
*/
function copyTexts(source: string): readonly string[] {
  return Array.from(
    withoutComments(source).matchAll(/"((?:\\.|[^"\\])*)"/gu),
    (match) => match[1] ?? "",
  );
}

/**
Each way a file of words does not hold its words as raw values, one to a case.
*/
function copyFileProblems(file: SourceFile): readonly string[] {
  const wordless = withoutComments(file.text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith("case ") && !line.includes(' = "'))
    .map((line) => `${file.path} gives no words: ${line}`);
  return copyTexts(file.text).length === 0
    ? [`${file.path} holds no words`]
    : wordless;
}

/**
The purpose strings iOS shows when the app asks for a permission.
*/
function promptTexts(plist: string): readonly string[] {
  return Array.from(
    plist.matchAll(
      /<key>NS\w+UsageDescription<\/key>\s*<string>([^<]*)<\/string>/gu,
    ),
    (match) => match[1] ?? "",
  );
}

describe("the rules themselves", () => {
  it.each([
    'Text("Add a shoe")',
    'Text(verbatim: "Add a shoe")',
    'Label("Add", systemImage: "plus")',
    'view.navigationTitle("Closet")',
    'icon.accessibilityLabel(\n  "Add")',
    'String(localized: "closet.title")',
  ])("refuses a literal: %s", (code) => {
    expect(literalProblems(swift(code))).toStrictEqual([
      "Planted.swift shows a literal string; add a CopyKey",
    ]);
  });

  it("accepts a key, a symbol's name and a comment", () => {
    const code = [
      "Text(key.text)",
      'Image(systemName: "plus")',
      'view.accessibilityIdentifier("screen.feed")',
      '// Text("Add")',
    ].join("\n");
    expect(literalProblems(swift(code))).toStrictEqual([]);
  });

  it("reads the words of each case, and no comment", () => {
    const source =
      'enum FeedCopy: String {\n  // "Old"\n  case wait = "Please wait"\n  case add = "Add"\n}';
    expect(copyTexts(source)).toStrictEqual(["Please wait", "Add"]);
    expect(copyFileProblems(swift(source))).toStrictEqual([]);
  });

  it("names a file with no words, and a case with none", () => {
    expect(copyFileProblems(swift("enum FeedCopy: String {}"))).toStrictEqual([
      "Planted.swift holds no words",
    ]);
    const source =
      'enum FeedCopy: String {\n  case add = "Add"\n  case wait\n}';
    expect(copyFileProblems(swift(source))).toStrictEqual([
      "Planted.swift gives no words: case wait",
    ]);
  });

  it("reads the permission prompts", () => {
    const plist =
      "<key>A</key><string>x</string>\n<key>NSCameraUsageDescription</key>\n\t<string>To photograph a kit.</string>";
    expect(promptTexts(plist)).toStrictEqual(["To photograph a kit."]);
  });
});

describe("ios/", () => {
  const files = SHOWS_TEXT.flatMap((folder) => swiftFiles(folder));
  const words = swiftFiles(COPY);
  const texts = [
    ...words.flatMap((file) => copyTexts(file.text)),
    ...promptTexts(readFileSync(PLIST, "utf8")),
  ];

  it("has files and texts to read", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(texts).toContain("dialed.run");
    expect(texts.length).toBeGreaterThan(1);
  });

  it("holds words in every file of them", () => {
    expect(words.flatMap((file) => copyFileProblems(file))).toStrictEqual([]);
  });

  it("shows no literal string", () => {
    expect(files.flatMap((file) => literalProblems(file))).toStrictEqual([]);
  });

  it("has no second string catalogue", () => {
    const catalogues = walk(IOS)
      .map((entry) => entry.path)
      .filter((file) =>
        [".strings", ".stringsdict", ".xcstrings"].includes(path.extname(file)),
      );
    expect(catalogues).toStrictEqual([]);
  });

  it.each(texts)("%j keeps the word rules", (text) => {
    expect(wordProblems(text)).toStrictEqual([]);
  });
});
