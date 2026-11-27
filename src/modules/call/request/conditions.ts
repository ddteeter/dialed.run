/**
 * The hour's conditions at the runner's home place, as the Call takes
 * them (design sprint-a7).
 *
 * The fetch is handed in. `weather`'s `forecast` is not yet fit for the
 * Call (QUESTIONS.md, A7 Q2), so nothing here imports it: whoever wires a
 * route passes the fetch it may use, and where a failure is reported.
 */
import { coreDb } from "../../../env";
import type { WeatherObservation } from "../../../lib/contracts";
import type { CallConditions } from "../contract";
import { placeFrom, runnerRowOf } from "./runner";

/**
A forecast for one place and hour: `weather`'s `forecast` has this shape.
*/
export type ForecastFetch = (
  lat: number,
  lng: number,
  at: Date,
) => Promise<WeatherObservation>;

export interface ForecastDeps {
  fetch: ForecastFetch;
  /**
  Told of a fetch that threw, so a forecast that keeps failing is seen (law 7).
  */
  report: (error: unknown) => void;
}

const NO_FORECAST: CallConditions = { kind: "none" };

/**
The fields of a forecast a Call is asked about.
*/
export function conditionsFrom(forecast: WeatherObservation): CallConditions {
  return {
    kind: "forecast",
    tempC: forecast.tempC,
    feelsLikeC: forecast.feelsLikeC,
    precipMm: forecast.precipMm,
    windKph: forecast.windKph,
  };
}

/**
 * The conditions for the hour starting at `hourStart` (epoch seconds) at
 * the runner's home place.
 *
 * A runner with no place, and a fetch that throws, both give a Call with
 * no forecast, which the scorer answers from the runner's bands alone: the
 * forecast is secondary to the Call and never fails it (law 5).
 */
export async function homeConditions(
  runnerId: string,
  hourStart: number,
  forecast: ForecastDeps,
): Promise<CallConditions> {
  const home = placeFrom(await runnerRowOf(coreDb(), runnerId));
  if (home === undefined) return NO_FORECAST;
  try {
    const at = new Date(hourStart * 1000);
    return conditionsFrom(await forecast.fetch(home.lat, home.lng, at));
  } catch (error) {
    forecast.report(error);
    return NO_FORECAST;
  }
}
