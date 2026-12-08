import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { securityHeaders } from "../../src/modules/ops/edge/security-headers";

/**
 * `public/_headers` is the static assets' copy of the Worker's security
 * headers (OPS-8): the assets layer answers `/favicon.ico`, `/fonts/…` and
 * the built JS without running the Worker, so `server.ts` never sees them.
 * A copy is a rival truth unless something pins it, and this is that.
 *
 * In the node project because it reads the file off disk, from the repo
 * root where vitest runs, and renders nothing (#821).
 */

const file = readFileSync("public/_headers", "utf8");

/**
 * The `name: value` lines under one rule: the indented lines after its
 * path, up to the next line that is not indented (the next rule, or a
 * comment above it).
 */
function headersOf(path: string): [string, string][] {
  const lines = file.split("\n");
  const after = lines.slice(lines.indexOf(path) + 1);
  const end = after.findIndex((line) => !line.startsWith("  "));
  return (end === -1 ? after : after.slice(0, end)).map((line) => {
    const trimmed = line.trim();
    const colon = trimmed.indexOf(": ");
    return [trimmed.slice(0, colon), trimmed.slice(colon + 2)];
  });
}

function staticHeaders(): [string, string][] {
  return headersOf("/*");
}

describe("public/_headers", () => {
  it("applies to every static path", () => {
    expect(file.split("\n")).toContain("/*");
  });

  it("carries exactly the Worker's headers, without a report-uri", () => {
    expect(staticHeaders()).toStrictEqual(
      securityHeaders(undefined).map(([name, value]) => [name, value]),
    );
  });
});

describe("the hashed build files (#1250)", () => {
  it("are cached for a year and never re-checked", () => {
    // Every file under /assets/ has a content hash in its name, so a
    // changed file is a new URL. Without this the platform's default,
    // `max-age=0, must-revalidate`, re-checks each chunk on every
    // navigation.
    expect(file.split("\n")).toContain("/assets/*");
    expect(headersOf("/assets/*")).toStrictEqual([
      ["Cache-Control", "public, max-age=31536000, immutable"],
    ]);
  });

  it("leaves every other path's caching alone", () => {
    // The fonts, icons and manifest are not hashed, so a year would pin a
    // stale copy. Documents never reach this file (the Worker answers them
    // with `private, no-store`), but a cache rule on `/*` would still be
    // wrong for the files that do.
    const rules = file.split("\n").filter((line) => line.startsWith("/"));
    expect(rules).toStrictEqual(["/assets/*", "/*"]);
    expect(staticHeaders().map(([name]) => name)).not.toContain(
      "Cache-Control",
    );
  });
});
