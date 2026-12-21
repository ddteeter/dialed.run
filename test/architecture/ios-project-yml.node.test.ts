/**
 * **Every `entitlements:` block in `ios/project.yml` has `properties:`**
 * (design 375, TEST-01; `docs/ios/workplan/05-testing.md`).
 *
 * XcodeGen writes an entitlements file from its `properties:` on every
 * `xcodegen generate`. With `path:` alone it writes an empty `<dict/>`
 * over the file instead, so the app silently loses every capability.
 *
 * Read as text, by indentation: the file is XcodeGen's spec, and the
 * block's keys sit one level deeper than `entitlements:` itself.
 *
 * In the `node` project because it reads the file from disk.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const PROJECT = "ios/project.yml";

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/**
Whether the block opened at `lines[start]` has a `properties:` key.
*/
function hasProperties(lines: readonly string[], start: number): boolean {
  const depth = indentOf(lines[start] ?? "");
  const block = lines
    .slice(start + 1)
    .filter((next) => next.trim() !== "" && !next.trimStart().startsWith("#"));
  const end = block.findIndex((next) => indentOf(next) <= depth);
  const keyDepth = indentOf(block[0] ?? "");
  return (end === -1 ? block : block.slice(0, end)).some(
    (next) =>
      indentOf(next) === keyDepth &&
      next.trimStart().startsWith("properties:"),
  );
}

/**
The 1-based line of each `entitlements:` block with no `properties:`.
*/
function entitlementsWithoutProperties(text: string): readonly number[] {
  const lines = text.split("\n");
  return lines
    .map((line, index) => ({ line, index }))
    .filter(({ line }) => line.trim() === "entitlements:")
    .filter(({ index }) => !hasProperties(lines, index))
    .map(({ index }) => index + 1);
}

describe("the scan itself", () => {
  it("refuses a block with a path and no properties", () => {
    const spec = [
      "targets:",
      "  App:",
      "    entitlements:",
      "      path: App/Base.entitlements",
      "    info:",
      "      path: App/Info.plist",
    ].join("\n");
    expect(entitlementsWithoutProperties(spec)).toStrictEqual([3]);
  });

  it("accepts a block whose properties follow its path", () => {
    const spec = [
      "    entitlements:",
      "      path: App/Base.entitlements",
      "      # a comment between keys",
      "      properties:",
      "        com.apple.developer.healthkit: true",
    ].join("\n");
    expect(entitlementsWithoutProperties(spec)).toStrictEqual([]);
  });

  it("does not count a properties key that belongs to the next block", () => {
    const spec = [
      "  A:",
      "    entitlements:",
      "      path: A.entitlements",
      "    info:",
      "      properties:",
      "        Key: value",
    ].join("\n");
    expect(entitlementsWithoutProperties(spec)).toStrictEqual([2]);
  });

  it("does not count a properties key nested deeper in the block", () => {
    const spec = [
      "    entitlements:",
      "      path: A.entitlements",
      "      extra:",
      "        properties:",
    ].join("\n");
    expect(entitlementsWithoutProperties(spec)).toStrictEqual([1]);
  });

  it("refuses an empty block at the end of the file", () => {
    expect(entitlementsWithoutProperties("    entitlements:\n")).toStrictEqual([
      1,
    ]);
  });
});

describe(PROJECT, () => {
  const text = readFileSync(PROJECT, "utf8");

  it("declares at least one entitlements block", () => {
    expect(
      text.split("\n").some((line) => line.trim() === "entitlements:"),
    ).toBe(true);
  });

  it("gives every entitlements block its properties", () => {
    expect(entitlementsWithoutProperties(text)).toStrictEqual([]);
  });
});
