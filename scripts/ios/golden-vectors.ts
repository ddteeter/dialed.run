/**
 * What the web answers, for the iOS app's Swift to answer too (PLAT-14,
 * #1961; design 381).
 *
 * The app writes its own measures, bands, days, audience and verdict rules
 * in `ios/Packages/DialedDomain`, and these vectors hold them to the web's:
 * each is one call of a web function and its answer, and the Swift tests
 * replay every one. `scripts/ios-golden-vectors.ts` writes the files, and
 * `test/architecture/ios-golden-vectors.node.test.ts` fails when a web rule
 * has moved and they have not.
 *
 * **The inputs are where the two languages part**, not a spread of ordinary
 * ones: a half rounds up here and away from zero in Swift, `toFixed` takes
 * an exact tie up where `String(format:)` takes it to even, and a rounded
 * `-0` prints "0".
 *
 * Nothing here asks the device for its zone or its locale. An answer that
 * did could not be written down.
 */
import {
  audiences,
  audienceWord,
  isStrangerAudience,
  writableAudienceOf,
} from "../../src/lib/contracts/audience";
import {
  bandForms,
  distanceForms,
  formatDistance,
  formatDuration,
  formatPace,
  formatWind,
  paceForms,
  paceUnit,
  spokenDuration,
  thermalOffsetSaid,
  wholeDistanceForms,
  worksAtForms,
} from "../../src/lib/contracts/measures";
import {
  garmentCategories,
  garmentCategoryLabels,
  uiGroups,
} from "../../src/lib/contracts/garments";
import {
  distanceUnitSchema,
  tempUnitSchema,
} from "../../src/lib/contracts/profile";
import {
  bandFloorC,
  bandFloorOf,
  bandLabel,
  bandMiddleC,
  formatTemp,
  tempInUnit,
  thermalOffsetLabel,
  unitToC,
} from "../../src/lib/contracts/temperature";
import { verdictScale } from "../../src/lib/contracts/verdicts";
import {
  clockLabel,
  dayLabel,
  proseDayLabel,
  runDayOf,
  runZoneOf,
} from "../../src/lib/dates";
import { garmentTypeLabels } from "../../src/modules/closet/type-labels";
import { verdictHue, verdictTextHue } from "../../src/ui/verdict-hue";

type Value = string | number | boolean;

/**
 * One call: its inputs by name, and `out`, the answer. An input or an answer
 * that is "nothing" is `undefined` here and left out of the file, which
 * Swift reads as `nil`.
 */
type Vector = Readonly<Record<string, Value | undefined>>;

const TEMP_UNITS = tempUnitSchema.options;
const DISTANCE_UNITS = distanceUnitSchema.options;

/**
 * Halves on both sides of zero, the values either side of them, and the
 * ones that round to `-0`.
 */
const TEMPS_C = [
  -40, -20, -17.8, -2.5, -1.5, -0.5, -0.4, 0, 0.4, 0.5, 1.5, 2.5, 4.4, 5, 7.5,
  21.94, 37.5, 40,
];

/**
 * 250, 1,250 and 2,250 m are exact ties at a tenth of a kilometre, where
 * `toFixed` goes up; 1,350 m is a tie on paper and just above one in binary.
 */
const DISTANCES_M = [
  0, 80, 250, 1000, 1250, 1350, 1609.34, 2250, 5000, 10_000, 13_035.65, 42_195,
];

const DURATIONS_S = [
  0, 5, 59, 60, 65, 480, 599, 3098, 3599, 3600, 3605, 3661, 3821, 7200, 36_000,
];

const WINDS_KPH = [0, 0.5, 1.5, 1.609, 2.5, 14.9, 15, 40];

/**
 * Pairs of a time and a distance: ordinary, a pace over an hour, a rounded
 * half second, and none for no distance or less.
 */
const PACES = [
  { durationS: 3098, distanceM: 10_000 },
  { durationS: 3821, distanceM: 13_035.65 },
  { durationS: 3730, distanceM: 1609.34 },
  { durationS: 601, distanceM: 2000 },
  { durationS: 0, distanceM: 5000 },
  { durationS: 1800, distanceM: 0 },
  { durationS: 1800, distanceM: -1 },
];

/**
 * A piece's range with both ends, one, and none, and a degree alone on
 * each side of zero.
 */
const WORKS_AT = [
  { lowC: 3.3, highC: 7.8 },
  { lowC: -5, highC: 1 },
  { lowC: 4.4, highC: undefined },
  { lowC: -1, highC: undefined },
  { lowC: undefined, highC: 14.4 },
  { lowC: undefined, highC: -1 },
  { lowC: undefined, highC: undefined },
];

