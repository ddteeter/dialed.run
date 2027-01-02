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
  measuredLine,
  metresPer,
  paceForms,
  paceUnit,
  rangeForms,
  spokenDuration,
  thermalOffsetSaid,
  wholeDistanceForms,
  worksAtForms,
} from "../../src/lib/contracts/measures";
import {
  garmentCategories,
  garmentCategoryLabels,
  layerSchema,
  uiGroupFor,
  uiGroupLabels,
  uiGroups,
  weightSchema,
} from "../../src/lib/contracts/garments";
import {
  coverageOfVerdicts,
  distanceUnitSchema,
  tempUnitSchema,
} from "../../src/lib/contracts/profile";
import {
  effortSchema,
  effortWords,
  RUN_METERS_MAX,
  runDraftSchema,
} from "../../src/lib/contracts/runs";
import {
  bandFloorC,
  bandFloorOf,
  bandLabel,
  bandMiddleC,
  formatTemp,
  precipClassOf,
  precipWord,
  tempInUnit,
  thermalOffsetLabel,
  unitToC,
} from "../../src/lib/contracts/temperature";
import {
  garmentFieldSpec,
  garmentTypesFor,
} from "../../src/lib/contracts/garment-fields";
import { genderOfName } from "../../src/lib/contracts/product-genders";
import { estimateTempRange } from "../../src/lib/contracts/thermal";
import { entryTags, verdictScale } from "../../src/lib/contracts/verdicts";
import {
  clockLabel,
  dayLabel,
  monthDayLabel,
  proseDayLabel,
  runDayOf,
  runZoneOf,
} from "../../src/lib/dates";
import { linkDomainOf } from "../../src/lib/domain";
import { saidGarmentWords } from "../../src/lib/garment-words";
import { chipPlaceName, regionsAbbreviatedAs } from "../../src/lib/place-name";
import { CALL_DAYS } from "../../src/modules/call/ask";
import type { WordKey } from "../../src/modules/call/evidence/words";
import { words } from "../../src/modules/call/evidence/words-data";
import {
  clockWords,
  countedWords,
  DAY_WORDS,
  effortLineWords,
  moreWords,
  pillWords,
  runnersWords,
  whenWords,
} from "../../src/modules/call/screen/words";
import {
  compareMostDialed,
  tileBadges,
  type TileBadge,
} from "../../src/modules/closet/badges";
import { coverageWords } from "../../src/modules/closet/components/ClosetFilters";
import { shouldIncludeByTempFilter } from "../../src/modules/closet/filters";
import type { PerformanceSummary } from "../../src/modules/closet/service";
import {
  garmentTypeLabels,
  kindLabel,
} from "../../src/modules/closet/type-labels";
import { chipLabel, suggestChips } from "../../src/modules/feed/entries/chips";
import type { Chip } from "../../src/modules/feed/entries/chips";
import { judgedFeelsLikeC } from "../../src/modules/feed/judged-conditions";
import { SHARE_WORDS } from "../../src/modules/feed/consensus/bar-share";
import {
  feelsConditions,
  matchedConditions,
  sameConditionsSaid,
} from "../../src/modules/feed/consensus/conditions-words";
import { type Posted, postedLabel } from "../../src/modules/feed/posted";
import { photoVectors } from "./photo-vectors";
import { verdictHue, verdictTextHue } from "../../src/ui/verdict-hue";
import {
  type PhraseVectors,
  WORD_SOURCES,
  type WordSource,
} from "./call-word-sources";

type Value = string | number | boolean;

/**
 * A list or a record, for a rule that reads several things at once.
 */
type Nested = readonly unknown[] | Readonly<Record<string, unknown>>;

/**
 * One call: its inputs by name, and `out`, the answer. An input or an answer
 * that is "nothing" is `undefined` here and left out of the file, which
 * Swift reads as `nil`.
 */
type Vector = Readonly<Record<string, Value | Nested | undefined>>;

const TEMP_UNITS = tempUnitSchema().options;
const DISTANCE_UNITS = distanceUnitSchema().options;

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

