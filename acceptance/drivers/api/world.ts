/**
 * The world's weather on the API driver: what a spec's `weatherHolds`
 * arranges, given to the product where it meets the weather, never
 * written into the weather database (design 282, "Binding the Call").
 *
 * Two places meet it. A run's weather is fetched by the weather module
 * from its provider, so the provider's endpoint answers with the held
 * hour (`fetch` stubbed for that host only, as the weather module's own
 * tests stub it), and the module caches and copies it as it would any
 * hour. The Call's forecast is handed to `homeConditions` as its fetch,
 * the seam the Call's server function fills: nothing on the Call's path
 * calls the weather module's `forecast()` (#1163).
 *
 * Until a spec arranges weather the provider is down: a run stays
 * pending and a Call has no forecast, as they would in an outage.
 */
import { type MockInstance, vi } from "vitest";

import type { Precip, WorldPort } from "../../dsl";
import type { WeatherObservation } from "../../../src/lib/contracts";

/**
Where the weather module's provider answers (`weather/provider/visual-crossing.ts`).
*/
const PROVIDER_HOST = "weather.visualcrossing.com";

/**
 * Rain in an hour of each condition class, inside the class
 * `precipClassOf` reads it as (pinned in `test/acceptance/api-driver.test.ts`).
 */
export const PRECIP_MM = {
  dry: 0,
  damp: 1,
  wet: 5,
} as const satisfies Record<Precip, number>;

/**
What the held hour's other readings are: still air, middling damp.
*/
const HUMIDITY = 50;
const WIND_KPH = 0;
const PROVIDER_DOWN = 503;

type Held = Readonly<{ feelsLikeC: number; precip: Precip }>;

/**
The held hour as a reading, the temperature at its feel.
*/
export function readingOf(held: Held): WeatherObservation {
  return {
    tempC: held.feelsLikeC,
    feelsLikeC: held.feelsLikeC,
    humidity: HUMIDITY,
    windKph: WIND_KPH,
    precipMm: PRECIP_MM[held.precip],
    condition: held.precip === "dry" ? "Clear" : "Rain",
  };
}

/**
The moment a request asks about: the epoch seconds at the end of its path.
*/
function requestedEpoch(url: URL): number {
  const moment = url.pathname.split("/").at(-1);
  return Math.trunc(Number(moment));
}

/**
 * The provider's answer for one requested moment, in the one-record
 * shape the adapter asks for.
 */
function providerAnswer(url: URL, held: Held): Response {
  const reading = readingOf(held);
  return Response.json({
    currentConditions: {
      datetimeEpoch: requestedEpoch(url),
      temp: reading.tempC,
      feelslike: reading.feelsLikeC,
      humidity: reading.humidity,
      windspeed: reading.windKph,
      precip: reading.precipMm,
      conditions: reading.condition,
    },
    timezone: "UTC",
  });
}

function urlOf(input: RequestInfo | URL): URL {
  if (input instanceof URL) return input;
  return new URL(input instanceof Request ? input.url : input);
}

export interface Weather {
  readonly world: WorldPort;
  /**
  The hour's forecast at a place, as the Call's fetch: the held hour, or a failure while none is.
  */
  readonly forecast: (
    lat: number,
    lng: number,
    at: Date,
  ) => Promise<WeatherObservation>;
  /**
  Hands the provider's endpoint back to the network.
  */
  readonly restore: () => void;
}

/**
 * One spec's weather. The night's work is not bound: the cohort's cells
 * and their nightly rollup are not built (design 194's hard stops), so
 * `call.cohort-five-runners` stays in the catalog's `notYetBound`.
 */
export function weatherFor(): Weather {
  let held: Held | undefined;
  const network = globalThis.fetch;
  const provider: MockInstance<typeof fetch> = vi
    .spyOn(globalThis, "fetch")
    .mockImplementation((input, init) => {
      const url = urlOf(input);
      if (url.hostname !== PROVIDER_HOST) return network(input, init);
      return Promise.resolve(
        held === undefined
          ? new Response(undefined, { status: PROVIDER_DOWN })
          : providerAnswer(url, held),
      );
    });
  return {
    world: {
      weatherHolds: (conditions) => {
        held = conditions;
        return Promise.resolve();
      },
      nightPasses: () =>
        Promise.reject(
          new Error(
            "the night's work is not bound on the API driver: the cohort's cells and their rollup are not built (design 194)",
          ),
        ),
    },
    forecast: () =>
      held === undefined
        ? Promise.reject(new Error("no weather holds"))
        : Promise.resolve(readingOf(held)),
    restore: () => {
      provider.mockRestore();
    },
  };
}
