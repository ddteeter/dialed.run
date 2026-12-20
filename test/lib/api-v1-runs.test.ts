import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  RUN_CLIMB_METERS_MAX,
  RUN_METERS_MAX,
  RUN_SECONDS_MAX,
  RUN_TITLE_MAX,
  runDraftSchema,
  verdictScale,
} from "../../src/lib/contracts";
import { apiSchemaNames, PAGE_MAX } from "../../src/lib/contracts/api-v1/reads";
import {
  apiStart,
  KIT_MAX,
  offsetOf,
  pieceRunsQueryShape,
  RUN_CURSOR_LENGTH,
  runCursorOf,
  runSchemas,
  runsPageSchemas,
  runsQueryShape,
  verdictWords,
} from "../../src/lib/contracts/api-v1/runs";
import { MAX_KIT_ITEMS } from "../../src/modules/feed/inputs";

/**
 * A run as the read API answers it (design 346 §Endpoints), pinned per
 * scope, and the two run queries.
 */
const AN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

const NULL = z.null().parse(JSON.parse("null"));

const RUN = {
  id: AN_ID,
  startedAt: "2026-03-03T06:42:00-05:00",
  timeZone: "America/New_York",
  distance: { mi: 6.21, km: 10 },
  durationS: 3120,
  movingS: NULL,
  elevation: NULL,
  indoor: false,
  band: { id: "0-5c", source: "observed" },
  verdict: "dialed",
  kit: [{ id: AN_ID, name: "Harrier half-zip" }],
  visibility: "public",
  entryUrl: `https://app.dialed.run/kit/${AN_ID}`,
  source: "garmin",
  device: "Garmin",
} as const;

/**
 * The same run as its runner reads it: titled, with its moving time and
 * climb, its effort and its flags.
 */
const OWN = {
  ...RUN,
  title: "Morning loop",
  movingS: 3045,
  elevation: { m: 48, ft: 157 },
  effort: "easy",
  kit: [{ ...RUN.kit[0], flag: "too_much" }],
} as const;

/**
A run with nothing it may lack: no zone, no kit, no band, no verdict.
*/
const BARE = {
  id: AN_ID,
  startedAt: "2026-03-03T11:42:00Z",
  timeZone: NULL,
  distance: { mi: 0, km: 0 },
  durationS: 0,
  movingS: NULL,
  elevation: NULL,
  indoor: true,
  band: NULL,
  verdict: NULL,
  kit: [],
  visibility: "private",
  source: "manual",
  device: NULL,
} as const;

const MEMBERS = [
  "id",
  "startedAt",
  "timeZone",
  "distance",
  "durationS",
  "movingS",
  "elevation",
  "indoor",
  "band",
  "verdict",
  "kit",
  "visibility",
  "entryUrl",
  "source",
  "device",
];

const pieceRuns = () => z.strictObject(pieceRunsQueryShape());
const window = () => z.strictObject(runsQueryShape());

function issuesOf(schema: z.ZodType, raw: unknown) {
  const parsed = schema.safeParse(raw);
  return parsed.success
    ? []
    : parsed.error.issues.map(({ path, code }) => ({ path, code }));
}

