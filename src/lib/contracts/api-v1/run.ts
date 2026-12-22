/**
 * One run for the app, and the run it sends from Apple Health (design
 * 379). Temperatures are Celsius and distances metres; a value with
 * nothing to say is left out. Built on call, as every schema here is.
 */
import { z } from "zod";

import { CONDITIONS_SOURCES } from "../conditions";
import { latitudeSchema, longitudeSchema } from "../garments";
import {
  rpeSchema,
  RUN_METERS_MAX,
  RUN_SECONDS_MAX,
  runSources,
  type HealthRunField,
} from "../runs";
import { manualSkySchema, weatherReadingShape } from "../weather";
import { textUpTo } from "../../sized";
import { apiIdSchema } from "./reads";
import { verdictWords } from "./runs";

/**
A start as Health's clock writes it, with an offset and any fraction.
*/
const SENT_START_MAX = 40;

/**
A start on its own clock, with its offset: `2026-03-03T06:42:00-05:00`.
*/
const START_MAX = 25;

/**
A zone's or a device's name.
*/
const LABEL_MAX = 80;

/**
 * Where a run's conditions stand: `none`, an indoor run's; `pending`, on
 * their way; `attached`, the provider's; `manual`, the runner's own band;
 * `failed`, no place to ask about.
 */
function weatherStatusSchema() {
  return z.enum(["none", "pending", "attached", "manual", "failed"]);
}

export function oneRunSchema() {
  const verdict = z.enum(Object.values(verdictWords()));
  const conditions = z.strictObject({
    ...weatherReadingShape(),
    source: z.enum(CONDITIONS_SOURCES),
    sky: manualSkySchema.optional(),
  });
  const run = z.strictObject({
    id: apiIdSchema(),
    source: z.enum(runSources),
    startedAt: z.iso.datetime({ offset: true }).max(START_MAX),
    timeZone: textUpTo(LABEL_MAX).optional(),
    durationS: z.number().int().min(0).max(RUN_SECONDS_MAX),
    distanceM: z.number().min(0).max(RUN_METERS_MAX),
    indoor: z.boolean(),
    device: textUpTo(LABEL_MAX).optional(),
    weatherStatus: weatherStatusSchema(),
    canSetConditions: z.boolean(),
    hasPlace: z.boolean(),
    conditions: conditions.optional(),
    kitId: apiIdSchema().optional(),
    verdict: verdict.optional(),
  });
  return z.strictObject({ data: run });
}

/**
 * What the app sends of a Health workout: `HEALTH_RUN_FIELDS` and nothing
 * else (D-256). A route, a heart rate or an app's name is refused, not
 * dropped, so a build that sends one is found.
 */
export function healthRunBodySchema() {
  return z.strictObject({
    startedAt: z.iso.datetime({ offset: true }).max(SENT_START_MAX),
    durationS: z.number().int().positive().max(RUN_SECONDS_MAX),
    distanceM: z.number().positive().max(RUN_METERS_MAX),
    indoor: z.boolean().optional(),
    rpe: rpeSchema.optional(),
    lat: latitudeSchema().optional(),
    lng: longitudeSchema().optional(),
    externalId: z.uuid().max(36),
  } satisfies Record<HealthRunField, z.ZodType>);
}

/**
 * The run in the log: `runId` is its id, which is not the one sent when
 * `deduplicated`, so the app renames its own.
 */
export function savedHealthRunSchema() {
  return z.strictObject({
    data: z.strictObject({
      runId: apiIdSchema(),
      deduplicated: z.boolean(),
      weatherStatus: weatherStatusSchema(),
    }),
  });
}
