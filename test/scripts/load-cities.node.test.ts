import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  insertStatements,
  nameKeys,
  readCityLine,
  readCountries,
  readRegions,
  sqlValue,
  sweepStatements,
} from "../../scripts/load-cities/rows";
import { cities, cityNames } from "../../src/db/schema-weather";

/**
A column with no value, as the schema's types allow (the lint bans the literal).
*/
const NOTHING = z.null().parse(JSON.parse("null"));

/**
 * How GeoNames' files become the weather database's rows (#967, design
 * 343). The lines are GeoNames' own, cut to the fields the load reads.
 */

const REGIONS = readRegions(
  [
    "US.OR\tOregon\tOregon\t5744337",
    "DE.02\tBavaria\tBavaria\t2951839",
    "XX.01\t\t\t1",
    "",
  ].join("\n"),
);

const COUNTRIES = readCountries(
  [
    "#ISO\tISO3\tISO-Numeric\tfips\tCountry\tCapital",
    "US\tUSA\t840\tUS\tUnited States\tWashington",
    "DE\tDEU\t276\tGM\tGermany\tBerlin",
    "",
  ].join("\n"),
);

/**
A line of `cities1000.txt` from the fields the load reads.
*/
function line(fields: {
  id: string;
  name: string;
  ascii: string;
  alternates: string;
  lat: string;
  lng: string;
  country: string;
  region: string;
  population: string;
  zone?: string;
}): string {
  return [
    fields.id,
    fields.name,
    fields.ascii,
    fields.alternates,
    fields.lat,
    fields.lng,
    "P",
    "PPLA2",
    fields.country,
    "",
    fields.region,
    "",
    "",
    "",
    fields.population,
    "",
    "",
    fields.zone ?? "America/Los_Angeles",
    "2024-01-01",
  ].join("\t");
}

const PORTLAND = line({
  id: "5746545",
  name: "Portland",
  ascii: "Portland",
  alternates: "PDX,Portlandas,Порtland,ポートランド",
  lat: "45.52345",
  lng: "-122.67621",
  country: "US",
  region: "OR",
  population: "652503",
});

describe("the region and country files", () => {
  it("reads each region's name by country and code, skipping one with none", () => {
    expect([...REGIONS]).toStrictEqual([
      ["US.OR", "Oregon"],
      ["DE.02", "Bavaria"],
    ]);
  });

  it("reads each country's three-letter code and name, skipping comments", () => {
    expect([...COUNTRIES]).toStrictEqual([
      ["US", { code3: "USA", name: "United States" }],
      ["DE", { code3: "DEU", name: "Germany" }],
    ]);
  });
});

describe("readCityLine", () => {
  it("reads a city's row and its names", () => {
    expect(readCityLine(PORTLAND, REGIONS, COUNTRIES)).toStrictEqual({
      city: {
        id: 5_746_545,
        name: "Portland",
        regionCode: "OR",
        region: "Oregon",
        regionKey: "oregon",
        countryCode: "US",
        countryCode3: "USA",
        country: "United States",
        countryKey: "united states",
        lat: 45.52345,
        lng: -122.67621,
        population: 652_503,
        timeZone: "America/Los_Angeles",
      },
      keys: new Map([
        ["pdx", false],
        ["portlandas", false],
        ["portland", true],
      ]),
    });
  });

  it("leaves out a region GeoNames does not name, code and all, and a time zone it gives none of", () => {
    const read = readCityLine(
      line({
        id: "1",
        name: "Somewhere",
        ascii: "Somewhere",
        alternates: "",
        lat: "1",
        lng: "2",
        country: "DE",
        region: "00",
        population: "1000",
        zone: "",
      }),
      REGIONS,
      COUNTRIES,
    );
    expect(read?.city).toMatchObject({
      regionCode: undefined,
      region: undefined,
      regionKey: undefined,
      country: "Germany",
      timeZone: undefined,
    });
  });

  it.each([
    ["latitude", "\t45.52345\t", "\t\t"],
    ["longitude", "\t-122.67621\t", "\t \t"],
    ["population", "\t652503\t", "\tmany\t"],
    ["id", "5746545\t", "\t"],
  ])(
    "reads nothing from a line with no %s, never a zero",
    (_field, from, to) => {
      expect(
        readCityLine(
          PORTLAND.replace(from, () => to),
          REGIONS,
          COUNTRIES,
        ),
      ).toBeUndefined();
    },
  );

  it("reads nothing from a city no name finds", () => {
    const unnamed = line({
      id: "1",
      name: "!!",
      ascii: "",
      alternates: "",
      lat: "1",
      lng: "2",
      country: "US",
      region: "OR",
      population: "1000",
    });
    expect(readCityLine(unnamed, REGIONS, COUNTRIES)).toBeUndefined();
  });

  it("reads a city at a real zero", () => {
    const equator = PORTLAND.replace("\t45.52345\t", "\t0\t");
    expect(readCityLine(equator, REGIONS, COUNTRIES)?.city.lat).toBe(0);
  });

  it("reads nothing from a line in an unknown country, or a short one", () => {
    expect(
      readCityLine(PORTLAND.replace("\tUS\t", "\tZZ\t"), REGIONS, COUNTRIES),
    ).toBeUndefined();
    expect(readCityLine("", REGIONS, COUNTRIES)).toBeUndefined();
    expect(readCityLine("1\t\tx\t\t0\t0", REGIONS, COUNTRIES)).toBeUndefined();
    expect(readCityLine("1\tA", REGIONS, COUNTRIES)).toBeUndefined();
  });
});