describe("a run", () => {
  it("under everything has these members, its title after its zone and its effort after indoor", () => {
    const schema = runSchemas().everything;
    expect(Object.keys(schema.shape)).toStrictEqual([
      ...MEMBERS.slice(0, 3),
      "title",
      ...MEMBERS.slice(3, 8),
      "effort",
      ...MEMBERS.slice(8),
    ]);
    expect(schema.parse(OWN)).toStrictEqual(OWN);
    expect(schema.safeParse({ ...OWN, tempC: 4 }).success).toBe(false);
  });

  it.each([
    ["title", { ...RUN, effort: OWN.effort, kit: OWN.kit }],
    ["effort", { ...RUN, title: OWN.title, kit: OWN.kit }],
    ["piece's flag", { ...RUN, title: OWN.title, effort: OWN.effort }],
  ])("under everything refuses a run with no %s", (_, run) => {
    expect(runSchemas().everything.safeParse(run).success).toBe(false);
  });

  it("takes a run with no effort and a piece with no flag as nulls", () => {
    const run = { ...OWN, effort: NULL, kit: [{ ...RUN.kit[0], flag: NULL }] };
    expect(runSchemas().everything.parse(run)).toStrictEqual(run);
  });

  it("under everything takes the band its runner set", () => {
    const run = { ...OWN, band: { id: "0-5c", source: "manual" } };
    expect(runSchemas().everything.parse(run)).toStrictEqual(run);
  });

  it("under shared_and_public has what another runner sees: no title, no effort, no flag", () => {
    const schema = runSchemas().shared_and_public;
    expect(Object.keys(schema.shape)).toStrictEqual(MEMBERS);
    expect(Object.keys(schema.shape.kit.element.shape)).toStrictEqual([
      "id",
      "name",
    ]);
    expect(schema.parse(RUN)).toStrictEqual(RUN);
  });

  it.each([
    ["a title", { title: OWN.title }],
    ["an effort", { effort: OWN.effort }],
    ["an effort of none", { effort: NULL }],
    ["a piece's flag", { kit: OWN.kit }],
    ["a piece's flag of none", { kit: [{ ...RUN.kit[0], flag: NULL }] }],
    ["a moving time", { movingS: OWN.movingS }],
    ["a moving time of nothing", { movingS: 0 }],
    ["a climb", { elevation: OWN.elevation }],
    ["a climb of nothing", { elevation: { m: 0, ft: 0 } }],
    ["a band its runner set", { band: { id: "0-5c", source: "manual" } }],
  ])("under shared_and_public refuses %s", (_, change) => {
    expect(
      runSchemas().shared_and_public.safeParse({ ...RUN, ...change }).success,
    ).toBe(false);
  });

  it("may lack a zone, a kit, a band, a verdict and a link", () => {
    expect(runSchemas().shared_and_public.parse(BARE)).toStrictEqual(BARE);
  });

  it.each([
    ["an id that is no ULID", { id: "run-1" }],
    ["a start that is no instant", { startedAt: "this morning" }],
    ["a start with no offset", { startedAt: "2026-03-03T06:42:00" }],
    ["a start past its length", { startedAt: "2026-03-03T06:42:00.0-05:00" }],
    ["a zone past its length", { timeZone: "z".repeat(65) }],
    ["a distance below zero", { distance: { mi: -1, km: 0 } }],
    ["kilometres past their bound", { distance: { mi: 0, km: 100_000.01 } }],
    ["miles past their bound", { distance: { mi: 62_138.01, km: 0 } }],
    ["a distance with a third unit", { distance: { mi: 1, km: 1, m: 1 } }],
    ["a duration that is no whole second", { durationS: 1.5 }],
    ["a duration below zero", { durationS: -1 }],
    ["a duration past its bound", { durationS: 31_622_401 }],
    ["a band with a temperature", { band: { ...RUN.band, tempC: 3 } }],
    ["a band from somewhere else", { band: { id: "0-5c", source: "guess" } }],
    ["a band that is none", { band: { id: "cold", source: "observed" } }],
    ["a verdict that is a stored token", { verdict: "bit_cold" }],
    ["a kit piece with a note", { kit: [{ ...RUN.kit[0], note: "x" }] }],
    [
      "a kit piece's name past its length",
      { kit: [{ ...RUN.kit[0], name: "n".repeat(81) }] },
    ],
    [
      "a kit past its size",
      { kit: Array.from({ length: 41 }, () => RUN.kit[0]) },
    ],
    ["a visibility the API has not", { visibility: "groups" }],
    ["a link that is no URL", { entryUrl: "/kit/1" }],
    [
      "a link past its length",
      { entryUrl: `https://app.dialed.run/kit/${"k".repeat(60)}` },
    ],
    ["a source the app has not", { source: "strava" }],
    ["a device past its length", { device: "d".repeat(81) }],
  ])("refuses %s", (_, change) => {
    expect(
      runSchemas().shared_and_public.safeParse({ ...RUN, ...change }).success,
    ).toBe(false);
  });

  it.each([
    ["an effort the app has not", { effort: "tempo" }],
    ["a flag the app has not", { kit: [{ ...RUN.kit[0], flag: "ok" }] }],
    ["a flagged piece with a note", { kit: [{ ...OWN.kit[0], note: "x" }] }],
    ["a title past its length", { title: "t".repeat(RUN_TITLE_MAX + 1) }],
    ["a moving time that is no whole second", { movingS: 1.5 }],
    ["a moving time below zero", { movingS: -1 }],
    ["a moving time past its bound", { movingS: 31_622_401 }],
    ["an elevation that is no whole unit", { elevation: { m: 1.5, ft: 5 } }],
    [
      "an elevation in feet that is no whole unit",
      { elevation: { m: 1, ft: 3.3 } },
    ],
    ["an elevation with a third unit", { elevation: { m: 1, ft: 3, yd: 1 } }],
    ["an elevation below zero", { elevation: { m: -1, ft: 0 } }],
    ["an elevation in feet below zero", { elevation: { m: 0, ft: -1 } }],
    [
      "metres of climb past their bound",
      { elevation: { m: 1_000_001, ft: 0 } },
    ],
    ["feet of climb past their bound", { elevation: { m: 0, ft: 3_280_841 } }],
    ["a band from somewhere else", { band: { id: "0-5c", source: "guess" } }],
    ["a band that is none", { band: { id: "cold", source: "manual" } }],
  ])("under everything refuses %s", (_, change) => {
    expect(
      runSchemas().everything.safeParse({ ...OWN, ...change }).success,
    ).toBe(false);
  });

  it("takes each limit exactly", () => {
    expect(
      runSchemas().everything.safeParse({
        ...OWN,
        title: "t".repeat(RUN_TITLE_MAX),
        timeZone: "z".repeat(64),
        distance: { mi: 62_138, km: 100_000 },
        durationS: 31_622_400,
        movingS: 31_622_400,
        elevation: { m: 1_000_000, ft: 3_280_840 },
        kit: Array.from({ length: KIT_MAX }, () => ({
          ...RUN.kit[0],
          name: "n".repeat(80),
          flag: NULL,
        })),
        device: "d".repeat(80),
      }).success,
    ).toBe(true);
  });

  it("holds each measure to the bound a run is written under", () => {
    // The limits above are these, in each member's unit.
    expect([
      RUN_SECONDS_MAX,
      RUN_METERS_MAX,
      RUN_CLIMB_METERS_MAX,
    ]).toStrictEqual([31_622_400, 100_000_000, 1_000_000]);
  });

  it("holds a title and a kit to what the app holds them to", () => {
    expect(runDraftSchema().shape.title.maxLength).toBe(RUN_TITLE_MAX);
    expect(KIT_MAX).toBe(MAX_KIT_ITEMS);
  });
});

