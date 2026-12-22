/**
 * **Each test plan runs its own tier** (design 411; `docs/ios/testing.md`).
 * Every UI test is in one target, so a plan holds a tier only by skipping
 * the others: `Screens` skips each suite in `UITests/Journeys/`, which
 * needs the lane's servers, and `Journeys` skips each suite outside it. A
 * skip that names no suite is one left behind by a rename.
 *
 * In the `node` project because it reads the files from disk.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { IOS, swift, swiftFiles, type SourceFile } from "./ios-source";
import { codeOnly } from "./source-text";

const UITESTS = `${IOS}/UITests`;
const JOURNEYS = `${UITESTS}/Journeys/`;

type Tier = "Journeys" | "Screens";

const targetSchema = z.object({
  skippedTests: z.array(z.string()).default([]),
});
const planSchema = z.object({ testTargets: z.array(targetSchema) });

function suitesOf(file: SourceFile): readonly string[] {
  const suites = codeOnly(file.text).matchAll(
    /\bclass\s+(\w+)\s*:\s*XCTestCase\b/gu,
  );
  return Array.from(suites, (match) => match[1] ?? "");
}

/**
Each way a plan's skips are not the suites of the other tier.
*/
function planProblems(
  tier: Tier,
  plan: string,
  files: readonly SourceFile[],
): readonly string[] {
  const skipped = planSchema
    .parse(JSON.parse(plan))
    .testTargets.flatMap((target) => target.skippedTests);
  const others = files
    .filter((file) => file.path.startsWith(JOURNEYS) === (tier === "Screens"))
    .flatMap((file) => suitesOf(file));
  return [
    ...others
      .filter((suite) => !skipped.includes(suite))
      .map((suite) => `${tier}.xctestplan does not skip ${suite}`),
    ...skipped
      .filter((suite) => !others.includes(suite))
      .map((suite) => `${tier}.xctestplan skips ${suite}, not one to skip`),
  ];
}

function skipping(...skippedTests: readonly string[]): string {
  return JSON.stringify({ testTargets: [{ skippedTests }] });
}

describe("the rule itself", () => {
  const files = [
    swift("final class FeedScreenTests: XCTestCase {}", `${UITESTS}/Screens/F`),
    swift("final class LogJourneyTests: XCTestCase {}", `${JOURNEYS}L.swift`),
    swift("// class Old: XCTestCase\nstruct Seed {}", `${UITESTS}/Support/S`),
  ];

  it("accepts a plan that skips the other tier and nothing else", () => {
    expect(
      planProblems("Screens", skipping("LogJourneyTests"), files),
    ).toStrictEqual([]);
    expect(
      planProblems("Journeys", skipping("FeedScreenTests"), files),
    ).toStrictEqual([]);
  });

  it("names a suite of the other tier a plan would run", () => {
    expect(
      planProblems("Screens", JSON.stringify({ testTargets: [{}] }), files),
    ).toStrictEqual(["Screens.xctestplan does not skip LogJourneyTests"]);
  });

  it("names a skip of the plan's own tier, or of nothing", () => {
    expect(
      planProblems(
        "Journeys",
        skipping("FeedScreenTests", "LogJourneyTests", "Gone"),
        files,
      ),
    ).toStrictEqual([
      "Journeys.xctestplan skips LogJourneyTests, not one to skip",
      "Journeys.xctestplan skips Gone, not one to skip",
    ]);
  });
});

describe("the plans", () => {
  it.each(["Screens", "Journeys"] as const)("%s runs its own tier", (tier) => {
    const plan = readFileSync(
      `${UITESTS}/TestPlans/${tier}.xctestplan`,
      "utf8",
    );
    const files = swiftFiles(UITESTS);
    expect(files.flatMap((file) => suitesOf(file))).not.toHaveLength(0);
    expect(planProblems(tier, plan, files)).toStrictEqual([]);
  });
});
