/**
 * The cities a typed place could be (#967, design 343), from GeoNames'
 * `cities1000`, loaded into this module's database
 * (`scripts/load-cities.ts`). No provider call, so a lookup spends none
 * of a runner's weather budget.
 */
import { and, asc, desc, eq, or, sql, type SQL } from "drizzle-orm";

import { cities, cityNames } from "../../db/schema-weather";
import { weatherDb } from "../../env";
import type { ResolvedPlace } from "../../lib/contracts";
import { normalizeIdentity } from "../../lib/normalize";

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

export function readTypedPlace(label: string): TypedPlace {
  const parts = label
    .split(",")
    .map((part) => normalizeIdentity(part))
    .filter((part) => part !== "");
  const [city = "", second, ...rest] = parts;
  if (second === undefined) return { city };
  const country = rest.at(-1);
  return country === undefined
    ? { city, regionOrCountry: second }
    : { city, region: second, country };
}

function regionIs(key: string): SQL | undefined {
  return or(
    eq(cities.regionKey, key),
    eq(sql`lower(${cities.regionCode})`, key),
  );
}

function countryIs(key: string): SQL | undefined {
  return or(
    eq(cities.countryKey, key),
    eq(sql`lower(${cities.countryCode})`, key),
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
 * A city's name as Find shows it and the profile keeps it: the city, its
 * region, its country. A US state is its postal code ("Portland, OR,
 * United States"), as runners there write it; elsewhere the region's
 * name. A region with the city's own name ("Berlin, Berlin") or none is
 * left out.
 */
export function cityName(row: CityRow): string {
  const region = row.countryCode === "US" ? row.regionCode : row.region;
  const parts =
    region === null || normalizeIdentity(region) === normalizeIdentity(row.name)
      ? [row.name, row.country]
      : [row.name, region, row.country];
  return parts.join(", ");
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
 * The cities a typed place names, at most `CITY_CANDIDATES`: every city
 * one of whose names is the typed city, in the typed region and country
 * when those were typed. The cities it is the own name of come first, then
 * those it is an alternate of, each most populous first. Nothing for a
 * place that names none. Matched in SQL through `city_names`' key.
 */
export async function findCities(label: string): Promise<ResolvedPlace[]> {
  const typed = readTypedPlace(label);
  if (typed.city === "") return [];
  const rows = await weatherDb()
    .select(FOUND_COLUMNS)
    .from(cityNames)
    .innerJoin(cities, eq(cities.id, cityNames.cityId))
    .where(and(eq(cityNames.key, typed.city), ...placeConditions(typed)))
    .orderBy(desc(cityNames.isMain), desc(cities.population), asc(cities.id))
    .limit(CITY_CANDIDATES);
  return rows.map((row) => ({
    address: cityName(row),
    lat: row.lat,
    lng: row.lng,
  }));
}