/**
 * What a runner may type for a distance: ordinary, no distance at all, and
 * both sides of the most a run can be, which is a whole number of
 * kilometres.
 */
const TYPED_DISTANCES = [
  "6.2",
  "5",
  "0.01",
  "0",
  "-1",
  "",
  String(RUN_METERS_MAX / 1000),
  String(RUN_METERS_MAX / 1000 + 1),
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
  if (role === undefined)
    throw new Error(`no ${prefix}… class in "${classes}"`);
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
    typedDistance: TYPED_DISTANCES.flatMap((typed) =>
      DISTANCE_UNITS.map((unit) => ({ typed, unit, out: metresOf(typed, unit) })),
    ),
  };
}

/**
 * The metres the manual form saves for what was typed, or nothing when its
 * schema refuses them.
 */
function metresOf(typed: string, unit: "km" | "mi"): number | undefined {
  const { distanceM } = runDraftSchema().shape;
  return distanceM.safeParse(Number(typed) * metresPer(unit)).data;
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
    monthDayLabel: inZones(monthDayLabel),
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
 * A garment's drawn words, and as they are said where that differs.
 */
function wordForms(shown: string): Forms {
  return { shown, said: saidGarmentWords(shown) ?? shown };
}

/**
 * Links a piece may hold: the ones that name a site, in each way a host is
 * written, and the ones that name none.
 */
const LINKS = [
  "https://janji.com/rover",
  "https://www.Janji.com/rover?size=m#top",
  "https://shop.example.com.",
  "HTTPS://www.example.com",
  "https://www.dialed.run/k/1",
  "https://dialed.run",
  "https://notdialed.run/rover",
  ...["http", "ftp"].map((scheme) => `${scheme}://janji.com/rover`),
  "janji.com/rover",
  "",
];

/**
 * Names that say a cut and names that only seem to, with the marks and
 * spaces a page's title has.
 */
const NAMES = [
  "Men's Rover Tee",
  "Women\u{2019}s Day Tee",
  "mens rover",
  "LADIES Rover",
  "Kids' Tee",
  "Youth - Rover",
  "Men's | Rover Tee",
  "Rover Tee | Men's",
  "Rover Tee - Women's",
  "Rover Tee \u{2013} Unisex",
  "Rover Tee \u{2014} Junior",
  "Rover Tee Men's",
  "Rover for Women",
  "Mensa Tee",
  "Rover-Men's",
  "Men's",
  "Men's | ",
  "| Men's",
  "Men's !",
  "Men's | Women's",
  "Women's Rover | Men's",
  "  W's   Rover ",
  "Rover Tee",
  "",
];

/**
 * Each category's types, attributes and groups, and the range every
 * answer the form can hold is estimated to work at.
 */
function garments(): Readonly<Record<string, readonly Vector[]>> {
  const layers = [undefined, ...layerSchema.options];
  return {
    categories: garmentCategories.map((category) => ({
      category,
      types: garmentTypesFor(category),
      attributes: [...(garmentFieldSpec.get(category) ?? [])],
      group: uiGroupFor(category, undefined),
      outerGroup: uiGroupFor(category, "outer"),
    })),
    estimates: garmentCategories.flatMap((category) =>
      layers.flatMap((layer) =>
        [undefined, ...weightSchema.options].flatMap((weight) =>
          [false, true].map((windResistant) => ({
            category,
            layer,
            weight,
            windResistant,
            ...estimateTempRange({ category, layer, weight, windResistant }),
          })),
        ),
      ),
    ),
    genders: NAMES.map((name) => ({ name, out: genderOfName(name).gender })),
  };
}

/**
 * What a runner may ask for against each range: both ends, one, none, and one
 * that only touches it.
 */
const ASKED = [
  { fromC: undefined, toC: undefined },
  { fromC: 7.8, toC: undefined },
  { fromC: 7.9, toC: undefined },
  { fromC: undefined, toC: 3.3 },
  { fromC: undefined, toC: 3.2 },
  { fromC: 0, toC: 5 },
  { fromC: 15, toC: 20 },
];

/**
 * Pieces in the order they were added, on both sides of the five runs a share
 * is read from, with a tie, one never judged and two retired.
 */
const JUDGED = [
  { id: "1", retired: true, judged: 9, dialed: 9 },
  { id: "2", retired: false, judged: 0, dialed: 0 },
  { id: "3", retired: false, judged: 1, dialed: 1 },
  { id: "4", retired: false, judged: 10, dialed: 9 },
  { id: "5", retired: false, judged: 5, dialed: 1 },
  { id: "6", retired: false, judged: 4, dialed: 4 },
  { id: "7", retired: false, judged: 20, dialed: 18 },
  { id: "8", retired: false, judged: 10, dialed: 9 },
  { id: "9", retired: true, judged: 0, dialed: 0 },
];

type Judged = Readonly<{
  id: string;
  retired: boolean;
  judged: number;
  dialed: number;
  warm?: number;
  cold?: number;
}>;

function summaryOf(row: Judged): PerformanceSummary {
  return {
    runCount: row.judged,
    verdictCount: row.judged,
    dialedCount: row.dialed,
    warmCount: row.warm ?? 0,
    coldCount: row.cold ?? 0,
    lastWornAt: undefined,
    mileageM: 0,
  };
}

function mostDialed(): readonly Vector[] {
  return JUDGED.toSorted(
    (a, b) =>
      Number(a.retired) - Number(b.retired) ||
      compareMostDialed(summaryOf(a), summaryOf(b)),
  );
}

/**
 * Pieces in view together, on both sides of each of the badges' limits.
 */
const IN_VIEW: Readonly<Record<string, readonly Judged[]>> = {
  "one leads": [
    { id: "1", retired: false, judged: 5, dialed: 4 },
    { id: "2", retired: false, judged: 4, dialed: 4 },
    { id: "3", retired: true, judged: 9, dialed: 9 },
    { id: "4", retired: false, judged: 9, dialed: 6 },
  ],
  "a tie": [
    { id: "1", retired: false, judged: 5, dialed: 4 },
    { id: "2", retired: false, judged: 10, dialed: 8 },
    { id: "3", retired: false, judged: 9, dialed: 6 },
  ],
  "off one way": [
    { id: "1", retired: false, judged: 8, dialed: 2, warm: 3, cold: 3 },
    { id: "2", retired: false, judged: 5, dialed: 1, warm: 2, cold: 2 },
    { id: "3", retired: false, judged: 5, dialed: 0, warm: 0, cold: 5 },
    { id: "4", retired: false, judged: 7, dialed: 2, warm: 5, cold: 0 },
    { id: "5", retired: false, judged: 4, dialed: 0, warm: 4, cold: 0 },
    { id: "6", retired: true, judged: 9, dialed: 0, warm: 9, cold: 0 },
  ],
  "the best asks to be retired": [
    { id: "1", retired: false, judged: 8, dialed: 2, warm: 6, cold: 0 },
    { id: "2", retired: false, judged: 5, dialed: 0, warm: 1, cold: 1 },
  ],
  "never dialed": [{ id: "1", retired: false, judged: 5, dialed: 0 }],
};

const BADGE_WORDS = {
  mostDialed: "Most dialed",
  retire: "Retire?",
} as const satisfies Record<TileBadge, string>;

function badges(): readonly Vector[] {
  return Object.entries(IN_VIEW).flatMap(([view, pieces]) => {
    const worn = tileBadges(
      pieces.map((row) => ({
        id: row.id,
        retired: row.retired,
        summary: summaryOf(row),
      })),
    );
    return pieces.map((row) => {
      const badge = worn.get(row.id);
      return {
        view,
        ...row,
        warm: row.warm ?? 0,
        cold: row.cold ?? 0,
        out: badge === undefined ? undefined : BADGE_WORDS[badge],
      };
    });
  });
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
    kinds: garmentCategories.flatMap((category) =>
      [undefined, ...garmentTypesFor(category)].map((type) => ({
        category,
        type,
        ...wordForms(kindLabel(category, type)),
      })),
    ),
    saidWords: ['5" shorts', '10" L/S', "Rain jacket"].map((shown) => ({
      ...wordForms(shown),
    })),
    linkDomains: LINKS.map((link) => ({ link, out: linkDomainOf(link) })),
    coverage: [0, 1, 2, 3, 4, 17].map((judged) => ({
      judged,
      out: coverageWords[coverageOfVerdicts(judged)],
    })),
    overlaps: WORKS_AT.flatMap((range) =>
      ASKED.map((asked) => ({
        ...range,
        ...asked,
        out: shouldIncludeByTempFilter(
          range.lowC === undefined && range.highC === undefined
            ? undefined
            : range,
          { minTempC: asked.fromC, maxTempC: asked.toC },
        ),
      })),
    ),
    mostDialed: mostDialed(),
    badges: badges(),
  };
}

