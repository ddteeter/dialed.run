/**
 * Covers: #849 (design 366). The CSP fixture (`e2e/support/csp-violations.ts`)
 * fails a test on any violation, but only a test that runs under it, and
 * only on the context it watches. This holds the two ways round it shut:
 * a spec that takes `test` straight from Playwright, and a context a
 * helper makes for itself.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const E2E = path.resolve(import.meta.dirname, "../../e2e");

/**
 * The files that may take `test` from `@playwright/test`, and why none of
 * them needs the fixture. A new one is a reason written here, in review.
 */
const BARE_TEST: Readonly<Record<string, string>> = {
  "support/csp-violations.ts": "the fixture itself, built on Playwright's",
  "smoke/production.smoke.ts":
    "the deploy's smoke, run by its own config against production",
  "support/a11y-transcript.spec.ts":
    "the transcript reader on `setContent` pages, never the app's",
  "support/a11y-coverage.spec.ts":
    "the coverage teardown on a stub origin, never the app's",
  "support/busy-retry.spec.ts": "a helper's retry; it opens no page",
  "support/local-db.spec.ts": "the local D1 helper; it opens no page",
};

/**
 * `test`, as a value, in an import from `@playwright/test`.
 */
const BARE_TEST_IMPORT =
  /import\s*\{(?<names>[^}]*)\}\s*from\s*"@playwright\/test"/gu;

function isBareTestImport(source: string): boolean {
  return Array.from(
    source.matchAll(BARE_TEST_IMPORT),
    (match) => match.groups?.names ?? "",
  )
    .flatMap((names) => names.split(","))
    .map((name) => name.trim())
    .some((name) => name === "test" || name.startsWith("test as "));
}

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

function e2eSources(): ReadonlyMap<string, string> {
  // `withFileTypes`: a transcript folder is named for its spec, `.ts` and all.
  const files = readdirSync(E2E, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .filter((file) => !file.split(path.sep).includes("scratch"));
  return new Map(
    files.map((file) => [
      path.relative(E2E, file).split(path.sep).join("/"),
      readFileSync(file, "utf8"),
    ]),
  );
}

describe("the CSP fixture's reach (#849)", () => {
  const sources = e2eSources();

  it("reads the suite", () => {
    expect(sources.size).toBeGreaterThan(100);
  });

  it("takes `test` from Playwright only where a reason says why", () => {
    const bare = [...sources]
      .filter(([, source]) => isBareTestImport(source))
      .map(([file]) => file)
      .toSorted(byName);

    expect(bare).toStrictEqual(Object.keys(BARE_TEST).toSorted(byName));
  });

  it("knows each form of that import", () => {
    expect(
      isBareTestImport('import { expect, test } from "@playwright/test";'),
    ).toBe(true);
    expect(
      isBareTestImport(
        'import {\n  test as setup,\n} from "@playwright/test";',
      ),
    ).toBe(true);
    expect(isBareTestImport('import { expect } from "@playwright/test";')).toBe(
      false,
    );
    expect(
      isBareTestImport('import { type TestInfo } from "@playwright/test";'),
    ).toBe(false);
    expect(isBareTestImport('import { test } from "./csp-violations";')).toBe(
      false,
    );
  });

  it("watches every context a file makes for itself", () => {
    const unwatched = [...sources]
      .filter(([, source]) => source.includes(".newContext("))
      .filter(([, source]) => !source.includes("watchViolations("))
      .map(([file]) => file);

    expect(unwatched).toStrictEqual([]);
  });

  it("has a context of its own to check", () => {
    const making = [...sources]
      .filter(([, source]) => source.includes(".newContext("))
      .map(([file]) => file)
      .toSorted(byName);

    expect(making).toStrictEqual([
      "support/csp-violations.spec.ts",
      "support/runner.ts",
    ]);
  });
});
