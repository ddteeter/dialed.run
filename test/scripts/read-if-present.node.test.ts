import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { readIfPresent } from "../../scripts/read-if-present";

/**
 * `scripts/read-if-present.ts`: the scripts that rewrite a checked-in
 * file read what was there before in one step, so "no file yet" is an
 * answer and every other failure still stops them.
 */
describe("readIfPresent", () => {
  const folder = mkdtempSync(path.join(tmpdir(), "read-if-present-"));

  it("reads a file that is there", () => {
    const file = path.join(folder, "there.json");
    writeFileSync(file, "{}\n");
    expect(readIfPresent(file)).toBe("{}\n");
  });

  it("answers undefined for a file that is not", () => {
    expect(readIfPresent(path.join(folder, "missing.json"))).toBeUndefined();
  });

  it("still throws for anything else, such as a folder", () => {
    expect(() => readIfPresent(folder)).toThrow(/EISDIR/u);
  });
});
