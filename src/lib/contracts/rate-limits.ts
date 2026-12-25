/**
 * What `rate_limits` counts, as its `kind` column stores it: one
 * fixed-window count per kind and subject.
 *
 * The sends a visitor can ask for again, each limited on its own (a runner
 * who has used up their confirm links can still reset a password):
 *
 * - `verify` — a link confirming the account's address;
 * - `reset` — a password reset link;
 * - `change` — a link confirming a new address.
 *
 * And two forms anyone can fill, which send no email but borrow the same
 * hourly window, so a script cannot fill the Desk:
 *
 * - `access` — Au5's request (ACC-5);
 * - `takedown` — `/takedown`'s request (design 136).
 *
 * Whose count each one is, is in `RATE_LIMIT_KINDS_BY_SUBJECT`.
 */
export const SEND_LIMIT_KINDS = [
  "verify",
  "reset",
  "change",
  "access",
  "takedown",
] as const satisfies readonly RateLimitKind[];

/**
 * Every kind, under what its subject is (design 221). A kind exists by
 * being written in the group that says whose count it is, so there is
 * no kind without a subject. What ends a count follows from its group: the
 * purge forgets a closed account's `address` and `runner` counts, and the
 * hourly sweep ends every count a day after its window.
 */
export const RATE_LIMIT_KINDS_BY_SUBJECT = {
  /**
   * An email address, lowercased, whether or not it has an account:
   *
   * - the three links among the sends above;
   * - `sign-in` — email sign-in's tries for one typed address
   *   (`SIGN_IN_TRIES`);
   * - `takedown-to` — `/takedown`'s receipts to one address, whoever asks
   *   (SA-M11);
   * - `access-to` — Au5's confirmed asks for one address in a day;
   * - `access-confirm-to` — the confirm links Au5's asks send one address
   *   in a day, whoever asks.
   */
  address: [
    "verify",
    "reset",
    "change",
    "sign-in",
    "takedown-to",
    "access-to",
    "access-confirm-to",
  ],
  /**
   * A visitor's IP. Its key is the address's network (`visitorAddress`,
   * SA-M11), so one line is one visitor:
   *
   * - the two forms among the sends above;
   * - `resend-visitor` — Au4's Resend, per visitor, before the address is
   *   counted (SA-M12);
   * - `csp-report` — the CSP reports one visitor's browser posts, so a
   *   script cannot spend the error tracker's quota (SA-L19).
   */
  visitor: ["access", "takedown", "resend-visitor", "csp-report"],
  /**
   * A runner's id:
   *
   * - `change-runner` — one runner's email-change requests, whatever
   *   addresses they name;
   * - `enrich-runner` — one runner's enrichment requests;
   * - `upload-runner` — one runner's run-file uploads (SA-M29);
   * - `manual-run-runner` — one runner's typed runs and weather retries
   *   in a day;
   * - `health-run-runner` — the runs one runner's app sends from Apple
   *   Health in a day (design 379);
   * - `report-runner` — one runner's reports in a day (design 232);
   * - `report-at-once` — one runner's reports a day that hide at once, of
   *   a reason on the removal clock (design 232);
   * - `weather-runner` — the weather-provider calls made for one runner
   *   in a day (SA-M13);
   * - `photo-runner` — one runner's photo uploads in a day, kit and
   *   garment (SA-M14);
   * - `purge-runner` — the edge purges one runner's own writes make in a
   *   minute (SA-L15);
   * - `deletion-notice` — the "delete scheduled" emails one runner is
   *   owed in a day;
   * - `correction-runner` — one runner's product corrections in a day;
   * - `strava-connect-runner` — the Strava code exchanges one runner's
   *   connect callbacks make in an hour;
   * - `shared-row-runner` — the shared brand and product rows one
   *   runner's saves make in a day, one count a row;
   * - `handle-runner` — the handle claims one runner makes in an hour
   *   that reach the moderation check;
   * - `api-token-runner` — the read tokens one runner makes in a day
   *   (design 346);
   * - `takedown-valve` — the busy-hour alerts one operator is owed in an
   *   hour from the first, under the operator's own id.
   */
  runner: [
    "change-runner",
    "enrich-runner",
    "upload-runner",
    "manual-run-runner",
    "health-run-runner",
    "report-runner",
    "report-at-once",
    "weather-runner",
    "photo-runner",
    "purge-runner",
    "deletion-notice",
    "correction-runner",
    "strava-connect-runner",
    "shared-row-runner",
    "handle-runner",
    "api-token-runner",
    "takedown-valve",
  ],
  /**
   * `GLOBAL_SUBJECT`, a count kept across everyone:
   *
   * - `page-fetch` — enrichment's page fetches;
   * - `proxy-call` — enrichment's proxy calls;
   * - `model-call` — enrichment's model calls;
   * - `google-start` — the Continue with Google presses that start a
   *   sign-in, in an hour: each one is a state row Better Auth writes.
   */
  global: ["page-fetch", "proxy-call", "model-call", "google-start"],
  /**
   * A product's id:
   *
   * - `proxy-product` — enrichment's proxy calls for one product.
   */
  product: ["proxy-product"],
} as const;

/**
What a count's subject can be.
*/
export type RateLimitSubject = keyof typeof RATE_LIMIT_KINDS_BY_SUBJECT;

/**
 * Every kind `rate_limits.kind` stores: each group above, in turn. A
 * tuple, because the column's enum reads it.
 */
export const RATE_LIMIT_KINDS = [
  ...RATE_LIMIT_KINDS_BY_SUBJECT.address,
  ...RATE_LIMIT_KINDS_BY_SUBJECT.visitor,
  ...RATE_LIMIT_KINDS_BY_SUBJECT.runner,
  ...RATE_LIMIT_KINDS_BY_SUBJECT.global,
  ...RATE_LIMIT_KINDS_BY_SUBJECT.product,
] as const;

/**
 * How many handles one runner may try in an hour, whatever they type;
 * past it the claim is refused before the moderation check (owner,
 * 2026-11-23, a number the owner can retune). Here, not with the other
 * limits, because the handle form's sentence says it.
 */
export const HANDLE_CLAIMS_PER_HOUR = 20;

export type SendLimitKind = (typeof SEND_LIMIT_KINDS)[number];
export type RateLimitKind = (typeof RATE_LIMIT_KINDS)[number];

/**
The subject of a count kept across everyone rather than per address or runner.
*/
export const GLOBAL_SUBJECT = "global";
