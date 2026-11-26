import { describe, expect, it } from "vitest";

import { behaviours } from "../../acceptance/behaviours";

/**
 * The behaviour catalog and the specs agree (#1039 §6): every spec's
 * `Covers:` line cites catalog ids and only those, every id is covered by
 * exactly one spec, and no journey claims one (a journey cites screens).
 * Read as text, the way `grep Covers:` reads them.
 */
const specSources = import.meta.glob<string>(
  "../../acceptance/specs/**/*.accept.ts",
  { eager: true, import: "default", query: "?raw" },
);
const journeySources = import.meta.glob<string>(
  "../../e2e/**/*.journey.spec.ts",
  { eager: true, import: "default", query: "?raw" },
);

const COVERS = /^ \* Covers: (?<ids>.+)$/mu;

function coveredBy(source: string): readonly string[] {
  return COVERS.exec(source)?.groups?.ids?.split(", ") ?? [];
}

const catalog = Object.keys(behaviours);

function specsCiting(id: string): readonly string[] {
  return Object.entries(specSources)
    .filter(([, source]) => coveredBy(source).includes(id))
    .map(([path]) => path);
}

describe("the behaviour catalog", () => {
  it("is cited by every spec, in a Covers: line", () => {
    const uncited = Object.entries(specSources)
      .filter(([, source]) => coveredBy(source).length === 0)
      .map(([path]) => path);

    expect(Object.keys(specSources).length).toBeGreaterThanOrEqual(5);
    expect(uncited).toStrictEqual([]);
  });

  it("has every id a spec cites", () => {
    const unknown = Object.values(specSources)
      .flatMap((source) => coveredBy(source))
      .filter((id) => !catalog.includes(id));

    expect(unknown).toStrictEqual([]);
  });

  it("has each id covered by exactly one spec", () => {
    const notOnce = catalog
      .map((id) => ({ id, specs: specsCiting(id) }))
      .filter(({ specs }) => specs.length !== 1);

    expect(notOnce).toStrictEqual([]);
  });

  it("is cited by no journey", () => {
    const claimed = Object.entries(journeySources).flatMap(([path, source]) =>
      catalog.filter((id) => source.includes(id)).map((id) => `${path}: ${id}`),
    );

    expect(Object.keys(journeySources).length).toBeGreaterThan(0);
    expect(claimed).toStrictEqual([]);
  });
});
