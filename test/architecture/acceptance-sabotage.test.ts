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
const registry = registryOf(
  import.meta.glob("../../acceptance/specs/**/*.accept.ts", {
    eager: true,
    import: "default",
  }),
);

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
  it("finds the specs", () => {
    expect(registry.length).toBeGreaterThanOrEqual(5);
  });

  for (const [name, driver] of [
    ["null", nullDriver],
    ["refusing", refusingDriver],
  ] as const) {
    it.each(registry.map((each) => [each.title, each] as const))(
      `%s: fails against the ${name} driver`,
      async (_title, each) => {
        expect(await failureOf(runSpec(each, driver, expect))).toSatisfy(
          isTheSpecsOwnFailure,
        );
      },
    );
  }
});