function isWordKey(key: string): key is WordKey {
  return Object.hasOwn(words, key);
}

/**
 * A kit whose pieces differ in what they are and in how they have done here,
 * two of them tied on their share of dialed runs.
 */
const KIT = [
  { itemId: "P1", name: "Rover", category: "top", layer: "mid" },
  { itemId: "P2", name: "Pegasus", category: "shoes", layer: undefined },
  { itemId: "P3", name: "Session", category: "bottom", layer: undefined },
  { itemId: "P4", name: "Houdini", category: "top", layer: "outer" },
  { itemId: "P5", name: "Power", category: "gloves", layer: undefined },
];

const RECORDS = {
  P1: { total: 4, dialed: 2, colder: 2, warmer: 0 },
  P2: { total: 9, dialed: 0, colder: 9, warmer: 0 },
  P3: { total: 8, dialed: 4, colder: 1, warmer: 3 },
  P4: { total: 1, dialed: 0, colder: 1, warmer: 0 },
  P5: { total: 6, dialed: 5, colder: 0, warmer: 1 },
};

const EVEN = { P1: { total: 4, dialed: 2, colder: 1, warmer: 1 } };
const TAG_USE = { chafed: 3, hands_cold: 3, sleeves_damp: 5 };

type ChipCase = Omit<
  Parameters<typeof suggestChips>[0],
  "kit" | "chosenTags"
