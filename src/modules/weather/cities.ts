/**
 * The cities a typed place could be (#967, design 343), from GeoNames'
 * `cities1000`, loaded into this module's database
 * (`scripts/load-cities.ts`). No provider call, so a lookup spends none
 * of a runner's weather budget.
 */
import { and, asc, desc, eq, or, sql, type SQL } from "drizzle-orm";

import { cities, cityNames } from "../../db/schema-weather";
import { weatherDb } from "../../env";
import type { CityParts, FoundCity } from "../../lib/contracts/city-lookup";
import { normalizeIdentity } from "../../lib/normalize";
import { regionsAbbreviatedAs } from "../../lib/place-name";

/**
The most cities Find offers for one typed place.
*/
export const CITY_CANDIDATES = 5;

/**
 * What the runner typed, read as "city, region, country": the city alone;
 * the city and a region or a country, either way round being unknowable
 * ("Portland, Oregon", "Paris, France"); or all three, the last part the
 * country. Each part as `normalizeIdentity` writes it.
 */
export interface TypedPlace {
  readonly city: string;
  readonly region?: string;
  readonly country?: string;
  readonly regionOrCountry?: string;
}

/**
 * A typed region or country written as initials, read as the code it is:
 * `normalizeIdentity` leaves "D.C." as "d c" and "U.S.A." as "u s a".
 * Any other name keeps its spaces.
 */
function initialsJoined(key: string): string {
  const words = key.split(" ");
  return words.every((word) => word.length === 1) ? words.join("") : key;
}

export function readTypedPlace(label: string): TypedPlace {
  const [city = "", ...around] = label
    .split(",")
    .map((part) => normalizeIdentity(part))
    .filter((part) => part !== "");
  const [second, ...rest] = around.map((part) => initialsJoined(part));
  if (second === undefined) return { city };
  const country = rest.at(-1);
  return country === undefined
    ? { city, regionOrCountry: second }
    : { city, region: second, country };
}

/**
 * A typed region: by name, by GeoNames' code, or by the postal
 * abbreviation the chip shows ("Toronto, ON, Canada"), which GeoNames
 * does not keep outside the US.
 */
function regionIs(key: string): SQL | undefined {
  return or(
    eq(cities.regionKey, key),
    eq(sql`lower(${cities.regionCode})`, key),
    ...regionsAbbreviatedAs(key).map((name) =>
      eq(cities.regionKey, normalizeIdentity(name)),
    ),
  );
}

/**
 * A typed country: by name, or by its two-letter or three-letter code.
 * "UK" is the United Kingdom, whose ISO code, and so GeoNames', is GB.
 */
function countryIs(key: string): SQL | undefined {
  return or(
    eq(cities.countryKey, key),
    eq(sql`lower(${cities.countryCode})`, key === "uk" ? "gb" : key),
    eq(sql`lower(${cities.countryCode3})`, key),
  );
}

/**
 * The typed region and country, as conditions on the city. A part that
 * could be either matches either.
 */
function placeConditions(typed: TypedPlace): (SQL | undefined)[] {
  return [
    typed.region === undefined ? undefined : regionIs(typed.region),
    typed.country === undefined ? undefined : countryIs(typed.country),
    typed.regionOrCountry === undefined
      ? undefined
      : or(regionIs(typed.regionOrCountry), countryIs(typed.regionOrCountry)),
  ];
}

interface CityRow {
  readonly name: string;
  readonly regionCode: string | null;
  readonly region: string | null;
  readonly countryCode: string;
  readonly country: string;
}

/**
 * A region worth naming beside the city: not none, and not the city's
 * own name ("Berlin, Berlin").
 */
function regionBeside(name: string, region: string | null): string | undefined {
  return region === null ||
    normalizeIdentity(region) === normalizeIdentity(name)
    ? undefined
    : region;
}

/**
 * A city's name as Find shows it and the profile keeps it: the city, its
 * region, its country. A US state is its postal code ("Portland, OR,
 * United States"), as runners there write it; elsewhere the region's
 * name. A region with the city's own name ("Berlin, Berlin") or none is
 * left out.
 */
export function cityName(row: CityRow): string {
  const region = regionBeside(
    row.name,
    row.countryCode === "US" ? row.regionCode : row.region,
  );
  return (
    region === undefined
      ? [row.name, row.country]
      : [row.name, region, row.country]
  ).join(", ");
}

/**
 * A city's name in a row's parts (Design 410): the region by its name,
 * a US state's too ("Maine", not "ME"), since the row has room for it,
 * and left out as `cityName` leaves it out.
 */
export function cityParts(row: CityRow): CityParts {
  return {
    city: row.name,
    region: regionBeside(row.name, row.region),
    country: row.country,
  };
}

/**
What Find reads of each city: its name's parts and where it is.
*/
const FOUND_COLUMNS = {
  name: cities.name,
  regionCode: cities.regionCode,
  region: cities.region,
  countryCode: cities.countryCode,
  country: cities.country,
  lat: cities.lat,
  lng: cities.lng,
};

/**
 * What Find found: at most `CITY_CANDIDATES` cities, and whether more
 * matched than it offers.
 */
export interface FoundCities {
  readonly cities: readonly FoundCity[];
  readonly hasMore: boolean;
}

/**
 * What a city's zone is compared with when the browser sent none: NULL,
 * which equals no zone.
 */
const NO_ZONE = sql`NULL`;

/**
 * Whether a city is in the browser's zone, as 1 or 0. A city with no zone
 * compares as NULL, which would sort below 0, so it is 0. With no zone
 * sent the comparison is with NULL, so every city is 0 and population
 * alone orders them.
 */
function inZone(timeZone: string | undefined): SQL {
  const sent = timeZone ?? NO_ZONE;
  return sql`coalesce(${cities.timeZone} = ${sent}, 0)`;
}

/**
 * The cities a typed place names, at most `CITY_CANDIDATES`: every city
 * one of whose names is the typed city, in the typed region and country
 * when those were typed. Matched in SQL through `city_names`' key.
 *
 * The order (Design 410, #1654): the cities it is the own name of before
 * those it is an alternate of ("Portland" before Sandusky, OH, once
 * called it; coordinator, 2026-12-06); within each, the ones in the
 * browser's time zone first, then the most populous. One more row than
 * Find offers says whether more matched. Nothing for a place that names
 * none.
 */
export async function findCities(
  label: string,
  timeZone?: string,
): Promise<FoundCities> {
  // A label of only commas reads as the city "", which no city is named
  // (the load keeps no empty key), so it finds nothing.
  const typed = readTypedPlace(label);
  const rows = await weatherDb()
    .select(FOUND_COLUMNS)
    .from(cityNames)
    .innerJoin(cities, eq(cities.id, cityNames.cityId))
    .where(and(eq(cityNames.key, typed.city), ...placeConditions(typed)))
    .orderBy(
      desc(cityNames.isMain),
      desc(inZone(timeZone)),
      desc(cities.population),
      asc(cities.id),
    )
    .limit(CITY_CANDIDATES + 1);
  return {
    cities: rows.slice(0, CITY_CANDIDATES).map((row) => ({
      address: cityName(row),
      lat: row.lat,
      lng: row.lng,
      parts: cityParts(row),
    })),
    hasMore: rows.length > CITY_CANDIDATES,
  };
}
