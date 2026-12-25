/**
 * `dialed/measures-door` (design 339, #1581), fed probes. The rule lands
 * at zero reports over `src`, and a rule that read nothing would also
 * report zero, so a clean `npm run lint` proves nothing about it. Each
 * probe is linted at the path of a real file, so it is typed in the real
 * program and its imports reach the real door; only this rule's messages
 * are kept.
 *
 * In the `node` project because ESLint reads the config from disk.
 */
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

import {
  DOOR,
  DRAWN_ONLY,
  MARKS,
  marksIn,
  UNIT_KEY_SETS,
} from "../../eslint/measures-door";
import * as measures from "../../src/lib/contracts/measures";
import * as temperature from "../../src/lib/contracts/temperature";
import {
  bandForms,
  distanceForms,
  formatDistance,
  formatPace,
  formatTempRange,
  formatWind,
  formatWorksAt,
  gainNumber,
  measuredLine,
  openSpanInUnit,
  paceForms,
  rangeForms,
  spanInUnit,
  tempUnitMark,
  wholeDistanceForms,
  worksAtForms,
} from "../../src/lib/contracts/measures";
import { bandLabel, formatTemp } from "../../src/lib/contracts/temperature";
import {
  distanceUnitSchema,
  tempUnitSchema,
  type DistanceUnit,
  type TempUnit,
} from "../../src/lib/contracts";

const eslint = new ESLint({
  ruleFilter: ({ ruleId }) => ruleId === "dialed/measures-door",
});

/**
Real files, three and four folders down, so the probes' imports resolve.
*/
const AT = "src/modules/feed/following/follows.ts";
const AT_TSX = "src/modules/feed/following/components/OwnProfile.tsx";

/**
The probes' shared head. The unit types are written out, not imported:
Stryker rewrites `profile.ts` in its sandbox, where a planted mutant widens
`"mi" | "km"`, and a probe typed off it reads no unit key. The pin on
`UNIT_KEY_SETS` below ties the rule's keys to the schemas instead.
*/
function headFor(up: string): string {
  return `
import {
  distanceForms,
  formatDistance,
  formatDuration,
  formatWind,
  measuredLine,
} from "${up}lib/contracts/measures";
import { bandLabel, formatTemp } from "${up}lib/contracts/temperature";
type DistanceUnit = "mi" | "km";
type TempUnit = "f" | "c";
interface Units {
  temp: TempUnit;
  distance: DistanceUnit;
}
declare const tempC: number;
declare const windKph: number;
declare const mileageM: number;
declare const labelC: string;
declare const unit: DistanceUnit;
declare const temp: TempUnit;
declare const units: Units;
declare const ok: boolean;
declare const run: { distanceM: number; conditions?: { tempC: number } };
declare function sql(parts: TemplateStringsArray, ...values: unknown[]): unknown;
declare function use(...values: unknown[]): void;
`;
}

const HEAD = headFor("../../../");
const HEAD_TSX = headFor("../../../../");
const HEAD_LINES = HEAD.split("\n").length - 1;

interface Hit {
  readonly id: string;
  /**
  The line in the probe's body, from 1.
  */
  readonly line: number;
}

async function hitsIn(body: string, filePath = AT): Promise<Hit[]> {
  const head = filePath.endsWith(".tsx") ? HEAD_TSX : HEAD;
  const [result] = await eslint.lintText(`${head}${body}`, { filePath });
  return (result?.messages ?? []).map((message) => ({
    id: message.messageId ?? "none",
    line: message.line - HEAD_LINES,
  }));
}

function ids(hits: readonly Hit[]): readonly string[] {
  return hits.map((hit) => hit.id);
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

describe("A: a stored value handled by hand", () => {
  it("fails one multiplied, divided or rounded, on its line", async () => {
    const body = `
use(mileageM / 1000);
use(Math.round(windKph));
use(windKph.toFixed(1));`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "stored", line: 2 },
      { id: "stored", line: 3 },
      { id: "stored", line: 4 },
    ]);
  });

  it("fails one that reaches text, through a fallback, a branch or arithmetic", async () => {
    const body = `
use(\`\${run.conditions?.tempC ?? 0} degrees\`);
use(\`\${ok ? tempC : 0} degrees\`);
use(\`\${tempC - 2} degrees\`);
use(String(mileageM));
use(tempC + " degrees");`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "stored", line: 2 },
      { id: "stored", line: 3 },
      { id: "stored", line: 4 },
      { id: "stored", line: 5 },
      { id: "stored", line: 6 },
    ]);
  });

  it("fails one drawn as a JSX child", async () => {
    const body = "\nexport const Probe = () => <p>{tempC}</p>;";
    expect(await hitsIn(body, AT_TSX)).toStrictEqual([
      { id: "stored", line: 2 },
    ]);
  });

  it("passes one handed to the door, compared, added in stored units, floored or in sql", async () => {
    const body = `
use(formatTemp(tempC, temp));
use(tempC > 10);
use(mileageM + run.distanceM);
use(Math.floor(tempC));
use(sql\`select \${tempC}\`);`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes a name with a unit's suffix that is not a number", async () => {
    expect(await hitsIn(`use(\`\${labelC} degrees\`);`)).toStrictEqual([]);
  });
});