/**
 * Past instants only, so no later change to a zone's rules moves an answer:
 * the same instant on two days, both sides of a clock change, noon and
 * midnight, a zone on a quarter hour, and September, which `en-GB` alone
 * would write "Sept".
 */
const INSTANTS = [
  "2024-03-10T07:59:59Z",
  "2024-03-10T08:00:00Z",
  "2024-09-02T04:30:00Z",
  "2024-12-31T18:15:00Z",
  "2025-01-01T05:59:59Z",
  "2025-06-15T12:00:00Z",
  "2026-08-29T11:04:00Z",
].map((instant) => Date.parse(instant) / 1000);

const ZONES = [
  "America/Chicago",
  "Europe/Berlin",
  "Asia/Kathmandu",
  "Pacific/Auckland",
  "UTC",
];

/**
 * A run's observed zone and its runner's own: which one is read, and what
 * is left when a zone is missing or is not one.
 */
const RUN_ZONES = [
  { observed: "America/Chicago", runner: "Europe/Berlin" },
  { observed: undefined, runner: "Europe/Berlin" },
  { observed: "Not/AZone", runner: "Europe/Berlin" },
  { observed: "", runner: "Not/AZone" },
  { observed: undefined, runner: undefined },
];

/**
 * Every input in every unit.
 */
function each<Input extends Value, Unit extends string>(
  name: string,
  inputs: readonly Input[],
  units: readonly Unit[],
  answer: (input: Input, unit: Unit) => Value | Forms,
): readonly Vector[] {
  return inputs.flatMap((input) =>
    units.map((unit) => ({
      [name]: input,
      unit,
      ...answered(answer(input, unit)),
    })),
  );
}

interface Forms {
  readonly shown: string;
  readonly said: string;
}

/**
 * An answer's own fields: `shown` and `said` for a pair, else `out`.
 */
function answered(answer: Value | Forms): Vector {
  return typeof answer === "object"
    ? { shown: answer.shown, said: answer.said }
    : { out: answer };
}

/**
 * The colour role a class string paints with: "action" for `bg-action`.
 * The app draws roles, not classes, so a string that stops naming one is an
 * error rather than an empty answer.
 */
function roleIn(classes: string, prefix: "bg-" | "text-"): string {
  const role = classes.split(" ").find((name) => name.startsWith(prefix));
  if (role === undefined) throw new Error(`no ${prefix}… class in "${classes}"`);
  return role.slice(prefix.length);
}

function measures(): Readonly<Record<string, readonly Vector[]>> {
  return {
    formatDistance: each(
      "distanceM",
      DISTANCES_M,
      DISTANCE_UNITS,
      formatDistance,
    ),
    distanceForms: each(
      "distanceM",
      DISTANCES_M,
      DISTANCE_UNITS,
      distanceForms,
    ),
    wholeDistanceForms: each(
      "distanceM",
      DISTANCES_M,
      DISTANCE_UNITS,
      wholeDistanceForms,
    ),
    formatWind: each("windKph", WINDS_KPH, DISTANCE_UNITS, formatWind),
    formatDuration: DURATIONS_S.map((durationS) => ({
      durationS,
      out: formatDuration(durationS),
    })),
    spokenDuration: DURATIONS_S.map((durationS) => ({
      durationS,
      out: spokenDuration(durationS),
    })),
    formatPace: PACES.flatMap(({ durationS, distanceM }) =>
      DISTANCE_UNITS.map((unit) => ({
        durationS,
        distanceM,
        unit,
        out: formatPace(durationS, distanceM, unit),
      })),
    ),
    paceForms: PACES.flatMap(({ durationS, distanceM }) =>
      DISTANCE_UNITS.map((unit) => {
        const forms = paceForms(durationS, distanceM, unit);
        return {
          durationS,
          distanceM,
          unit,
          shown: forms?.shown,
          said: forms?.said,
        };
      }),
    ),
    paceUnit: DISTANCE_UNITS.map((unit) => ({ unit, ...paceUnit(unit) })),
  };
}

