import { describe, expect, it, vi } from "vitest";

import {
  registryOf,
  runSpec,
  spec,
  Spec,
  specsFor,
  type Runner,
  type WorldPort,
} from "../../acceptance/dsl";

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

describe("runSpec()", () => {
  it("gives the spec a fresh runner, and another each time it asks", async () => {
    const asked: string[] = [];
    const driver = {
      newRunner: (title: string) => {
        asked.push(title);
        return Promise.resolve(runnerNamed(`runner-${String(asked.length)}`));
      },
      world: QUIET_WORLD,
    };
    const seen: string[] = [];
    const twoRunners = spec(
      "a follower sees a shared kit",
      { surfaces: ["api"] },
      async ({ runner, newRunner }) => {
        const other = await newRunner();
        const third = await newRunner();
        seen.push(runner.handle, other.handle, third.handle);
      },
    );

    await runSpec(twoRunners, driver, expect);

    expect(seen).toStrictEqual(["runner-1", "runner-2", "runner-3"]);
    expect(asked).toStrictEqual([
      "a follower sees a shared kit",
      "a follower sees a shared kit",
      "a follower sees a shared kit",
    ]);
  });

  it("hands the spec the host's expect and the driver's world", async () => {
    const handed: unknown[] = [];
    const looking = spec("looks", { surfaces: ["api"] }, (context) => {
      handed.push(context.expect, context.world);
      return Promise.resolve();
    });

    await runSpec(
      looking,
      {
        newRunner: () => Promise.resolve(runnerNamed("sam")),
        world: QUIET_WORLD,
      },
      expect,
    );

    expect(handed).toHaveLength(2);
    expect(handed[0]).toBe(expect);
    expect(handed[1]).toBe(QUIET_WORLD);
  });

  it("fails as the spec's body fails", async () => {
    const failing = spec("fails", { surfaces: ["api"] }, () =>
      Promise.reject(new Error("the kit was not in the feed")),
    );
    const driver = {
      newRunner: () => Promise.resolve(runnerNamed("sam")),
      world: QUIET_WORLD,
    };

    await expect(runSpec(failing, driver, expect)).rejects.toThrow(
      "the kit was not in the feed",
    );
  });
});

/**
A world whose givens do nothing.
*/
const QUIET_WORLD: WorldPort = {
  weatherHolds: vi.fn(),
  nightPasses: vi.fn(),
};

/**
A runner that does nothing, told apart by its handle.
*/
function runnerNamed(handle: string): Runner {
  return {
    handle,
    session: { signIn: vi.fn(), signOut: vi.fn(), signedInAs: vi.fn() },
    launch: { open: vi.fn() },
    closet: {
      addPiece: vi.fn(),
      retirePiece: vi.fn(),
      pieces: vi.fn(),
      openPiece: vi.fn(),
      pasteLink: vi.fn(),
      linkRead: vi.fn(),
      bandsWorn: vi.fn(),
    },
    runs: {
      logRun: vi.fn(),
      sendWorkout: vi.fn(),
      openRun: vi.fn(),
      picker: vi.fn(),
      suggested: vi.fn(),
      openKit: vi.fn(),
      wear: vi.fn(),
      giveVerdict: vi.fn(),
      history: vi.fn(),
    },
    record: { inBand: vi.fn(), ofKit: vi.fn(), wearOf: vi.fn() },
    feed: { follow: vi.fn(), following: vi.fn() },
    call: { forHour: vi.fn(), verdictsToGo: vi.fn() },
  };
}
