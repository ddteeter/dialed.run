import { cities, cityNames } from "../../src/db/schema-weather";
import { normalizeIdentity } from "../../src/lib/normalize";
import { withLocalDb } from "./local-db";

/**
What a seeded city is: GeoNames' fields for it, as the load reads them.
*/
interface SeededCity {
  readonly id: number;
  readonly name: string;
  readonly regionCode: string;
  readonly region: string;
  readonly countryCode: string;
  readonly countryCode3: string;
  readonly country: string;
  readonly lat: number;
  readonly lng: number;
  readonly population: number;
}

/**
 * One GeoNames city, as the load would write it (#967): its row, and its
 * own name as the name Find matches. Reference data, so a city already
 * there is left as it is, and every run can seed it.
 */
export async function seedCity(city: SeededCity): Promise<void> {
  const loadedAt = 0;
  await withLocalDb(async ({ weather }) => {
    await weather.batch([
      weather
        .insert(cities)
        .values({
          ...city,
          regionKey: normalizeIdentity(city.region),
          countryKey: normalizeIdentity(city.country),
          loadedAt,
        })
        .onConflictDoNothing(),
      weather
        .insert(cityNames)
        .values({
          key: normalizeIdentity(city.name),
          cityId: city.id,
          isMain: true,
          loadedAt,
        })
        .onConflictDoNothing(),
    ]);
  });
}

/**
GeoNames' Minneapolis, which the O1 journey finds.
*/
export const MINNEAPOLIS: SeededCity = {
  id: 5_037_649,
  name: "Minneapolis",
  regionCode: "MN",
  region: "Minnesota",
  countryCode: "US",
  countryCode3: "USA",
  country: "United States",
  lat: 44.98,
  lng: -93.26,
  population: 410_939,
};
