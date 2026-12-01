import { describe, expect, it } from "vitest";

import docsSource from "../../docs/dependencies.md?raw";
import lockSource from "../../package-lock.json?raw";
import manifestSource from "../../package.json?raw";
import { parseLockfile } from "../../scripts/alerts/lockfile";
import {
  documentedLabels,
  flattenOverrides,
  labelOf,
  parseOverrides,
  staleness,
} from "../../scripts/alerts/overrides";

/**
 * Design 317: every `overrides` entry in package.json has a line in
 * docs/dependencies.md §Overrides saying why, and an override pinned past
 * a parent fails here once every dependent's own range takes the version
 * it forces, so it is removed rather than left forcing it.
 */

// Invented packages: a parent pinning a child exactly, and a loose one.
const lock = parseLockfile({
  packages: {
    "": { devDependencies: { "pin-parent": "^1.0.0" } },
    "node_modules/pin-parent": {
      version: "1.0.0",
      dependencies: { "leaf-lib": "2.0.0" },
    },
    "node_modules/loose-parent": {
      version: "3.0.0",
      dependencies: { "leaf-lib": "^2.0.0" },
    },
    "node_modules/leaf-lib": { version: "2.0.0" },
  },
});

function byName(a: string, b: string): number {
  return a.localeCompare(b);
}

function section(doc: string, heading: string): string {
  const start = doc.indexOf(`\n## ${heading}\n`);
  if (start === -1) return "";
  const end = doc.indexOf("\n## ", start + 1);
  return doc.slice(start, end === -1 ? doc.length : end);
}

describe("reading overrides", () => {
  it("flattens nesting into a path, and `.` into its parent", () => {
    expect(
      flattenOverrides(
        parseOverrides({
          "leaf-lib": "2.0.1",
          "pin-parent": { ".": "1.0.1", "leaf-lib": "$leaf-lib" },
        }),
      ),
    ).toEqual([
      { path: ["leaf-lib"], value: "2.0.1" },
      { path: ["pin-parent"], value: "1.0.1" },
      { path: ["pin-parent", "leaf-lib"], value: "$leaf-lib" },
    ]);
  });

  it("reads a package.json with no overrides as none", () => {
    expect(flattenOverrides(parseOverrides(undefined))).toEqual([]);
  });

  it("refuses an override that is neither a string nor an object", () => {
    expect(() => parseOverrides({ "leaf-lib": 2 })).toThrow();
  });

  it("labels an override by its path", () => {
    expect(labelOf({ path: ["a", "@s/b"], value: "1.0.0" })).toBe(
      "`a` › `@s/b`",
    );
  });

  it("reads the labels a section's bullets start with", () => {
    expect(
      documentedLabels(
        "intro\n- `a` › `b`: why\n- `c`: why too\n  - `d`: nested, not a label\n- no label here",
      ),
    ).toEqual(["`a` › `b`", "`c`"]);
  });
});

describe("a stale override", () => {
  it("is needed while a dependent's range refuses the version", () => {
    expect(
      staleness({ path: ["leaf-lib"], value: "2.0.1" }, lock),
    ).toBeUndefined();
  });

  it("is stale once every dependent's range takes it", () => {
    const caughtUp = parseLockfile({
      packages: {
        ...lock.packages,
        "node_modules/pin-parent": {
          version: "1.1.0",
          dependencies: { "leaf-lib": "^2.0.1" },
        },
      },
    });
    expect(staleness({ path: ["leaf-lib"], value: "2.0.1" }, caughtUp)).toBe(
      "`leaf-lib` forces 2.0.1, which every dependent's own range now takes: remove it",
    );
  });

  it("looks only inside the package it is nested under", () => {
    expect(
      staleness({ path: ["loose-parent", "leaf-lib"], value: "2.0.1" }, lock),
    ).toBe(
      "`loose-parent` › `leaf-lib` forces 2.0.1, which every dependent's own range now takes: remove it",
    );
    expect(
      staleness({ path: ["pin-parent", "leaf-lib"], value: "2.0.1" }, lock),
    ).toBeUndefined();
  });

  it("is stale when nothing installed depends on it", () => {
    expect(staleness({ path: ["gone-lib"], value: "1.0.0" }, lock)).toBe(
      "`gone-lib` forces 1.0.0, but nothing installed depends on it",
    );
  });

  it("is never stale when it forces a range or a reference", () => {
    expect(
      staleness({ path: ["gone-lib"], value: "$gone-lib" }, lock),
    ).toBeUndefined();
    expect(
      staleness({ path: ["leaf-lib"], value: "^2.0.0" }, lock),
    ).toBeUndefined();
  });
});

describe("this repo's overrides", () => {
  const manifest: unknown = JSON.parse(manifestSource);
  const raw =
    typeof manifest === "object" && manifest !== null && "overrides" in manifest
      ? manifest.overrides
      : undefined;
  const overrides = flattenOverrides(parseOverrides(raw));
  const repoLock = parseLockfile(JSON.parse(lockSource));

  it("are each still needed", () => {
    expect(
      overrides.flatMap((override) => staleness(override, repoLock) ?? []),
    ).toEqual([]);
  });

  it("each have a line in docs/dependencies.md §Overrides, and only they", () => {
    expect(
      documentedLabels(section(docsSource, "Overrides")).toSorted(byName),
    ).toEqual(overrides.map((override) => labelOf(override)).toSorted(byName));
  });
});
