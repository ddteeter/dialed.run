import { describe, expect, it } from "vitest";

import { CALL_VERDICT_THRESHOLD } from "../../../src/lib/contracts/profile";
import { callHeader } from "../../../src/modules/call/evidence/header";
import { piece, result } from "./fixtures";

const zoneShare = {
  kind: "cohort-share",
  group: "tops",
  rung: "zone",
  bandFloorC: 25,
  groupRunners: 9,
  bandRunners: 10,
} as const;

/**
A result below the threshold, for a runner with this many verdicts.
*/
function below(verdictsSoFar: number) {
  return result({ confidence: "below-threshold", verdictsSoFar });
}

describe("callHeader", () => {
  it("counts the verdicts still to log below the threshold", () => {
    expect(CALL_VERDICT_THRESHOLD).toBe(15);
    expect(callHeader(below(0))).toEqual({
      kind: "count",
      title: "Until your first Call",
      remaining: 15,
      noun: "more verdicts",
    });
    expect(callHeader(below(8))).toMatchObject({
      remaining: 7,
      noun: "more verdicts",
    });
    expect(callHeader(below(13))).toMatchObject({
      remaining: 2,
      noun: "more verdicts",
    });
    expect(callHeader(below(14))).toMatchObject({
      remaining: 1,
      noun: "more verdict",
    });
    expect(callHeader(below(15))).toMatchObject({
      remaining: 0,
      noun: "more verdicts",
    });
    expect(callHeader(below(16))).toMatchObject({ remaining: 0 });
  });

  it("is sure when confident", () => {
    expect(callHeader(result({ personalRunsInBand: 11 }))).toEqual({
      kind: "call",
      title: {
        shown: "CONFIDENT · [11 RUNS] LIKE THIS",
        said: "Confident, 11 runs like this",
      },
      verb: "Wear this",
    });
    expect(callHeader(result({ personalRunsInBand: 1 }))).toMatchObject({
      title: { shown: "CONFIDENT · [1 RUN] LIKE THIS" },
    });
  });

  it("hedges when probable", () => {
    expect(
      callHeader(result({ confidence: "probable", personalRunsInBand: 3 })),
    ).toEqual({
      kind: "call",
      title: {
        shown: "PROBABLE · [3 RUNS] LIKE THIS",
        said: "Probable, 3 runs like this",
      },
      verb: "Probably wear",
    });
  });

  it("says a best guess leans on the closet and the climate", () => {
    expect(callHeader(result({ confidence: "best-guess" }))).toEqual({
      kind: "call",
      title: { shown: "BEST GUESS", said: "BEST GUESS" },
      body: {
        shown:
          "I don't know you yet. This comes from your closet and your climate.",
        said: "I don't know you yet. This comes from your closet and your climate.",
      },
      verb: "Probably wear",
    });
  });

  it("says a borrowed call has no verdicts for an hour like this, and names its source (#2300)", () => {
    const borrowed = result({
      confidence: "borrowed",
      bandFloorC: 25,
      personalRunsInBand: 0,
      kit: [piece("singlet", "tops", [zoneShare])],
    });
    expect(callHeader(borrowed)).toEqual({
      kind: "call",
      title: { shown: "Borrowed call", said: "Borrowed call" },
      body: {
        shown:
          "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
        said: "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
      },
      verb: "Probably wear",
    });
  });

  it("finds a zone share among a piece's other facts", () => {
    const estimate = {
      kind: "estimate",
      pieceId: "singlet",
      range: { lowC: 20 },
    } as const;
    const borrowed = result({
      confidence: "borrowed",
      bandFloorC: 25,
      personalRunsInBand: 0,
      kit: [piece("singlet", "tops", [estimate, zoneShare])],
    });
    expect(callHeader(borrowed)).toMatchObject({
      body: {
        shown:
          "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
      },
    });
  });

  it("borrows from other runners when no share is from a zone", () => {
    const own = {
      kind: "personal-piece",
      pieceId: "cap",
      bandFloorC: 25,
      dialed: 1,
      of: 1,
    } as const;
    const borrowed = result({
      confidence: "borrowed",
      bandFloorC: 25,
      personalRunsInBand: 0,
      kit: [
        piece("cap", "hands_head", [own]),
        piece("singlet", "tops", [{ ...zoneShare, rung: "everyone" }]),
      ],
    });
    expect(callHeader(borrowed)).toMatchObject({
      body: {
        shown:
          "No verdicts from you yet for an hour like this. This comes from other runners, not from you.",
      },
    });
    expect(
      callHeader({ ...borrowed, kit: [piece("singlet", "tops", [zoneShare])] }),
    ).toMatchObject({
      body: {
        shown:
          "No verdicts from you yet for an hour like this. This comes from runners in your climate, not from you.",
      },
    });
  });

  it("names only the source of a borrowed call with no forecast", () => {
    const borrowed = result({
      confidence: "borrowed",
      bandFloorC: undefined,
      personalRunsInBand: 0,
      kit: [piece("singlet", "tops", [{ ...zoneShare, rung: "everyone" }])],
    });
    expect(callHeader(borrowed)).toMatchObject({
      body: {
        shown: "This comes from other runners, not from you.",
        said: "This comes from other runners, not from you.",
      },
    });
  });

  describe("a borrowed call no cohort share is behind (#2282)", () => {
    const estimate = {
      kind: "estimate",
      pieceId: "singlet",
      range: { lowC: 20 },
    } as const;
    const own = {
      kind: "personal-piece",
      pieceId: "cap",
      bandFloorC: 10,
      dialed: 1,
      of: 1,
    } as const;
    const fromCloset = result({
      confidence: "borrowed",
      bandFloorC: 25,
      personalRunsInBand: 0,
      kit: [
        piece("singlet", "tops", [estimate]),
        piece("cap", "hands_head", [own]),
      ],
    });

    it("credits the closet's estimated ranges, no other runner, and counts no runs (#2283)", () => {
      const body = {
        shown:
          "No verdicts from you yet for an hour like this. This comes from your closet's estimated ranges, not your runs.",
        said: "No verdicts from you yet for an hour like this. This comes from your closet's estimated ranges, not your runs.",
      };
      expect(callHeader(fromCloset)).toMatchObject({ body });
    });

    it("says the same of a kit with no evidence at all, and with no forecast", () => {
      const bare = { ...fromCloset, bandFloorC: undefined, kit: [] };
      expect(callHeader(bare)).toMatchObject({
        body: {
          shown:
            "This comes from your closet's estimated ranges, not your runs.",
          said: "This comes from your closet's estimated ranges, not your runs.",
        },
      });
    });

    it("credits runners once any one pick has a share behind it", () => {
      const mixed = {
        ...fromCloset,
        kit: [
          ...fromCloset.kit,
          piece("shorts", "bottoms", [{ ...zoneShare, rung: "everyone" }]),
        ],
      };
      expect(callHeader(mixed)).toMatchObject({
        body: {
          shown:
            "No verdicts from you yet for an hour like this. This comes from other runners, not from you.",
        },
      });
    });
  });
});
