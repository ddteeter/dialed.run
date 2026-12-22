/**
 * The Call on the wire (design 378 §C): `GET /v1/call`, what the web's Call
 * tab draws, as plain data. Every sentence is the engine's own, so the two
 * cannot word a Call differently; a measured line comes drawn (`shown`)
 * and as a screen reader says it (`said`).
 */
import { z } from "zod";

import { GARMENT_BRAND_MAX, GARMENT_NAME_MAX } from "../garments";
import { tempUnitSchema } from "../profile";
import { effortSchema } from "../runs";
import { celsius, COUNT_MAX, listUpTo, textUpTo } from "../../sized";
import { apiIdSchema } from "./reads";

/**
The longest sentence the engine writes, a piece's name or two in it, with room.
*/
const SENTENCE_MAX = 1000;

/**
A piece as the closet names it: its brand, a space and its name.
*/
const PIECE_LABEL_MAX = GARMENT_BRAND_MAX + 1 + GARMENT_NAME_MAX;

/**
A clock time's length, "06:15".
*/
const CLOCK_LENGTH = 5;

/**
A year of days: longer than any window a match widens to.
*/
const WINDOW_MAX = 366;

/**
 * The 5 °C bands between the coldest and the warmest a temperature is
 * taken to be.
 */
const BANDS_MAX = 61;

/**
The days the Call is asked for (`call/ask`'s, which a test holds this to).
*/
const callDays = ["today", "tomorrow"] as const;

/**
 * `/v1/call`'s query, each left out for the web's default: the day, a
 * quarter hour on the runner's clock or `now`, and the effort. The web
 * drops one it cannot read; here it is a 400.
 */
export function callQueryShape() {
  return {
    day: z.enum(callDays).optional(),
    at: z
      .string()
      .max(CLOCK_LENGTH)
      .regex(/^(?:now|(?:[01]\d|2[0-3]):(?:00|15|30|45))$/u)
      .optional(),
    effort: effortSchema.optional(),
  };
}

function sentence() {
  return textUpTo(SENTENCE_MAX);
}

function countSchema() {
  return z.number().int().min(0).max(COUNT_MAX);
}

function lineSchema() {
  return z.strictObject({ shown: sentence(), said: sentence() });
}

/**
 * YOUR COVERAGE: each band in the runner's range and the verdicts counted
 * in it.
 */
function coverageSchema() {
  return listUpTo(
    z.strictObject({
      bandFloorC: celsius(),
      label: sentence(),
      said: sentence(),
      verdicts: countSchema(),
    }),
    BANDS_MAX,
  );
}

/**
One piece of the kit, and the evidence it is worn on.
*/
function kitPieceSchema() {
  return z.strictObject({
    pieceId: apiIdSchema(),
    name: textUpTo(PIECE_LABEL_MAX).optional(),
    line: lineSchema(),
  });
}

/**
"Why not the X?", and its answer.
*/
function whyNotSchema() {
  return z.strictObject({
    pieceId: apiIdSchema(),
    question: sentence(),
    answer: sentence(),
  });
}

/**
 * Below the verdict threshold: how many are still to log before the first
 * Call.
 */
function countStateSchema() {
  return z.strictObject({
    state: z.literal("count"),
    title: sentence(),
    remaining: countSchema(),
    noun: sentence(),
    // Whether the runner has given any verdict, counted or not.
    hasVerdicts: z.boolean(),
    coverage: coverageSchema(),
  });
}

/**
 * The Call for the hour asked. `reading`, and `runners`, are left out with
 * no forecast, when `noForecast` says so in place of `title`.
 */
function callStateSchema() {
  const line = lineSchema();
  const clock = z.string().max(CLOCK_LENGTH);
  return z.strictObject({
    state: z.literal("call"),
    title: line,
    body: line.optional(),
    noForecast: line.optional(),
    verb: sentence(),
    pieces: listUpTo(kitPieceSchema(), COUNT_MAX),
    paragraph: sentence().optional(),
    whyNots: listUpTo(whyNotSchema(), COUNT_MAX),
    day: z.enum(callDays),
    at: clock,
    usual: clock.optional(),
    // The hour is read in UTC, the runner's zone being unknown.
    inUtc: z.boolean(),
    effort: effortSchema,
    temperatureUnit: tempUnitSchema,
    reading: z.strictObject({ feels: line, air: line }).optional(),
    // How many runners matched the hour's conditions, and how many of
    // them dialed it.
    runners: z
      .strictObject({
        matched: countSchema(),
        dialed: countSchema(),
        windowDays: z.number().int().min(1).max(WINDOW_MAX),
      })
      .optional(),
    coverage: coverageSchema(),
  });
}

/**
`GET /v1/call`: the count, or the Call, by `state`.
*/
export function apiCallSchema() {
  return z.strictObject({
    data: z.discriminatedUnion("state", [
      countStateSchema(),
      callStateSchema(),
    ]),
  });
}
