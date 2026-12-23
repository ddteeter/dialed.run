/**
 * A run as the read API answers it (design 346 §Endpoints), on
 * `/v1/pieces/{pieceId}/runs` and `/v1/runs`: what a caller parses, and
 * the queries the two take.
 *
 * **One schema per scope**, as `./reads` says: `everything` reads a run's
 * title and `shared_and_public` never does (D-197: only the runner sees
 * it), and that scope's run is what another signed-in runner sees of it
 * in the app. No temperature, feels-like, wind or sky leaves the API: a
 * run carries its `band` and its `verdict`.
 *
 * Every leaf is bounded where it is built, and each schema is built on
 * call, not at module load (design 363).
 *
 * A contract between deploys and with every caller: within `/v1/` a member
 * is never renamed or repurposed, and only new optional members are added.
 */
import { z } from "zod";

import { GARMENT_NAME_MAX } from "../garments";
import { gainNumber, metresPer } from "../measures";
import { distanceUnitSchema, type DistanceUnit } from "../profile";
import {
  effortSchema,
  RUN_CLIMB_METERS_MAX,
  RUN_METERS_MAX,
  RUN_SECONDS_MAX,
  RUN_TITLE_MAX,
  runSources,
} from "../runs";
import { itemFlagSchema, type VerdictValue } from "../verdicts";
import { bandIdSchema } from "./bands";
import {
  apiIdSchema,
  apiSchemaNames,
  limitSchema,
  namedByScope,
  pagesByScope,
  type ApiSchemaNames,
} from "./reads";

/**
 * The most pieces a kit holds. `feed/inputs.ts`' `MAX_KIT_ITEMS` is the
 * source, in a module this contract cannot import; a test pins the two
 * until it moves to `lib` (#2032).
 */
export const KIT_MAX = 40;

/**
An IANA zone's name at its longest.
*/
const ZONE_MAX = 64;

/**
A device's credit line at its longest: "Garmin" and a model.
*/
const DEVICE_MAX = 80;

/**
`https://app.dialed.run/kit/` and an id, with room.
*/
const ENTRY_URL_MAX = 80;

/**
`2026-03-03T06:42:00-05:00`'s length: the API writes no longer start.
*/
const START_LENGTH = 25;

/**
A date or an instant a query gives, at its longest: an instant with a
fraction and an offset.
*/
const WHEN_MAX = 40;

const DAY_S = 86_400;

/**
 * A run cursor's length: a ten-digit start, a dot and a 26-character id
 * in base64, unpadded. Its text is digits, a dot and a ULID's characters,
 * none of which encodes to `+` or `/`, so it is letters and digits alone.
 */
export const RUN_CURSOR_LENGTH = 50;

/**
The digits a cursor's start is padded to.
*/
const START_DIGITS = 10;

/**
 * Each verdict's wire word (design 130): fixed for v1, and not the
 * stored tokens. Typed over the scale's values, so a sixth verdict does
 * not compile without a word.
 */
export function verdictWords() {
  return {
    [-2]: "way_cold",
    [-1]: "a_bit_cold",
    0: "dialed",
    1: "a_bit_warm",
    2: "way_warm",
  } as const satisfies Record<VerdictValue, string>;
}

/**
Each wire word's verdict: `verdictWords` read back.
*/
export function verdictValues() {
  return {
    way_cold: -2,
    a_bit_cold: -1,
    dialed: 0,
    a_bit_warm: 1,
    way_warm: 2,
  } as const satisfies Record<
    ReturnType<typeof verdictWords>[VerdictValue],
    VerdictValue
  >;
}

/**
 * A run's sort key as a cursor: its start, padded so every cursor is one
 * length, a dot and its id, in base64, unpadded.
 */
export function runCursorOf(startedAt: number, id: string): string {
  const start = String(startedAt).padStart(START_DIGITS, "0");
  return btoa(`${start}.${id}`).replaceAll("=", "");
}

/**
 * A `cursor` as a run query gives it, as the sort key it names. One the
 * API did not make is refused as `cursor` (a 400).
 */
export function runCursorSchema() {
  return z
    .string()
    .length(RUN_CURSOR_LENGTH)
    .regex(/^[A-Za-z\d]+$/u)
    .transform((cursor) => atob(cursor).split("."))
    .pipe(
      z.tuple([
        z.string().length(START_DIGITS).regex(/^\d+$/u).transform(Number),
        apiIdSchema(),
      ]),
    )
    .transform(([startedAt, id]) => ({ startedAt, id }));
}

