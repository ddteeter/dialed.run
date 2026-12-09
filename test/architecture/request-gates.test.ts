import { describe, expect, it } from "vitest";

import { isInstrumented, repoPath } from "./source-text";

/**
 * **`gatesFor` has one production caller until #765** (design 346).
 *
 * `src/modules/auth/request-gates.ts` builds every session gate over a
 * getter for a request's headers. Outside a TanStack request the app's
 * auth instance loses every cookie it sets (a refreshed session's, a
 * password change's new session), so only `require-user.ts`, inside
 * TanStack, may build the gates until #765 decides how a bearer caller
 * gets them. And it builds them over the published terms: `gatesFor`'s
 * `terms` is for tests, since a caller passing an older version would
 * let a runner behind on the terms through every gate.
 */
const production: Record<string, string> = import.meta.glob(
  "../../src/**/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true },
);

const DECLARED_IN = "src/modules/auth/request-gates.ts";
const NAMES_IT = /\bgatesFor\b/u;
const CALL = /\bgatesFor\(([^)]*)\)/gu;

const sources = Object.entries(production)
  .filter(([, source]) => !isInstrumented(source))
  .map(([path, source]) => ({ path: repoPath(path), source }));

describe("gatesFor", () => {
  it("is named in src by require-user.ts alone", () => {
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
    ).toStrictEqual(["src/modules/auth/require-user.ts"]);
  });

  it("is called once, over TanStack's headers and the published terms", () => {
    const calls = sources
      .filter(({ path }) => path !== DECLARED_IN)
      .flatMap(({ source }) =>
        Array.from(source.matchAll(CALL), ([, args]) => args?.trim()),
      );
    expect(calls).toStrictEqual(["getRequestHeaders"]);
  });
});
