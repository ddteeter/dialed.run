import { describe, expect, it } from "vitest";

import { codeOnly, repoPath } from "./source-text";

/**
 * **`STATIC` holds only what CI builds from public, openly licensed
 * sources** (owner, 2026-12-07; design 343, #966): the share cards' faces
 * and emoji. Nothing a user uploaded, nothing personal, nothing secret.
 *
 * The Worker therefore only reads it, in one place: the card renderer
 * hands it to the asset loader, whose store type has a `get` and nothing
 * else (`og/card-assets.ts`). CI's card-assets jobs are the only writer,
 * with a token scoped to `dialed-static` alone. A second reader, or any
 * write, puts something into a bucket whose rule is that nothing of the
 * app's own goes in, so it fails here first (law 10). The binding itself
 * is pinned in `test/bindings-conformance.test.ts`.
 *
 * Read as text: routes and `functions.ts` cannot be imported by a test.
 */
const sources: Record<string, string> = import.meta.glob(
  ["../../src/**/*.ts", "../../src/**/*.tsx", "!../../src/**/*.gen.ts"],
  { query: "?raw", import: "default", eager: true },
);

const STATIC_USE = /\bSTATIC\b/gu;

const uses = Object.entries(sources).flatMap(([file, source]) =>
  Array.from(codeOnly(source).matchAll(STATIC_USE), () => repoPath(file)),
);

describe("the STATIC bucket", () => {
  it("is named in code by the card renderer alone, once", () => {
    expect(uses).toStrictEqual(["src/modules/ops/public-web/og/render.ts"]);
  });

  it("goes only to the asset loader's read-only store", () => {
    const render =
      sources["../../src/modules/ops/public-web/og/render.ts"] ?? "";
    expect(codeOnly(render)).toContain("store: env.STATIC,");
  });
});
