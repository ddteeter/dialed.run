/**
 * The device's time zone, written where the server can read it (#1110).
 *
 * A classic inline script for the document's `<head>`, beside the theme's
 * (`./theme`): the root route puts it there with the request's nonce. It
 * writes the zone `Intl` resolves into `ZONE_COOKIE`, as it is (see
 * `zoneFromCookieHeader`), on every page view,
 * so the next request carries it, kept a year and renewed each time. On
 * https the cookie is `Secure`; the dev server's plain http could not
 * write it if it were. Anything that throws leaves no cookie, and the
 * server then reads UTC, as it did before.
 */
import { ZONE_COOKIE, ZONE_COOKIE_MAX_AGE_S } from "../zone-cookie";

// The cookie's name and `=`, as a JavaScript string literal.
const COOKIE_START = JSON.stringify(`${ZONE_COOKIE}=`);

export const ZONE_HEAD_SCRIPT = `try{var z=new Intl.DateTimeFormat().resolvedOptions().timeZone;if(z)document.cookie=${COOKIE_START}+z+"; Path=/; Max-Age=${String(ZONE_COOKIE_MAX_AGE_S)}; SameSite=Lax"+(location.protocol==="https:"?"; Secure":"")}catch(e){}`;
