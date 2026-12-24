import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { cities, cityNames } from "../../src/db/schema-weather";
import { env } from "../../src/env";
import {
  CITY_CANDIDATES,
  cityName,
  cityParts,
  findCities,
  readTypedPlace,
} from "../../src/modules/weather/cities";
import { normalizeIdentity } from "../../src/lib/normalize";
import { isLatinKey } from "../../src/modules/weather/city-key";

/**
 * Find's cities (#967, design 343): GeoNames' cities, matched by any of
 * their names, narrowed by a typed region or country, most populous
 * first, at most five.
 */

const weather = drizzle(env.DIALED_WEATHER);

interface City {
  id: number;
  name: string;
  regionCode?: string;
  region?: string;
  countryCode: string;
  countryCode3: string;
  country: string;
  lat: number;
  lng: number;
  population: number;
  timeZone?: string | undefined;
  names?: string[];
}

const US = { countryCode: "US", countryCode3: "USA", country: "United States" };

const OREGON: City = {
  id: 5_746_545,
  name: "Portland",
  regionCode: "OR",
  region: "Oregon",
  ...US,
  lat: 45.52,
  lng: -122.68,
  population: 652_503,
  timeZone: "America/Los_Angeles",
};
const MAINE: City = {
  id: 4_975_802,
  name: "Portland",
  regionCode: "ME",
  region: "Maine",
  ...US,
  lat: 43.66,
  lng: -70.26,
  population: 66_881,
  timeZone: "America/New_York",
};
const VICTORIA: City = {
  id: 2_152_668,
  name: "Portland",
  regionCode: "07",
  region: "Victoria",
  countryCode: "AU",
  countryCode3: "AUS",
  country: "Australia",
  lat: -38.34,
  lng: 141.6,
  population: 9712,
  timeZone: "Australia/Melbourne",
};
const MUNICH: City = {
  id: 2_867_714,
  name: "Munich",
  regionCode: "02",
  region: "Bavaria",
  countryCode: "DE",
  countryCode3: "DEU",
  country: "Germany",
  lat: 48.14,
  lng: 11.58,
  population: 1_505_005,
  names: ["Munich", "München", "Muenchen"],
};
const BERLIN: City = {
  id: 2_950_159,
  name: "Berlin",
  regionCode: "16",
  region: "Berlin",
  countryCode: "DE",
  countryCode3: "DEU",
  country: "Germany",
  lat: 52.52,
  lng: 13.41,
  population: 3_426_354,
};
const UK = {
  countryCode: "GB",
  countryCode3: "GBR",
  country: "United Kingdom",
};
const LONDON: City = {
  id: 2_643_743,
  name: "London",
  regionCode: "ENG",
  region: "England",
  ...UK,
  lat: 51.51,
  lng: -0.13,
  population: 8_961_989,
};
const LONDON_ONTARIO: City = {
  id: 6_058_560,
  name: "London",
  regionCode: "08",
  region: "Ontario",
  countryCode: "CA",
  countryCode3: "CAN",
  country: "Canada",
  lat: 42.98,
  lng: -81.23,
  population: 422_324,
};
const WASHINGTON: City = {
  id: 4_140_963,
  name: "Washington",
  regionCode: "DC",
  region: "District of Columbia",
  ...US,
  lat: 38.9,
  lng: -77.04,
  population: 689_545,
};
const WASHINGTON_PENNSYLVANIA: City = {
  id: 5_218_802,
  name: "Washington",
  regionCode: "PA",
  region: "Pennsylvania",
  ...US,
  lat: 40.17,
  lng: -80.25,
  population: 13_663,
};
const NOWHERE: City = {
  id: 1,
  name: "Nowhere",
  countryCode: "XX",
  countryCode3: "XXX",
  country: "Elsewhere",
  lat: 0,
  lng: 0,
  population: 1000,
};

