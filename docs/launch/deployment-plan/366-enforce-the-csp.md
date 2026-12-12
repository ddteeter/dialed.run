# Design 366: the CSP is enforced

### Stage 2 — the public

This replaces the bullet "**Enforce the Content-Security-Policy**": #362
enforced it before the public gate, on the strength of the e2e suite
rather than the friends stage's reports (owner, 2026-11-18 on #849, and
2026-12-10).

- **The Content-Security-Policy is enforced** (#362, design 366). Every
  e2e test fails on a violation, in Chromium on both servers and in WebKit
  on the build. A violation in production is blocked and still reported to
  `/api/csp-report`, so `SENTRY_DSN` must be set to see one. The suite
  stubs Turnstile (#1501), so the deploy's production smoke test opens
  `/auth/signup` on the uploaded version and fails, rolling the deploy
  back, on a violation or on a Turnstile frame that never comes. Nothing
  automated reaches the Google and Strava sign-in redirects
  (`form-action`), so read Sentry's CSP reports after the first deploy
  that carries the flip, and again before the public gate. A report there is a page that broke
  for someone: fix the policy or the page, never by adding
  `'unsafe-inline'` or `'unsafe-eval'`.
