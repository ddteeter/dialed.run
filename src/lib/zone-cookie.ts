/**
 * The device's time zone, carried to the server in a cookie (#1110; the
 * owner, 2026-11-26 and 2026-12-05).
 *
 * Pages render on the server, which cannot ask the browser for its zone.
 * So the head script (`lib/browser/time-zone`) writes the zone into a
 * first-party cookie on every page view, and a signed-in runner with no
 * place reads their own times on that clock rather than UTC. A first page
 * view before the cookie exists still reads UTC, which the owner accepted.
 *
 * Isomorphic, so both halves name the cookie from one place: the browser
 * writes it, and the server parses it (`modules/notifications`'s device
 * zone).
 */
import { isTimeZone } from "./dates";

/**
 * The cookie's name. Not `__Host-`: that prefix needs `Secure`, which a
 * page on plain http (the dev server) cannot write.
 */
export const ZONE_COOKIE = "dialed_tz";

/**
 * A year (the owner, 2026-12-05), renewed on every page view.
 */
export const ZONE_COOKIE_MAX_AGE_S = 31_536_000;

/**
 * The device's zone from a `Cookie` header, or none. A trust boundary: the
 * value is the browser's to write, so it is kept only if `Intl` accepts it
 * and it decodes. A zone `Intl` refuses would throw at render, on every
 * screen that shows a time.
 */
export function zoneFromCookieHeader(
  cookieHeader: string | null,
): string | undefined {
  const prefix = `${ZONE_COOKIE}=`;
  const pair = cookieHeader
    ?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  if (pair === undefined) return undefined;
  try {
    const zone = decodeURIComponent(pair.slice(prefix.length));
    return isTimeZone(zone) ? zone : undefined;
  } catch {
    // A malformed escape: nothing the head script would write.
    return undefined;
  }
}