describe("B: a conversion constant", () => {
  it("fails a mile in metres, a foot's factor and Fahrenheit's ratio", async () => {
    const body = `
use(1609.34);
use(3.28084);
use(9 / 5);`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "conversion", line: 2 },
      { id: "conversion", line: 3 },
      { id: "conversion", line: 4 },
    ]);
  });

  it("passes a number that converts nothing", async () => {
    expect(await hitsIn(`use(1.5, 5 / 3, 1000);`)).toStrictEqual([]);
  });
});

describe("C: a unit mark typed as text", () => {
  it("fails a mark in a string, a template's text, in either case", async () => {
    const body = `
use("6.2 mi");
use(\`\${String(6)} km\`);
use("MI");
use("80% hum");
use("80% humidity");`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "mark", line: 2 },
      { id: "mark", line: 3 },
      { id: "mark", line: 4 },
      { id: "mark", line: 5 },
      { id: "mark", line: 6 },
    ]);
  });

  it("fails a mark in JSX text and in a read attribute", async () => {
    const body = `
export const Probe = () => (
  <p aria-label="6 mph">
    41°F
  </p>
);`;
    expect(await hitsIn(body, AT_TSX)).toStrictEqual([
      { id: "mark", line: 3 },
      { id: "mark", line: 4 },
    ]);
  });

  it("passes a unit's key, a value under its own key, a className and a type", async () => {
    const body = `
use("km");
use({ km: "Distance (km)", mi: "Distance (mi)" });
use({ f: "°F", c: "°C" });
type Speed = "km/h";
use(null as Speed | null);`;
    expect(await hitsIn(body)).toStrictEqual([]);
    expect(
      await hitsIn(
        `export const Probe = () => <p className="mi">x</p>;`,
        AT_TSX,
      ),
    ).toStrictEqual([]);
  });

  it("fails a value under the other unit's key", async () => {
    expect(
      await hitsIn(`use({ km: "Distance (mi)", mi: "Distance (mi)" });`),
    ).toStrictEqual([{ id: "mark", line: 1 }]);
  });
});

describe("D: a unit's key printed as its mark", () => {
  it("fails a key in a template, off the units, and changed in case", async () => {
    const body = `
use(\`\${unit}\`);
use(\`\${units.distance} away\`);
use(\`How warm · \${temp.toUpperCase()}\`);`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "unitKey", line: 2 },
      { id: "unitKey", line: 3 },
      { id: "unitKey", line: 4 },
    ]);
  });

  it("fails a key drawn as a JSX child", async () => {
    expect(
      await hitsIn("export const Probe = () => <p>{unit}</p>;", AT_TSX),
    ).toStrictEqual([{ id: "unitKey", line: 1 }]);
  });

  it("passes a key compared, handed on, or used as a key", async () => {
    const body = `
use(unit === "km");
use(distanceForms(run.distanceM, unit));
use({ [unit]: 1 });`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});

describe("E: a drawn-only formatter outside the door", () => {
  it("fails a call and a formatter handed on as a value", async () => {
    const body = `
use(formatWind(windKph, unit));
use(formatDistance(run.distanceM, unit));
use(bandLabel(0, temp));
use([60].map(formatDuration));`;
    expect(await hitsIn(body)).toStrictEqual([
      { id: "drawnOnly", line: 2 },
      { id: "drawnOnly", line: 3 },
      { id: "drawnOnly", line: 4 },
      { id: "drawnOnly", line: 5 },
    ]);
  });

  it("passes formatTemp, the pairs, and a function of the same name not the door's", async () => {
    const body = `
use(formatTemp(tempC, temp));
use(measuredLine([[{ kind: "duration", durationS: 60 }]], units));
use(distanceForms(run.distanceM, unit));
function formatPace(): string { return ""; }
use(formatPace());`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });
});

describe("the opt-out", () => {
  it("passes a measure with a reason on the line before, or before its statement", async () => {
    const body = `
// measures-door -- names the column's two stored values
use("mi or km.");
use(
  // measures-door -- the export writes stored km/h and says so
  "wind speed, in km/h.",
);
const table = {
  // measures-door -- a replay persona's description, in stored degrees
  truth:
    "a feel 4.4° colder",
};
use(table);`;
    expect(await hitsIn(body)).toStrictEqual([]);
  });

  it("passes one in JSX, as a comment child", async () => {
    const body = `
export const Probe = () => (
  <p>
    {/* measures-door -- a fixed caption that names no reading */}
    under 40°
  </p>
);`;
    expect(await hitsIn(body, AT_TSX)).toStrictEqual([]);
  });

  it("fails a reason under 20 characters, at the marker", async () => {
    const body = `
// measures-door -- too short
use("6 mph");`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "shortReason", line: 2 }]);
  });

  it("fails a marker on nothing the rule reports", async () => {
    const body = `
// measures-door -- this line holds no measure at all
use("six");`;
    expect(await hitsIn(body)).toStrictEqual([{ id: "unused", line: 2 }]);
  });

  it("leaves the door itself alone, where measures are built by hand", async () => {
    const body = `use("6.2 mi", 1609.34);`;
    for (const file of DOOR) {
      expect(await hitsIn(body, file)).toStrictEqual([]);
    }
    expect(ids(await hitsIn(body))).toStrictEqual(["mark", "conversion"]);
  });
});

