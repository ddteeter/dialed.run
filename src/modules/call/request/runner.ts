/**
 * What the Call knows about the runner apart from their runs: the thermal
 * level they calibrated, and their home place for a forecast (design
 * 303). Read from `user_profiles`; a runner with no profile row has
 * neither.
 */
import { eq } from "drizzle-orm";
import { z } from "zod";

import { userProfiles } from "../../../db/schema-core";
import type { coreDb } from "../../../env";
import { latitudeSchema, longitudeSchema } from "../../../lib/contracts";
import type { CallRequest } from "../contract";

type CoreDb = ReturnType<typeof coreDb>;

/**
The runner's profile row, by its key: one row or none.
*/
export function runnerRowOf(db: CoreDb, runnerId: string) {
  return db
    .select({
      thermalLevel: userProfiles.thermalLevel,
      lat: userProfiles.lat,
      lng: userProfiles.lng,
      // The Call tab's units and clock, read with the rest of the row so
      // the tab asks the profile once (design 361).
      temp: userProfiles.tempUnit,
      distance: userProfiles.distanceUnit,
      timeZone: userProfiles.timeZone,
    })
    .from(userProfiles)
    .where(eq(userProfiles.userId, runnerId));
}

export type RunnerRow = Awaited<ReturnType<typeof runnerRowOf>>[number];

/**
 * The request's `runner`. The thermal level is absent until the runner
 * calibrates. `climateZone` is never set: nothing assigns a runner a zone
 * yet (design 303, Q3), and the scorer backs off to the rung that
 * needs none.
 */
export function runnerFrom(rows: readonly RunnerRow[]): CallRequest["runner"] {
  return { thermalLevel: rows[0]?.thermalLevel ?? undefined };
}

export interface Place {
  lat: number;
  lng: number;
}

/**
The runner's home place, or none: no profile row, or a place not set whole.
Its schema is built on call, so the coordinate bounds are not static
mutants of `lib/contracts/garments` (design 283).
*/
export function placeFrom(row: RunnerRow | undefined): Place | undefined {
  return z
    .object({ lat: latitudeSchema(), lng: longitudeSchema() })
    .safeParse(row).data;
}
