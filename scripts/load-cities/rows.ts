/**
 * How `scripts/load-cities.ts` turns GeoNames' files into the weather
 * database's rows (#967, design 343): what a test can hold of it, apart
 * from the downloads and the upload.
 */
import { cityKey, isLatinKey } from "../../src/modules/weather/city-key";

/**
 * GeoNames' `admin1CodesASCII.txt`: each first-level division's name, by
 * `<country>.<code>` ("US.OR" → "Oregon").
 */
export function readRegions(text: string): Map<string, string> {
  const regions = new Map<string, string>();
  for (const line of text.split("\n")) {
    const [code, name] = line.split("\t", 2);
    if (code !== undefined && name !== undefined && name !== "") {
      regions.set(code, name);
    }
  }
  return regions;
}

/**
A country, as `countryInfo.txt` has it.
*/
export interface Country {
  readonly code3: string;
  readonly name: string;
}

/**
 * GeoNames' `countryInfo.txt`: each country's ISO 3166 alpha-3 code and
 * name, by its two-letter code. Comment lines start with `#`.
 */
export function readCountries(text: string): Map<string, Country> {
  const countries = new Map<string, Country>();
  for (const line of text.split("\n")) {
    if (line.startsWith("#")) continue;
    const fields = line.split("\t", 5);
    const [code, code3] = fields;
    const name = fields[4];
    if (code && code3 && name) countries.set(code, { code3, name });
  }
  return countries;
}

/**
One row of `cities`, as the load writes it.
*/
export interface CityRow {
  readonly id: number;
  readonly name: string;
  readonly regionCode: string | undefined;
  readonly region: string | undefined;
  readonly regionKey: string | undefined;
  readonly countryCode: string;
  readonly countryCode3: string;
  readonly country: string;
  readonly countryKey: string;
  readonly lat: number;
  readonly lng: number;
  readonly population: number;
}

/**
 * One city read from a line of `cities1000.txt`: its row, and its name
 * keys, each marked whether it is the city's own.
 */
export interface CityLine {
  readonly city: CityRow;
  readonly keys: ReadonlyMap<string, boolean>;
}

/**
 * The names a city is found by, as keys, each marked whether it is the
 * city's own: its name and its ASCII name are, and each alternate name in
 * Latin script (owner, 2026-12-06) is not, unless it is one of those.
 */
export function nameKeys(
  name: string,
  asciiName: string,
  alternates: string,
): Map<string, boolean> {
  const keys = new Map<string, boolean>();
  for (const alternate of alternates.split(",")) {
    const key = cityKey(alternate);
    if (isLatinKey(key)) keys.set(key, false);
  }
  for (const own of [cityKey(name), cityKey(asciiName)]) {
    if (own !== "") keys.set(own, true);
  }
  return keys;
}

/**
 * One line of `cities1000.txt` (GeoNames' tab-separated `geoname` table),
 * or nothing for a line that is not a city in a known country. The
 * region is the place's first-level division, when GeoNames names it.
 */
export function readCityLine(
  line: string,
  regions: ReadonlyMap<string, string>,
  countries: ReadonlyMap<string, Country>,
): CityLine | undefined {
  const fields = line.split("\t");
  const [id, name, asciiName, alternates, lat, lng] = fields;
  const countryCode = fields[8];
  const regionCode = fields[10];
  const population = fields[14];
  const country = countries.get(countryCode ?? "");
  if (
    id === undefined ||
    !name ||
    asciiName === undefined ||
    alternates === undefined ||
    countryCode === undefined ||
    country === undefined
  ) {
    return undefined;
  }
  const region = regions.get(`${countryCode}.${regionCode ?? ""}`);
  return {
    city: {
      id: Number(id),
      name,
      regionCode: region === undefined ? undefined : regionCode,
      region,
      regionKey: region === undefined ? undefined : cityKey(region),
      countryCode,
      countryCode3: country.code3,
      country: country.name,
      countryKey: cityKey(country.name),
      lat: Number(lat),
      lng: Number(lng),
      population: Number(population),
    },
    keys: nameKeys(name, asciiName, alternates),
  };
}

/**
A column's value as the load writes it.
*/
export type SqlValue = string | number | undefined;

/**
A value as SQL: a number as it is, text quoted, nothing as NULL.
*/
export function sqlValue(value: SqlValue): string {
  if (value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Rows as `INSERT OR REPLACE` statements of at most `perStatement` rows
 * each, so a reload replaces a row rather than failing on it (law 1), and
 * no statement nears D1's 100 kB limit.
 */
export function insertStatements(
  table: string,
  columns: readonly string[],
  rows: readonly (readonly SqlValue[])[],
  perStatement: number,
): string[] {
  const statements: string[] = [];
  for (let start = 0; start < rows.length; start += perStatement) {
    const values = rows
      .slice(start, start + perStatement)
      .map((row) => `(${row.map((value) => sqlValue(value)).join(",")})`)
      .join(",\n");
    statements.push(
      `INSERT OR REPLACE INTO ${table} (${columns.join(", ")}) VALUES\n${values};`,
    );
  }
  return statements;
}

/**
The columns of `cities`, in the order `cityValues` gives them.
*/
export const CITY_COLUMNS = [
  "id",
  "name",
  "region_code",
  "region",
  "region_key",
  "country_code",
  "country_code3",
  "country",
  "country_key",
  "lat",
  "lng",
  "population",
  "loaded_at",
] as const;

/**
A city's values, in `CITY_COLUMNS`' order.
*/
export function cityValues(city: CityRow, loadedAt: number): SqlValue[] {
  return [
    city.id,
    city.name,
    city.regionCode,
    city.region,
    city.regionKey,
    city.countryCode,
    city.countryCode3,
    city.country,
    city.countryKey,
    city.lat,
    city.lng,
    city.population,
    loadedAt,
  ];
}

/**
 * The statements that end a load: every row an earlier load left, gone,
 * so a city GeoNames dropped and a name it changed leave with them.
 */
export function sweepStatements(loadedAt: number): string[] {
  return [
    `DELETE FROM city_names WHERE loaded_at <> ${String(loadedAt)};`,
    `DELETE FROM cities WHERE loaded_at <> ${String(loadedAt)};`,
  ];
}
