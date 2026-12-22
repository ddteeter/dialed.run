/**
 * Weather — one section of the shared contracts, re-exported whole by
 * `../contracts.ts`. Import from there, not from here.
 */
import { z } from "zod";

import { isTimeZone } from "../dates";
import { celsius, textUpTo } from "../sized";

// ---- Weather --------------------------------------------------------------

/**
Twice the longest IANA zone name: no zone `Intl` knows is longer.
*/
export const ZONE_NAME_MAX = 64;

/**
 * The readings of an hour's weather, for every shape that holds them. Each
 * is held to more than any hour on record: wind to 1,000 km/h and rain to
 * 5,000 mm, and the provider's words for the sky to 500 characters,
 * several times its longest list of them.
 */
export function weatherReadingShape() {
  return {
    tempC: celsius(),
    feelsLikeC: celsius(),
    humidity: z.number().min(0).max(100),
    windKph: z.number().min(0).lte(1000),
    precipMm: z.number().min(0).lte(5000),
    condition: textUpTo(500),
  };
}

/**
An hour's weather.
*/
export const weatherObservationSchema = z.object({
  ...weatherReadingShape(),
  /**
   * The IANA zone of the place observed, as the provider names it (R-96).
   *
   * Optional, and additive: a manual observation has none, and neither
   * does anything cached before the column existed. Refined rather than
   * any string, because an invalid zone does not fail here — it throws
   * inside `Intl` at render time, on every screen that shows the run.
   */
  timeZone: textUpTo(ZONE_NAME_MAX).refine(isTimeZone).optional(),
});
export type WeatherObservation = z.infer<typeof weatherObservationSchema>;

/**
 * R2b's second pick (design round 26, item 2): the sky a runner says they
 * ran under, when the weather gave up on a run. Stored beside the band in
 * `manual_conditions.sky`, in the order the sheet offers them, driest
 * first. Like the band, it is excluded from every aggregate.
 */
export const manualSkies = ["dry", "damp", "rain", "snow"] as const;
export const manualSkySchema = z.enum(manualSkies);
export type ManualSky = z.infer<typeof manualSkySchema>;

/**
 * What a place is like in a season, rather than on a day.
 *
 * Means over the provider's statistical period, not a single reading: a
 * mild January 15th in Minneapolis is weather, and choosing a starter
 * wardrobe from it would be choosing from noise.
 */
export interface ClimateNormals {
  /**
  Mean daily low across the coldest part of the year, °C.
  */
  winterLowC: number;
  /**
  Mean daily high across the warmest part of the year, °C.
  */
  summerHighC: number;
}

/**
 * Where a runner runs, as O1 leaves it: coordinates when the browser was
 * allowed to say, otherwise the label they typed. Either is enough for
 * the provider to find the place (R-59) — a typed "Omaha, NE" resolves
 * upstream, so refusing geolocation no longer costs the starter list its
 * ordering. Never both: coordinates are the better answer when present.
 */
export type ClimatePlace =
  | { kind: "coordinates"; lat: number; lng: number }
  | { kind: "label"; label: string };

export interface WeatherProvider {
  /**
  Historical/near-past conditions at a time+place (for imports).
  */
  observation(lat: number, lng: number, at: Date): Promise<WeatherObservation>;
  /**
  Seasonal normals at a place, for choosing a starter wardrobe (O3).
  */
  climateNormals(place: ClimatePlace): Promise<ClimateNormals>;
  /**
  Forecast at a future time+place (for the call, post-MVP).
  */
  forecast(lat: number, lng: number, at: Date): Promise<WeatherObservation>;
}

/**
 * Where a typed place is, and what Find calls it (#967). `address` is
 * Find's name for the city ("Portland, OR, United States"), not the
 * runner's text: a bare "Portland" has more than one answer, and this is
 * the one that was picked (PR #102 review).
 */
export interface ResolvedPlace {
  lat: number;
  lng: number;
  address: string;
}