describe("a verdict's wire word", () => {
  it("is design 130's, one for every value of the scale", () => {
    expect(verdictWords()).toStrictEqual({
      [-2]: "way_cold",
      [-1]: "a_bit_cold",
      0: "dialed",
      1: "a_bit_warm",
      2: "way_warm",
    });
    for (const { value } of verdictScale) {
      const verdict = verdictWords()[value];
      expect(
        runSchemas().shared_and_public.parse({ ...RUN, verdict }).verdict,
      ).toBe(verdict);
    }
  });
});

describe("a page of runs", () => {
  it("names its scope, and its next cursor or none", () => {
    const page = {
      data: [OWN],
      next: runCursorOf(1_772_538_120, AN_ID),
      scope: "everything",
    };
    expect(runsPageSchemas().everything.parse(page)).toStrictEqual(page);
    expect(runsPageSchemas().shared_and_public.safeParse(page).success).toBe(
      false,
    );
    const last = { data: [RUN], scope: "shared_and_public" };
    expect(runsPageSchemas().shared_and_public.parse(last)).toStrictEqual(last);
    expect(runsPageSchemas().everything.safeParse(last).success).toBe(false);
  });

  it("holds a page to PAGE_MAX runs, and a next cursor to a run cursor's length", () => {
    const schema = runsPageSchemas().shared_and_public;
    const data = Array.from({ length: PAGE_MAX + 1 }, () => RUN);
    const scope = "shared_and_public";
    expect(schema.safeParse({ data, scope }).success).toBe(false);
    expect(schema.safeParse({ data: data.slice(1), scope }).success).toBe(true);
    const next = "a".repeat(RUN_CURSOR_LENGTH);
    expect(schema.safeParse({ data: [], next, scope }).success).toBe(true);
    expect(
      schema.safeParse({ data: [], next: `${next}a`, scope }).success,
    ).toBe(false);
  });

  it("names each scope's run in the registry it is handed, once for every answer that holds it", () => {
    const names = apiSchemaNames();
    const page = runsPageSchemas(runSchemas(names));
    const everything = z.toJSONSchema(page.everything, { metadata: names });
    expect(everything.properties?.data).toMatchObject({
      items: { $ref: "#/$defs/RunRecordEverything" },
    });
    expect(Object.keys(everything.$defs ?? {})).toStrictEqual([
      "RunRecordEverything",
    ]);
    const capped = z.toJSONSchema(page.shared_and_public, { metadata: names });
    expect(Object.keys(capped.$defs ?? {})).toStrictEqual([
      "RunRecordSharedAndPublic",
    ]);
  });

  it("names nothing in zod's global registry", () => {
    const run = runSchemas().everything;
    expect(z.globalRegistry.has(run)).toBe(false);
    expect(z.toJSONSchema(runsPageSchemas().everything).$defs).toBeUndefined();
  });
});