> & { readonly chosenTags: readonly string[] };

const NOTHING_CHOSEN = { chosenFlags: {}, chosenTags: [] };

const CHIP_CASES: readonly ChipCase[] = [
  ...[undefined, -2, -1, 0, 1, 2].map((verdict) => ({
    verdict,
    records: RECORDS,
    tagUse: TAG_USE,
    ...NOTHING_CHOSEN,
  })),
  { verdict: 0, records: EVEN, tagUse: {}, ...NOTHING_CHOSEN },
  { verdict: -1, records: {}, tagUse: {}, ...NOTHING_CHOSEN },
  {
    verdict: 1,
    records: RECORDS,
    tagUse: TAG_USE,
    chosenFlags: { P3: "not_enough" },
    chosenTags: ["hands_sweaty", "chafed"],
  },
  {
    verdict: 1,
    records: RECORDS,
    tagUse: TAG_USE,
    chosenFlags: { P5: "too_much", P1: "too_much", P3: "not_enough" },
    chosenTags: ["cold_first_mile", "wind_cut_through", "perfect_warmup"],
  },
];

function chipOut(chip: Chip): Readonly<Record<string, string>> {
  const words = chipLabel(chip);
  return chip.kind === "flag"
    ? { pieceId: chip.itemId, flag: chip.flag, words }
    : { tag: chip.tag, words };
}

/**
 * A run's conditions as its kit and its verdict read them, and the chips.
 */
