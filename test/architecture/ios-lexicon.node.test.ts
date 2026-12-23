/**
 * **The iOS app's words are in one place and keep the web's rules** (design
 * 394, TEST-04). Every user-facing string is a `CopyKey`'s text, in
 * `CopyKey.swift`, so:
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

const COPY = `${IOS}/Packages/DialedDomain/Sources/DialedDomain/CopyKey.swift`;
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
The texts `CopyKey.text` returns: every string in its body.
*/
function copyTexts(source: string): readonly string[] {
  const code = withoutComments(source);
  const start = code.indexOf("var text: String");
  const body = start === -1 ? "" : code.slice(start);
  return Array.from(
    body.matchAll(/"((?:\\.|[^"\\])*)"/gu),
    (match) => match[1] ?? "",
  );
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

  it("reads the texts and not the keys", () => {
    const source =
      'enum CopyKey: String {\n  case a = "a.key"\n  var text: String {\n    switch self {\n    case .a: "Please wait"\n    }\n  }\n}';
    expect(copyTexts(source)).toStrictEqual(["Please wait"]);
    expect(copyTexts("enum CopyKey {}")).toStrictEqual([]);
  });

  it("reads the permission prompts", () => {
    const plist =
      "<key>A</key><string>x</string>\n<key>NSCameraUsageDescription</key>\n\t<string>To photograph a kit.</string>";
    expect(promptTexts(plist)).toStrictEqual(["To photograph a kit."]);
  });
});

describe("ios/", () => {
  const files = SHOWS_TEXT.flatMap((folder) => swiftFiles(folder));
  const texts = [
    ...copyTexts(readFileSync(COPY, "utf8")),
    ...promptTexts(readFileSync(PLIST, "utf8")),
  ];

  it("has files and texts to read", () => {
    expect(files.length).toBeGreaterThan(0);
    expect(texts).toContain("dialed.run");
    expect(texts.length).toBeGreaterThan(1);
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