async function seed(...rows: City[]): Promise<void> {
  for (const { names = [], ...row } of rows) {
    const own = normalizeIdentity(row.name);
    const alternates = new Set(names.map((name) => normalizeIdentity(name)));
    alternates.delete(own);
    await weather.batch([
      weather.insert(cities).values({
        ...row,
        regionKey:
          row.region === undefined ? undefined : normalizeIdentity(row.region),
        countryKey: normalizeIdentity(row.country),
        loadedAt: 1,
      }),
      weather
        .insert(cityNames)
        .values({ key: own, cityId: row.id, isMain: true, loadedAt: 1 }),
      ...[...alternates].map((key) =>
        weather
          .insert(cityNames)
          .values({ key, cityId: row.id, isMain: false, loadedAt: 1 }),
      ),
    ]);
  }
}

/**
What Find offers for a typed place, by name, from a browser in a zone.
*/
async function addressesOf(
  label: string,
  timeZone?: string,
): Promise<string[]> {
  const found = await findCities(label, timeZone);
  return found.cities.map((city) => city.address);
}

const NOTHING_FOUND = { cities: [], hasMore: false };

/**
Towns called Portland, each in its own region, the later more populous.
*/
function towns(count: number): City[] {
  return Array.from({ length: count }, (_, index): City => ({
    ...MAINE,
    id: 100 + index,
    regionCode: `R${String(index)}`,
    region: `Region ${String(index)}`,
    population: 1000 * (index + 1),
  }));
}

beforeEach(async () => {
  await weather.batch([weather.delete(cityNames), weather.delete(cities)]);
});

