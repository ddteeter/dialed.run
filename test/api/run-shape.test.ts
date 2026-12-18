import { describe, expect, it } from "vitest";
import { z } from "zod";

import { verdictScale } from "../../src/lib/contracts";
import { runSchemas, verdictWords } from "../../src/lib/contracts/api-v1/runs";
import {
  runOf,
  type PageFacts,
  type RunRow,
} from "../../src/modules/api/run-shape";

/**
 * A run as the read API shapes it (design 346 §Endpoints), from the rows
 * a page read: no database here.
 */
const NULL = z.null().parse(JSON.parse("null"));

const RUN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";
const ENTRY_ID = "01J0ABCDEFGHJKMNPQRSTVWXY0";
const PIECE_ID = "01J0ABCDEFGHJKMNPQRSTVWXY1";

// 2026-03-03T11:42:00Z.
const START = 1_772_538_120;

const ROW: RunRow = {
  id: RUN_ID,
  startedAt: START,
  durationS: 3120,
  distanceM: 10_000,
  indoor: false,
  effort: "easy",
  title: "Morning loop",
  movingS: 3045,
  elevationGainM: 48,
  source: "file",
  deviceName: NULL,
  entryId: ENTRY_ID,
  verdict: 0,
  visibility: "shared",
};

const NOTHING: PageFacts = {
  kit: [],
  observations: new Map(),
  bands: new Map(),
  homeZone: undefined,
};

const OBSERVED = {
  tempC: 5,
  feelsLikeC: 3,
  humidity: 50,
  windKph: 10,
  precipMm: 0,
  condition: "clear",
  timeZone: "America/New_York",
};

function facts(change: Partial<PageFacts>): PageFacts {
  return { ...NOTHING, ...change };
}

describe("a run, shaped", () => {
  it("answers every member under everything, its title among them", () => {
    const run = runOf(
      ROW,
      facts({
        kit: [
          { entryId: ENTRY_ID, id: PIECE_ID, name: "Half-zip", flag: NULL },
        ],
        observations: new Map([[RUN_ID, OBSERVED]]),
      }),
      "everything",
    );
    expect(run).toStrictEqual({
      id: RUN_ID,
      startedAt: "2026-03-03T06:42:00-05:00",
      timeZone: "America/New_York",
      title: "Morning loop",
      distance: { mi: 6.21, km: 10 },
      durationS: 3120,
      movingS: 3045,
      elevation: { m: 48, ft: 157 },
      indoor: false,
      effort: "easy",
      band: { id: "0-5c", source: "observed" },
      verdict: "dialed",
      kit: [{ id: PIECE_ID, name: "Half-zip", flag: NULL }],
      visibility: "shared",
      source: "file",
      device: NULL,
    });
    expect(runSchemas().everything.parse(run)).toStrictEqual(run);
  });

  it("answers no title under shared_and_public", () => {
    const run = runOf(ROW, NOTHING, "shared_and_public");
    expect(Object.keys(run)).not.toContain("title");
    expect(runSchemas().shared_and_public.parse(run)).toStrictEqual(run);
  });

  it("answers a run with nothing beside it: no zone, band, kit or link, in UTC", () => {
    const run = runOf(
      {
        ...ROW,
        movingS: NULL,
        elevationGainM: NULL,
        effort: NULL,
        entryId: NULL,
        verdict: NULL,
        visibility: "private",
      },
      NOTHING,
      "shared_and_public",
    );
    expect(run).toMatchObject({
      startedAt: "2026-03-03T11:42:00Z",
      timeZone: NULL,
      movingS: NULL,
      elevation: NULL,
      effort: NULL,
      band: NULL,
      verdict: NULL,
      kit: [],
      visibility: "private",
    });
    expect(Object.keys(run)).not.toContain("entryUrl");
  });

  it("rounds a distance to two places in each unit", () => {
    const run = runOf({ ...ROW, distanceM: 21_097.5 }, NOTHING, "everything");
    expect(run.distance).toStrictEqual({ mi: 13.11, km: 21.1 });
  });

  it("rounds an elevation to whole metres and whole feet", () => {
    const run = runOf({ ...ROW, elevationGainM: 100.6 }, NOTHING, "everything");
    expect(run.elevation).toStrictEqual({ m: 101, ft: 330 });
    const flat = runOf({ ...ROW, elevationGainM: 0 }, NOTHING, "everything");
    expect(flat.elevation).toStrictEqual({ m: 0, ft: 0 });
  });

  it.each(verdictScale.map(({ value }) => value))(
    "words a verdict of %s as the contract does",
    (value) => {
      const run = runOf({ ...ROW, verdict: value }, NOTHING, "everything");
      expect(run.verdict).toBe(verdictWords()[value]);
    },
  );

  it("answers no verdict for a value the scale has not", () => {
    expect(runOf({ ...ROW, verdict: 3 }, NOTHING, "everything").verdict).toBe(
      NULL,
    );
  });

  it("links a public run to its kit's page, and no other", () => {
    const open = runOf({ ...ROW, visibility: "public" }, NOTHING, "everything");
    expect(open.entryUrl).toBe(`https://app.dialed.run/kit/${ENTRY_ID}`);
    for (const visibility of ["shared", "private"] as const) {
      const run = runOf({ ...ROW, visibility }, NOTHING, "everything");
      expect(Object.keys(run)).not.toContain("entryUrl");
    }
  });

  it("answers the device a run names, and its source", () => {
    const run = runOf(
      { ...ROW, source: "garmin", deviceName: "Garmin" },
      NOTHING,
      "everything",
    );
    expect(run).toMatchObject({ source: "garmin", device: "Garmin" });
  });

  it("gives a run its own kit's pieces, in the order they were read", () => {
    const other = "01J0ABCDEFGHJKMNPQRSTVWXY2";
    const kit = [
      { entryId: ENTRY_ID, id: PIECE_ID, name: "Tights", flag: "too_much" },
      { entryId: other, id: other, name: "Someone else's", flag: NULL },
      { entryId: ENTRY_ID, id: RUN_ID, name: "Half-zip", flag: NULL },
    ] as const;
    const run = runOf(ROW, facts({ kit }), "everything");
    expect(run.kit).toStrictEqual([
      { id: PIECE_ID, name: "Tights", flag: "too_much" },
      { id: RUN_ID, name: "Half-zip", flag: NULL },
    ]);
    const bare = runOf({ ...ROW, entryId: NULL }, facts({ kit }), "everything");
    expect(bare.kit).toStrictEqual([]);
  });
});

