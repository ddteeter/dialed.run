import { describe, expect, it } from "vitest";

import { nullDriver, refusingDriver } from "../../acceptance/drivers/sabotage";
import { RefusedError, registryOf, runSpec } from "../../acceptance/dsl";

/**
 * Every acceptance spec can fail (#1039 group 5): against a driver that
 * says yes to every write and remembers nothing, and against one that
 * refuses every write. A spec that passes against either asserts nothing
 * the system decides. The specs are tests, so Stryker cannot ask this of
 * them; this is the question it would have asked.
 *
 * The failure has to be the spec's own, an assertion or a refusal at a
 * given. Anything else (a TypeError from a sabotage driver missing a
 * port) would pass this test for the wrong reason.
 */
const FILES = import.meta.glob("../../acceptance/specs/**/*.accept.ts", {
  import: "default",
});

/**
 * The registry, loaded inside a test. An eager glob would run every spec
 * file's `spec()`, and `registryOf`, while this file is collected, when
 * no test is running to cover them (#1844).
 */
async function registry(): Promise<ReturnType<typeof registryOf>> {
  const loaded = await Promise.all(
    Object.entries(FILES).map(
      async ([path, load]) => [path, await load()] as const,
    ),
  );
  return registryOf(Object.fromEntries(loaded));
}

function isTheSpecsOwnFailure(error: unknown): boolean {
  return (
    error instanceof RefusedError ||
    (error instanceof Error && error.name === "AssertionError")
  );
}

/**
What a run threw, or "passed" when it threw nothing.
*/
async function failureOf(run: Promise<void>): Promise<unknown> {
  try {
    await run;
  } catch (error: unknown) {
    return error;
  }
  return "passed";
}

describe("the acceptance specs can fail", () => {
  it("finds the specs", async () => {
    const specs = await registry();

    expect(specs.length).toBeGreaterThanOrEqual(5);
  });

  it.each([
    ["null", nullDriver],
    ["refusing", refusingDriver],
  ] as const)(
    "every spec fails against the %s driver",
    async (_name, driver) => {
      const specs = await registry();
      const stillPassing: string[] = [];
      for (const each of specs) {
        const failure = await failureOf(runSpec(each, driver, expect));
        if (!isTheSpecsOwnFailure(failure)) {
          stillPassing.push(`${each.title}: ${String(failure)}`);
        }
      }

      expect(stillPassing).toStrictEqual([]);
    },
  );
});
