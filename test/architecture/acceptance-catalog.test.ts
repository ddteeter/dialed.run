import { describe, expect, it } from "vitest";

import {
  behaviours,
  notYetBound,
  notYetOnHttp,
} from "../../acceptance/behaviours";

const httpClosetSource = Object.values(
  import.meta.glob<string>("../../acceptance/drivers/http/closet.ts", {
    eager: true,
    import: "default",
    query: "?raw",
  }),
).join("");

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
const hostSources = import.meta.glob<string>(
  "../../acceptance/hosts/**/*.host.ts",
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
const unbound: readonly string[] = Object.keys(notYetBound);

/**
The feature a spec file is filed under: `specs/<feature>/…`.
*/
function featureOf(path: string): string | undefined {
  return /\/specs\/(?<feature>[^/]+)\//u.exec(path)?.groups?.feature;
}

/**
The feature a host runs: `hosts/<surface>/<feature>.host.ts`.
*/
function hostedFeatureOf(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1, -".host.ts".length);
}

const hostedFeatures = new Set(
  Object.keys(hostSources).map((path) => hostedFeatureOf(path)),
);

/**
The features a surface's driver hosts: `hosts/<surface>/…`.
*/
function hostedOn(surface: string): readonly string[] {
  return Object.keys(hostSources)
    .filter((path) => path.includes(`/hosts/${surface}/`))
    .map((path) => hostedFeatureOf(path));
}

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

  it("runs a spec on a host exactly when nothing it covers waits to be bound", () => {
    const misfiled = Object.entries(specSources)
      .map(([path, source]) => ({
        path,
        hosted: hostedFeatures.has(featureOf(path) ?? ""),
        waiting: coveredBy(source).some((id) => unbound.includes(id)),
      }))
      .filter(({ hosted, waiting }) => hosted === waiting)
      .map(({ path, waiting }) =>
        waiting ? `${path}: hosted, but waits to be bound` : `${path}: no host`,
      );

    expect(hostedFeatures.size).toBeGreaterThan(0);
    expect(misfiled).toStrictEqual([]);
  });

  it("lists each closet step the HTTP driver leaves to the in-process port", () => {
    const left = Object.keys(notYetOnHttp)
      .filter((key) => key.startsWith("closet."))
      .map((key) => key.slice("closet.".length));

    expect(left.length).toBeGreaterThan(0);
    for (const method of left) {
      expect(httpClosetSource).toContain(`inProcess.${method}(`);
    }
  });

  it("runs a feature on the HTTP driver only where the API driver runs it", () => {
    // Design 371, B3: the HTTP driver composes the API driver's ports, so
    // a spec it runs also runs in process. Every API feature joins it once
    // /v1 reads runs (design 346, PR 5).
    const overHttp = hostedOn("http");
    const inProcess = hostedOn("api");

    expect(overHttp).toContain("closet");
    expect(
      overHttp.filter((feature) => !inProcess.includes(feature)),
    ).toStrictEqual([]);
  });
});
