/**
 * `dialed/run-zone` (design 338, #1580), fed probes. The rule lands at
 * zero hits over `src`, and a rule that read nothing would also report
 * zero, so a clean `npm run lint` proves nothing about it. Each probe is
 * linted at the path of a real file, so it is typed in the real program;
 * only this rule's messages are kept.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

import { DATES } from "../../eslint/run-zone";

const eslint = new ESLint({
  ruleFilter: ({ ruleId }) => ruleId === "dialed/run-zone",
});

/**
A real file, three folders down, so the probes' imports resolve.
*/
const AT = "src/modules/feed/following/follows.ts";

/**
A file in the weather module, which stores the observed zone.
*/
const IN_WEATHER = "src/modules/weather/read.ts";

const HEAD = `
import type { Conditions } from "../../../lib/contracts";
import type { WeatherObservation } from "../../../lib/contracts/weather";
import { dayLabel, deviceTimeZone, runDayOf, runZoneOf } from "../../../lib/dates";
declare const conditions: Conditions | undefined;
declare const reading: WeatherObservation;
declare const homeZone: string | undefined;
declare const at: number;
declare const profile: { timeZone: string | null };
`;

const HEAD_LINES = HEAD.split("\n").length - 1;

interface Hit {
  readonly id: string;
  /**
  The line in the probe's body, from 1.
  */
  readonly line: number;
}

async function hitsIn(body: string, filePath = AT): Promise<Hit[]> {
  const [result] = await eslint.lintText(`${HEAD}${body}`, { filePath });
  return (result?.messages ?? []).map((message) => ({
    id: message.messageId ?? "none",
    line: message.line - HEAD_LINES,
  }));
}

/**
 * The first lint builds the typed program for the whole repo, which took
 * 20s on CI's runner (and the harness's deadline is 20s), so it runs once
 * here, under a deadline of its own. Every probe after it reuses it.
 */
const COLD_PROGRAM_MS = 120_000;

beforeAll(async () => {
  await hitsIn("export {};");
}, COLD_PROGRAM_MS);

describe("the observed zone is read only at the door", () => {
  it("fails it handed to a label, on the line of the read", async () => {
    expect(
      await hitsIn(`export const day = dayLabel(at, conditions?.timeZone);`),
    ).toStrictEqual([{ id: "observedRead", line: 1 }]);
  });

  it("fails a hand copy of the door, and one returned from a function", async () => {
    const body = `
export const zone = conditions?.timeZone ?? homeZone;
export function zoneOf(): string | undefined {
  return conditions?.timeZone;
}`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "observedRead", line: 2 },
      { id: "observedRead", line: 4 },
    ]);
  });

  it("fails it destructured, or read by its name in brackets", async () => {
    const body = `
export const { timeZone } = reading;
export const named = reading["timeZone"];`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "observedRead", line: 2 },
      { id: "observedRead", line: 3 },
    ]);
  });

  it("follows the declaration through zod's inferred reading and a Pick", async () => {
    const body = `
declare const picked: Pick<Conditions, "timeZone">;
export const a = dayLabel(at, reading.timeZone);
export const b = dayLabel(at, picked.timeZone);`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "observedRead", line: 3 },
      { id: "observedRead", line: 4 },
    ]);
  });

  it("fails it handed to the door as the runner's zone", async () => {
    expect(
      await hitsIn(
        `export const z = runZoneOf(homeZone, conditions?.timeZone);`,
      ),
    ).toStrictEqual([{ id: "observedRead", line: 1 }]);
  });

  it("passes it as the door's first argument, either door", async () => {
    const body = `
export const z = runZoneOf(conditions?.timeZone, homeZone);
export const d = runDayOf(at, conditions?.timeZone, homeZone);`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes it copied into another observed zone, the guarded spread included", async () => {
    const body = `
export function shaped(): Conditions {
  return {
    tempC: reading.tempC,
    feelsLikeC: reading.feelsLikeC,
    precipMm: reading.precipMm,
    condition: reading.condition,
    windKph: reading.windKph,
    source: "visualcrossing",
    ...(reading.timeZone !== undefined && { timeZone: reading.timeZone }),
    span: { minTempC: 0, maxTempC: 0, minFeelsLikeC: 0, maxFeelsLikeC: 0 },
  };
}
export async function later(): Promise<Pick<Conditions, "timeZone"> | undefined> {
  await Promise.resolve();
  return { ...(reading.timeZone !== undefined && { timeZone: reading.timeZone }) };
}
export const copied: Pick<Conditions, "timeZone"> = {
  timeZone: reading.timeZone,
};`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails a copy into a zone that is not the observed one", async () => {
    const body = `
export const home: { timeZone: string | undefined } = {
  timeZone: reading.timeZone,
};`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "observedRead", line: 3 }]);
  });

  it("passes another type's timeZone, such as the profile's home zone", async () => {
    expect(
      await hitsIn(
        `export const day = dayLabel(at, profile.timeZone ?? undefined);`,
      ),
    ).toStrictEqual([]);
  });

  it("passes a write to it", async () => {
    const body = `
declare const writable: { timeZone?: string | undefined } & Conditions;
writable.timeZone = homeZone;`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes its home in the weather module", async () => {
    const body = `export const zone = reading.timeZone;`;
    expect(await hitsIn(body, IN_WEATHER)).toStrictEqual([]);
  });
});

