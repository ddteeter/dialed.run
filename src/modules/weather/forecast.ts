/**
 * The reading for a place now, or for an hour still to come (design 306):
 * what the Conditions consensus matches on, and what the Call will ask
 * for, from a cache of its own.
 *
 * **Never the observation cache** (D-156). `weather_observations` holds an
 * hour only once it has settled and keeps it for good, because a run's
 * conditions are that hour's weather. A reading for an hour in progress is
 * partly forecast and will be revised, so it lives in `weather_forecasts`
 * and is refreshed: a row is served while it is under an hour old, and
 * asked for again after that. Keyed like the observation cache, so one
 * provider call serves every runner in the cell for the hour.
 */
import { and, eq, gt, lt, sql } from "drizzle-orm";

import { weatherForecasts } from "../../db/schema-weather";
import { weatherDb } from "../../env";
import type { WeatherObservation } from "../../lib/contracts";
import { nowSeconds } from "../../lib/now";
import { deleteInBatches } from "../../lib/sql/batched-delete";
import { orSqlNull } from "../../lib/sql/sql-null";
import { runnerWeatherBudget } from "./budget";
import type { SpendWeatherCall } from "./budget";
import { weatherProvider } from "./provider";
import { cacheKeyFor, hourBucketFor, toWeatherObservation } from "./store";
import type { CacheKey } from "./store";

/**
How old a stored reading may be and still be served, in seconds.
*/
export const FORECAST_MAX_AGE_S = 60 * 60;

type ForecastRow = typeof weatherForecasts.$inferSelect;

/**
The stored reading at this cell and hour, if it is young enough to serve.
*/
async function freshForecastRow(
  key: CacheKey,
  now: number,
): Promise<ForecastRow | undefined> {
  const [row] = await weatherDb()
    .select()
    .from(weatherForecasts)
    .where(
      and(
        eq(weatherForecasts.latR, key.latR),
        eq(weatherForecasts.lngR, key.lngR),
        eq(weatherForecasts.hourBucket, key.hourBucket),
        gt(weatherForecasts.fetchedAt, now - FORECAST_MAX_AGE_S),
      ),
    )
    .limit(1);
  return row;
}

/**
 * The fetched reading, stored at its key. A row already there is replaced
 * only by a newer fetch, so a slow request that lost a race never puts an
 * older reading back over a fresher one.
 */
async function storeForecast(
  key: CacheKey,
  observation: WeatherObservation,
  fetchedAt: number,
): Promise<void> {
  const reading = {
    tempC: observation.tempC,
    feelsLikeC: observation.feelsLikeC,
    humidity: observation.humidity,
    windKph: observation.windKph,
    precipMm: observation.precipMm,
    condition: observation.condition,
    fetchedAt,
  };
  await weatherDb()
    .insert(weatherForecasts)
    .values({ ...key, ...reading, timeZone: observation.timeZone })
    .onConflictDoUpdate({
      target: [
        weatherForecasts.latR,
        weatherForecasts.lngR,
        weatherForecasts.hourBucket,
      ],
      // A refresh that names no zone clears the old one rather than
      // keeping it: drizzle drops an `undefined` set-value.
      set: { ...reading, timeZone: orSqlNull(observation.timeZone) },
      setWhere: lt(weatherForecasts.fetchedAt, fetchedAt),
    });
}

/**
 * The reading at a place for the hour `at` falls in: the stored one while
 * it is under an hour old, otherwise one provider call for the moment
 * `at`, which `spend` counts first (`./budget`). A stored hour costs
 * nothing.
 *
 * Throws what `spend` and the provider throw: a spent budget or an
 * unavailable provider is the caller's to degrade from (law 5).
 */
export async function forecast(
  lat: number,
  lng: number,
  at: Date,
  spend: SpendWeatherCall,
): Promise<WeatherObservation> {
  const key = cacheKeyFor(lat, lng, at);
  const stored = await freshForecastRow(key, nowSeconds());
  if (stored) return toWeatherObservation(stored);
  const observation = await weatherProvider().forecast(
    await spend(),
    lat,
    lng,
    at,
  );
  await storeForecast(key, observation, nowSeconds());
  return observation;
}

/**
A reading for one place and hour: what `forecastFor` hands out.
*/
export type ForecastFetch = (
  lat: number,
  lng: number,
  at: Date,
) => Promise<WeatherObservation>;

/**
 * A runner's readings, each provider call counted against their day's
 * budget (SA-M13): the door the Conditions consensus, and later the Call,
 * reach this path by.
 */
export function forecastFor(userId: string): ForecastFetch {
  const spend = runnerWeatherBudget(userId);
  return (lat, lng, at) => forecast(lat, lng, at, spend);
}

/**
Rows per delete in the hourly sweep, and statements per firing at most.
*/
const FORECAST_SWEEP_BATCH = 500;
const FORECAST_SWEEP_PASSES = 20;

/**
 * Every reading for an hour that has ended, gone: nothing asks for one.
 * The hourly `weather-retry` cron's step, through the `hour_bucket` index,
 * a bounded number of batches a firing. Re-runnable (law 1): a second
 * pass finds nothing past the cutoff.
 */
export async function sweepForecasts(
  now = nowSeconds(),
  batch = FORECAST_SWEEP_BATCH,
  passes = FORECAST_SWEEP_PASSES,
): Promise<void> {
  const db = weatherDb();
  const cutoff = hourBucketFor(new Date(now * 1000));
  await deleteInBatches(
    async () => {
      // One statement: the table has no id column, so the batch is the
      // first `batch` rowids past the cutoff.
      const result = await db.run(
        sql`DELETE FROM ${weatherForecasts} WHERE rowid IN (SELECT rowid FROM ${weatherForecasts} WHERE ${weatherForecasts.hourBucket} < ${cutoff} LIMIT ${batch})`,
      );
      return result.meta.changes;
    },
    batch,
    passes,
  );
}
