import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  RUN_CLIMB_METERS_MAX,
  RUN_METERS_MAX,
  RUN_SECONDS_MAX,
  verdictScale,
} from "../../src/lib/contracts";
import { runSchemas, verdictWords } from "../../src/lib/contracts/api-v1/runs";
import {
  kitIdsOf,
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

  it("answers what another runner sees under shared_and_public: no title, effort or piece's flag, and no moving time or climb", () => {
    const kit = [
      { entryId: ENTRY_ID, id: PIECE_ID, name: "Tights", flag: "too_much" },
    ] as const;
    const run = runOf(ROW, facts({ kit }), "shared_and_public");
    expect(run).toStrictEqual({
      id: RUN_ID,
      startedAt: "2026-03-03T11:42:00Z",
      timeZone: NULL,
      distance: { mi: 6.21, km: 10 },
      durationS: 3120,
      movingS: NULL,
      elevation: NULL,
      indoor: false,
      band: NULL,
      verdict: "dialed",
      kit: [{ id: PIECE_ID, name: "Tights" }],
      visibility: "shared",
      source: "file",
      device: NULL,
    });
    expect(runSchemas().shared_and_public.parse(run)).toStrictEqual(run);
  });

  it("answers the weather's band under shared_and_public, on that place's clock, though the runner set one", () => {
    const readings = facts({
      observations: new Map([[RUN_ID, OBSERVED]]),
      bands: new Map([[RUN_ID, { ...OBSERVED, tempC: 22.5 }]]),
      homeZone: "Asia/Kolkata",
    });
    const run = runOf(ROW, readings, "shared_and_public");
    expect(run).toMatchObject({
      startedAt: "2026-03-03T06:42:00-05:00",
      timeZone: "America/New_York",
      band: { id: "0-5c", source: "observed" },
    });
    expect(runSchemas().shared_and_public.parse(run)).toStrictEqual(run);
    // Its own runner reads the band they set, on their own clock.
    expect(runOf(ROW, readings, "everything")).toMatchObject({
      startedAt: "2026-03-03T17:12:00+05:30",
      timeZone: "Asia/Kolkata",
      band: { id: "20-25c", source: "manual" },
    });
  });

  it("answers no band under shared_and_public for a run whose only band is one its runner set", () => {
    const readings = facts({
      bands: new Map([[RUN_ID, { ...OBSERVED, tempC: 22.5 }]]),
    });
    expect(runOf(ROW, readings, "shared_and_public").band).toBe(NULL);
    expect(runOf(ROW, readings, "everything").band).toStrictEqual({
      id: "20-25c",
      source: "manual",
    });
  });

  it("answers no band for a reading outside the list, from either source", () => {
    const far = { ...OBSERVED, tempC: 200, feelsLikeC: 200 };
    const observed = facts({ observations: new Map([[RUN_ID, far]]) });
    expect(runOf(ROW, observed, "everything").band).toBe(NULL);
    expect(runOf(ROW, observed, "shared_and_public").band).toBe(NULL);
    const set = facts({ bands: new Map([[RUN_ID, far]]) });
    expect(runOf(ROW, set, "everything").band).toBe(NULL);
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

  it("names the kits a page's runs have, and none for a run with no kit", () => {
    expect(
      kitIdsOf([
        { entryId: ENTRY_ID },
        { entryId: NULL },
        { entryId: PIECE_ID },
      ]),
    ).toStrictEqual([ENTRY_ID, PIECE_ID]);
    expect(kitIdsOf([{ entryId: NULL }])).toStrictEqual([]);
  });

  it("answers a run at every bound it could be written under", () => {
    const run = runOf(
      {
        ...ROW,
        durationS: RUN_SECONDS_MAX,
        movingS: RUN_SECONDS_MAX,
        distanceM: RUN_METERS_MAX,
        elevationGainM: RUN_CLIMB_METERS_MAX,
      },
      NOTHING,
      "everything",
    );
    expect(run).toMatchObject({
      distance: { mi: 62_137.27, km: 100_000 },
      durationS: 31_622_400,
      movingS: 31_622_400,
      elevation: { m: 1_000_000, ft: 3_280_840 },
    });
    expect(runSchemas().everything.parse(run)).toStrictEqual(run);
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
    expect(runOf(ROW, facts({ kit }), "shared_and_public").kit).toStrictEqual([
      { id: PIECE_ID, name: "Tights" },
      { id: RUN_ID, name: "Half-zip" },
    ]);
  });

  it("answers a run's effort, or that it has none, under everything", () => {
    expect(runOf(ROW, NOTHING, "everything")).toMatchObject({
      effort: "easy",
    });
    expect(
      runOf({ ...ROW, effort: NULL }, NOTHING, "everything"),
    ).toMatchObject({ effort: NULL });
  });
});
