import { describe, expect, it } from "vitest";

import { registryOf, spec, Spec, specsFor } from "../../acceptance/dsl";

const body = () => Promise.resolve();

const onEverySurface = spec(
  "on every surface",
  { surfaces: ["web", "api", "ios"] },
  body,
);
const onIosOnly = spec("on iOS only", { surfaces: ["ios"] }, body);
const onWebOnly = spec("on the web only", { surfaces: ["web"] }, body);

describe("spec()", () => {
  it("states a behaviour with the surfaces it runs on", () => {
    const made = spec(
      "a piece added is in the closet",
      { surfaces: ["api", "web"] },
      body,
    );

    expect(made).toBeInstanceOf(Spec);
    expect(made).toMatchObject({
      title: "a piece added is in the closet",
      surfaces: ["api", "web"],
    });
    expect(made.body).toBe(body);
  });
});

describe("registryOf()", () => {
  it("is every spec file's spec, in the order the files came", () => {
    expect(
      registryOf({
        "specs/z/ios.accept.ts": onIosOnly,
        "specs/a/every.accept.ts": onEverySurface,
      }),
    ).toStrictEqual([onIosOnly, onEverySurface]);
  });

  it("refuses a file whose default is not a spec", () => {
    expect(() =>
      registryOf({
        "specs/a/every.accept.ts": onEverySurface,
        "specs/b/stray.accept.ts": {
          title: "looks like one",
          surfaces: ["api"],
          body,
        },
      }),
    ).toThrow(
      new TypeError(
        "specs/b/stray.accept.ts has no spec as its default export",
      ),
    );
  });

  it("refuses two specs with one title, naming both files", () => {
    expect(() =>
      registryOf({
        "specs/a/first.accept.ts": onWebOnly,
        "specs/b/other.accept.ts": onIosOnly,
        "specs/c/second.accept.ts": spec(
          "on the web only",
          { surfaces: ["api"] },
          body,
        ),
      }),
    ).toThrow(
      'two specs are titled "on the web only": specs/a/first.accept.ts and specs/c/second.accept.ts',
    );
  });
});

describe("specsFor()", () => {
  const registry = [onEverySurface, onIosOnly, onWebOnly];

  it("keeps the specs tagged for the surface", () => {
    expect(specsFor(registry, "ios")).toStrictEqual([
      onEverySurface,
      onIosOnly,
    ]);
    expect(specsFor(registry, "web")).toStrictEqual([
      onEverySurface,
      onWebOnly,
    ]);
  });

  it("is none when no spec is tagged for it", () => {
    expect(specsFor([onIosOnly, onWebOnly], "api")).toStrictEqual([]);
  });
});
