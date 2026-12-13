# Design 366: the CSP is enforced

### Stage 2 — the public

This replaces the bullet "**Enforce the Content-Security-Policy**": #362
enforced it before the public gate, on the strength of the e2e suite rather than
the friends stage's reports (owner, 2026-11-18 on #849, and 2026-12-10).

- **The Content-Security-Policy is enforced** (#362, design 366). Every e2e test
  fails on a violation, in Chromium on both servers and in WebKit on the build.
  A violation in production is blocked and still reported to `/api/csp-report`,
  so `SENTRY_DSN` must be set to see one. The suite stubs Turnstile (#1501), so
  the deploy's production smoke test opens `/auth/signup` on the uploaded
  version. A violation, or a sign-up page that is not a 200 with its heading,
  fails it and rolls the deploy back; a Turnstile frame that never comes, with
  no violation, writes a warning on the smoke job (owner, 2026-12-11 on #362),
  so read the run's warnings after each deploy. Nothing automated reaches the
  Google and Strava sign-in redirects (`form-action`), so read Sentry's CSP
  reports after the first deploy that carries the flip, and again before the
  public gate. A report there is a page that broke for someone: fix the policy
  or the page, never by adding `'unsafe-inline'` or `'unsafe-eval'`.