describe("findCities", () => {
  it("finds every city of the typed name, most populous first with no zone sent, named city, region, country and in parts", async () => {
    await seed(MAINE, VICTORIA, OREGON);

    expect(await findCities("Portland")).toStrictEqual({
      cities: [
        {
          address: "Portland, OR, United States",
          lat: 45.52,
          lng: -122.68,
          parts: {
            city: "Portland",
            region: "Oregon",
            country: "United States",
          },
        },
        {
          address: "Portland, ME, United States",
          lat: 43.66,
          lng: -70.26,
          parts: {
            city: "Portland",
            region: "Maine",
            country: "United States",
          },
        },
        {
          address: "Portland, Victoria, Australia",
          lat: -38.34,
          lng: 141.6,
          parts: { city: "Portland", region: "Victoria", country: "Australia" },
        },
      ],
      hasMore: false,
    });
  });

  it.each([
    ["America/New_York", ["ME", "OR", "Victoria"]],
    ["Australia/Melbourne", ["Victoria", "OR", "ME"]],
    ["Europe/Paris", ["OR", "ME", "Victoria"]],
  ])(
    "offers the cities in the browser's zone first, then the most populous: %s",
    async (zone, order) => {
      await seed(MAINE, VICTORIA, OREGON);

      const found = await addressesOf("Portland", zone);
      expect(found.map((address) => address.split(", ", 2)[1])).toStrictEqual(
        order,
      );
    },
  );

  it("ranks a city with no zone among those outside the browser's", async () => {
    await seed(MAINE, VICTORIA, { ...OREGON, timeZone: undefined });

    expect(await addressesOf("Portland", "Australia/Melbourne")).toStrictEqual([
      "Portland, Victoria, Australia",
      "Portland, OR, United States",
      "Portland, ME, United States",
    ]);
  });

  it.each([
    ["a region's code", "Portland, ME"],
    ["a region's name", "Portland, maine"],
    ["a region and a country", "Portland, Maine, USA"],
  ])("keeps only the cities in the region typed: %s", async (_case, label) => {
    await seed(OREGON, MAINE, VICTORIA);

    expect(await addressesOf(label)).toStrictEqual([
      "Portland, ME, United States",
    ]);
  });

  it.each([
    ["a country's name", "Portland, Australia"],
    ["its two-letter code", "Portland, au"],
    ["its three-letter code", "Portland, AUS"],
    ["after a region", "Portland, Victoria, Australia"],
  ])("keeps only the cities in the country typed: %s", async (_case, label) => {
    await seed(OREGON, MAINE, VICTORIA);

    expect(await addressesOf(label)).toStrictEqual([
      "Portland, Victoria, Australia",
    ]);
  });

  it.each([
    ["UK", "London, UK"],
    ["UK, in lower case", "London, uk"],
    ["UK with full stops", "London, U.K."],
    ["UK after a region", "London, England, UK"],
    ["its own code", "London, GB"],
  ])("finds a British city by its country: %s", async (_case, label) => {
    await seed(LONDON, LONDON_ONTARIO);

    expect(await addressesOf(label)).toStrictEqual([
      "London, England, United Kingdom",
    ]);
  });

  it.each([
    ["a region's code", "Washington, D.C."],
    ["a region's code before a country", "Washington, D.C., U.S.A."],
    ["a region's code without them", "Washington, DC"],
  ])("reads initials with full stops as a code: %s", async (_case, label) => {
    await seed(WASHINGTON, WASHINGTON_PENNSYLVANIA);

    expect(await addressesOf(label)).toStrictEqual([
      "Washington, DC, United States",
    ]);
  });

  it("keeps the space in a region's name that has one letter by itself", async () => {
    await seed(...towns(2));

    expect(await addressesOf("Portland, Region 1")).toStrictEqual([
      "Portland, R1, United States",
    ]);
  });

  it("reads the last of three parts as the country, not a region", async () => {
    await seed(OREGON, MAINE, VICTORIA);

    expect(await addressesOf("Portland, Maine, Australia")).toStrictEqual([]);
    expect(await addressesOf("Portland, Australia, Maine")).toStrictEqual([]);
  });

  it("finds a city by the region the chip shows, its postal abbreviation", async () => {
    await seed(OREGON, MAINE, VICTORIA);

    expect(await addressesOf("Portland, VIC, Australia")).toStrictEqual([
      "Portland, Victoria, Australia",
    ]);
    expect(await addressesOf("Portland, vic")).toStrictEqual([
      "Portland, Victoria, Australia",
    ]);
  });

  it("finds a city by any of its names, without accents or case", async () => {
    await seed(MUNICH);

    for (const label of ["München", "MUNCHEN", "muenchen", "Munich, Germany"]) {
      expect(await addressesOf(label), label).toStrictEqual([
        "Munich, Bavaria, Germany",
      ]);
    }
  });

  it("drops a region that is the city's own name, and one there is none of", async () => {
    await seed(BERLIN, NOWHERE);

    expect(await addressesOf("Berlin")).toStrictEqual(["Berlin, Germany"]);
    expect(await addressesOf("Nowhere")).toStrictEqual(["Nowhere, Elsewhere"]);
    const nowhereFound = await findCities("Nowhere");
    const [nowhere] = nowhereFound.cities;
    expect(nowhere?.parts).toStrictEqual({
      city: "Nowhere",
      region: undefined,
      country: "Elsewhere",
    });
  });

  it("offers the cities a name is the own name of before those it once was", async () => {
    const sandusky: City = {
      id: 5_170_691,
      name: "Sandusky",
      regionCode: "OH",
      region: "Ohio",
      ...US,
      lat: 41.45,
      lng: -82.71,
      population: 25_095,
      names: ["Portland"],
    };
    await seed(sandusky, { ...MAINE, population: 100 });

    expect(await addressesOf("Portland")).toStrictEqual([
      "Portland, ME, United States",
      "Sandusky, OH, United States",
    ]);
  });

  it("offers a city a name is the own name of before one in the browser's zone it once was", async () => {
    const sandusky: City = {
      id: 5_170_691,
      name: "Sandusky",
      regionCode: "OH",
      region: "Ohio",
      ...US,
      lat: 41.45,
      lng: -82.71,
      population: 25_095,
      timeZone: "America/New_York",
      names: ["Portland"],
    };
    await seed(sandusky, OREGON);

    expect(await addressesOf("Portland", "America/New_York")).toStrictEqual([
      "Portland, OR, United States",
      "Sandusky, OH, United States",
    ]);
  });

  it("offers five at most, the most populous five, and says more matched", async () => {
    await seed(...towns(CITY_CANDIDATES + 2));

    const found = await findCities("Portland");
    expect(found.cities.map((city) => city.address)).toStrictEqual([
      "Portland, R6, United States",
      "Portland, R5, United States",
      "Portland, R4, United States",
      "Portland, R3, United States",
      "Portland, R2, United States",
    ]);
    expect(found.hasMore).toBe(true);
  });

  it("says no more matched when five did", async () => {
    await seed(...towns(CITY_CANDIDATES));

    const found = await findCities("Portland");
    expect(found.cities).toHaveLength(CITY_CANDIDATES);
    expect(found.hasMore).toBe(false);
  });

  it("orders cities of one population by GeoNames' id", async () => {
    await seed(
      { ...MAINE, id: 20, regionCode: "B" },
      { ...MAINE, id: 10, regionCode: "A" },
    );

    expect(await addressesOf("Portland")).toStrictEqual([
      "Portland, A, United States",
      "Portland, B, United States",
    ]);
  });

  it("finds nothing for a name no city has, a region it is not in, or nothing typed", async () => {
    await seed(OREGON);

    expect(await findCities("Portlnd")).toStrictEqual(NOTHING_FOUND);
    expect(await findCities("Portland, Texas")).toStrictEqual(NOTHING_FOUND);
    expect(await findCities(" , ")).toStrictEqual(NOTHING_FOUND);
  });
});

