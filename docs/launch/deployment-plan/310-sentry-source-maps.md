# Sentry reads production stack traces (#1244, design 310)

The deploy job now uploads the Worker's source maps to Sentry before each
deploy, under the commit it deploys, so a production trace names a file
and a line. It needs one GitHub secret, which only the owner can make.
Until it exists, the upload step fails on each deploy run, the deploy
goes on, and traces stay minified.

## 2. Vars and secrets

**GitHub**: secret **`SENTRY_AUTH_TOKEN`**, in the `production`
environment rather than the repository, beside the Cloudflare two.
`ci.yml`'s deploy job hands it to `sentry-cli sourcemaps upload` and to
no other step. Not a Worker secret: the Worker never sees it, and it has
no line in `.dev.vars.example`.

## 5. Third-party accounts

**Sentry**

| step                                                                                                                                                                                                                                                                                                                                                                                                                           | cites |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| **Source maps**: an **organization auth token** for org `dialedrun` (Settings → Auth Tokens; its one scope is `org:ci`, which Sentry's docs say covers uploading source maps and creating releases: https://docs.sentry.io/api/permissions/), set as the GitHub secret `SENTRY_AUTH_TOKEN` (§2). Check: the next deploy run's "Upload source maps to Sentry" step is green, and a new event's stack trace names a `src/` file. | #1244 |
