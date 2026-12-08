import { describe, expect, it } from "vitest";

import {
  bandsAscending,
  bandsAscendingWithGaps,
  tallyJudged,
} from "../../src/modules/feed/consensus/coverage";

/**
 * The counting the profile's coverage and the Call tab's ladder share,
 * over a runner's counted copies (#1164, #1659).
 */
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

  it("draws no rung, not even an empty one, for no verdicts", () => {
    expect(bandsAscendingWithGaps(tallyJudged([], "c"), "c")).toStrictEqual(
      [],
    );
  });
});
