/**
 * The scorer and the replay harness, wired: the real `score` over the
 * seeded personas, through the release check it will be released by, and
 * beside the evidence view where the three must agree.
 */
import { describe, expect, it } from "vitest";

import type { CallResult, Scorer } from "../../../src/modules/call/contract";
import { b2View, type B2View } from "../../../src/modules/call/evidence";
import {
  casesFrom,
  releaseCheck,
  syntheticPersonas,
  type ReplayCase,
} from "../../../src/modules/call/replay";
import { measure } from "../../../src/modules/call/replay/metrics";
import { observedReads } from "../../../src/modules/call/replay/probe";
import { RELEASE_METRICS } from "../../../src/modules/call/replay/compare";
import { replay } from "../../../src/modules/call/replay/run";
import { SCORER_READS, score } from "../../../src/modules/call/scorer";
import { engineVersion } from "../../../src/modules/call/scorer/version";

function seededCases(): ReplayCase[] {
  return syntheticPersonas(1).flatMap((persona) =>
    casesFrom(persona.history, persona.cohort),
  );
}

/**
 * The scorer, but taking its feel from the air temperature. On a rebuilt
 * case the two are the same number, so it answers exactly as `score` does
 * and only the probe can tell them apart.
 */
const feelFromTemp: Scorer = (request) => {
  const { conditions } = request;
  if (conditions.kind !== "forecast") return score(request);
  return score({
    ...request,
    conditions: { ...conditions, feelsLikeC: conditions.tempC },
  });
};

/**
The view of a result, every ranked piece named by its id.
*/
function viewOf(result: CallResult): B2View {
  const names = new Map(
    result.ranking.map((piece) => [piece.pieceId, piece.pieceId]),
  );
  return b2View(result, { unit: "c", names });
}

/**
 * The scorer's answers over the seeded cases, and the ones below the
 * threshold. Replayed inside each test (#1703): at the describe's top
 * level it ran while the file was collected, so every scorer and replay
 * mutant it reached was static, and one that threw crashed the collection,
 * which Stryker records as a runtime error rather than a kill.
 */
function replayed() {
  const outcomes = replay(score, seededCases());
  const below = outcomes.filter(
    (outcome) => outcome.result.confidence === "below-threshold",
  );
  return { outcomes, below };
}

describe("a result below the threshold (owner, 2026-11-27, #1102)", () => {
  it("is ranked by the scorer and offered no kit, on every seeded case", () => {
    const { below } = replayed();
    expect(below.length).toBeGreaterThan(0);
    expect(below.flatMap((outcome) => outcome.result.kit)).toStrictEqual([]);
    expect(
      below.filter((outcome) => outcome.result.ranking.length === 0),
    ).toStrictEqual([]);
  });

  it("is the count alone in the evidence view", () => {
    const { below } = replayed();
    const views = below.map((outcome) => viewOf(outcome.result));

    expect(new Set(views.map((view) => view.header.kind))).toStrictEqual(
      new Set(["count"]),
    );
    expect(
      views.filter(
        (view) =>
          view.pieces.length > 0 ||
          view.whyNot.length > 0 ||
          view.paragraph !== undefined,
      ),
    ).toStrictEqual([]);
  });

  it("is what replay's coverage leaves out, and every other case has a kit", () => {
    const { outcomes, below } = replayed();
    const offered = outcomes.filter((outcome) => !below.includes(outcome));

    expect(
      offered.filter((outcome) => outcome.result.kit.length === 0),
    ).toStrictEqual([]);
    expect(measure(outcomes).coverage).toStrictEqual({
      hits: offered.length,
      of: outcomes.length,
    });
  });
});

describe("the scorer under the replay harness", () => {
  it("is seen reading exactly the fields it declares", () => {
    expect(observedReads(score, seededCases())).toStrictEqual([
      ...SCORER_READS,
    ]);
  });

  it("passes its own release check over the seeded personas, on every measure", () => {
    const candidate = { scorer: score, reads: SCORER_READS };
    const { comparison, report } = releaseCheck(
      score,
      candidate,
      seededCases(),
      0,
    );

    expect(comparison.blocked).toBeUndefined();
    expect(comparison.source).toBe("v1-history");
    expect(
      RELEASE_METRICS.map((metric) => comparison.metrics[metric].verdict),
    ).toStrictEqual(["equal", "equal", "equal"]);
    expect(comparison.pass).toBe(true);
    const lines = report.text.split("\n");
    expect(lines[1]).toMatch(
      new RegExp(
        String.raw`^measure\s+${engineVersion()}\s+${engineVersion()}\s+verdict$`,
      ),
    );
    expect(lines.at(-1)).toBe("release check (tolerance 0): PASS");
  });

  it("offers a kit on some cases and none below the threshold, so coverage is measured", () => {
    const cases = seededCases();
    const candidate = { scorer: score, reads: SCORER_READS };
    const { coverage } = releaseCheck(score, candidate, cases, 0).comparison
      .metrics;

    expect(coverage.candidate).toBeGreaterThan(0);
    expect(coverage.candidate).toBeLessThan(1);
  });

  it("blocks a scorer that reads the air temperature without declaring it", () => {
    const candidate = { scorer: feelFromTemp, reads: SCORER_READS };
    const { comparison } = releaseCheck(score, candidate, seededCases(), 0);

    expect(comparison.blocked).toBe(
      "the candidate reads fields it does not declare: tempC",
    );
    expect(comparison.pass).toBe(false);
  });

  it("blocks one that declares the air temperature, on rebuilt cases alone", () => {
    const candidate = {
      scorer: feelFromTemp,
      reads: ["tempC", "precipMm"] as const,
    };
    const { comparison } = releaseCheck(score, candidate, seededCases(), 0);

    expect(
      RELEASE_METRICS.map((metric) => comparison.metrics[metric].verdict),
    ).toStrictEqual(["equal", "equal", "equal"]);
    expect(comparison.blocked).toBe(
      "the candidate reads tempC, which cases rebuilt from v1 history do not carry; replay it over logged Calls",
    );
    expect(comparison.pass).toBe(false);
  });
});