/**
 * Words the door draws beside a measure that are not marks, and the one
 * mark the rule cannot list: a lone "m" is in too many words to match.
 */
const NOT_MARKS = new Set(["Feels", "feels", "under", "m"]);

/**
Every measure the door draws, in one pair of units.
*/
function drawnBy(distance: DistanceUnit, temp: TempUnit): readonly string[] {
  const units = { distance, temp };
  const pace = paceForms(3000, 9978, distance)?.shown ?? "";
  const worksAt = worksAtForms({ lowC: 2, highC: 14 }, temp)?.shown ?? "";
  return [
    formatDistance(9978, distance),
    distanceForms(9978, distance).shown,
    wholeDistanceForms(9978, distance).shown,
    formatWind(20, distance),
    formatPace(3000, 9978, distance) ?? "",
    pace,
    gainNumber(100, distance).unit,
    formatTemp(5, temp),
    bandLabel(5, temp),
    bandForms(5, temp).shown,
    formatTempRange(2, 14, temp),
    rangeForms(2, 14, temp).shown,
    formatWorksAt({ lowC: 2 }, temp) ?? "",
    formatWorksAt({ highC: 14 }, temp) ?? "",
    worksAt,
    tempUnitMark(temp),
    spanInUnit(40, 58, temp).shown,
    openSpanInUnit({ low: 40 }, temp).shown,
    openSpanInUnit({ high: 58 }, temp).shown,
    measuredLine(
      [
        [{ kind: "temp", tempC: 5, withLetter: true, feels: "Feels" }],
        [{ kind: "range", minC: 2, maxC: 14 }],
        [{ kind: "band", floorC: 5 }],
        [{ kind: "humidity", percent: 80 }],
        [{ kind: "wind", windKph: 20 }],
        [{ kind: "distance", distanceM: 9978 }],
        [{ kind: "distance", distanceM: 9978, spaced: true }],
        [{ kind: "duration", durationS: 3100 }],
      ],
      units,
    ).shown,
  ];
}

/**
What is left of drawn text once its numbers and listed marks are gone.
*/
function unlisted(text: string): readonly string[] {
  // The rule reads a degree's letter with its mark: "41°F" is one mark.
  let rest = text.replaceAll(/°[FC]/gu, " ");
  for (const [, pattern] of MARKS) rest = rest.replaceAll(pattern, " ");
  return rest.split(/[^A-Za-z]+/u).filter((word) => word !== "");
}

describe("the drawn-only list is the door's", () => {
  const door: Readonly<Record<string, unknown>> = {
    ...measures,
    ...temperature,
  };

  it("names only functions the door exports", () => {
    for (const name of Object.keys(DRAWN_ONLY)) {
      expect(typeof door[name], name).toBe("function");
    }
  });

  it("points each at pairs the door exports", () => {
    for (const [name, advice] of Object.entries(DRAWN_ONLY)) {
      const pairs = Array.from(
        advice.matchAll(/`(\w+)`/gu),
        ([, pair]) => pair,
      );
      expect(pairs, name).not.toStrictEqual([]);
      for (const pair of pairs) {
        expect(typeof door[pair ?? ""], `${name} → ${String(pair)}`).toBe(
          "function",
        );
      }
    }
  });
});

describe("the unit keys are the schemas'", () => {
  it("holds each unit type's keys, and no others", () => {
    expect(UNIT_KEY_SETS).toStrictEqual([
      new Set(distanceUnitSchema.options),
      new Set(tempUnitSchema.options),
    ]);
  });
});

describe("the mark list is the door's", () => {
  it("knows every mark the door draws, in both units", () => {
    for (const [distance, temp] of [
      ["mi", "f"],
      ["km", "c"],
    ] as const) {
      for (const text of drawnBy(distance, temp)) {
        const words = unlisted(text).filter((word) => !NOT_MARKS.has(word));
        expect(words, text).toStrictEqual([]);
      }
    }
  });

  it("reads a degree's letter with its mark", () => {
    expect(marksIn("41°F, 5°C, 38–46°")).toStrictEqual(["°F", "°C", "°"]);
    expect(marksIn("6 mph, 9 km/h, 6.2 MI")).toStrictEqual([
      "km/h",
      "mph",
      "mi",
    ]);
  });
});
