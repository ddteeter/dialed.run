/**
 * Conditions for the feed lane, assembled from the weather module's cache
 * reads (design 173). Only `modules/weather` touches `dialed-weather`
 * (docs/architecture.md); this file decides which cells a run touched and
 * what its conditions are, and asks weather for the rows. The cache-key
 * shape (lat/lng rounded to 2dp + hour bucket) is the frozen contract in
 * docs/contracts.md, not this file.
 *
 * dialed-core and dialed-weather are separate D1 databases, so there is no
 * SQL join: observations are resolved by unique-index seeks on
 * (lat_r, lng_r, hour_bucket), never by scanning dialed-weather.
 *
 * Pure classification/formatting helpers (precipClassOf, bandFloorC,
 * bandLabel, formatTemp) live in lib/contracts/temperature.ts, not here — this file
 * reaches `env` through the weather barrel, and a route component that
 * value-imports anything from an env-touching file breaks the client build
 * (Vite/Rolldown must resolve `cloudflare:workers` even for bindings the
 * component never uses).
 */
import { inArray } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { runs } from "../../../db/schema-core";
import { readInChunks } from "../../../lib/chunked";
import { pointSpan } from "../../../lib/contracts";
import type { Conditions, WeatherObservation } from "../../../lib/contracts";
import { captureException } from "../../ops/sentry";
import {
  conditionsForRuns,
  forecastFor,
  isWeatherBudgetSpent,
} from "../../weather";
import type { ForecastFetch } from "../../weather";

/** The core D1 handle. Callers hold their own — consensus takes one as
 * an argument so the cron can pass a non-request binding. */
type CoreDb = DrizzleD1Database;

export { pointSpan } from "../../../lib/contracts";
export type { Conditions, ConditionsSpan } from "../../../lib/contracts";

/**
 * A batch of runs' conditions, by run id. The derivation is the weather
 * module's (`weather/run-conditions.ts`, design 189), which also writes the
 * copy the consensus reads; the feed keeps its old name for it.
 */
export const observationsForRuns = conditionsForRuns;

/**
 * Resolve observations for a set of entries, by way of their runs.
 *
 * The two steps exist because `DIALED_CORE` and `DIALED_WEATHER` are
 * separate databases and D1 cannot join across them (CLAUDE.md law 8c), so
 * the entry -> run -> observation walk is assembled in code. Three call
 * sites had it copy-pasted — consensus, the verdict band counts, and the
 * item wear stat — which is three chances to forget that `lat`/`lng` can be
 * null or that the run select needs `startedAt` for the cache key.
 */
export async function observationsForEntries(
  database: CoreDb,
  entries: readonly { runId: string }[],
): Promise<Map<string, Conditions>> {
  // In chunks: the list can be a whole consensus window of entries, and
  // D1 refuses more than 100 bound parameters in one statement.
  const rows = await readInChunks(
    entries.map((entry) => entry.runId),
    (runIds) =>
      database
        .select({
          id: runs.id,
          lat: runs.lat,
          lng: runs.lng,
          startedAt: runs.startedAt,
          durationS: runs.durationS,
        })
        .from(runs)
        .where(inArray(runs.id, runIds)),
  );
  return conditionsForRuns(rows);
}

/**
 * Where the viewer's reading for now comes from: `weather`'s forecast path
 * under their own budget (design 306), and where a failure is told. A
 * parameter rather than an import, so a test can hand in a fetch that
 * fails and see what is reported.
 */
export interface NowReading {
  fetch: ForecastFetch;
  report: (error: unknown) => void;
}

/**
 * The viewer's reading, each provider call counted against their budget,
 * and a provider that fails reported with who was looking (law 7).
 * `report` is a parameter so a test can see what is told.
 */
export function nowReadingFor(
  viewerId: string,
  report: typeof captureException = captureException,
): NowReading {
  return {
    fetch: forecastFor(viewerId),
    report: (error) => {
      report(error, { userId: viewerId, surface: "conditions-now" });
    },
  };
}

/**
 * The viewer's conditions now at their place: the reading for this hour
 * from `weather`'s forecast cache, or one provider call when it has none
 * under an hour old (design 306). Never the observation cache, which only
 * holds an hour two hours after it ends (D-156).
 *
 * **Degrade, don't fail** (law 5). A spent budget or a provider that fails
 * answers undefined, which the screen already says as "No weather yet":
 * not knowing the weather is a different statement from nobody running in
 * it. Only the provider's failure is reported; a spent budget is the
 * budget working.
 */
export async function currentConditions(
  lat: number,
  lng: number,
  nowEpochSeconds: number,
  now: NowReading,
): Promise<Conditions | undefined> {
  let reading: WeatherObservation;
  try {
    reading = await now.fetch(lat, lng, new Date(nowEpochSeconds * 1000));
  } catch (error) {
    if (!isWeatherBudgetSpent(error)) now.report(error);
    return undefined;
  }
  return {
    tempC: reading.tempC,
    feelsLikeC: reading.feelsLikeC,
    precipMm: reading.precipMm,
    condition: reading.condition,
    windKph: reading.windKph,
    source: "visualcrossing",
    ...(reading.timeZone !== undefined && { timeZone: reading.timeZone }),
    // A live reading is one hour by construction — this answers "what is
    // it like there now", not "what was a run like". The span is that one
    // hour, so a viewer's conditions compare against a runner's the same
    // way whichever side they are on.
    span: pointSpan(reading.tempC, reading.feelsLikeC),
  };
}

/**
 * The viewer's current conditions when both coordinates are known, and
 * nothing when either is not.
 *
 * The picker asks for a location it may not have — a browser can refuse
 * geolocation — and shows the whole closet when it gets nothing back.
 * That decision lives here rather than in `functions.ts`, which no test
 * can import (R-41).
 */
export async function conditionsAt(
  lat: number | undefined,
  lng: number | undefined,
  nowEpochSeconds: number,
  now: NowReading,
): Promise<Conditions | undefined> {
  return lat === undefined || lng === undefined
    ? undefined
    : currentConditions(lat, lng, nowEpochSeconds, now);
}
