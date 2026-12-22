import { sql } from "drizzle-orm";

import {
  weatherForecasts,
  weatherObservations,
} from "../../../src/db/schema-weather";
import { newUlid } from "../../../src/lib/ids";
import { nowSeconds } from "../../../src/lib/now";
import { withLocalDb } from "../local-db";

/**
 * The weather of every seeded run and forecast hour. No endpoint can make
 * a past hour's reading, and a local Worker has no provider key, so these
 * rows are the one thing scenarios share that is written straight to the
 * weather cache. The app then attaches them as it would any cached hour.
 */

const HOUR_S = 3600;

/**
 * Where every seeded runner lives: Duluth, at the cache's two places. No
 * other spec seeds weather here, so none of theirs is overwritten.
 */
export const SEED_HOME = {
  address: "Duluth, MN, United States",
  lat: 46.79,
  lng: -92.1,
  timeZone: "America/Chicago",
} as const;

/**
 * 63 °F and dry, feels like. Your conditions counts runs within 3 °C in
 * the same kind of weather, wherever they were, so this is further than
 * that from what the feed and Call specs seed.
 */
const READING = {
  tempC: 18,
  feelsLikeC: 17,
  humidity: 60,
  windKph: 10,
  precipMm: 0,
  condition: "clear",
} as const;

/**
The cache cells at home for every hour from one instant to another.
*/
function cellsBetween(from: number, to: number) {
  const first = Math.floor(from / HOUR_S);
  const last = Math.floor(to / HOUR_S);
  return Array.from({ length: last - first + 1 }, (_, index) => ({
    latR: SEED_HOME.lat,
    lngR: SEED_HOME.lng,
    hourBucket: first + index,
  }));
}

/**
The readings a run from `from` to `to` attaches.
*/
export async function seedPastWeather(from: number, to: number): Promise<void> {
  await withLocalDb(async ({ weather }) => {
    for (const cell of cellsBetween(from, to)) {
      await weather
        .insert(weatherObservations)
        .values({
          id: newUlid(),
          ...cell,
          ...READING,
          timeZone: SEED_HOME.timeZone,
          source: "visualcrossing",
          fetchedAt: nowSeconds(),
        })
        // An hour an earlier scenario seeded holds this same reading.
        .onConflictDoNothing();
    }
  });
}

/**
 * The forecast at home from yesterday to two days ahead, which covers "now"
 * and any hour today or tomorrow the Call can be asked about. It is served
 * for an hour from now, as a fetched one is.
 */
export async function seedForecast(): Promise<void> {
  const now = nowSeconds();
  const cells = cellsBetween(now - 24 * HOUR_S, now + 48 * HOUR_S);
  await withLocalDb(async ({ weather }) => {
    for (const cell of cells) {
      await weather
        .insert(weatherForecasts)
        .values({
          ...cell,
          ...READING,
          timeZone: SEED_HOME.timeZone,
          fetchedAt: now,
        })
        .onConflictDoUpdate({
          target: [
            weatherForecasts.latR,
            weatherForecasts.lngR,
            weatherForecasts.hourBucket,
          ],
          set: { fetchedAt: sql`excluded.fetched_at` },
        });
    }
  });
}
