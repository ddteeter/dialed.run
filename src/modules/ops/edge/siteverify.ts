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
 * Where siteverify is asked (#1501): Cloudflare's, unless `origin` is a
 * stand-in on this machine. e2e sets `TURNSTILE_VERIFY_ORIGIN` to the
 * stub it serves (`e2e/garmin/stub-origin.ts`), so the suite never waits
 * on Cloudflare; no deployment sets it.
 *
 * **Loopback over plain http, or Cloudflare's.** A Worker cannot reach
 * this machine, so the stub's origin is useless anywhere but a local run.
 * Anything else is ignored rather than honoured, so the variable cannot
 * point the bot check at a host that always says yes.
 */
export function siteverifyUrl(origin: string | undefined): string {
  const url =
    origin === undefined ? undefined : (URL.parse(origin.trim()) ?? undefined);
  const isLocal = url?.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname);
  return `${isLocal ? url.origin : CLOUDFLARE_ORIGIN}${SITEVERIFY_PATH}`;
}
