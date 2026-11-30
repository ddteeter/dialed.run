import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { MODULE_LOAD_FAILURE_OPENINGS } from "../../src/lib/import-failure";

/**
 * `lib/import-failure`'s openings are a copy of TanStack's
 * `isModuleNotFoundError`, which decides when the router reloads on its
 * own. The package is the router's dependency, not ours, so this reads its
 * source rather than importing it, and fails when a router upgrade changes
 * the list.
 *
 * In the node project because it reads `node_modules` off disk.
 */
const source = readFileSync(
  "node_modules/@tanstack/router-core/dist/esm/utils.js",
  "utf8",
);

function tanstackOpenings(): string[] {
  const start = source.indexOf("function isModuleNotFoundError(");
  const body = source.slice(start, source.indexOf("\n}", start));
  return Array.from(
    body.matchAll(/startsWith\("([^"]+)"\)/g),
    (match) => match[1] ?? "",
  );
}

describe("the failed-import openings", () => {
  it("are TanStack's, in its order", () => {
    expect(tanstackOpenings()).toStrictEqual([...MODULE_LOAD_FAILURE_OPENINGS]);
  });
});
