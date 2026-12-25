import { describe, expect, it } from "vitest";

import {
  NOTHING_MOVED,
  notedBandFloor,
  notedPlan,
} from "../../src/modules/feed/noted";

/**
 * What A3's receipt is about: the one record a verdict moved, or which
 * input was missing so that none did (round 21, ask 3).
 */

const HOUDINI = { itemId: "01HOUDINI", name: "Houdini" };
const TIGHTS = { itemId: "01TIGHTS", name: "Tights" };

describe("notedBandFloor (#2293)", () => {
  // Started at 7, in the 5 band; as cold as 2 and as warm as 12.
  const conditions = {
    tempC: 8,
    feelsLikeC: 7,
    precipMm: 0,
    condition: "clear",
    windKph: 5,
    source: "visualcrossing" as const,
    timeZone: "America/Chicago",
    span: { minTempC: 3, maxTempC: 13, minFeelsLikeC: 2, maxFeelsLikeC: 12 },
  };

  it("is the band of the coldest hour for a cold verdict", () => {
    expect(notedBandFloor(5, { conditions, verdict: -1 })).toBe(0);
  });

  it("is the band of the warmest hour for a warm verdict", () => {
    expect(notedBandFloor(5, { conditions, verdict: 2 })).toBe(10);
  });

  it("is the band the run started in for a dialed one", () => {
    expect(notedBandFloor(0, { conditions, verdict: 0 })).toBe(5);
    expect(notedBandFloor(0, { conditions, verdict: undefined })).toBe(5);
  });

  it("is the band it was given with no conditions to judge by", () => {
    expect(notedBandFloor(5, { conditions: undefined, verdict: -1 })).toBe(5);
    expect(
      notedBandFloor(undefined, { conditions: undefined, verdict: -1 }),
    ).toBeUndefined();
  });
});

describe("notedPlan", () => {
  it("counts the kit's first piece in the run's band", () => {
    expect(notedPlan(5, [HOUDINI, TIGHTS])).toStrictEqual({
      kind: "record",
      itemId: "01HOUDINI",
      name: "Houdini",
      bandFloorC: 5,
    });
  });

  it("counts a band that starts at zero", () => {
    expect(notedPlan(0, [HOUDINI])).toMatchObject({ bandFloorC: 0 });
  });

  it("names the missing kit when there is a band but nothing was worn", () => {
    expect(notedPlan(5, [])).toStrictEqual({
      kind: "nothing-moved",
      sentence: "Logged. No kit on this run, so no garment record moved.",
    });
  });

  it("names the missing weather first — the wider gap — kit or not", () => {
    const noBand = {
      kind: "nothing-moved",
      sentence:
        "Logged. No weather came with this run, so no temperature record moved.",
    };
    expect(notedPlan(undefined, [HOUDINI])).toStrictEqual(noBand);
    expect(notedPlan(undefined, [])).toStrictEqual(noBand);
    expect(NOTHING_MOVED.noBand).toBe(noBand.sentence);
  });
});