describe("a run cursor", () => {
  it.each([
    [1_772_538_120, AN_ID],
    [5, "00000000000000000000000000"],
    [9_999_999_999, "7ZZZZZZZZZZZZZZZZZZZZZZZZZ"],
  ])(
    "writes a start of %s as 50 letters and digits, and reads it back",
    (startedAt, id) => {
      const cursor = runCursorOf(startedAt, id);
      expect(cursor).toMatch(/^[A-Za-z\d]{50}$/u);
      expect(cursor).toHaveLength(RUN_CURSOR_LENGTH);
      expect(pieceRuns().parse({ cursor })).toStrictEqual({
        cursor: { startedAt, id },
      });
      expect(window().parse({ cursor })).toStrictEqual({
        cursor: { startedAt, id },
      });
    },
  );

  // Each row builds its cursor when the test runs, not while the file is
  // collected (#1844).
  it.each([
    ["one short", () => runCursorOf(1, AN_ID).slice(1), "too_small"],
    ["one long", () => `${runCursorOf(1, AN_ID)}A`, "too_big"],
    [
      "out of its alphabet",
      () => `-${runCursorOf(1, AN_ID).slice(1)}`,
      "invalid_format",
    ],
    ["the base64 of no sort key", () => "A".repeat(50), "too_small"],
    [
      "a start and no id",
      () => btoa(`0000000001.not-an-id-not-an-id-123456`).slice(0, 50),
      "invalid_format",
    ],
    [
      "an id and no start",
      () => btoa(`start-here.${AN_ID}`).slice(0, 50),
      "invalid_format",
    ],
    [
      "a start with a sign",
      () => btoa(`-000000001.${AN_ID}`).slice(0, 50),
      "invalid_format",
    ],
    [
      "a start that ends in a letter",
      () => btoa(`000000001x.${AN_ID}`).slice(0, 50),
      "invalid_format",
    ],
  ])("refuses one that is %s, as cursor", (_, cursorFor, code) => {
    const cursor = cursorFor();
    expect(issuesOf(pieceRuns(), { cursor })).toMatchObject([{ code }]);
    expect(issuesOf(pieceRuns(), { cursor })[0]?.path[0]).toBe("cursor");
  });

  it("refuses one that ends out of its alphabet, though it decodes to a sort key", () => {
    // The last letter holds two bits of the id, and `+` holds the same two.
    const id = `${AN_ID.slice(0, -1)}W`;
    const cursor = `${runCursorOf(1, id).slice(0, -1)}+`;
    expect(atob(cursor)).toBe(`0000000001.${id}`);
    expect(issuesOf(pieceRuns(), { cursor })).toMatchObject([
      { code: "invalid_format", path: ["cursor"] },
    ]);
  });

  it("refuses a sort key with a third part", () => {
    const cursor = btoa(`0000000001.${AN_ID.slice(0, 24)}.Z`).slice(0, 50);
    expect(atob(cursor).split(".")).toHaveLength(3);
    const issues = issuesOf(pieceRuns(), { cursor });
    expect(issues.map(({ code }) => code)).toContain("too_big");
    expect(issues[0]?.path[0]).toBe("cursor");
  });

  it("refuses a cursor given twice", () => {
    const cursor = runCursorOf(1, AN_ID);
    expect(pieceRuns().safeParse({ cursor: [cursor, cursor] }).success).toBe(
      false,
    );
  });
});