function kit(): Readonly<Record<string, readonly Vector[]>> {
  const span = {
    minTempC: -1,
    maxTempC: 6,
    minFeelsLikeC: -3,
    maxFeelsLikeC: 5,
  };
  return {
    sky: [0, 0.1, 0.11, 2.5, 2.51, 12].map((precipMm) => ({
      precipMm,
      out: precipClassOf(precipMm),
    })),
    reading: each("tempC", TEMPS_C, TEMP_UNITS, (tempC, temp) =>
      measuredLine(
        [
          [
            { kind: "temp", tempC, withLetter: true },
            { kind: "word", word: "damp" },
          ],
        ],
        { temp, distance: "mi" },
      ),
    ),
    matched: each("feelsLikeC", TEMPS_C, TEMP_UNITS, (tempC, temp) =>
      measuredLine(
        [
          [
            { kind: "temp", tempC, feels: "feels" },
            { kind: "word", word: "damp" },
          ],
        ],
        { temp, distance: "mi" },
      ),
    ),
    judgedBand: verdictScale.map(({ value }) => ({
      verdict: value,
      out: noMinusZero(
        bandFloorC(
          judgedFeelsLikeC(
            {
              tempC: 3,
              feelsLikeC: 2,
              precipMm: 0,
              windKph: 0,
              condition: "Clear",
              source: "visualcrossing",
              span,
            },
            value,
          ),
        ),
      ),
    })),
    tags: entryTags.map((tag) => ({ tag })),
    chips: CHIP_CASES.map((given) => ({
      ...given,
      kit: KIT,
      out: suggestChips({
        ...given,
        kit: KIT,
        chosenTags: new Set(given.chosenTags),
      }).map((chip) => chipOut(chip)),
    })),
  };
}

/**
 * The words the app holds whole.
 */
const CALL_WORDS = Object.entries<WordSource>(WORD_SOURCES)
  .filter(([, source]) => source.from === "app" && source.heldIn === "words")
  .map(([key]) => key)
  .filter((key) => isWordKey(key));

type CallVectors =
  | PhraseVectors
  | "clockWords"
  | "effortWords"
  | "pillWords"
  | "whenWords"
  | "words";

/**
 * What the Call's screen words for itself.
 */
function call(): Readonly<Record<CallVectors, readonly Vector[]>> {
  const times = ["00:00", "04:00", "06:15", "11:45", "12:00", "13:05", "22:00"];
  const inUtc = [false, true];
  return {
    words: CALL_WORDS.map((key) => ({ key, out: words[key].text })),
    dayWords: CALL_DAYS.map((day) => ({ day, out: DAY_WORDS[day] })),
    effortWords: effortSchema().options.map((effort) => ({
      effort,
      out: effortWords()[effort],
    })),
    clockWords: times.flatMap((at) =>
      inUtc.map((isUtc) => ({ time: at, isUtc, out: clockWords(at, isUtc) })),
    ),
    pillWords: CALL_DAYS.flatMap((day) =>
      inUtc.map((isUtc) => ({
        day,
        time: "06:15",
        isUtc,
        ...pillWords(day, "06:15", isUtc),
      })),
    ),
    whenWords: effortSchema().options.map((effort) => ({
      day: "tomorrow",
      time: "06:15",
      isUtc: false,
      effort,
      ...whenWords("tomorrow", "06:15", false, effort),
    })),
    effortLineWords: TEMP_UNITS.map((unit) => ({
      unit,
      ...effortLineWords(unit),
    })),
    moreWords: [1, 2, 7].map((count) => ({ count, ...moreWords(count) })),
    countedWords: [0, 4, 14].map((counted) => ({
      counted,
      threshold: 15,
      out: countedWords(counted, 15),
    })),
    runnersWords: ([3, 14] as const).map((windowDays) => {
      const runners = { runners: 7, dialed: 4, windowDays };
      return { ...runners, ...runnersWords(runners) };
    }),
  };
}

/**
 * How long before it is read a run was: inside a minute, either side of an
 * hour, the days a name changes on, and a phone's clock that is behind.
 */
const AGES_S = [
  -90, 0, 59, 60, 119, 3599, 3600, 7199, 43_200, 86_400, 172_800, 518_400,
  604_800, 2_592_000,
];

/**
 * A run inside one hour, one that reads as a single temperature in one unit
 * alone, one across zero, and one below it.
 */
