# The gradual deploy job

Design 186, #504. Applied to `ci.yml` as three jobs, `deploy`, `smoke`
and `promote`, after the first deploy and once the smoke account existed
(#574, #575). `ci.yml` is the source of truth for the steps; this file
says why they are in that order and why they are three jobs. Checkout,
install, the download's checks and **Apply migrations** stay first in
`deploy` (law 8: the version still serving works against the expanded
schema).

**Why a new Worker could not start here:** the first deploy of a new
Worker must be `wrangler deploy` (Cloudflare: "the first upload of a new
Worker must use `wrangler deploy`"). The smoke account is a system
account, invisible to runners (design 193); `docs/deployment.md` §9 has
its steps, including marking it.

## Three jobs, not one (owner, 2026-11-29)

The deploy job runs no package code but Wrangler's while it holds the
token (SA-L10). The smoke test runs Playwright and a downloaded Chromium.
A step that is not given the token cannot read it, but steps share a
runner, so one could change the Wrangler that a later step runs with the
token. So the smoke test has a runner of its own, given only the smoke
account's two secrets:

- **`deploy`** (Wrangler only): migrations, upload, note the version
  serving now, deploy the new one at 0%. Its outputs are the two version
  ids.
- **`smoke`** (Playwright only, no Cloudflare secret): the smoke test
  through the version override.
- **`promote`** (Wrangler only, the same download and checks as
  `deploy`): on a pass, 100% and cron triggers; on anything else, the old
  version back at 100%.

## The order, and why

1. **Upload** the version. It serves nothing.
2. **Deploy it at 0%** beside the version serving now. A version override
   reaches only a version **in the current deployment**, a 0% share
   included, so an upload alone cannot be smoke-tested
   ([version overrides](https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/)).
3. **Smoke** it through the override. On failure, put the old version back
   at 100%, which removes only the 0% share no runner was sent to.
4. **100%**, straight away. There is no 10% soak until #505 gives it a
   signal to watch (owner, 2026-11-10): with nothing watching, ten minutes
   at 10% only delayed a bad version reaching everyone.
5. **`wrangler triggers deploy`**: `versions upload` does not apply cron
   triggers, routes or custom domains, and this step applies all three: a
   custom domain added in `wrangler.jsonc` (`api.dialed.run`, design 346)
   is attached here, once its version serves 100%
   ([deployment management](https://developers.cloudflare.com/workers/versions-and-deployments/deployment-management/)).

Checked against Wrangler 4.154's source: `WRANGLER_OUTPUT_FILE_PATH`
receives a `{"type":"version-upload","version_id":…}` line, and
`deployments status --json` prints the deployment, whose `versions` carry
`version_id` and `percentage`. Re-check both on a Wrangler major bump.

**Not stated in Cloudflare's docs:** which version runs crons and queue
consumers while two are deployed. Assume either can; that is safe for the
same reasons sharing D1 is: migrations are expand→contract (law 8) and a
queue message is a wire format between two deploys (law 9).

## Notes

- The smoke step spells Playwright's `-c` as `--config` (owner,
  2026-11-10). knip 6.44.1's npx resolver aliases `-c` to npx's `--call`
  across every word, so with `-c` the config's path was read as a command
  and the commit gate reported an unlisted binary. The two spellings are
  the same Playwright option.
- `SMOKE_BASE_URL` is the production origin (`BETTER_AUTH_URL`),
  `https://app.dialed.run`. There is no workers.dev host (D-99).
- **The smoke test is the only automatic check.** A bug it can't reach
  ships to everyone at once. Rolling back on error rate is #505, at
  public, and the 10% soak returns with it. Until then, the owner watches
  Sentry after a deploy and rolls back by hand (`docs/deployment.md` §9).
- `promote` runs whenever `deploy` noted the version serving before it.
  "Take the failed version out" runs when anything before it failed: the
  upload, the 0% deploy or the smoke test. If the shift to 100% itself
  fails, the deployment stays as the 0% step left it, the old version at
  100%, so nothing needs undoing. A cancelled run leaves the new version
  at 0%, which serves nothing; the next deploy replaces it, because it
  notes only the version at 100%.