describe("the dates a run query takes", () => {
  // 2026-03-03T00:00:00Z.
  const DAY = 1_772_496_000;

  it("reads asOf and to as a date through its last second, or an instant", () => {
    expect(pieceRuns().parse({ asOf: "2026-03-03" })).toStrictEqual({
      asOf: DAY + 86_399,
    });
    expect(window().parse({ to: "2026-03-03" })).toStrictEqual({
      to: DAY + 86_399,
    });
    expect(pieceRuns().parse({ asOf: "2026-03-03T06:42:00Z" })).toStrictEqual({
      asOf: DAY + 24_120,
    });
    expect(
      window().parse({ to: "2026-03-03T01:42:00.900-05:00" }),
    ).toStrictEqual({ to: DAY + 24_120 });
  });

  it("reads since and from as a date from its first second, or an instant", () => {
    expect(pieceRuns().parse({ since: "2026-03-03" })).toStrictEqual({
      since: DAY,
    });
    expect(window().parse({ from: "2026-03-03" })).toStrictEqual({
      from: DAY,
    });
    expect(window().parse({ since: "2026-03-03" })).toStrictEqual({
      since: DAY,
    });
    expect(window().parse({ since: "2026-03-03T06:42:00.100Z" })).toStrictEqual(
      { since: DAY + 24_121 },
    );
    expect(
      window().parse({
        since: "2026-03-03T06:42:00+00:00",
        from: "2026-03-03T06:42:00.100Z",
      }),
    ).toStrictEqual({ since: DAY + 24_120, from: DAY + 24_121 });
  });

  it.each([
    ["no fraction", "2026-03-03T06:42:00Z", 24_120],
    ["a fraction of zeros", "2026-03-03T06:42:00.000Z", 24_120],
    ["zeros past the millisecond", "2026-03-03T06:42:00.000000Z", 24_120],
    ["a tenth", "2026-03-03T06:42:00.5Z", 24_121],
    ["a hundredth", "2026-03-03T06:42:00.010Z", 24_121],
    ["a microsecond", "2026-03-03T06:42:00.000001Z", 24_121],
    [
      "a microsecond, with an offset",
      "2026-03-03T01:42:00.000001-05:00",
      24_121,
    ],
  ])(
    "starts a range at the first whole second not before an instant with %s",
    (_, at, second) => {
      expect(pieceRuns().parse({ since: at })).toStrictEqual({
        since: DAY + second,
      });
      expect(window().parse({ from: at })).toStrictEqual({
        from: DAY + second,
      });
    },
  );

  it.each([
    "2026-03-03T06:42:00.000001Z",
    "2026-03-03T06:42:00.999999Z",
    "2026-03-03T06:42:00.5Z",
  ])("ends a range at the second %s is in", (at) => {
    expect(pieceRuns().parse({ asOf: at })).toStrictEqual({
      asOf: DAY + 24_120,
    });
    expect(window().parse({ to: at })).toStrictEqual({ to: DAY + 24_120 });
  });

  it("rounds an instant before 1970 the same way", () => {
    expect(
      window().parse({
        from: "1969-12-31T23:59:58.000001Z",
        to: "1969-12-31T23:59:58.999999Z",
      }),
    ).toStrictEqual({ from: -1, to: -2 });
  });

  it.each([
    ["asOf", "yesterday"],
    ["asOf", "2026-02-30"],
    ["asOf", "2026-03-03T06:42:00"],
    ["since", "1772496000"],
    ["since", "2026-03-03 06:42:00Z"],
    ["since", `2026-03-03T06:42:00.${"0".repeat(20)}Z`],
    ["since", ""],
  ])("refuses %s=%j, naming it", (name, value) => {
    expect(issuesOf(pieceRuns(), { [name]: value })[0]?.path).toStrictEqual([
      name,
    ]);
  });

  it.each(["from", "to", "since"])("refuses a %s that is no date", (name) => {
    expect(issuesOf(window(), { [name]: "soon" })[0]?.path).toStrictEqual([
      name,
    ]);
    expect(
      window().safeParse({ [name]: ["2026-03-03", "2026-03-04"] }).success,
    ).toBe(false);
  });

  it("takes an instant at its longest", () => {
    const at = `2026-03-03T06:42:00.${"0".repeat(14)}+00:00`;
    expect(at).toHaveLength(40);
    expect(pieceRuns().parse({ since: at })).toStrictEqual({
      since: DAY + 24_120,
    });
  });
});