function temperature(): Readonly<Record<string, readonly Vector[]>> {
  const floors = [-20, -5, 0, 5, 35];
  const levels = [-2, -1, 0, 1, 2];
  return {
    formatTemp: each("tempC", TEMPS_C, TEMP_UNITS, formatTemp),
    tempInUnit: each("tempC", TEMPS_C, TEMP_UNITS, wholeDegrees),
    unitToC: each("value", [-40, -4, 0, 0.25, 32, 34, 41, 72], TEMP_UNITS, toC),
    bandLabel: each("floorC", floors, TEMP_UNITS, bandLabel),
    bandForms: each("floorC", floors, TEMP_UNITS, bandForms),
    bandFloorC: [-20, -5.1, -5, -0.1, 0, 4.99, 5, 21.94].map((tempC) => ({
      tempC,
      out: noMinusZero(bandFloorC(tempC)),
    })),
    bandMiddleC: floors.map((floorC) => ({
      floorC,
      out: bandMiddleC(floorC),
    })),
    bandFloorOf: floors.map((floorC) => ({
      storedC: bandMiddleC(floorC),
      out: bandFloorOf(bandMiddleC(floorC)),
    })),
    worksAtForms: WORKS_AT.flatMap((range) =>
      TEMP_UNITS.map((unit) => {
        const forms = worksAtForms(range, unit);
        return { ...range, unit, shown: forms?.shown, said: forms?.said };
      }),
    ),
    thermalOffsetLabel: each("level", levels, TEMP_UNITS, thermalOffsetLabel),
    thermalOffsetSaid: each("level", levels, TEMP_UNITS, thermalOffsetSaid),
  };
}

/**
 * JSON writes `-0` as `0`, so the value in memory is made the one on disk.
 */
function noMinusZero(value: number): number {
  return value === 0 ? 0 : value;
}

function wholeDegrees(tempC: number, unit: "c" | "f"): number {
  return noMinusZero(tempInUnit(tempC, unit));
}

function toC(value: number, unit: "c" | "f"): number {
  return noMinusZero(unitToC(value, unit));
}

function days(): Readonly<Record<string, readonly Vector[]>> {
  const inZones = (
    label: (epochSeconds: number, timeZone?: string) => string,
  ): readonly Vector[] =>
    INSTANTS.flatMap((epochSeconds) =>
      ZONES.map((timeZone) => ({
        epochSeconds,
        timeZone,
        out: label(epochSeconds, timeZone),
      })),
    );
  return {
    dayLabel: inZones(dayLabel),
    proseDayLabel: inZones(proseDayLabel),
    clockLabel: inZones(clockLabel),
    runZoneOf: RUN_ZONES.map(({ observed, runner }) => ({
      observed,
      runner,
      out: runZoneOf(observed, runner),
    })),
    runDayOf: INSTANTS.flatMap((epochSeconds) =>
      RUN_ZONES.map(({ observed, runner }) => ({
        epochSeconds,
        observed,
        runner,
        out: runDayOf(epochSeconds, observed, runner),
      })),
    ),
  };
}

function audience(): Readonly<Record<string, readonly Vector[]>> {
  return {
    audiences: audiences.map((stored) => ({
      stored,
      writable: writableAudienceOf(stored),
      word: audienceWord[stored],
      seenByStrangers: isStrangerAudience(stored),
    })),
  };
}

function verdicts(): Readonly<Record<string, readonly Vector[]>> {
  return {
    verdictScale: verdictScale.map(({ value, token, label }) => ({
      value,
      token,
      label,
      fill: roleIn(verdictHue(value), "bg-"),
      onFill: roleIn(verdictHue(value), "text-"),
      text: roleIn(verdictTextHue(value), "text-"),
    })),
  };
}

/**
 * The closet's words and its order.
 */
function closet(): Readonly<Record<string, readonly Vector[]>> {
  return {
    typeWords: Object.entries(garmentTypeLabels).map(([type, out]) => ({
      type,
      out,
    })),
    categoryWords: garmentCategories.map((category) => ({
      category,
      out: garmentCategoryLabels[category],
    })),
    groups: uiGroups.map((group) => ({ group })),
  };
}

/**
 * Where the files go, from the repo's root.
 */
export const GOLDEN_FOLDER =
  "ios/Packages/DialedDomain/Tests/DialedDomainTests/Golden";

/**
 * Every file's name and its text.
 */
export function goldenFiles(): ReadonlyMap<string, string> {
  const subjects = { audience, closet, days, measures, temperature, verdicts };
  return new Map(
    Object.entries(subjects).map(([name, vectors]) => [
      `${name}.json`,
      textOf(vectors()),
    ]),
  );
}

/**
 * JSON with a line for each vector, so a changed rule is a diff of the
 * answers it changed.
 */
function textOf(groups: Readonly<Record<string, readonly Vector[]>>): string {
  const written = Object.entries(groups).map(([name, vectors]) => {
    const lines = vectors.map((vector) => `    ${JSON.stringify(vector)}`);
    return `  ${JSON.stringify(name)}: [\n${lines.join(",\n")}\n  ]`;
  });
  return `{\n${written.join(",\n")}\n}\n`;
}