/**
 * A date or an instant as a query gives it, in unix seconds. `edge` says
 * which end of a range it bounds: a bare date is its whole UTC day, so it
 * starts a range at the day's first second and ends one at its last; an
 * instant with a fraction starts a range at the next whole second and
 * ends one at the last. The fraction is read from the text: `Date.parse`
 * keeps three of its digits, and `.000001` is past the second all the
 * same.
 */
export function whenSchema(edge: "from" | "through") {
  // Each end's own reading, by name: the second of a day it stands for,
  // and whether a fraction moves it to the next second.
  const { daySecond, isNextPastFraction } = {
    from: { daySecond: 0, isNextPastFraction: true },
    through: { daySecond: DAY_S - 1, isNextPastFraction: false },
  }[edge];
  const day = z.iso
    .date()
    .transform((date) => Date.parse(date) / 1000 + daySecond);
  const instant = z.iso
    .datetime({ offset: true })
    .max(WHEN_MAX)
    .transform((at) => {
      const second = Math.floor(Date.parse(at) / 1000);
      return isNextPastFraction && /\.\d*[1-9]/u.test(at) ? second + 1 : second;
    });
  return z.union([day, instant]);
}

/**
 * `/v1/pieces/{pieceId}/runs`' query: `asOf` caps the runs at a date
 * (through the end of that UTC day) or an instant; `since` starts them.
 */
export function pieceRunsQueryShape() {
  return {
    asOf: whenSchema("through").optional(),
    since: whenSchema("from").optional(),
    cursor: runCursorSchema().optional(),
    limit: limitSchema().optional(),
  };
}

/**
 * `/v1/runs`' query: a window from `from` through `to`, and `since`,
 * which starts it too (the later of the two holds).
 */
export function runsQueryShape() {
  return {
    from: whenSchema("from").optional(),
    to: whenSchema("through").optional(),
    since: whenSchema("from").optional(),
    cursor: runCursorSchema().optional(),
    limit: limitSchema().optional(),
  };
}

/**
 * A run's measures, each held to what a run at its writers' bound
 * (`../runs`) answers in the member's unit, so a run the app stored is
 * one the API can answer. A distance's bound is the whole unit at or
 * past its own, which the hundredth the API rounds to cannot pass; a
 * climb's is the measures door's own rounding of the bound.
 */
function distanceIn(unit: DistanceUnit) {
  return z
    .number()
    .min(0)
    .max(Math.ceil(RUN_METERS_MAX / metresPer(unit)));
}

function seconds() {
  return z.number().int().min(0).max(RUN_SECONDS_MAX);
}

function climbIn(unit: DistanceUnit) {
  return z
    .number()
    .int()
    .min(0)
    .max(Number(gainNumber(RUN_CLIMB_METERS_MAX, unit).value));
}

/**
 * A run's band, or none: which band, and where it came from. `source` is
 * the scope's to say: the weather at the run, or the runner's own pick.
 */
function bandShape<Source extends z.ZodType>(source: Source) {
  return z.strictObject({ id: bandIdSchema(), source }).nullable();
}

/**
A kit's piece under every scope: which piece it is, and its name.
*/
function pieceShape() {
  return { id: apiIdSchema(), name: z.string().max(GARMENT_NAME_MAX) };
}

/**
 * A run's members under every scope (design 346 §Endpoints), its kit
 * made of `piece`. `startedAt` is written in `timeZone` with its offset,
 * or in UTC when there is none or that offset has seconds; `entryUrl` is
 * present on a `public` run alone. `shared_and_public` narrows three of
 * them (`sharedShape`).
 */
function runShape<Piece extends z.ZodType>(piece: Piece) {
  const { mi, km } = distanceUnitSchema.enum;
  return {
    id: apiIdSchema(),
    startedAt: z.iso.datetime({ offset: true }).max(START_LENGTH),
    timeZone: z.string().max(ZONE_MAX).nullable(),
    distance: z.strictObject({ mi: distanceIn(mi), km: distanceIn(km) }),
    durationS: seconds(),
    movingS: seconds().nullable(),
    elevation: z.strictObject({ m: climbIn(km), ft: climbIn(mi) }).nullable(),
    indoor: z.boolean(),
    band: bandShape(z.enum(["observed", "manual"])),
    verdict: z.enum(Object.values(verdictWords())).nullable(),
    kit: z.array(piece).max(KIT_MAX),
    // Who may see the run's kit: its runner alone, signed-in runners,
    // or the open web.
    visibility: z.enum(["private", "shared", "public"]),
    entryUrl: z.url().max(ENTRY_URL_MAX).optional(),
    source: z.enum(runSources),
    device: z.string().max(DEVICE_MAX).nullable(),
  };
}

