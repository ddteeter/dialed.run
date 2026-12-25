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
    expect(callHeader(below(0), "f")).toEqual({
      kind: "count",
      title: "Until your first Call",
      remaining: 15,
      noun: "more verdicts",
    });
    expect(callHeader(below(8), "f")).toMatchObject({
      remaining: 7,
      noun: "more verdicts",
    });
    expect(callHeader(below(13), "f")).toMatchObject({
      remaining: 2,
      noun: "more verdicts",
    });
    expect(callHeader(below(14), "f")).toMatchObject({
      remaining: 1,
      noun: "more verdict",
    });
    expect(callHeader(below(15), "f")).toMatchObject({
      remaining: 0,
      noun: "more verdicts",
    });
    expect(callHeader(below(16), "f")).toMatchObject({ remaining: 0 });
  });

  it("is sure when confident", () => {
    expect(callHeader(result({ personalRunsInBand: 11 }), "f")).toEqual({
      kind: "call",
      title: {
        shown: "CONFIDENT · [11 RUNS] LIKE THIS",
        said: "Confident, 11 runs like this",
      },
      verb: "Wear this",
    });
    expect(callHeader(result({ personalRunsInBand: 1 }), "f")).toMatchObject({
      title: { shown: "CONFIDENT · [1 RUN] LIKE THIS" },
    });
  });

  it("hedges when probable", () => {
    expect(
      callHeader(
        result({ confidence: "probable", personalRunsInBand: 3 }),
        "c",
      ),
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
    expect(callHeader(result({ confidence: "best-guess" }), "f")).toEqual({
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

  it("names a borrowed call's band and source", () => {
    const borrowed = result({
      confidence: "borrowed",
      bandFloorC: 25,
      personalRunsInBand: 0,
      kit: [piece("singlet", "tops", [zoneShare])],
    });
    expect(callHeader(borrowed, "f")).toEqual({
      kind: "call",
      title: { shown: "Borrowed call", said: "Borrowed call" },
      body: {
        shown:
          "You've logged 0 runs at feels 77–86°. This comes from runners in your climate, not from you.",
        said: "You've logged 0 runs at feels like 77 to 86 degrees. This comes from runners in your climate, not from you.",
      },
      verb: "Probably wear",
    });
    expect(callHeader(borrowed, "c")).toMatchObject({
      body: {
        shown:
          "You've logged 0 runs at feels 25–30°. This comes from runners in your climate, not from you.",
      },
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
    expect(callHeader(borrowed, "c")).toMatchObject({
      body: {
        shown:
          "You've logged 0 runs at feels 25–30°. This comes from runners in your climate, not from you.",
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
    expect(callHeader(borrowed, "c")).toMatchObject({
      body: {
        shown:
          "You've logged 0 runs at feels 25–30°. This comes from other runners, not from you.",
      },
    });
    expect(
      callHeader(
        { ...borrowed, kit: [piece("singlet", "tops", [zoneShare])] },
        "c",
      ),
    ).toMatchObject({
      body: {
        shown:
          "You've logged 0 runs at feels 25–30°. This comes from runners in your climate, not from you.",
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
    expect(callHeader(borrowed, "f")).toMatchObject({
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
      expect(callHeader(fromCloset, "c")).toMatchObject({ body });
      expect(callHeader(fromCloset, "f")).toMatchObject({ body });
    });

    it("says the same of a kit with no evidence at all, and with no forecast", () => {
      const bare = { ...fromCloset, bandFloorC: undefined, kit: [] };
      expect(callHeader(bare, "c")).toMatchObject({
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
      expect(callHeader(mixed, "c")).toMatchObject({
        body: {
          shown:
            "You've logged 0 runs at feels 25–30°. This comes from other runners, not from you.",
        },
      });
    });
  });
});
