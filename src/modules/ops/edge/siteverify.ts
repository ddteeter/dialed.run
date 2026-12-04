/**
 * Where Turnstile's siteverify is asked (#1501), apart from the check that
 * asks it (`modules/ops/edge/turnstile.ts`), because e2e's stand-in serves
 * the same path from plain Node, which cannot load `env` or Sentry.
 */

const CLOUDFLARE_ORIGIN = "https://challenges.cloudflare.com";

/**
Siteverify's path, on Cloudflare's origin or the e2e stand-in's.
*/
export const SITEVERIFY_PATH = "/turnstile/v0/siteverify";

/**
 * The hosts a stand-in for siteverify may be on: this machine, and
 * nowhere else.
 */
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

/**
 * Cloudflare's always-pass test secret
 * (https://developers.cloudflare.com/turnstile/troubleshooting/testing/),
 * which local runs and CI verify with. The only secret a stand-in may
 * answer for: Cloudflare accepts every token under it, so a stand-in that
 * says yes says nothing Cloudflare would not, and a real secret is never
 * sent anywhere but Cloudflare.
 */
export const ALWAYS_PASS_SECRET = "1x0000000000000000000000000000000AA";

/**
 * Where siteverify is asked (#1501): Cloudflare's, unless `origin` is a
 * stand-in on this machine and `secret` is the always-pass test secret.
 * e2e sets `TURNSTILE_VERIFY_ORIGIN` to the stub it serves
 * (`e2e/garmin/stub-origin.ts`), so the suite never waits on Cloudflare;
 * no deployment sets it.
 *
 * **Loopback over plain http, or Cloudflare's.** A Worker cannot reach
 * this machine, so the stub's origin is useless anywhere but a local run.
 * Anything else, a value that is not a string included (a binding can be
 * JSON), is ignored rather than honoured, so the variable cannot point
 * the bot check at a host that always says yes.
 */
export function siteverifyUrl(
  origin: unknown,
  secret: string | undefined,
): string {
  const isStandIn = secret === ALWAYS_PASS_SECRET && typeof origin === "string";
  // No `trim()`: the URL parser strips leading and trailing spaces itself
  // (WHATWG URL), which the padded case in the tests holds.
  const url = isStandIn ? (URL.parse(origin) ?? undefined) : undefined;
  const isLocal = url?.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  return `${isLocal ? url.origin : CLOUDFLARE_ORIGIN}${SITEVERIFY_PATH}`;
}
