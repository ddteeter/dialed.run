import { describe, expect, it } from "vitest";

import { isInstrumented, repoPath } from "./source-text";

/**
 * **`gatesFor` has two production callers** (designs 346 and 370).
 *
 * `src/modules/auth/request-gates.ts` builds every session gate over a
 * getter for a request's headers and a side's session reader and
 * instance. Outside a TanStack request the app's instance loses every
 * cookie it sets (a refreshed session's, a password change's new
 * session), so the web's side is built by `require-user.ts` alone, inside
 * TanStack; the API's, whose instance sets no cookie, by
 * `auth/api-sessions/gate.ts`, over the bearer alone. And both build them
 * over the published terms: `gatesFor`'s `terms` is for tests, since a
 * caller passing an older version would let a runner behind on the terms
 * through every gate.
 */
const production: Record<string, string> = import.meta.glob(
  "../../src/**/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true },
);

const DECLARED_IN = "src/modules/auth/request-gates.ts";
const NAMES_IT = /\bgatesFor\b/u;
const CALL = /\bgatesFor\(/gu;

/**
 * Each call's arguments as written, from the `(` after the name to the
 * `)` that closes it.
 */
function callsIn(source: string): string[] {
  return Array.from(source.matchAll(CALL), (match) => {
    const start = match.index + match[0].length;
    let depth = 1;
    let at = start;
    while (depth > 0 && at < source.length) {
      const char = source[at];
      if (char === "(") depth += 1;
      else if (char === ")") depth -= 1;
      at += 1;
    }
    return source
      .slice(start, at - 1)
      .replaceAll(/\s+/gu, " ")
      .trim();
  });
}

const sources = Object.entries(production)
  .filter(([, source]) => !isInstrumented(source))
  .map(([path, source]) => ({ path: repoPath(path), source }));

describe("gatesFor", () => {
  it("is named in src by require-user.ts and the API's session gate alone", () => {
    // The glob reached the declaring file, so an empty answer is not an
    // empty scan. Read off the glob's own keys: under Stryker the file is
    // instrumented, and `sources` leaves it out.
    expect(Object.keys(production).map((path) => repoPath(path))).toContain(
      DECLARED_IN,
    );
    expect(
      sources
        .filter(
          ({ path, source }) => path !== DECLARED_IN && NAMES_IT.test(source),
        )
        .map(({ path }) => path),
    ).toStrictEqual([
      "src/modules/auth/api-sessions/gate.ts",
      "src/modules/auth/require-user.ts",
    ]);
  });

  it("is called once a side, each over its own headers and session, and the published terms", () => {
    const calls = sources
      .filter(({ path }) => path !== DECLARED_IN)
      .flatMap(({ path, source }) =>
        callsIn(source).map((args) => ({ path, args })),
      );
    expect(calls).toStrictEqual([
      {
        path: "src/modules/auth/api-sessions/gate.ts",
        args: "() => presented, side()",
      },
      {
        path: "src/modules/auth/require-user.ts",
        args: "getRequestHeaders, { session: requestSession, auth }",
      },
    ]);
  });

  it("reads a call's arguments to the parenthesis that closes it", () => {
    expect(callsIn("gatesFor(a(b), c) gatesFor( d,\n  e )")).toStrictEqual([
      "a(b), c",
      "d, e",
    ]);
  });
});
