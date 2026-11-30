import { describe, expect, it } from "vitest";

import {
  evidenceFor,
  resultEvidence,
  type PieceFacts,
} from "../../../src/modules/call/scorer/facts";
import { aCell } from "./builders";

const NOTHING: PieceFacts = {
  pieceId: "zip",
  weatherBandFloorC: undefined,
  counts: [],
  cell: undefined,
  estimate: undefined,
};

describe("the counted facts behind a piece", () => {
  it("are none when nothing was counted", () => {
    expect(evidenceFor(NOTHING)).toStrictEqual([]);
  });

  it("carry the piece's record once for each band it was worn in", () => {
    const none = { too_much: 0, not_enough: 0 };

    expect(
      evidenceFor({
        ...NOTHING,
        counts: [
          { bandFloorC: 0, worn: 3, dialed: 1, flags: none },
          { bandFloorC: 5, worn: 9, dialed: 8, flags: none },
        ],
      }),
    ).toStrictEqual([
      {
        kind: "personal-piece",
        pieceId: "zip",
        bandFloorC: 0,
        weatherBandFloorC: undefined,
        dialed: 1,
        of: 3,
      },
      {
        kind: "personal-piece",
        pieceId: "zip",
        bandFloorC: 5,
        weatherBandFloorC: undefined,
        dialed: 8,
        of: 9,
      },
    ]);
  });

  it("carry a flag only when it was given, too much before not enough", () => {
    expect(
      evidenceFor({
        ...NOTHING,
        counts: [
          {
            bandFloorC: 0,
            worn: 3,
            dialed: 1,
            flags: { too_much: 0, not_enough: 2 },
          },
          {
            bandFloorC: 5,
            worn: 9,
            dialed: 8,
            flags: { too_much: 1, not_enough: 3 },
          },
        ],
      }).filter((fact) => fact.kind === "personal-flag"),
    ).toStrictEqual([
      {
        kind: "personal-flag",
        pieceId: "zip",
        bandFloorC: 0,
        weatherBandFloorC: undefined,
        flag: "not_enough",
        times: 2,
      },
      {
        kind: "personal-flag",
        pieceId: "zip",
        bandFloorC: 5,
        weatherBandFloorC: undefined,
        flag: "too_much",
        times: 1,
      },
      {
        kind: "personal-flag",
        pieceId: "zip",
        bandFloorC: 5,
        weatherBandFloorC: undefined,
        flag: "not_enough",
        times: 3,
      },
    ]);
  });

  it("carry the cohort's share and name the rung and zone it came from", () => {
    const cell = aCell({
      rung: "zone",
      climateZone: "denver",
      bandFloorC: 25,
      group: "hands_head",
      bandRunners: 43,
      groupRunners: 39,
    });

    expect(evidenceFor({ ...NOTHING, cell })).toStrictEqual([
      {
        kind: "cohort-share",
        group: "hands_head",
        rung: "zone",
        climateZone: "denver",
        bandFloorC: 25,
        weatherBandFloorC: undefined,
        groupRunners: 39,
        bandRunners: 43,
      },
    ]);
  });

  it("carry the estimate the prior read", () => {
    expect(
      evidenceFor({
        ...NOTHING,
        estimate: { range: { lowC: 4, highC: 12 }, feelC: 7 },
      }),
    ).toStrictEqual([
      { kind: "estimate", pieceId: "zip", range: { lowC: 4, highC: 12 } },
    ]);
  });

  it("come in a fixed order: record, flags, cohort, estimate", () => {
    const facts = evidenceFor({
      pieceId: "zip",
      weatherBandFloorC: 5,
      counts: [
        {
          bandFloorC: 5,
          worn: 3,
          dialed: 2,
          flags: { too_much: 1, not_enough: 0 },
        },
      ],
      cell: aCell(),
      estimate: { range: { lowC: 4 }, feelC: 7 },
    });

    expect(facts.map((fact) => fact.kind)).toStrictEqual([
      "personal-piece",
      "personal-flag",
      "cohort-share",
      "estimate",
    ]);
  });
});

describe("the weather's band on a piece's facts (owner, 2026-11-27, #1103)", () => {
  it("is named beside the band at effort on every fact that names a band", () => {
    const facts = evidenceFor({
      pieceId: "zip",
      weatherBandFloorC: 0,
      counts: [
        {
          bandFloorC: 5,
          worn: 3,
          dialed: 2,
          flags: { too_much: 1, not_enough: 0 },
        },
      ],
      cell: aCell({ bandFloorC: 5 }),
      estimate: { range: { lowC: 4 }, feelC: 7 },
    });

    expect(facts).toStrictEqual([
      {
        kind: "personal-piece",
        pieceId: "zip",
        bandFloorC: 5,
        weatherBandFloorC: 0,
        dialed: 2,
        of: 3,
      },
      {
        kind: "personal-flag",
        pieceId: "zip",
        bandFloorC: 5,
        weatherBandFloorC: 0,
        flag: "too_much",
        times: 1,
      },
      {
        kind: "cohort-share",
        group: "tops",
        rung: "everyone",
        climateZone: undefined,
        bandFloorC: 5,
        weatherBandFloorC: 0,
        groupRunners: 10,
        bandRunners: 10,
      },
      { kind: "estimate", pieceId: "zip", range: { lowC: 4 } },
    ]);
  });
});

describe("the counted facts about the Call as a whole (owner, 2026-11-27)", () => {
  it("are the band's verdicts whenever the Call has a band, zeros included", () => {
    expect(
      resultEvidence(
        { scope: { bandFloorC: 5, precip: "damp" }, weatherBandFloorC: 5 },
        { cold: 0, dialed: 0, warm: 0 },
      ),
    ).toStrictEqual([
      {
        kind: "personal-band",
        bandFloorC: 5,
        weatherBandFloorC: 5,
        cold: 0,
        dialed: 0,
        warm: 0,
      },
    ]);
  });

  it("name the band both ways: at effort, and the weather's", () => {
    expect(
      resultEvidence(
        { scope: { bandFloorC: -5, precip: "dry" }, weatherBandFloorC: -10 },
        { cold: 2, dialed: 7, warm: 1 },
      ),
    ).toStrictEqual([
      {
        kind: "personal-band",
        bandFloorC: -5,
        weatherBandFloorC: -10,
        cold: 2,
        dialed: 7,
        warm: 1,
      },
    ]);
  });

  it("are none when the Call has no band, whatever was counted", () => {
    expect(
      resultEvidence(undefined, { cold: 2, dialed: 7, warm: 1 }),
    ).toStrictEqual([]);
  });
});
