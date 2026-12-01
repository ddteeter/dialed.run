/**
 * The Call's reading of its hour (R65·378): "Feels 36° damp", then
 * "AIR 41°". Feels leads, because every range and count the Call shows is
 * feels-like; the air temperature follows as the reading a forecast
 * names.
 *
 * It reads the request's conditions, not the result: the result carries
 * the hour's bands and no temperature. Both lines are `measuredLine`'s, so
 * the drawn and said halves cannot round apart.
 */
import type { Units } from "../../../lib/contracts";
import { measuredLine } from "../../../lib/contracts/measures";
import { PRECIP_WORD, precipClassOf } from "../../../lib/contracts/temperature";
import type { CallConditions } from "../contract";
import type { Line } from "./lines";
import { words } from "./words-data";

export interface CallReading {
  /**
   * "Feels 36° damp", said "Feels like 36 degrees, damp": the feel and
   * its precip class in the app's sky words, so a wet hour reads "rain"
   * (`PRECIP_WORD`; owner, 2026-12-01).
   */
  feels: Line;
  /**
   * "Air 41°", said "Air, 41 degrees", typed in sentence case for `Mono`
   * to draw in capitals.
   */
  air: Line;
}

/**
 * The reading for a Call's conditions, or nothing with no forecast.
 */
export function callReading(
  conditions: CallConditions,
  units: Units,
): CallReading | undefined {
  if (conditions.kind === "none") return undefined;
  return {
    feels: measuredLine(
      [
        [
          { kind: "temp", tempC: conditions.feelsLikeC, feels: "Feels" },
          {
            kind: "word",
            word: PRECIP_WORD[precipClassOf(conditions.precipMm)],
          },
        ],
      ],
      units,
    ),
    air: measuredLine(
      [
        [
          { kind: "word", word: words.air.text },
          { kind: "temp", tempC: conditions.tempC },
        ],
      ],
      units,
    ),
  };
}
