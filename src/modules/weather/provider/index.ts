/**
 * The one place that decides which upstream we talk to.
 *
 * `WeatherProvider` (lib/contracts) has always been the seam, but every
 * call site reached past it and constructed the Visual Crossing adapter
 * itself, which made the interface decorative: swapping or A/B-ing a
 * provider meant editing each caller, and a test could only substitute one
 * by monkey-patching the module.
 *
 * Callers now ask for `weatherProvider()` and get whatever this file says.
 */
import { env } from "../../../env";
import type {
  ClimateNormals,
  ClimatePlace,
  WeatherObservation,
} from "../../../lib/contracts";
import { spendReceipt } from "../../ops/limits";
import type { WeatherReceipt } from "../budget";
import {
  createVisualCrossingProvider,
  NORMALS_REQUESTS,
} from "./visual-crossing";

export { NORMALS_REQUESTS } from "./visual-crossing";

/**
 * The provider, each request paid for: every method takes a receipt for
 * each request it makes upstream (`runnerWeatherBudget`), so a call that
 * skipped the runner's budget does not compile, and spends it.
 */
export interface CountedWeatherProvider {
  observation(
    receipt: WeatherReceipt,
    lat: number,
    lng: number,
    at: Date,
  ): Promise<WeatherObservation>;
  climateNormals(
    receipts: readonly WeatherReceipt[],
    place: ClimatePlace,
  ): Promise<ClimateNormals>;
  forecast(
    receipt: WeatherReceipt,
    lat: number,
    lng: number,
    at: Date,
  ): Promise<WeatherObservation>;
}

export function weatherProvider(): CountedWeatherProvider {
  const provider = createVisualCrossingProvider(env.VISUAL_CROSSING_API_KEY);
  return {
    async observation(receipt, lat, lng, at) {
      spendReceipt(receipt, "weather-runner");
      return provider.observation(lat, lng, at);
    },
    async climateNormals(receipts, place) {
      if (receipts.length !== NORMALS_REQUESTS) {
        throw new TypeError(
          `Normals make ${String(NORMALS_REQUESTS)} requests, paid for ${String(receipts.length)}`,
        );
      }
      for (const receipt of receipts) spendReceipt(receipt, "weather-runner");
      return provider.climateNormals(place);
    },
    async forecast(receipt, lat, lng, at) {
      spendReceipt(receipt, "weather-runner");
      return provider.forecast(lat, lng, at);
    },
  };
}
