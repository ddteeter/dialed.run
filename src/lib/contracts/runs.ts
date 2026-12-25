/**
 * Runs — one section of the shared contracts, re-exported whole by
 * `../contracts.ts`. Import from there, not from here.
 */
import { z } from "zod";

import { LAST_SECOND } from "../sized";
import { latitudeSchema, longitudeSchema } from "./garments";

// ---- Runs -----------------------------------------------------------------

// `garmin`: imported through Garmin's API (plan 160), which is what earns
// the attribution line (G1). A file the runner uploads themselves is
// `file`, whatever device wrote it. `health`: sent by the iOS app from
// Apple Health (D-256), and never counted in published totals.
export const runSources = ["manual", "file", "garmin", "health"] as const;

/**
 * All the app sends of a Health workout (D-256): never its route, heart
 * rate, energy, cadence, power or the writing app's name.
 */
export const HEALTH_RUN_FIELDS = [
  "startedAt",
  "durationS",
  "distanceM",
  "indoor",
  "rpe",
  "lat",
  "lng",
  "externalId",
] as const;
export type HealthRunField = (typeof HEALTH_RUN_FIELDS)[number];

export const effortSchema = z.enum(["easy", "steady", "workout", "race"]);
// Who picked `runs.effort` (design G5): the watch's own perceived-effort
// rating, until the runner taps a chip on A3, after which it is theirs.
export const effortSources = ["watch", "runner"] as const;
// The 1–10 perceived-effort rating a watch asks for after a run. FIT
// stores it ×10 (`session.workout_rpe`); this is the rating itself.
export const rpeSchema = z.number().int().min(1).max(10);
/**
 * The latest start any run can have, in seconds: the last instant a
 * JavaScript `Date` holds, so every label can format it (SA-M31). A manual
 * run or a retime is held to "not in the future" as well, by its input.
 */
export const MAX_RUN_START = LAST_SECOND;

/**
 * The most a run is taken to be: a year of it, a hundred thousand
 * kilometres, and a thousand kilometres of climb. Past any run a person
 * makes, and small enough that every sum and label over them stays a
 * plain number.
 */
export const RUN_SECONDS_MAX = 31_622_400;
export const RUN_METERS_MAX = 100_000_000;
export const RUN_CLIMB_METERS_MAX = 1_000_000;

/**
 * A run's title at its longest: what the manual form takes, and so what
 * the read API answers.
 */
export const RUN_TITLE_MAX = 120;

export function runDraftSchema() {
  const durationAsk = "How many minutes did it take?";
  const distanceAsk = "How far did you go?";
  return z.object({
    // Messages are here, not in the form (§Forms & failure, "Error copy lives
    // in the schema"). They name the fix, not the rule: the manual-entry form
    // is the only place a human types these, and "Value out of range" tells
    // them nothing about what to do next. A parser filling this in gets the
    // same sentences, which is fine — nothing shows them to anyone.
    // The type carries the sentence (P2a-01), so every check on it says it:
    // a blank date is NaN, which fails `number` before `positive` is asked
    // (zod's own text is "Invalid input: expected number, received NaN"),
    // and a zero fails `positive` with the same words.
    startedAt: z
      .number({ error: "Pick when the run started." })
      .int()
      .positive()
      .max(MAX_RUN_START),
    durationS: z
      .number()
      .int()
      .positive(durationAsk)
      .lte(RUN_SECONDS_MAX, durationAsk),
    distanceM: z
      .number()
      .positive(distanceAsk)
      .lte(RUN_METERS_MAX, distanceAsk),
    lat: latitudeSchema().optional(),
    lng: longitudeSchema().optional(),
    indoor: z.boolean().default(false),
    effort: effortSchema.optional(),
    title: z
      .string()
      .min(1, "Give the run a title.")
      .max(
        RUN_TITLE_MAX,
        `Keep the title to ${String(RUN_TITLE_MAX)} characters.`,
      ),
    // Read from an uploaded file only (D-111). `durationS` is elapsed time and
    // keeps running through a pause; `movingS` is the time spent moving. An
    // indoor run and a manual one carry neither, and a file that cannot say
    // leaves them out rather than inventing a zero.
    movingS: z.number().int().positive().lte(RUN_SECONDS_MAX).optional(),
    elevationGainM: z
      .number()
      .nonnegative()
      .lte(RUN_CLIMB_METERS_MAX)
      .optional(),
    // Read from an uploaded file only, when the watch asked the runner how
    // hard it was (plan 160). Absent when it did not.
    rpe: rpeSchema.optional(),
  });
}
export type RunDraft = z.infer<ReturnType<typeof runDraftSchema>>;
export type Effort = z.infer<typeof effortSchema>;

/**
 * Each effort as a screen names it: A3's effort chips and the Call's
 * effort segment (Round 69, 366.4), typed in sentence case and drawn in
 * capitals by the mono step.
 */
export const effortWords: Readonly<Record<Effort, string>> = {
  easy: "Easy",
  steady: "Steady",
  workout: "Workout",
  race: "Race",
};

/**
The effort a watch's rating prefills (design G5, owner 2026-10-24): 1–4
easy, 5–6 steady, 7–8 workout, 9–10 race. Garmin's own `race` event type
is not read: a race can be run at any effort, and this is the runner's
answer to how hard it was.
*/
function effortOfRpe(rpe: number): Effort {
  if (rpe <= 4) return "easy";
  if (rpe <= 6) return "steady";
  if (rpe <= 8) return "workout";
  return "race";
}

/**
The run columns a watch's rating fills: the rating, the effort it
prefills, and that the watch chose it. Nothing when the watch did not ask,
so a run with no rating has no effort until the runner picks one.
*/
export function effortFromWatch(
  rpe: number | undefined,
): { rpe: number; effort: Effort; effortSource: "watch" } | undefined {
  return rpe === undefined
    ? undefined
    : { rpe, effort: effortOfRpe(rpe), effortSource: "watch" };
}

/**
 * What a parse read, filled in as it reads, so a parse that is refused
 * partway still says how far it got (#918). `nodes` is the tags and
 * attributes of a GPX or TCX; a FIT has none and leaves it unset.
 */
export interface ParseTally {
  nodes?: number;
}

/**
 * Every import path (file parser now; Polar/Fitbit later) produces this.
 * The import consumer hands a tally in and logs it beside the outcome; a
 * test that has no use for one leaves it out.
 */
export interface RunSource {
  readonly kind: "fit" | "gpx" | "tcx";
  parse(bytes: ArrayBuffer, tally?: ParseTally): Promise<RunDraft>;
}
