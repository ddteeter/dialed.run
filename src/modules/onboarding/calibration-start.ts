import type { DistanceUnit, TempUnit, Units } from "../../lib/contracts";

/**
 * Where the runner runs, once there is an answer: a typed city the lookup
 * found (its name and coordinates), the browser's coordinates alone, or
 * the place already saved.
 */
export interface Place {
  label?: string | undefined;
  lat: number;
  lng: number;
  /**
  Find's stamp on a found city, handed back with it. A saved place has none.
  */
  stamp?: string | undefined;
}

/**
 * Where the calibration form starts (#1134).
 *
 * - `locale` is O1: nothing answered yet, and units guessed from the
 *   browser's locale.
 * - `profile` is Settings › How you run: what is saved, as it is saved.
 *   Without it the sub-page opened blank, with the locale's units, and
 *   saving put them back over the runner's own.
 */
export type CalibrationStart =
  | Readonly<{
      from: "locale";
      units: Units;
      thermalLevel?: undefined;
      place?: undefined;
    }>
  | Readonly<{
      from: "profile";
      units: Units;
      thermalLevel: number | undefined;
      place: Place | undefined;
    }>;

/**
What the form holds when it is sent.
*/
export interface CalibrationAnswers {
  thermalLevel: string | undefined;
  typed: string;
  place: Place | undefined;
  tempUnit: TempUnit;
  distanceUnit: DistanceUnit;
}

/**
 * A typed city is an answer only once found; a blank field is no answer
 * at all.
 */
export function typedCity(typed: string): string | undefined {
  return typed.trim() === "" ? undefined : typed;
}

/**
 * Which place a place is, whichever object holds it: the page read again
 * hands the saved place over in a new one, and it is still the saved
 * place (#2285). A found city carries a stamp and a saved one none, so
 * sending the saved place back as a change would be refused, or rewrite
 * its coordinates.
 */
function placeKey(place: Place | undefined): string {
  return JSON.stringify([place?.label, place?.lat, place?.lng]);
}

/**
 * What the form sends.
 *
 * **O1 sends every answer**, the units included: a new runner's units are
 * the locale's guess, and nothing stores them unless this does.
 *
 * **Settings sends only what the runner changed**, besides the one
 * required answer. `saveCalibration` leaves alone a column that is not
 * sent, so the saved units and place stay as they are unless the runner
 * changed them here. A blank field over a removed chip is no answer, so
 * the saved place stays then too, as on O1.
 */
export function calibrationPayload(
  start: CalibrationStart,
  answers: CalibrationAnswers,
) {
  const { place, typed, tempUnit, distanceUnit } = answers;
  const placeFields = {
    cityLabel: place === undefined ? typedCity(typed) : place.label,
    lat: place?.lat,
    lng: place?.lng,
    stamp: place?.stamp,
  };
  const thermalLevel = Number(answers.thermalLevel);
  if (start.from === "profile") {
    const isPlaceKept =
      placeKey(place) === placeKey(start.place) &&
      typedCity(typed) === undefined;
    return {
      thermalLevel,
      ...(!isPlaceKept && placeFields),
      ...(tempUnit !== start.units.temp && { tempUnit }),
      ...(distanceUnit !== start.units.distance && { distanceUnit }),
    };
  }
  return { thermalLevel, ...placeFields, tempUnit, distanceUnit };
}