const RANGES = [
  { minC: 5, maxC: 5 },
  { minC: 4.6, maxC: 5.4 },
  { minC: 3.3, maxC: 7.8 },
  { minC: -2.5, maxC: 1 },
  { minC: -20, maxC: -17.8 },
];

/**
 * A posted line as the app says it: with no year. The website shows one for
 * a run of another year, and the owner put the website first (#2605).
 * Taking this away is the first step of the app's half: its tests then ask
 * for the year.
 */
function withoutYear({ shown, said }: Posted): Posted {
  const year = /, \d{4}\b/u;
  return { shown: shown.replace(year, ""), said: said.replace(year, "") };
}

/**
 * A post's posted line and its weather.
 */
function feed(): Readonly<Record<string, readonly Vector[]>> {
  return {
    postedLabel: INSTANTS.flatMap((nowEpochSeconds) =>
      AGES_S.flatMap((age) =>
        ["America/Chicago", "Asia/Kathmandu"].map((timeZone) => ({
          epochSeconds: nowEpochSeconds - age,
          nowEpochSeconds,
          timeZone,
          ...withoutYear(
            postedLabel(nowEpochSeconds - age, nowEpochSeconds, timeZone),
          ),
        })),
      ),
    ),
    rangeForms: RANGES.flatMap((range) =>
      TEMP_UNITS.map((unit) => ({
        ...range,
        unit,
        ...rangeForms(range.minC, range.maxC, unit),
      })),
    ),
    precipWords: Object.entries(precipWord()).map(([precip, out]) => ({
      precip,
      out,
    })),
  };
}

const PRECIPS = ["dry", "damp", "wet"] as const;

const LETTERS = Array.from({ length: 26 }, (_, index) =>
  String.fromCodePoint(65 + index),
);

/**
 * Every region the web abbreviates, found by asking for each code of two or
 * three letters, so none is listed twice.
 */
function abbreviatedRegions(): readonly string[] {
  const pairs = LETTERS.flatMap((a) => LETTERS.map((b) => `${a}${b}`));
  const codes = [
    ...pairs,
    ...pairs.flatMap((pair) => LETTERS.map((c) => `${pair}${c}`)),
  ];
  return codes.flatMap((code) => regionsAbbreviatedAs(code));
}

/**
 * Names whose parts are few, blank, or a county or district.
 */
const PLACES = [
  "Portland",
  "Singapore, Singapore",
  "Oslo, Oslo, Norway",
  "Minneapolis, MN, United States",
  "Minneapolis, Hennepin County, Minnesota, United States",
  "Portland, , Oregon , USA",
  "Washington, District of Columbia, United States",
  "Countyline, Ohio, United States of America",
  "",
];

/**
 * What Your conditions says, and how it names a place.
 */
function conditions(): Readonly<Record<string, readonly Vector[]>> {
  return {
    words: RANGES.flatMap((range) =>
      TEMP_UNITS.flatMap((temp) =>
        PRECIPS.map((precip) => {
          const band = { ...range, feelsC: range.minC, precip };
          const units = { temp, distance: "mi" } as const;
          return {
            ...band,
            unit: temp,
            matched: matchedConditions(band, units),
            feels: feelsConditions(band, units),
            sameSaid: sameConditionsSaid(band, undefined, units),
            sameInWindowSaid: sameConditionsSaid(band, 14, units),
          };
        }),
      ),
    ),
    shareWords: Object.entries(SHARE_WORDS).map(([share, out]) => ({
      share,
      out,
    })),
    groupLabels: Object.entries(uiGroupLabels()).map(([group, out]) => ({
      group,
      out,
    })),
    placeNames: [
      ...PLACES,
      ...["United States", "Canada", "Australia", "France"].flatMap((country) =>
        abbreviatedRegions().map(
          (region) => `Springfield, ${region}, ${country}`,
        ),
      ),
    ].map((address) => ({ address, out: chipPlaceName(address) })),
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
  const subjects = {
    audience,
    call,
    closet,
    conditions,
    days,
    feed,
    garments,
    kit,
    measures,
    photo: photoVectors,
    temperature,
    verdicts,
  };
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
