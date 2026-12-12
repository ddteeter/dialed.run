import { describe, expect, it } from "vitest";

import { isInstrumented, repoPath, withoutComments } from "./source-text";

/**
 * **One file reads a server function's path.**
 *
 * `ops/edge/server-fn-path.ts` reads the function id from a request path
 * with the framework's own normaliser, so the id it answers is the id the
 * framework calls. Everything else that needs to know which function a
 * request names asks it (`serverFnIdOf`, `isServerFnWithoutId`). A second
 * file that matches the prefix itself is a second decoder of the same
 * path, and two decoders can disagree about one request.
 *
 * So nothing else under `src/` may name the prefix in code: not as a
 * string, and not through the constant. Comments may; tests and e2e are
 * not scanned.
 */
const production: Record<string, string> = import.meta.glob(
  "../../src/**/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true },
);

const READER = "src/modules/ops/edge/server-fn-path.ts";

/**
The prefix as text, in any case, or the constant that holds it.
*/
const NAMES_THE_PREFIX = /_serverfn\b|\bSERVER_FN_PREFIX\b/iu;

function hasThePrefix(source: string): boolean {
  return NAMES_THE_PREFIX.test(withoutComments(source));
}

describe("a server function's path", () => {
  it("is read only by ops/edge/server-fn-path", () => {
    // The reader is in the scan and is seen naming the prefix, so an
    // empty answer is not an empty scan.
    const reader = Object.entries(production).find(
      ([path]) => repoPath(path) === READER,
    );
    expect(reader?.[1]).toBeDefined();
    const offenders = Object.entries(production)
      .filter(
        ([path, source]) =>
          repoPath(path) !== READER &&
          !isInstrumented(source) &&
          hasThePrefix(source),
      )
      .map(([path]) => repoPath(path));
    expect(offenders).toEqual([]);
  });

  it.each([
    'if (url.pathname.startsWith("/_serverFn/")) return;',
    "const id = pathname.slice(`/_serverFn/`.length);",
    'const path = "/_SERVERFN/" + id;',
    "return pathname.startsWith(SERVER_FN_PREFIX);",
  ])("counts %s as reading it", (line) => {
    expect(hasThePrefix(line)).toBe(true);
  });

  it.each([
    "// a `/_serverFn/*` request is answered before the framework",
    "/* SERVER_FN_PREFIX is the default base */ const base = 1;",
    "export const save = createServerFn({ method: 'POST' });",
    "const id = serverFnIdOf(url);",
  ])("does not count %s", (line) => {
    expect(hasThePrefix(line)).toBe(false);
  });
});
