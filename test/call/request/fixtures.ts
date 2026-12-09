/**
 * Rows for the request's tests, written straight into their tables so a
 * test chooses each id, time and flag. The copy of a run's conditions is
 * never written here: `settled` runs the app's own two writers over
 * whatever was seeded, so every test reads the copy as production leaves
 * it.
 */
import { drizzle } from "drizzle-orm/d1";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../../src/db/schema-core";
import { env } from "../../../src/env";
import type { Audience, Effort } from "../../../src/lib/contracts";
import { newUlid } from "../../../src/lib/ids";
import type {
  CallConditions,
  ItemFlag,
} from "../../../src/modules/call/contract";
import type { RequestDeps } from "../../../src/modules/call/request/build";
import { makeObservation, NOW, syncRunConditions } from "../../feed/helpers";

export { makeManualBand, NOW, resetTables } from "../../feed/helpers";

function core() {
  return drizzle(env.DIALED_CORE);
}

const minted = { places: 0 };

/**
A place no other run in the file is at, so its weather is its own.
*/
function aPlace(): { lat: number; lng: number } {
  minted.places += 1;
  return { lat: 10 + minted.places / 100, lng: 20 + minted.places / 100 };
}

export async function aRunner(
  profile: {
    thermalLevel?: number;
    lat?: number;
    lng?: number;
  } = {},
): Promise<string> {
  const userId = newUlid();
  await core()
    .insert(userProfiles)
    .values({
      userId,
      username: `runner_${userId.slice(-8).toLowerCase()}`,
      ...profile,
    });
  return userId;
}

/**
A runner id with no profile row behind it.
*/
export function aStranger(): string {
  return newUlid();
}

export async function aGarment(garment: {
  userId: string;
  id?: string;
  category?: (typeof wardrobeItems.$inferInsert)["category"];
  layer?: (typeof wardrobeItems.$inferInsert)["layer"];
  retired?: boolean;
}): Promise<string> {
  const id = garment.id ?? newUlid();
  await core()
    .insert(wardrobeItems)
    .values({
      id,
      userId: garment.userId,
      category: garment.category ?? "top",
      layer: garment.layer,
      name: "A piece",
      retired: garment.retired ?? false,
      createdAt: NOW,
    });
  return id;
}

export interface LoggedRun {
  userId: string;
  id?: string;
  startedAt?: number;
  durationS?: number;
  effort?: Effort;
  /**
  How the run was logged. Not where its conditions came from.
  */
  logged?: (typeof runs.$inferInsert)["source"];
  /**
  The provider's feel for the starting hour, or `"none"` for no weather at all. 7 °C unless told.
  */
  feelsLikeC?: number | "none";
  precipMm?: number;
  /**
  Absent for a run with no kit at all.
  */
  kit?: {
    /**
    Absent for a kit not yet judged.
    */
    verdict?: number;
    audience?: Audience;
    pieces?: readonly { itemId: string; flag?: ItemFlag }[];
  };
}

/**
 * A run at a place of its own, with the provider's weather for its
 * starting hour and, if asked, a kit. Returns the run and where it was,
 * so a test can add a later hour's weather or a typed band.
 */
export async function aLoggedRun(
  run: LoggedRun,
): Promise<{ runId: string; lat: number; lng: number; startedAt: number }> {
  const runId = run.id ?? newUlid();
  const { lat, lng } = aPlace();
  const startedAt = run.startedAt ?? NOW;
  await core()
    .insert(runs)
    .values({
      id: runId,
      userId: run.userId,
      source: run.logged ?? "file",
      startedAt,
      durationS: run.durationS ?? 1800,
      distanceM: 5000,
      lat,
      lng,
      effort: run.effort,
      title: "A run",
    });
  const feelsLikeC = run.feelsLikeC ?? 7;
  if (feelsLikeC !== "none") {
    await makeObservation({
      lat,
      lng,
      startedAt,
      tempC: feelsLikeC,
      feelsLikeC,
      precipMm: run.precipMm ?? 0,
    });
  }
  if (run.kit !== undefined) {
    const entryId = newUlid();
    await core()
      .insert(outfitEntries)
      .values({
        id: entryId,
        runId,
        userId: run.userId,
        verdict: run.kit.verdict,
        audience: run.kit.audience ?? "runners",
        createdAt: startedAt + 3600,
      });
    const pieces = run.kit.pieces ?? [];
    for (const piece of pieces) {
      await core()
        .insert(outfitEntryItems)
        .values({ entryId, itemId: piece.itemId, flag: piece.flag });
    }
  }
  return { runId, lat, lng, startedAt };
}

/**
Writes every run's copy in core as settling it and saving its kit would have.
*/
export const settled = syncRunConditions;

/**
A dry hour at 7 °C: a forecast for a test that is not about the weather.
*/
/**
The request's deps for a test whose world writes no broken copy: a dropped
run fails the test, loudly, rather than going missing from the history.
*/
export const NO_DROPS: RequestDeps = {
  report: (dropped) => {
    throw new Error(`a counted run was dropped: ${dropped.runId}`);
  },
};

export const AN_HOUR: CallConditions = {
  kind: "forecast",
  tempC: 8,
  feelsLikeC: 7,
  precipMm: 0,
  windKph: 10,
};
