/**
 * The feed's own reads, on the wire (design 383 §D): the page's cursor,
 * the place the conditions block looks from, and what other runners wore
 * in those conditions. The feed's cards are kits (`./kits`).
 */
import { z } from "zod";

import { latitudeSchema, longitudeSchema, uiGroups } from "../garments";
import { PRECIP_LEVELS } from "../temperature";
import { celsius, textUpTo } from "../../sized";
import { countSchema } from "./closet";
import { dataOf } from "./kits";
import { runCursorSchema } from "./runs";

/**
A place's label, and a sentence, at their longest.
*/
const PLACE_MAX = 200;
const SENTENCE_MAX = 500;

/**
Two weeks: the widest window the block looks back over.
*/
const WINDOW_DAYS_MAX = 14;

/**
 * How much of the matched runners wore a group, which the app says beside
 * its bar: every one of them, more than half, or fewer.
 */
const groupShares = ["all", "most", "some"] as const;

export function feedQueryShape() {
  return { cursor: runCursorSchema().optional() };
}

/**
 * A coordinate as a query gives it, to two decimals: about a kilometre,
 * which is all the weather is asked for, so nothing finer is sent.
 */
function coordinateQuery(range: ReturnType<typeof latitudeSchema>) {
  return z
    .string()
    .max(7)
    .regex(/^-?\d{1,3}(?:\.\d{1,2})?$/u)
    .transform(Number)
    .pipe(range);
}

export function placeQueryShape() {
  return {
    lat: coordinateQuery(latitudeSchema()),
    lng: coordinateQuery(longitudeSchema()),
  };
}

/**
Where the runner's profile says they are: neither, until they have said.
*/
export function feedPlaceSchema() {
  const place = z.strictObject({
    lat: latitudeSchema(),
    lng: longitudeSchema(),
  });
  return dataOf(
    z.strictObject({
      place: place.optional(),
      city: textUpTo(PLACE_MAX).optional(),
    }),
  );
}

/**
 * What other runners wore in the conditions somewhere now. `conditions`
 * is left out when the reading there is not known, and `matched` when
 * fewer runners than the privacy floor logged them, however far back it
 * looked. `summary` is what the ones who got it right wore, in one
 * sentence, when there is one to say.
 */
export function wornNowSchema() {
  const group = z.strictObject({
    group: z.enum(uiGroups),
    runners: countSchema(),
    share: z.enum(groupShares),
  });
  const matched = z.strictObject({
    runners: countSchema(),
    groups: z.array(group).max(uiGroups.length),
    summary: textUpTo(SENTENCE_MAX).optional(),
  });
  const conditions = z.strictObject({
    feelsLikeC: celsius(),
    minFeelsLikeC: celsius(),
    maxFeelsLikeC: celsius(),
    precip: z.enum(PRECIP_LEVELS),
    windowDays: z.number().int().min(1).max(WINDOW_DAYS_MAX),
    matched: matched.optional(),
  });
  return dataOf(z.strictObject({ conditions: conditions.optional() }));
}
