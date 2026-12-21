/**
 * `scripts/design/t1.ts`: the one reader of T1 (DES-04, #1944). Every row
 * of the real table is read, with both its values, and no other file keeps
 * a pattern for those rows.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { parseT1 } from "../../scripts/design/t1";

const THEME = readFileSync("design/Theme.dc.html", "utf8");

/**
 * The role each line of the table names, whatever its colours look like: a
 * looser reading than the parser's, so a row the parser skips (a colour
 * written as `rgb()`, a missing dark value) shows as a difference.
 */
const NAMED = THEME.split("\n")
  .map((line) => /^\s*\['[^']*', '(?<role>--[\w-]+)'/u.exec(line))
  .map((match) => match?.groups?.role)
  .filter((role) => role !== undefined);

const READER = "scripts/design/t1.ts";
const FOLDERS = [
  "acceptance",
  "e2e",
  "eslint",
  "eval",
  "scripts",
  "src",
  "test",
];

/**
 * A line that matches two six-digit colours: a pattern for a T1 row. One
 * colour alone is an ordinary hex check.
 */
function hasRowPattern(text: string): boolean {
  return text.split("\n").some((line) => line.split("]{6}").length > 2);
}

/**
 * Files only: the browser tests' `__screenshots__/` keeps folders named
 * `*.test.ts`.
 */
function codeIn(folder: string): readonly string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[jt]sx?$/u.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

describe("parseT1", () => {
  it("reads every row the table names, in order", () => {
    expect(NAMED.length).toBeGreaterThan(15);
    expect(parseT1(THEME).map((row) => row.role)).toStrictEqual(NAMED);
  });

  it("reads both values of every row", () => {
    for (const { role, light, dark } of parseT1(THEME)) {
      expect(light, `${role}, light`).toMatch(/^#[\da-f]{6}$/u);
      expect(dark, `${role}, dark`).toMatch(/^#[\da-f]{6}$/u);
    }
  });

  it("keeps light and dark apart, in lower case", () => {
    expect(
      parseT1("['Ground', '--ground', '#F4F3EF', '#0B0B0E', 'The screen.'],"),
    ).toStrictEqual([{ role: "--ground", light: "#f4f3ef", dark: "#0b0b0e" }]);
  });

  it("reads no row from a page without the table", () => {
    expect(parseT1("<p>['Ground', 'ground']</p>")).toStrictEqual([]);
  });
});

describe("one reader", () => {
  it("knows a pattern for a T1 row when it sees one", () => {
    expect(hasRowPattern(readFileSync(READER, "utf8"))).toBe(true);
    expect(hasRowPattern("/^#[0-9a-f]{6}$/u")).toBe(false);
  });

  it("is the only file with a pattern for T1's rows", () => {
    const files = FOLDERS.flatMap((folder) => codeIn(folder));
    expect(files).toContain(READER);
    expect(
      files.filter((file) => hasRowPattern(readFileSync(file, "utf8"))),
    ).toStrictEqual([READER]);
  });
});