describe("the device's zone is asked only in lib/dates", () => {
  it("fails a formatter with no zone, built or called", async () => {
    const body = `
export const a = new Intl.DateTimeFormat();
export const b = Intl.DateTimeFormat("en-US", { weekday: "short" });`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "deviceZone", line: 2 },
      { id: "deviceZone", line: 3 },
    ]);
  });

  it("fails a Date's locale strings with no zone, and deviceTimeZone()", async () => {
    const body = `
const date = new Date(at * 1000);
export const a = date.toLocaleDateString();
export const b = date.toLocaleTimeString("en-US", { hour: "numeric" });
export const c = date.toLocaleString("en-US");
export const d = deviceTimeZone();`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "deviceZone", line: 3 },
      { id: "deviceZone", line: 4 },
      { id: "deviceZone", line: 5 },
      { id: "deviceZone", line: 6 },
    ]);
  });

  it("passes a formatter or a locale string that names its zone", async () => {
    const body = `
export const a = new Intl.DateTimeFormat("en-US", { timeZone: homeZone });
const options = { timeZone: "UTC", weekday: "short" } as const;
export const b = new Date(at * 1000).toLocaleDateString("en-US", options);`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails options whose zone may be left out", async () => {
    const body = `
declare const options: Intl.DateTimeFormatOptions;
export const a = new Intl.DateTimeFormat("en-US", options);`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "deviceZone", line: 3 }]);
  });

  it("passes another type's toLocaleString", async () => {
    expect(
      await hitsIn(`export const n = (1234).toLocaleString("en-US");`),
    ).toStrictEqual([]);
  });
});

describe("the door's runner zone is never written as nothing", () => {
  it("fails undefined or null for the runner", async () => {
    const body = `
export const a = runDayOf(at, conditions?.timeZone, undefined);
export const b = runZoneOf(conditions?.timeZone, null);`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "noRunner", line: 2 },
      { id: "noRunner", line: 3 },
    ]);
  });

  it("passes nothing for the observed zone, where there is none to read", async () => {
    expect(
      await hitsIn(`export const d = runDayOf(at, undefined, homeZone);`),
    ).toStrictEqual([]);
  });
});

describe("the opt-out", () => {
  it("settles a site with a reason on the line before its statement", async () => {
    const body = `
// run-zone -- a garment's retired day, on the viewer's own clock
export const a = deviceTimeZone();
// run-zone -- the runner's own zone, worked out from their latest run
export const b = dayLabel(
  at,
  conditions?.timeZone,
);`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("fails a reason under twenty characters", async () => {
    const body = `
// run-zone -- the device
export const a = deviceTimeZone();`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "shortReason", line: 2 }]);
  });

  it("fails a marker on the line before nothing the rule holds", async () => {
    const body = `
// run-zone -- a marker left behind by a site that moved away
export const a = at + 1;`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unused", line: 2 }]);
  });
});

/**
 * Last, because a probe linted at `lib/dates`' own path stands in for that
 * file in the shared program, and every probe after it would then find
 * no door and no `deviceTimeZone` to resolve.
 */
describe("lib/dates, the door's own file", () => {
  it("passes reading the observed zone and asking the device's", async () => {
    const body = `
export const zone = reading.timeZone;
export const a = new Intl.DateTimeFormat();`;
    expect(await hitsIn(body, DATES)).toStrictEqual([]);
  });
});
