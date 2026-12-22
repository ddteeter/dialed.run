/**
 * Every colour role, type step and glyph of the iOS design contract is used
 * by the app, or is listed as not used yet (DES-05, #1945; design 382).
 *
 * A name nothing draws is either a screen that forgot it or a value Design
 * can drop, and neither shows in a build. `ios/DesignContract/unused.txt`
 * holds the ones no screen has reached, and only shrinks: a name leaves it
 * in the change that first uses it.
 *
 * A use names its type (`Role.ink`, `TypeStep.body`), or is handed to what
 * draws it: `.role(.ink`, `.typeStep(.body`, `Icon(.feed`, `Icon(name: .feed`. A bare
 * `.close` is not counted: it could be anything's. Nor is a debug specimen,
 * which draws every name.
 */
import { globSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { GENERATED } from "../../scripts/design/ios-contract-files";

const UNUSED = "ios/DesignContract/unused.txt";
const FILES = { Role: "Palette", TypeStep: "Type", Glyph: "Icons" };

/**
 * Every generated name, as `Role.ink`.
 */
function generatedNames(): readonly string[] {
  return Object.entries(FILES).flatMap(([type, file]) => {
    const text = readFileSync(`${GENERATED}/${file}.swift`, "utf8");
    const found = text.matchAll(
      new RegExp(String.raw`static let (\w+) = ${type}\(`, "gu"),
    );
    return [...found].map(([, name]) => `${type}.${String(name)}`);
  });
}

/**
 * The names a Swift file uses, as `Role.ink`.
 */
function usesIn(swift: string): readonly string[] {
  const code = swift
    .split("\n")
    .map((line) => line.split("//", 1).join(""))
    .join("\n");
  const typed = code.match(/\b(?:Role|TypeStep|Glyph)\.\w+/gu) ?? [];
  const drawn = code.matchAll(/\bIcon(?:Button)?\(\s*(?:name:\s*)?\.(\w+)/gu);
  const roles = code.matchAll(/\.role\(\s*\.(\w+)/gu);
  const steps = code.matchAll(/\.typeStep\(\s*\.(\w+)/gu);
  return [
    ...typed,
    ...Array.from(roles, ([, name]) => `Role.${String(name)}`),
    ...Array.from(steps, ([, name]) => `TypeStep.${String(name)}`),
    ...Array.from(drawn, ([, name]) => `Glyph.${String(name)}`),
  ];
}

function usedNames(): ReadonlySet<string> {
  const files = globSync("ios/{App,Packages}/**/*.swift").filter(
    (file) => !/\/(?:\.build|DialedDebugHooks|Generated|Tests)\//u.test(file),
  );
  expect(files.length).toBeGreaterThan(10);
  return new Set(files.flatMap((file) => usesIn(readFileSync(file, "utf8"))));
}

const listed = readFileSync(UNUSED, "utf8")
  .split("\n")
  .filter((line) => line !== "" && !line.startsWith("#"));

describe("the design contract's names", () => {
  it("are each used, or listed as not used yet", () => {
    const used = usedNames();
    const names = generatedNames();
    expect(names).toHaveLength(new Set(names).size);
    expect(names).toContain("Glyph.feed");
    expect(
      names.filter((name) => !used.has(name)),
      `Use each, or list it in ${UNUSED}; take out one that is used now.`,
    ).toStrictEqual(listed);
  });

  it("are read from code that names them, and not from a comment", () => {
    const swift = [
      "Role.ink // Role.panel",
      "Icon(.feed)",
      "IconButton(name: .close, label: .closeSheet)",
      "text.style(TypeStep.body)",
      "text.typeStep(.title, .bold)",
      "text.foregroundStyle(.role(.muted))",
      "sheet.close",
    ].join("\n");
    expect(usesIn(swift)).toStrictEqual([
      "Role.ink",
      "TypeStep.body",
      "Role.muted",
      "TypeStep.title",
      "Glyph.feed",
      "Glyph.close",
    ]);
  });
});