describe("the run queries", () => {
  it("take a limit as the pieces do", () => {
    expect(pieceRuns().parse({ limit: "50" })).toStrictEqual({ limit: 50 });
    expect(window().parse({ limit: String(PAGE_MAX) })).toStrictEqual({
      limit: PAGE_MAX,
    });
    expect(pieceRuns().safeParse({ limit: "201" }).success).toBe(false);
    expect(window().safeParse({ limit: "0" }).success).toBe(false);
  });

  it("take nothing, and nothing they do not name", () => {
    expect(pieceRuns().parse({})).toStrictEqual({});
    expect(window().parse({})).toStrictEqual({});
    expect(pieceRuns().safeParse({ from: "2026-03-03" }).success).toBe(false);
    expect(pieceRuns().safeParse({ to: "2026-03-03" }).success).toBe(false);
    expect(window().safeParse({ asOf: "2026-03-03" }).success).toBe(false);
  });
});

describe("a run's start", () => {
  // 2026-03-03T11:42:00Z.
  const START = 1_772_538_120;

  it("is UTC to the second for a run with no zone", () => {
    expect(apiStart(START, undefined)).toBe("2026-03-03T11:42:00Z");
  });

  it.each([
    ["America/New_York", "2026-03-03T06:42:00-05:00"],
    ["Asia/Kolkata", "2026-03-03T17:12:00+05:30"],
    ["Africa/Abidjan", "2026-03-03T11:42:00+00:00"],
    ["UTC", "2026-03-03T11:42:00+00:00"],
  ])("is on %s's clock, with its offset", (timeZone, written) => {
    expect(apiStart(START, timeZone)).toBe(written);
    expect(Date.parse(written)).toBe(START * 1000);
  });

  it.each([
    ["GMT-05:00", "-05:00"],
    ["GMT+05:30", "+05:30"],
    ["GMT+00:00", "+00:00"],
    // What a browser names a clock at UTC.
    ["GMT", "+00:00"],
  ])("reads the offset of a clock named %s as %s", (zoneName, offset) => {
    expect(offsetOf(zoneName)).toBe(offset);
  });

  it("is UTC for a clock whose offset has seconds, which no offset can say", () => {
    // 1971-06-01T12:00:00Z: Monrovia's clock was 44 minutes 30 seconds
    // behind UTC until 1972.
    const then = 44_625_600;
    const startedAt = apiStart(then, "Africa/Monrovia");
    expect(startedAt).toBe("1971-06-01T12:00:00Z");
    expect(
      runSchemas().shared_and_public.parse({ ...RUN, startedAt }).startedAt,
    ).toBe(startedAt);
    // The same clock once it kept whole minutes.
    expect(apiStart(START, "Africa/Monrovia")).toBe(
      "2026-03-03T11:42:00+00:00",
    );
  });

  it("writes midnight as 00, and every part in two digits", () => {
    // 2026-01-05T05:06:07Z, midnight six past in New York.
    expect(apiStart(1_767_589_567, "America/New_York")).toBe(
      "2026-01-05T00:06:07-05:00",
    );
  });

  it("is an instant the run's schema takes, in either form", () => {
    for (const timeZone of [undefined, "America/New_York", "UTC"]) {
      const startedAt = apiStart(START, timeZone);
      expect(
        runSchemas().shared_and_public.parse({ ...RUN, startedAt }).startedAt,
      ).toBe(startedAt);
    }
  });
});
