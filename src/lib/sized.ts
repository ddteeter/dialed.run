/**
 * Schemas that state their size, for the places a schema is built at
 * module scope: every string, number and list a schema admits is bounded
 * where it is built, and a site that names one of these states its number
 * without a `.max()` of its own.
 *
 * Imports nothing but zod, so a file in the first-load chunk can use it.
 */
import { z } from "zod";

/**
 * Text of at most `max` characters. Past it nothing else is asked of the
 * value: no pattern, refinement or transform runs on text that long, and
 * the one issue says `error`, or zod's own words when none is given.
 */
export function textUpTo(max: number, error?: string) {
  return z.string().max(max, { error, abort: true });
}

/**
 * A list of at most `max` of `item`. A longer one is refused in `error`,
 * or in zod's own words when none is given.
 */
export function listUpTo<T extends z.ZodType>(
  item: T,
  max: number,
  error?: string,
) {
  return z.array(item).max(max, error);
}

/**
 * An amount from zero to `max`. Past `max` nothing else is asked of the
 * value, and the one issue says `error`, or zod's own words when none is
 * given.
 */
export function amountUpTo(max: number, error?: string) {
  return z.number().nonnegative().lte(max, { error, abort: true });
}

/**
 * The last second a JavaScript `Date` holds, so anything that formats an
 * instant can format every one a schema admits.
 */
export const LAST_SECOND = 8_640_000_000_000;

/**
 * The last millisecond a JavaScript `Date` holds: `LAST_SECOND`, in
 * milliseconds, for a time kept as epoch ms.
 */
export const LAST_MILLISECOND = 8_640_000_000_000_000;

/**
 * The most a count is taken to be, a billion: more rows than a database
 * of ours holds, so more than anything counted from one.
 */
export const COUNT_MAX = 1_000_000_000;

/**
 * The most a provider's numbered id is taken to be: sixteen digits, under
 * the largest whole number JavaScript holds exactly, so every id a schema
 * admits reads back as the digits that were sent.
 */
export const PROVIDER_ID_MAX = 1_000_000_000_000_000;

/**
 * The longest key an object in storage has: R2 takes none longer than
 * 1,024 bytes, so no key written holds more characters.
 */
export const OBJECT_KEY_MAX = 1024;

/**
 * The longest address any field takes: 254 characters, the most a mail
 * path can carry (RFC 5321). One number for every schema that reads an
 * address.
 */
export const EMAIL_MAX_LENGTH = 254;

/**
 * A temperature in Celsius, between -150 and 150: past any air temperature
 * or wind chill recorded, and any a garment is rated for.
 */
export function celsius() {
  return z.number().gte(-150).lte(150);
}
