/**
 * Secrets are set via `wrangler secret` in production and .dev.vars
 * locally, so `wrangler types` cannot see them — they are declared here.
 * Optional: code must degrade when absent (CLAUDE.md law 5).
 */
declare namespace Cloudflare {
  interface Env {
    SENTRY_DSN?: string;
    /** The speed rollup's Analytics Engine SQL API token (design 165),
     * Account Analytics Read, and the account it reads, a var. Either
     * absent or empty: the rollup reports itself unconfigured in the daily
     * digest and nothing else changes (law 5). See
     * `modules/ops/speed/vitals-rollup.ts`. */
    ANALYTICS_SQL_TOKEN?: string;
    CF_ACCOUNT_ID?: string;
    GOOGLE_CLIENT_ID?: string;
    GOOGLE_CLIENT_SECRET?: string;
    /** Visual Crossing Timeline API key (000/103) — does not exist yet;
     * modules/weather degrades to `weather_pending` while absent. */
    VISUAL_CROSSING_API_KEY?: string;
    // Strava OAuth + webhook (lane 102). Credentials don't exist yet — the
    // connect/webhook path degrades to a no-op until a human sets these via
    // `wrangler secret` (CLAUDE.md law 5).
    // "Import from Garmin" (plan 160, phase 1): the Personal API key and the
    // one user it belongs to, both `wrangler secret`. Either absent hides
    // the feature (`modules/runs/garmin/config.ts`).
    GARMIN_API_KEY?: string;
    GARMIN_OWNER_USER_ID?: string;
    // Set only by e2e, which serves a stub Personal API; Garmin's own
    // origin otherwise.
    GARMIN_API_ORIGIN?: string;
    STRAVA_CLIENT_ID?: string;
    STRAVA_CLIENT_SECRET?: string;
    STRAVA_WEBHOOK_VERIFY_TOKEN?: string;
    /** The webhook's callback key (SA-M6), a `wrangler secret`: Strava
     * delivers to `/api/strava/<this>`, the URL the subscription was
     * registered with, and every other key is a 404. Unset or blank, the
     * webhook answers nothing. See `modules/runs/strava/webhook.ts`. */
    STRAVA_WEBHOOK_PATH_SECRET?: string;
    /** Our Strava push subscription's id (task 127, STR-4), as a string —
     * a `wrangler secret`, set once the subscription call returns it
     * (D-208). Every webhook
     * event whose `subscription_id` differs is dropped before the queue,
     * and absent, every event is (fail closed). See
     * `modules/runs/strava/webhook.ts`. */
    STRAVA_SUBSCRIPTION_ID?: string;
    /** Firecrawl key (107) — the proxy fetch for shops that refuse a
     * Worker. Absent: a refusal is recorded as a failed fetch and nothing
     * else happens (law 5). See `modules/enrichment/firecrawl.ts`. */
    FIRECRAWL_API_KEY?: string;
    /** OpenAI key (107) — the LLM extraction rung, the one source of a
     * product's composition. Absent: the ladder stops at the declared
     * rungs and the product has a name and an image but no composition
     * (law 5). Straight to OpenAI rather than through OpenRouter since the
     * PR #72 review; the eval still reads `OPENROUTER_API_KEY` from
     * `.dev.vars`, because it compares several vendors' models. See
     * `modules/enrichment/model/from-env.ts`. */
    /** Admin user ids (106), comma-separated. Absent or empty means NO
     * admins, which fails closed: the review queue becomes unreachable
     * rather than open to everyone. See `modules/safety/rules/admin.ts`. */
    ADMIN_USER_IDS?: string;
    /** OpenAI key (106) — the photo screening classifier
     * (`omni-moderation-latest`). Absent: a photo stays `pending`, so its
     * owner sees it and the public does not, and the screening-retry cron
     * re-drives it once the key exists (law 5). See
     * `modules/safety/screening/classifier/`. */
    OPENAI_API_KEY?: string;
    /** Turnstile's server secret (125, OPS-5). Absent: every verification
     * refuses — the check fails closed, and `ops/edge/turnstile.ts` reports the
     * misconfiguration to Sentry. Locally and in CI, Cloudflare's
     * always-pass test secret stands in. */
    TURNSTILE_SECRET_KEY?: string;
    /** Turnstile's public site key (125, OPS-5), handed to the widget by a
     * loader. A var, not a secret: it is printed into the page. */
    TURNSTILE_SITE_KEY?: string;
    /** Set only by e2e, which answers siteverify on this machine (#1501);
     * Cloudflare's origin otherwise, and for any origin that is not
     * loopback (`ops/edge/turnstile.ts`'s `siteverifyUrl`). No deployment
     * sets it, which `test/ops/turnstile.test.ts` holds. */
    TURNSTILE_VERIFY_ORIGIN?: string;
    /** The app's public origin, `https://…` in production (125, OPS-4).
     * Better Auth builds its callbacks from it, and its scheme decides the
     * `__Host-` cookie prefix. A var in wrangler.jsonc, set by the
     * owner; `/api/health` names it when absent. */
    BETTER_AUTH_URL?: string;
    /** The public photo bucket's origin (D-153, design 163 step 8), a var
     * in wrangler.jsonc: `https://photos.dialed.run`, which the policy's
     * `img-src` admits (`lib/public-photos.ts`). It is the switch: absent
     * or empty, no photo is copied to `PUBLIC_PHOTOS` and `/k` shows none,
     * while copies already there are still deleted. See
     * `modules/ops/public-web/public-photos.ts`. */
    PUBLIC_PHOTOS_ORIGIN?: string;
    /** Signs unsubscribe links (task 126; owner, 2026-09-27) — their own
     * secret, so rotating `BETTER_AUTH_SECRET` does not break every link in
     * every inbox, and an unsubscribe signature can never stand in for
     * anything auth signs. Absent: no link is built, so no optional email
     * goes, and every link is refused (fail closed); `/api/health` names
     * it. */
    UNSUBSCRIBE_SECRET?: string;
    /** Signs read tokens for the API (design 346): `drn_`, 32 random bytes,
     * then their HMAC under this key, so a forged token is refused before
     * any read. Its own secret, so rotating `BETTER_AUTH_SECRET` leaves
     * tokens alone; rotating this one refuses every token ever made.
     * Absent: no token is made, and every token request is a reported
     * 500 (fail closed). */
    API_TOKEN_SECRET?: string;
    /** Signs the app's sessions on the API's host (design 370 §A3; owner,
     * 2026-12-12): the API's own auth instance signs each bearer with it,
     * so a bearer is no web cookie, nor a cookie a bearer. At least 32
     * bytes, and neither `BETTER_AUTH_SECRET` nor `API_TOKEN_SECRET`.
     * Absent or one of those: the API's instance is not built, and every
     * row that needs a session is a reported 500 (fail closed). */
    API_SESSION_SECRET?: string;
    /** Keys a `/takedown` visitor's IP for the abuse limits (design 137;
     * owner, 2026-10-10) — its own secret, as unsubscribe's is. Absent:
     * requesters are matched by email alone. Optional, so health does not
     * fail without it. */
    TAKEDOWN_SECRET?: string;
    /** Keys the fingerprint of a closed account's addresses (SA-L09;
     * owner, 2026-11-15), its own secret, as takedown's is. Rotating it
     * forgets every closed address. Absent: a closed account is purged
     * with nothing kept, and no sign-up is refused for one. */
    CLOSED_ADDRESS_SECRET?: string;
    /** The moderation thresholds, as JSON (`safety/screening/thresholds.ts`): read
     * from config rather than source, its value kept with the deploy
     * checklist's private notes. Absent or malformed: moderation fails
     * closed, and the hourly sweep tells Sentry. */
    MODERATION_THRESHOLDS?: string;
  }
}
