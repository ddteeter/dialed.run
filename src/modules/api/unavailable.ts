/**
 * A weather read that failed, with what it failed on: the row's
 * `UPSTREAM_UNAVAILABLE`, which the frame reports and answers as a 503.
 */
export class UpstreamUnavailable extends Error {
  constructor(cause: unknown) {
    super("a weather read failed", { cause });
    this.name = "UpstreamUnavailable";
  }
}
