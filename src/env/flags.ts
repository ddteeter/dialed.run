/**
 * Build flags: Vite's `import.meta.env.VITE_*`, replaced at build time in
 * the Worker's code as well as the client's. Not bindings, and not in
 * `wrangler.jsonc`.
 */

/**
 * Whether each request counts its D1 statements and rows read and says so
 * in a response header (design 182, part 2). `playwright.config.ts`'s dev
 * server sets `VITE_D1_QUERY_TALLY=1`; a production build, made without
 * it, folds this to `false`, and the counter away with it.
 */
export function isQueryTallyEnabled(): boolean {
  return import.meta.env.VITE_D1_QUERY_TALLY === "1";
}

/**
 * The commit this Worker was built from, which Sentry calls its `release`
 * (#1244). CI's bundle job builds with `VITE_SENTRY_RELEASE` set to the
 * commit, and the deploy uploads the source maps under the same one, so
 * an event groups by the deploy that made it. A local build has none.
 */
export function sentryRelease(): string | undefined {
  const release = import.meta.env.VITE_SENTRY_RELEASE;
  return release === "" ? undefined : release;
}