/**
 * A run under `everything`: every member, and the three only its runner
 * sees in the app. Its title comes after its zone, its effort after
 * `indoor`, and each piece of its kit has its flag.
 */
function ownShape() {
  const piece = z.strictObject({
    ...pieceShape(),
    flag: itemFlagSchema.nullable(),
  });
  const { id, startedAt, timeZone, band, ...rest } = runShape(piece);
  const { distance, durationS, movingS, elevation, indoor, ...last } = rest;
  return {
    id,
    startedAt,
    timeZone,
    title: z.string().max(RUN_TITLE_MAX),
    distance,
    durationS,
    movingS,
    elevation,
    indoor,
    effort: effortSchema.nullable(),
    band,
    ...last,
  };
}

/**
 * A run under `shared_and_public`: what another signed-in runner sees of
 * a shared kit in the app (owner, 2026-12-18 and 2026-12-19). It has no
 * `title` (D-197), no `effort` and no piece's `flag`. Its `movingS` and
 * `elevation` are always `null`, and its `band` is the weather's at the
 * run or none, never the runner's own pick: the app shows another runner
 * none of the three on a shared kit.
 */
function sharedShape() {
  return {
    ...runShape(z.strictObject(pieceShape())),
    movingS: z.null(),
    elevation: z.null(),
    band: bandShape(z.literal("observed")),
  };
}

/**
 * Each scope's run, named for the document. Each is strict, so
 * `shared_and_public` refuses what only `everything` answers.
 */
export function runSchemas(names: ApiSchemaNames = apiSchemaNames()) {
  return namedByScope(names, "RunRecord", {
    everything: z.strictObject(ownShape()),
    shared_and_public: z.strictObject(sharedShape()),
  });
}

type RunSchemas = ReturnType<typeof runSchemas>;

/**
A run as the API builds it under `everything`: every member.
*/
export type ApiRun = z.infer<RunSchemas["everything"]>;

/**
 * A run as the API builds it under `shared_and_public`: without its
 * title, its effort and its pieces' flags, its moving time and climb
 * `null`, and its band the weather's alone.
 */
export type ApiSharedRun = z.infer<RunSchemas["shared_and_public"]>;

/**
 * A clock's offset from the name `Intl` gives it: `GMT-05:00` is
 * `-05:00`. A clock at UTC is `GMT+00:00` in one runtime and `GMT` alone
 * in another, and `+00:00` from either.
 */
export function offsetOf(zoneName: string): string {
  const offset = zoneName.replace("GMT", "");
  return offset === "" ? "+00:00" : offset;
}

/**
 * A run's start as the API writes it: on the clock of `timeZone`, with
 * that clock's offset (`2026-03-03T06:42:00-05:00`), or in UTC
 * (`2026-03-03T11:42:00Z`) for a run with no zone. A clock whose offset
 * has seconds (Monrovia's until 1972, `-00:44:30`) is written in UTC
 * too: an offset is hours and minutes, and rounding one would name
 * another instant.
 */
export function apiStart(
  seconds: number,
  timeZone: string | undefined,
): string {
  const at = new Date(seconds * 1000);
  const utc = at.toISOString().replace(".000Z", "Z");
  if (timeZone === undefined) return utc;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "longOffset",
  }).formatToParts(at);
  const named = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    String(named[type]);
  const date = `${part("year")}-${part("month")}-${part("day")}`;
  const time = `${part("hour")}:${part("minute")}:${part("second")}`;
  const local = `${date}T${time}${offsetOf(part("timeZoneName"))}`;
  return local.length === START_LENGTH ? local : utc;
}

/**
A page of runs, newest first, by scope, over `runs`.
*/
export function runsPageSchemas(runs: RunSchemas = runSchemas()) {
  return pagesByScope(runs, RUN_CURSOR_LENGTH);
}
