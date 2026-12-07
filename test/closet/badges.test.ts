import { describe, expect, it } from "vitest";

import {
  BADGE_MIN_JUDGED,
  compareMostDialed,
  tileBadges,
  type BadgeInput,
} from "../../src/modules/closet/badges";
import type { PerformanceSummary } from "../../src/modules/closet/service";

/**
 * Board C's computed badges (R-185): MOST DIALED, the one piece in view
 * with the highest dialed share at five judged runs or more; RETIRE?, any
 * piece at five or more, dialed a quarter of the time or less, and off
 * the same way three times.
 */

function record(counts: Partial<PerformanceSummary>): PerformanceSummary {
  return {
    runCount: 0,
    verdictCount: 0,
    dialedCount: 0,
    warmCount: 0,
    coldCount: 0,
    lastWornAt: undefined,
    mileageM: 0,
    ...counts,
  };
}

function piece(
  id: string,
  counts: Partial<PerformanceSummary> | undefined,
  isRetired = false,
): BadgeInput {
  return {
    id,
    retired: isRetired,
    summary: counts === undefined ? undefined : record(counts),
  };
}

/**
Judged `judged` times, dialed `dialed` of them, the rest warm.
*/
function judged(id: string, dialed: number, total: number): BadgeInput {
  return piece(id, {
    verdictCount: total,
    dialedCount: dialed,
    warmCount: total - dialed,
  });
}

describe("tileBadges: MOST DIALED", () => {
  it("is the one piece with the highest dialed share", () => {
    const badges = tileBadges([
      judged("harrier", 8, 10),
      judged("tee", 4, 5),
      judged("jacket", 9, 10),
    ]);
    expect([...badges]).toStrictEqual([["jacket", "mostDialed"]]);
  });

  it("needs five judged runs, and takes exactly five", () => {
    expect(BADGE_MIN_JUDGED).toBe(5);
    expect(tileBadges([judged("tee", 4, 4)]).size).toBe(0);
    expect(tileBadges([judged("tee", 5, 5)]).get("tee")).toBe("mostDialed");
  });

  it("goes to no one on a tie for the top share", () => {
    // Design 408 (round 70): the board says "the one piece".
    expect(
      tileBadges([judged("a", 4, 5), judged("b", 8, 10), judged("c", 3, 5)])
        .size,
    ).toBe(0);
  });

  it("goes to no piece never dialed", () => {
    const off = piece("off", { verdictCount: 6, warmCount: 1, coldCount: 1 });
    expect(tileBadges([off]).size).toBe(0);
  });

  it("leaves out a retired piece, and a piece with no record", () => {
    const badges = tileBadges([
      piece("old", { verdictCount: 10, dialedCount: 10 }, true),
      piece("new", undefined),
      judged("tee", 3, 5),
    ]);
    expect([...badges]).toStrictEqual([["tee", "mostDialed"]]);
  });
});

const jacket = (counts: Partial<PerformanceSummary>) =>
  piece("jacket", { verdictCount: 5, dialedCount: 1, ...counts });

const order = (pieces: BadgeInput[]) =>
  pieces
    .toSorted((a, b) => compareMostDialed(a.summary, b.summary))
    .map((p) => p.id);

describe("tileBadges: RETIRE?", () => {
  it("is a piece dialed a quarter of the time or less, off the same way three times", () => {
    // The board's drawing: 1/5, too warm ×4.
    expect(tileBadges([jacket({ warmCount: 4 })]).get("jacket")).toBe("retire");
    expect(
      tileBadges([jacket({ warmCount: 0, coldCount: 3 })]).get("jacket"),
    ).toBe("retire");
  });

  it("asks for three off the same way, not three off in all", () => {
    expect(
      tileBadges([jacket({ warmCount: 2, coldCount: 2 })]).get("jacket"),
    ).not.toBe("retire");
  });

  it("takes exactly a quarter, and nothing over it", () => {
    const quarter = piece("q", {
      verdictCount: 8,
      dialedCount: 2,
      warmCount: 6,
    });
    const over = piece("o", { verdictCount: 7, dialedCount: 2, warmCount: 5 });
    const badges = tileBadges([quarter, over]);
    expect(badges.get("q")).toBe("retire");
    expect(badges.get("o")).toBe("mostDialed");
  });

  it("needs five judged runs", () => {
    const four = piece("four", { verdictCount: 4, warmCount: 4 });
    expect(tileBadges([four]).size).toBe(0);
  });

  it("is never a retired piece's", () => {
    const retired = piece("r", { verdictCount: 5, warmCount: 5 }, true);
    expect(tileBadges([retired]).size).toBe(0);
  });

  it("is not also MOST DIALED, which goes to the best of the rest", () => {
    // Design 408 (round 70): a piece RETIRE? names is never the one to wear.
    const badges = tileBadges([
      jacket({ warmCount: 4 }),
      piece("tee", { verdictCount: 5, dialedCount: 1, coldCount: 2 }),
    ]);
    expect([...badges]).toStrictEqual([
      ["jacket", "retire"],
      ["tee", "mostDialed"],
    ]);
  });
});

describe("compareMostDialed", () => {
  it("puts the pieces the badges read first, by dialed share", () => {
    expect(
      order([
        judged("half", 5, 10),
        judged("most", 9, 10),
        judged("all", 5, 5),
      ]),
    ).toStrictEqual(["all", "most", "half"]);
  });

  it("puts a piece judged fewer than five times after them, whatever its share", () => {
    expect(order([judged("once", 1, 1), judged("five", 1, 5)])).toStrictEqual([
      "five",
      "once",
    ]);
  });

  it("puts a piece never judged last, record or not", () => {
    expect(
      order([
        piece("none", undefined),
        piece("unjudged", { runCount: 3 }),
        judged("once", 0, 1),
      ]),
    ).toStrictEqual(["once", "none", "unjudged"]);
  });

  it("breaks an equal share by the more judged runs", () => {
    expect(order([judged("five", 5, 5), judged("ten", 10, 10)])).toStrictEqual([
      "ten",
      "five",
    ]);
    expect(order([judged("two", 1, 2), judged("four", 2, 4)])).toStrictEqual([
      "four",
      "two",
    ]);
    // And from the other side, so each piece is read as either one.
    expect(order([judged("four", 2, 4), judged("two", 1, 2)])).toStrictEqual([
      "four",
      "two",
    ]);
  });

  it("holds two pieces never judged equal, whichever comes first", () => {
    expect(compareMostDialed(undefined, undefined)).toBe(0);
    expect(
      order([piece("unjudged", { runCount: 3 }), piece("none", undefined)]),
    ).toStrictEqual(["unjudged", "none"]);
  });
});