describe("readTypedPlace", () => {
  it("reads the city alone, a region or country, or both", () => {
    expect(readTypedPlace("Portland")).toStrictEqual({ city: "portland" });
    expect(readTypedPlace("Portland, OR")).toStrictEqual({
      city: "portland",
      regionOrCountry: "or",
    });
    expect(readTypedPlace("St. Louis, Missouri, USA")).toStrictEqual({
      city: "st louis",
      region: "missouri",
      country: "usa",
    });
  });

  it("takes the last of more than three parts as the country, and skips empty ones", () => {
    expect(readTypedPlace("Camden, , London, England, UK")).toStrictEqual({
      city: "camden",
      region: "london",
      country: "uk",
    });
  });

  it("reads only commas as no city at all", () => {
    expect(readTypedPlace(" , ")).toStrictEqual({ city: "" });
  });
});

describe("cityName", () => {
  it("writes a US state as its code, and another country's region by name", () => {
    expect(
      cityName({
        name: "Portland",
        regionCode: "OR",
        region: "Oregon",
        countryCode: "US",
        country: "United States",
      }),
    ).toBe("Portland, OR, United States");
    expect(
      cityName({
        name: "Toronto",
        regionCode: "08",
        region: "Ontario",
        countryCode: "CA",
        country: "Canada",
      }),
    ).toBe("Toronto, Ontario, Canada");
  });

  it("leaves out a US place's missing code", async () => {
    await seed({
      id: 7,
      name: "Somewhere",
      region: "Oregon",
      ...US,
      lat: 45,
      lng: -122,
      population: 1000,
    });

    expect(await addressesOf("Somewhere")).toStrictEqual([
      "Somewhere, United States",
    ]);
  });
});

describe("cityParts", () => {
  it("names a US state in full, and leaves out a region that is the city's name", () => {
    const us = { countryCode: "US", country: "United States" };
    expect(
      cityParts({ name: "Portland", regionCode: "ME", region: "Maine", ...us }),
    ).toStrictEqual({
      city: "Portland",
      region: "Maine",
      country: "United States",
    });
    expect(
      cityParts({
        name: "Berlin",
        regionCode: "16",
        region: "Berlin",
        countryCode: "DE",
        country: "Germany",
      }),
    ).toStrictEqual({ city: "Berlin", region: undefined, country: "Germany" });
  });
});

describe("a city name's key", () => {
  it.each([
    ["Sant Julià de Lòria", "sant julia de loria"],
    ["Sant-Julia de  Loria", "sant julia de loria"],
    ["St. Louis", "st louis"],
    ["  Köln ", "koln"],
    ["São Paulo", "sao paulo"],
    ["東京", "東京"],
    ["L'Aquila", "l aquila"],
  ])("writes %s as %s", (name, key) => {
    expect(normalizeIdentity(name)).toBe(key);
  });
});

describe("isLatinKey", () => {
  it("keeps Latin letters, digits and spaces, and nothing else", () => {
    expect(isLatinKey("munchen")).toBe(true);
    expect(isLatinKey("łodz 2")).toBe(true);
    expect(isLatinKey("東京")).toBe(false);
    expect(isLatinKey("мюнхен")).toBe(false);
    expect(isLatinKey("munchen мюнхен")).toBe(false);
    expect(isLatinKey("")).toBe(false);
  });
});
