import { describe, expect, it } from "vitest";

import { repoPath, withoutComments } from "./source-text";

/**
 * Test-only code never ships in the Worker (`docs/ios/workplan/05-testing.md`
 * §4). The seed server iOS journeys use (#1917) signs runners up and
 * writes rows, and it lives in `e2e/`, beside the Worker. So nothing under
 * `src/` imports from `e2e/`, that server or anything else there.
 */
const SOURCES: Record<string, string> = import.meta.glob(
  "../../src/**/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true },
);

/**
The path of an import, static or dynamic, or of a re-export.
*/
const IMPORTED = /\b(?:from|import)[\s(]*["']([^"']*)["']/gu;

function doesImportE2e(source: string): boolean {
  const imports = withoutComments(source).matchAll(IMPORTED);
  const paths = Array.from(imports, ([, path = ""]) => path);
  return paths.some((path) => path.split("/").includes("e2e"));
}

describe("e2e support code", () => {
  it("is imported by nothing the Worker or the client is built from", () => {
    const paths = Object.keys(SOURCES).map((path) => repoPath(path));
    expect(paths).toContain("src/server.ts");
    const found = Object.entries(SOURCES)
      .filter(([, source]) => doesImportE2e(source))
      .map(([path]) => repoPath(path));
    expect(found).toStrictEqual([]);
  });

  it.each([
    'import { startSeedServer } from "../e2e/support/seed-server";',
    'import "../../e2e/support/seed-server";',
    'const seed = await import("../e2e/support/seed-server");',
    'export * from "e2e/support/seed-scenarios";',
  ])("is seen in: %s", (source) => {
    expect(doesImportE2e(source)).toBe(true);
  });

  it("is not seen in a path that only ends in the same letters", () => {
    expect(doesImportE2e('import x from "./route2e/thing";')).toBe(false);
  });
});
