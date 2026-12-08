/**
 * How `scripts/load-cities.ts` turns GeoNames' files into the weather
 * database's rows (#967, design 343): what a test can hold of it, apart
 * from the downloads and the upload.
 */
import { getTableColumns, getTableName, type Table } from "drizzle-orm";

import { cities, cityNames } from "../../src/db/schema-weather";
import { normalizeIdentity } from "../../src/lib/normalize";
import { isLatinKey } from "../../src/modules/weather/city-key";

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
 * One row of `cities`, as a line of `cities1000.txt` gives it: the
 * table's own insert type, less the load's stamp, with GeoNames' id, which
 * the city's names point at.
 */
export type CityRow = Omit<typeof cities.$inferInsert, "loadedAt" | "id"> & {
  readonly id: number;
};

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
    const key = normalizeIdentity(alternate);
    if (isLatinKey(key)) keys.set(key, false);
  }
  for (const own of [normalizeIdentity(name), normalizeIdentity(asciiName)]) {
    if (own !== "") keys.set(own, true);
  }
  return keys;
}

/**
 * A field's number, or nothing for an empty or unreadable one: `Number("")`
 * is 0, which is a real latitude, so an empty field must not read as one.
 */
function numberIn(field: string | undefined): number | undefined {
  if (field === undefined || field.trim() === "") return undefined;
  const value = Number(field);
  return Number.isFinite(value) ? value : undefined;
}

/**
 * A line's id, coordinates and population, or nothing when any is missing.
 */
function measuresOf(
  fields: readonly string[],
): { id: number; lat: number; lng: number; population: number } | undefined {
  const [id, lat, lng, population] = [0, 4, 5, 14].map((at) =>
    numberIn(fields[at]),
  );
  return id === undefined ||
    lat === undefined ||
    lng === undefined ||
    population === undefined
    ? undefined
    : { id, lat, lng, population };
}

/**
 * One line of `cities1000.txt` (GeoNames' tab-separated `geoname` table),
 * or nothing for a line that is not a city in a known country, or one with
 * a number missing or no name to find it by. Every city read has at least
 * one name, which is how the deploy tells a whole load from a cut-off one
 * (`.github/workflows/ci.yml`). The region is the place's first-level
 * division, when GeoNames names it.
 */
export function readCityLine(
  line: string,
  regions: ReadonlyMap<string, string>,
  countries: ReadonlyMap<string, Country>,
): CityLine | undefined {
  const fields = line.split("\t");
  const [, name, asciiName, alternates] = fields;
  const countryCode = fields[8];
  const regionCode = fields[10];
  const timeZone = fields[17];
  const country = countries.get(countryCode ?? "");
  const measures = measuresOf(fields);
  if (
    measures === undefined ||
    !name ||
    asciiName === undefined ||
    alternates === undefined ||
    countryCode === undefined ||
    country === undefined
  ) {
    return undefined;
  }
  const keys = nameKeys(name, asciiName, alternates);
  if (keys.size === 0) return undefined;
  const region = regions.get(`${countryCode}.${regionCode ?? ""}`);
  return {
    city: {
      id: measures.id,
      name,
      regionCode: region === undefined ? undefined : regionCode,
      region,
      regionKey: region === undefined ? undefined : normalizeIdentity(region),
      countryCode,
      countryCode3: country.code3,
      country: country.name,
      countryKey: normalizeIdentity(country.name),
      lat: measures.lat,
      lng: measures.lng,
      population: measures.population,
      timeZone: timeZone === "" ? undefined : timeZone,
    },
    keys,
  };
}

/**
A column's value as the load writes it.
*/
export type SqlValue = string | number | boolean | null | undefined;

/**
 * A value as SQL: a number as it is, a flag as 1 or 0, text quoted,
 * nothing as NULL.
 */
export function sqlValue(value: SqlValue): string {
  if (value === undefined || value === null) return "NULL";
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "number") return String(value);
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Rows of a table as `INSERT OR REPLACE` statements of at most
 * `perStatement` rows each, so a reload replaces a row rather than
 * failing on it (law 1), and no statement nears D1's 100 kB limit. The
 * table's columns, their names and order, are read from its schema; each
 * row gives its values by the schema's property names.
 */
export function insertStatements(
  table: Table,
  rows: readonly Readonly<Record<string, SqlValue>>[],
  perStatement: number,
): string[] {
  const columns = Object.entries(getTableColumns(table));
  const head = `INSERT OR REPLACE INTO ${getTableName(table)} (${columns.map(([, column]) => column.name).join(", ")}) VALUES`;
  const statements: string[] = [];
  for (let start = 0; start < rows.length; start += perStatement) {
    const values = rows
      .slice(start, start + perStatement)
      .map((row) => `(${columns.map(([key]) => sqlValue(row[key])).join(",")})`)
      .join(",\n");
    statements.push(`${head}\n${values};`);
  }
  return statements;
}

/**
 * The statements that end a load: every row an earlier load left, gone,
 * so a city GeoNames dropped and a name it changed leave with them.
 */
export function sweepStatements(loadedAt: number): string[] {
  return [cityNames, cities].map(
    (table) =>
      `DELETE FROM ${getTableName(table)} WHERE ${table.loadedAt.name} <> ${String(loadedAt)};`,
  );
}