describe("a run's band and zone", () => {
  it("is the band the weather at the run falls in, by its feels-like, on that place's clock", () => {
    const run = runOf(
      ROW,
      facts({
        observations: new Map([[RUN_ID, { ...OBSERVED, feelsLikeC: -17 }]]),
        homeZone: "Europe/London",
      }),
      "everything",
    );
    expect(run.band).toStrictEqual({ id: "-20--15c", source: "observed" });
    expect(run.timeZone).toBe("America/New_York");
  });

  it("is the band the runner set, which wins over the weather and carries no zone", () => {
    const set = { ...OBSERVED, tempC: 12.5, feelsLikeC: 12.5 };
    const run = runOf(
      ROW,
      facts({
        observations: new Map([[RUN_ID, OBSERVED]]),
        bands: new Map([[RUN_ID, set]]),
        homeZone: "Europe/London",
      }),
      "everything",
    );
    expect(run.band).toStrictEqual({ id: "10-15c", source: "manual" });
    expect(run.timeZone).toBe("Europe/London");
    expect(run.startedAt).toBe("2026-03-03T11:42:00+00:00");
  });

  it("reads a set band from its stored middle, not its feels-like", () => {
    const set = { ...OBSERVED, tempC: 12.5, feelsLikeC: 30 };
    const run = runOf(
      ROW,
      facts({ bands: new Map([[RUN_ID, set]]) }),
      "everything",
    );
    expect(run.band).toStrictEqual({ id: "10-15c", source: "manual" });
  });

  it("is on the runner's own clock when the weather names no zone", () => {
    const unzoned = { ...OBSERVED, timeZone: undefined };
    const run = runOf(
      ROW,
      facts({
        observations: new Map([[RUN_ID, unzoned]]),
        homeZone: "Asia/Kolkata",
      }),
      "everything",
    );
    expect(run.timeZone).toBe("Asia/Kolkata");
    expect(run.band).toStrictEqual({ id: "0-5c", source: "observed" });
  });

  it("has no band for another run's reading, or one outside the list", () => {
    const other = "01J0ABCDEFGHJKMNPQRSTVWXY2";
    const elsewhere = runOf(
      ROW,
      facts({
        observations: new Map([[other, OBSERVED]]),
        bands: new Map([[other, OBSERVED]]),
      }),
      "everything",
    );
    expect(elsewhere.band).toBe(NULL);
    expect(elsewhere.timeZone).toBe(NULL);
    const beyond = runOf(
      ROW,
      facts({
        observations: new Map([[RUN_ID, { ...OBSERVED, feelsLikeC: -70 }]]),
      }),
      "everything",
    );
    expect(beyond.band).toBe(NULL);
    const heldBeyond = runOf(
      ROW,
      facts({ bands: new Map([[RUN_ID, { ...OBSERVED, tempC: 72.5 }]]) }),
      "everything",
    );
    expect(heldBeyond.band).toBe(NULL);
  });
});
