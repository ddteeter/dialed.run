import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { Conditions } from "../../src/lib/contracts";
import {
  bandsAscending,
  tallyCoverage,
  tallyJudged,
} from "../../src/modules/feed/consensus/coverage";

/**
 * The counting both coverage reads share: the profile's, from entries and
 * the weather cache (`tallyCoverage`), and the Call tab's ladder, from
 * the settled copy in core (`tallyJudged`, #1164).
 */
// The column's own "no verdict", as D1 hands it back.
const NONE = z.null().parse(JSON.parse("null"));

function conditions(start: number, min: number, max: number): Conditions {
  return {
    tempC: start,
    feelsLikeC: start,
    precipMm: 0,
    condition: "Clear",
    windKph: 0,
    source: "visualcrossing",
    span: {
      minTempC: min,
      maxTempC: max,
      minFeelsLikeC: min,
      maxFeelsLikeC: max,
    },
  };
}

describe("tallyJudged", () => {
  it("counts each verdict as cold, dialed or warm in its feel's band", () => {
    const tally = tallyJudged(
      [
        { judgedFeelsLikeC: 1, verdict: -2 },
        { judgedFeelsLikeC: 4.9, verdict: 0 },
        { judgedFeelsLikeC: 12, verdict: 1 },
      ],
      "c",
    );

    expect(bandsAscending(tally)).toMatchObject([
      { bandFloorC: 0, cold: 1, dialed: 1, warm: 0 },
      { bandFloorC: 10, cold: 0, dialed: 0, warm: 1 },
    ]);
    expect(tally.range).toStrictEqual({ min: 0, max: 10 });
  });

  it("has no bands and no range for no verdicts", () => {
    expect(tallyJudged([], "c")).toStrictEqual({
      bands: new Map(),
      range: undefined,
    });
  });
});

describe("tallyCoverage", () => {
  it("bands an entry by the feel its verdict was about, and leaves out the unrated and the unresolved", () => {
    const observations = new Map([
      // Started at 7, coldest 2: felt cold, so judged at 2.
      ["cold", conditions(7, 2, 9)],
      ["unrated", conditions(12, 12, 12)],
    ]);

    const tally = tallyCoverage(
      [
        { runId: "cold", verdict: -1 },
        { runId: "unrated", verdict: NONE },
        { runId: "no-weather", verdict: 0 },
      ],
      observations,
      "c",
    );

    expect(bandsAscending(tally)).toMatchObject([
      { bandFloorC: 0, cold: 1, dialed: 0, warm: 0 },
    ]);
    expect(tally.range).toStrictEqual({ min: 0, max: 0 });
  });
});
