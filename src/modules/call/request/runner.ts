/**
 * What the Call knows about the runner apart from their runs: the thermal
 * level they calibrated, and their home place for a forecast (design
 * sprint-a7). Read from `user_profiles`; a runner with no profile row has
 * neither.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";

import { userProfiles } from "../../../db/schema-core";
import type { coreDb } from "../../../env";
import type { CallRequest } from "../contract";

type CoreDb = ReturnType<typeof coreDb>;

const profileColumns = {
  thermalLevel: userProfiles.thermalLevel,
  lat: userProfiles.lat,
  lng: userProfiles.lng,
};

/**
The runner's profile row, by its key: one row or none.
*/
export function runnerRowOf(db: CoreDb, runnerId: string) {
  return db
    .select(profileColumns)
    .from(userProfiles)
    .where(eq(userProfiles.userId, runnerId));
}

type RunnerRow = Awaited<ReturnType<typeof runnerRowOf>>[number];

/**
 * The request's `runner`. The thermal level is absent until the runner
 * calibrates. `climateZone` is never set: nothing assigns a runner a zone
 * yet (QUESTIONS.md, A7 Q3), and the scorer backs off to the rung that
 * needs none.
 */
export function runnerFrom(rows: readonly RunnerRow[]): CallRequest["runner"] {
  return { thermalLevel: rows[0]?.thermalLevel ?? undefined };
}

export interface Place {
  lat: number;
  lng: number;
}

const place = z.object({ lat: z.number(), lng: z.number() });

/**
The runner's home place, or none: no profile row, or a place not set whole.
*/
export function placeFrom(rows: readonly RunnerRow[]): Place | undefined {
  return place.safeParse(rows[0]).data;
}
