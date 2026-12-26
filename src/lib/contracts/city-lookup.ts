import { z } from "zod";

import { roundCoordinate } from "../coords";
import { latitudeSchema, longitudeSchema } from "./garments";
import type { ResolvedPlace } from "./weather";

/**
 * The typed city's contract (round 26 #12), shared by the field that asks
 * (`ui/CityFinder`, on O1 and on Your conditions) and the server function
 * that answers (onboarding's `lookUpCityFn`). In `lib/` because `ui/`
 * imports `lib/` and never a module.
 */

/**
 * A city's name in the parts a row of several reads (Design 410, #1654):
 * the city in bold, then "Region · Country". The region is absent where
 * the city has none, or it is the city's own name.
 */
export interface CityParts {
  readonly city: string;
  readonly region: string | undefined;
  readonly country: string;
}

/**
 * A city Find found: where it is, its name as the profile keeps it, and
 * that name in parts.
 */
export type FoundCity = ResolvedPlace & { parts: CityParts };

/**
 * A city Find offers: a city found, and the stamp Use this hands back so
 * the place is saved as Find named it.
 */
export type FoundPlace = FoundCity & { stamp: string };

/**
 * What Find came to. Three answers, because the field does three different
 * things with them:
 *
 * - `found` — the cities the typed place could be (#967), one to five, in
 *   Find's order (Design 410), each with its own Use this; `hasMore` when a
 *   sixth matched too;
 * - `not-found` — a field message: the fix is in the field;
 * - `unavailable` — the lookup itself failed, the `NOT FOUND YET` band.
 */
export type CityLookup =
  | {
      kind: "found";
      places: readonly [FoundPlace, ...FoundPlace[]];
      hasMore: boolean;
    }
  | { kind: "not-found" }
  | { kind: "unavailable" };

/**
 * What Find sends, and the one field message it can fail with before it
 * asks. Error copy lives in the schema (§Forms & failure), so the field
 * and the server read the same sentence.
 *
 * `timeZone` is the browser's (`Intl`'s), so the cities in it come first
 * (Design 410); absent, Find orders by population alone. It is only
 * compared with each city's zone, never kept.
 */
export const cityLookupInput = z.object({
  label: z
    .string()
    .trim()
    .min(1, { error: "Type the city you run in." })
    .max(120, { error: "Type just the city and its state or country." }),
  timeZone: z.string().max(64).optional(),
});

/**
 * The field message for a place Find cannot find, quoting what
 * was typed so the runner can see the typo.
 */
export function cityNotFound(label: string): string {
  return `We couldn't find "${label}". Check the spelling, or try a nearby city.`;
}

/**
 * A profile's coordinates, rounded as they are parsed (task 127, STR-14;
 * R-110): the fallback point is often home, and nothing needs more than
 * `lib/coords`' two places. Rounding here, at the boundary both writers of
 * the place parse through (O1's calibration and Your conditions' Use
 * this), means `onboarding/profile.ts` stores what it is given and an
 * absent coordinate never reaches the rounding at all.
 */
export function profileLatitude() {
  return latitudeSchema().transform(roundCoordinate);
}
export function profileLongitude() {
  return longitudeSchema().transform(roundCoordinate);
}

/**
 * Find's stamp on a place, as Use this hands it back: hex, bounded, and
 * checked by the place writers rather than here.
 */
export const placeStampSchema = z.string().max(64);

/**
 * A place the runner found and pressed Use this on: Find's name for it
 * and where it is (round 26 #12). What the one writer of the
 * profile's place takes (FEED-5), from O1 and from Your conditions alike.
 */
export function placeInput() {
  return z.object({
    cityLabel: z.string().trim().min(1).max(200),
    lat: profileLatitude(),
    lng: profileLongitude(),
    stamp: placeStampSchema,
  });
}
export type Place = z.infer<ReturnType<typeof placeInput>>;
