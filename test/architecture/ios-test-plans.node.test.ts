/**
 * **Each test plan runs its own tier** (designs 411 and 412;
 * `docs/ios/testing.md`). Every UI test is in one target, so a plan holds a
 * tier only by leaving the others out: `Screens` skips each suite in
 * `UITests/Journeys/`, which needs the lane's servers, `Journeys` skips each
 * screen suite, and only `Probe` runs `UITests/Probe/`, which needs a steps
 * file. A skip that names no suite is one left behind by a rename. Scratch
 * tests are never committed, so no plan names them.
 *
 * In the `node` project because it reads the files from disk.
 */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import { IOS, swift, swiftFiles, type SourceFile } from "./ios-source";
import { codeOnly } from "./source-text";

const UITESTS = `${IOS}/UITests`;
const SCRATCH = `${UITESTS}/Scratch/`;

type Tier = "Journeys" | "Probe" | "Screens";

/**
Each plan but `Probe`, with the tiers it leaves out.
*/
const SKIPS = {
  Screens: ["Journeys", "Probe"],
  Journeys: ["Screens", "Probe"],
  Nightly: ["Probe"],
} as const satisfies Readonly<Record<string, readonly Tier[]>>;
type Plan = keyof typeof SKIPS;

const targetSchema = z.object({
  skippedTests: z.array(z.string()).default([]),
  selectedTests: z.array(z.string()).default([]),
});
const planSchema = z.object({ testTargets: z.array(targetSchema) });

function tierOf(file: SourceFile): Tier {
  if (file.path.startsWith(`${UITESTS}/Journeys/`)) return "Journeys";
  return file.path.startsWith(`${UITESTS}/Probe/`) ? "Probe" : "Screens";
}

function suitesOf(file: SourceFile): readonly string[] {
  const suites = codeOnly(file.text).matchAll(
    /\bclass\s+(\w+)\s*:\s*XCTestCase\b/gu,
  );
  return Array.from(suites, (match) => match[1] ?? "");
}

/**
The suites of these tiers, scratch tests aside.
*/
function suitesIn(
  tiers: readonly Tier[],
  files: readonly SourceFile[],
): readonly string[] {
  return files
    .filter((file) => !file.path.startsWith(SCRATCH))
    .filter((file) => tiers.includes(tierOf(file)))
    .flatMap((file) => suitesOf(file));
}

/**
Each way a plan's skips are not the suites it leaves out.
*/
function planProblems(
  plan: Plan,
  text: string,
  files: readonly SourceFile[],
): readonly string[] {
  const { testTargets } = planSchema.parse(JSON.parse(text));
  const skipped = testTargets.flatMap((target) => target.skippedTests);
  const others = suitesIn(SKIPS[plan], files);
  return [
    ...others
      .filter((suite) => !skipped.includes(suite))
      .map((suite) => `${plan}.xctestplan does not skip ${suite}`),
    ...skipped
      .filter((suite) => !others.includes(suite))
      .map((suite) => `${plan}.xctestplan skips ${suite}, not one to skip`),
  ];
}

function skipping(...skippedTests: readonly string[]): string {
  return JSON.stringify({ testTargets: [{ skippedTests }] });
}

function planText(name: string): string {
  return readFileSync(`${UITESTS}/TestPlans/${name}.xctestplan`, "utf8");
}

describe("the rule itself", () => {
  const files = [
    swift("final class FeedScreenTests: XCTestCase {}", `${UITESTS}/Screens/F`),
    swift(
      "final class LogJourneyTests: XCTestCase {}",
      `${UITESTS}/Journeys/L`,
    ),
    swift("final class LookTests: XCTestCase {}", `${UITESTS}/Probe/P`),
    swift("final class TryTests: XCTestCase {}", `${SCRATCH}T.swift`),
    swift("// class Old: XCTestCase\nstruct Seed {}", `${UITESTS}/Support/S`),
  ];

  it("accepts a plan that skips the other tiers and nothing else", () => {
    const screens = skipping("LogJourneyTests", "LookTests");
    expect(planProblems("Screens", screens, files)).toStrictEqual([]);
    const journeys = skipping("FeedScreenTests", "LookTests");
    expect(planProblems("Journeys", journeys, files)).toStrictEqual([]);
    const nightly = skipping("LookTests");
    expect(planProblems("Nightly", nightly, files)).toStrictEqual([]);
  });

  it("names a suite of another tier a plan would run", () => {
    const plan = JSON.stringify({ testTargets: [{}] });
    expect(planProblems("Screens", plan, files)).toStrictEqual([
      "Screens.xctestplan does not skip LogJourneyTests",
      "Screens.xctestplan does not skip LookTests",
    ]);
  });

  it("names a skip of the plan's own tier, or of nothing", () => {
    const plan = skipping("LookTests", "FeedScreenTests", "Gone");
    expect(planProblems("Nightly", plan, files)).toStrictEqual([
      "Nightly.xctestplan skips FeedScreenTests, not one to skip",
      "Nightly.xctestplan skips Gone, not one to skip",
    ]);
  });
});

describe("the plans", () => {
  const files = swiftFiles(UITESTS);

  it.each(["Screens", "Journeys", "Nightly"] as const)(
    "%s leaves the other tiers out",
    (plan) => {
      expect(suitesIn(SKIPS[plan], files)).not.toHaveLength(0);
      expect(planProblems(plan, planText(plan), files)).toStrictEqual([]);
    },
  );

  it("Probe runs the probe alone", () => {
    const { testTargets } = planSchema.parse(JSON.parse(planText("Probe")));
    expect(testTargets.map((target) => target.selectedTests)).toStrictEqual([
      suitesIn(["Probe"], files),
    ]);
  });
});