describe("nameKeys", () => {
  it("keeps the name, the ASCII name and each Latin-script alternate, once each, marking the city's own", () => {
    expect([
      ...nameKeys("Köln", "Koeln", "Cologne,Colonia,Кёльн,ケルン,koln,,Köln"),
    ]).toStrictEqual([
      ["cologne", false],
      ["colonia", false],
      ["koln", true],
      ["koeln", true],
    ]);
  });

  it("keeps a main name in any script", () => {
    expect([...nameKeys("東京", "Tokyo", "")]).toStrictEqual([
      ["東京", true],
      ["tokyo", true],
    ]);
  });
});

describe("the SQL", () => {
  it("writes a value as SQL, quoting text and doubling its quotes", () => {
    expect(sqlValue(undefined)).toBe("NULL");
    expect(sqlValue(NOTHING)).toBe("NULL");
    expect(sqlValue(-122.5)).toBe("-122.5");
    expect(sqlValue(true)).toBe("1");
    expect(sqlValue(false)).toBe("0");
    expect(sqlValue("L'Aquila")).toBe("'L''Aquila'");
  });

  it("inserts or replaces rows in the schema's columns, so many to a statement", () => {
    expect(
      insertStatements(
        cityNames,
        [
          { key: "a", cityId: 1, isMain: true, loadedAt: 9 },
          { key: "b", cityId: 2, isMain: false, loadedAt: 9 },
          { key: "c", cityId: 3, isMain: false, loadedAt: 9 },
        ],
        2,
      ),
    ).toStrictEqual([
      "INSERT OR REPLACE INTO city_names (key, city_id, is_main, loaded_at) VALUES\n('a',1,1,9),\n('b',2,0,9);",
      "INSERT OR REPLACE INTO city_names (key, city_id, is_main, loaded_at) VALUES\n('c',3,0,9);",
    ]);
    expect(insertStatements(cityNames, [], 2)).toStrictEqual([]);
  });

  it("writes a city's row with every column, a missing one as NULL", () => {
    const read = readCityLine(PORTLAND, REGIONS, COUNTRIES);
    if (read === undefined) throw new Error("Portland did not read");
    expect(
      insertStatements(
        cities,
        [{ ...read.city, regionCode: undefined, loadedAt: 99 }],
        1,
      ),
    ).toStrictEqual([
      "INSERT OR REPLACE INTO cities (id, name, region_code, region, region_key, country_code, country_code3, country, country_key, lat, lng, population, time_zone, loaded_at) VALUES\n" +
        "(5746545,'Portland',NULL,'Oregon','oregon','US','USA','United States','united states',45.52345,-122.67621,652503,'America/Los_Angeles',99);",
    ]);
  });

  it("ends a load by deleting every row an earlier one left", () => {
    expect(sweepStatements(42)).toStrictEqual([
      "DELETE FROM city_names WHERE loaded_at <> 42;",
      "DELETE FROM cities WHERE loaded_at <> 42;",
    ]);
  });
});
