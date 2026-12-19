# First deployment

Everything that has to exist in Cloudflare, GitHub and third parties before
`wrangler deploy` produces a working app, in the order it has to happen.

This is a **runbook, not a checklist of ideas**: every item here is something
the code already expects and will fail without. Anything an agent discovers
that needs a human to create belongs in this file, in the same PR that
introduces the dependency.

**The first deploy was on 2026-11-28** (stage 0, the owner alone), and
since then every merge to main applies migrations and deploys. Some steps
are still owed (§8's checks among them); the deployment plan's §11 lists
them by stage. `wrangler.jsonc` carries the production D1 ids
(#1223). The steps stay written for the first time, because a rebuild or a
second environment runs them again from the top.

---

## 1. D1 databases

Three, and the code cannot join across them — that separation is
load-bearing (CLAUDE.md §D1 query discipline), not an accident to be tidied
up later. `dialed-ops` (design 165) holds data about the app, never about
anyone: today only `perf_daily`, the daily speed rollup.

```sh
wrangler d1 create dialed-core --location enam
wrangler d1 create dialed-weather --location enam
wrangler d1 create dialed-ops --location enam
```

`--location` is the data-region hint, and the privacy policy depends on it:
the policy says data is stored in North America, with read-only copies
elsewhere (below). Use `enam` or `wnam`,
whichever is nearer; never leave it off, because Cloudflare then places the
database near whoever runs the command. A database's location cannot be
changed after it is created.

Then turn on **read replication for core and weather** (D-123), not ops:
its only reader and writer is the daily cron, which reads the primary. In the
dashboard, each database › Settings › Enable Read Replication, or with a
`PUT` of `{"read_replication": {"mode": "auto"}}` to the database's API
endpoint (`/accounts/<account>/d1/database/<id>`, a token with `D1:Edit`).
`wrangler.jsonc` cannot set it. D1 then places read-only replicas in every
one of its regions (ENAM, WNAM, WEUR, EEUR, APAC, OC), which is what the
privacy policy's "read-only copies … in Europe, Asia-Pacific and Oceania"
describes. The code reads through D1 sessions (design 143), so turning
replication on is what moves request reads onto the replicas; with it off,
every session simply reads the primary. Turning it off takes up to 24 hours
to stop replicas serving.

The three `database_id` values in `wrangler.jsonc` are production's
(#1223). A new environment's databases get new ids: put the ids from the
output in a PR that changes `wrangler.jsonc` and nothing else.
`test/bindings-conformance.test.ts` holds no id by its value (`dialed-ops`'
only by its UUID shape), so the ids need no test change. A deploy against
ids of databases that do not exist fails at bind time. A PR that edits
`wrangler.jsonc` needs the owner's `owner-approved` label once it is on
the Protected paths list (owner, 2026-11-29; #1304).

Then apply migrations, core first. **`--remote` is not optional**: Wrangler 4
applies D1 migrations to the _local_ database unless told otherwise
(`wrangler d1 migrations apply --help` lists `--local` and `--remote`, and
the package's own local scripts pass `--local` explicitly). Without it the
command succeeds, prints the migrations it applied, and the production
database stays empty.

```sh
wrangler d1 migrations apply dialed-core --remote
wrangler d1 migrations apply dialed-weather --remote
wrangler d1 migrations apply dialed-ops --remote
```

CI runs these before every deploy, so this step is only for the first.

**With replication on, a replica can be behind the migration for a moment**
(design 143, R-156). The primary has the new schema as soon as `apply`
returns, and a replica gets it when it catches up, so a version deployed
straight after can briefly read a replica that has no such column or
table yet. Expand→contract keeps the version still serving safe; it does
not cover the new version's first requests. By hand, wait a minute between
`apply` and `wrangler deploy`. In CI the upload is the only gap, so watch
Sentry for "no such column" or "no such table" right after a deploy that
carried a migration.

**The first deploy applies one baseline per database** (D-174, #506;
core squashed again in #670):
`0000_baseline.sql` in each, then core's `0001_seed.sql`, which inserts the
curated brands and the link-shortener denylist. The seed is data, not
schema, so regenerating from `schema-core.ts` would not reproduce it;
losing it silently breaks brand autocomplete rather than failing a test.
After the first deploy the history is never squashed again
(`.claude/rules/schema.md`).

## 2. R2 buckets

Split by **retention** and by **who may read them**, not by cost.

**Enable R2 on the account first**: open R2 in the dashboard and enable
it. Until then every `wrangler r2` call fails with error 10042, the bucket
commands below included.

```sh
wrangler r2 bucket create dialed-media --location enam
wrangler r2 bucket create dialed-imports --location enam
wrangler r2 bucket create dialed-guides --location enam
wrangler r2 bucket create dialed-public-photos --location enam
wrangler r2 bucket create dialed-media-backup --location enam
```

The same region hint as the databases (§1), for the same reason.

| Bucket                 | Binding                | Holds                                                                                 | Retention                                                                                                                                            |
| ---------------------- | ---------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `dialed-media`         | `MEDIA`                | Garment photos, entry photos                                                          | Indefinite — the app renders these; deleting one breaks a page                                                                                       |
| `dialed-imports`       | `IMPORTS`              | Uploaded `.fit`/`.gpx`/`.tcx`; data export ZIPs                                       | Run files: **until read** (D-116), or until the run or account is deleted; a file whose import failed, 30 days. Export ZIPs under `exports/`: 8 days |
| `dialed-public-photos` | `PUBLIC_PHOTOS`        | Copies of the screened photos on `world` (PUBLIC) kits, served at `photos.dialed.run` | Only while the kit is public: deleted on any retraction (D-153, design 163 step 8)                                                                   |
| `dialed-media-backup`  | `MEDIA_BACKUP`         | Daily copies of `MEDIA`'s garment and entry photos (D-172, design 186)                | A copy while its photo exists; a deleted photo's copy, 30 days (#529). Never `quarantine/` (#530), nor a photo a quarantine took. See §10            |
| `dialed-guides`        | (R-134, not yet bound) | `guide-artifact/v1.json`, the nightly anonymous totals                                | Overwritten nightly; read by the marketing site's CI with a read-only token scoped to this bucket                                                    |

**No rule expires a run file.** A file is deleted once it has been read
(D-116, replacing D-110's "kept as long as its run"): the batch that
concludes its import owes `import_file_delete`, and the imports consumer
deletes the file straight after it, leaving the row for the drain if the
delete fails. Deleting a run deletes its file too (feed's `deleteRuns`,
through the same kind), and deleting an account deletes everything under
`imports/<user>/` (the purge lists the prefix). A file whose import failed
has no run, so the batch that fails the import owes its deletion 30 days
later (outbox `import_file_expire`, owner 2026-10-04), and the daily
digest's drain deletes it — in code, not a bucket rule. A bucket
whose whole-bucket 30-day rule is still set from before D-110 must have it
**removed** — it would delete files the runner was promised we keep.

**One rule on the bucket, for data exports only, set by hand** (decision
D-85) — wrangler does not manage R2 object lifecycle. In the dashboard: R2 →
`dialed-imports` → Settings → Object lifecycle rules → prefix `exports/`,
delete objects **8 days** after upload. Task 126's
emailed ZIPs are staged there (`exports/<user>/<export>/<claim>.zip`) and
the hourly sweep deletes each once its 7-day link expires; this rule is the
net behind it, for a ZIP a build left under a claim no row holds (it died
between its upload and marking the export ready). Eight is past the
seven-day link, so the rule never takes a live export.

Why kept, not expired (D-110, which replaced a 30-day rule): expiry cannot
be undone, and the file is what lets a new field be re-parsed from an old run
(D-111's moving time and elevation) and leaves routes and maps possible later
(R-132). They are GPS traces — the most sensitive data the product holds — so
they go the moment the runner deletes the run or the account, by the deletion
paths and not by a rule someone has to remember to set.

Why not one bucket with a prefix rule: R2 lifecycle rules can be
prefix-scoped, so one bucket would work. Two makes retention a property of
where an object lives rather than a rule someone can misconfigure, and it
stops a photo ever being written to a path that expires.

### The public photo bucket (D-153)

`dialed-public-photos` is the one bucket anyone can read. It holds a copy
of each screened photo on a PUBLIC kit, under an unguessable key, so the
public kit page can show it and **Cloudflare's CSAM Scanning Tool can scan
it** — the tool sees only what is served through Cloudflare's cache, which
no Worker response is (deployment plan §8). The app writes a copy when a
kit becomes public and deletes it on every retraction; nothing else goes
in it. Before the deploy that binds `PUBLIC_PHOTOS`:

1. Create the bucket (the command above).
2. Connect the custom domain: R2 → `dialed-public-photos` → Settings →
   Custom Domains → **Connect Domain** → `photos.dialed.run` (the zone is
   already on Cloudflare). Leave the `r2.dev` public URL **disabled**: it
   bypasses the cache, and with it the scanning tool.
3. Turn on the CSAM Scanning Tool for the `dialed.run` zone: Caching →
   Configuration → CSAM Scanning Tool → **Configure**, with the
   notification email set to the owner's address. Cloudflare blocks a match
   where it can and emails the matched paths once a day; the report to
   NCMEC is the owner's, and so is removing the kit in the app (Remove as
   suspected CSAM, which quarantines it), under the procedure in
   deployment plan §8.
   **Read the notification the day it arrives**: it is actual knowledge
   under 18 U.S.C. §2258A, so file the CyberTipline report and quarantine
   the kit the same day. Register with NCMEC as an electronic service
   provider before the bucket goes live.
4. Keep the photos out of search: Rules → Transform Rules → **Modify
   Response Header** on hostname `photos.dialed.run`, set
   `X-Robots-Tag: noindex`. A page's `noindex` does not cover an image
   URL, and the privacy policy says public pages ask not to be indexed.
5. Do **not** add a lifecycle rule. The copies live as long as the kit is
   public, and the deletion paths remove them; the `:15` hourly firing
   sweeps what a deletion missed, and any object no `public_photos` row
   names, and says so in the digest.
6. Make every photo cacheable: Caching → Cache Rules → **Create rule**
   on hostname `photos.dialed.run`, cache eligibility **Eligible for
   cache**, Edge TTL and Browser TTL both **Use cache-control header if
   present**. Cloudflare caches by file extension only ("Cloudflare only
   caches based on file extension and not by MIME type",
   [default cache behavior](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/)),
   and a photo's key has none, so without the rule no photo is cached and
   the scanning tool sees none of them. The TTLs come from each object's
   own `Cache-Control` (`PUBLIC_PHOTO_CACHE_CONTROL`), short enough that a
   retracted photo leaves the edge within the time the privacy policy
   promises; never set a TTL in the rule that overrides it. Check it after
   the first public kit: deployment plan §11, "Platform checks at the first
   deploy".

### The static-asset bucket (D-234)

`dialed-static`, bound as `STATIC`, holds only assets CI builds from
public, openly licensed sources: today the share cards' font faces and
emoji (Noto, OFL), under `fonts/`. Nothing a user uploaded, nothing
personal, nothing secret. It has no public access and no custom domain:
the Worker reads it through its binding, and nothing else does.

CI fills it (`ci.yml`'s `card-assets-build` and `card-assets-upload`
jobs, design 343). A set is uploaded once, under its hash, and marked
`fonts/.uploaded-<hash>`. An Actions cache keyed on the hash remembers
the upload, so a deploy whose set is already there builds and uploads
nothing. The upload uses a token scoped to this bucket alone (§7).

### The evidence bucket (to create; no binding)

`dialed-evidence` holds what the compliance procedures keep outside the app
(D-148): the context captured for an NCMEC report (`ncmec/`), takedown
notes (`takedown/`), and the breach register (`register/`). **It is never
bound to the Worker**: it does not go in `wrangler.jsonc`, so no app bug or
leaked Worker secret can reach it, and `test/bindings-conformance.test.ts`
has nothing to assert. Before friends:

```sh
wrangler r2 bucket create dialed-evidence --location enam
wrangler r2 bucket lock add dialed-evidence ncmec ncmec/ --retention-days 400
wrangler r2 bucket lock add dialed-evidence takedown takedown/ --retention-days 400
wrangler r2 bucket lock add dialed-evidence register register/ --retention-indefinite
```

Then, in the dashboard, an R2 API token with **Object Read & Write on
`dialed-evidence` only**. The owner keeps its credentials in their password
manager: never in this repository, `.dev.vars` or a Worker secret.

- A lock refuses deleting or overwriting an object under its prefix until
  the period passes, and it **overrides lifecycle rules**: a rule cannot
  delete a locked object. 400 days is the year §2258A(h) asks for, from the
  report, with margin: the context is uploaded before the report is filed.
- **An account admin can remove a lock rule.** The scoped token cannot, so
  the lock guards against a mistake or a leaked token, not against the
  account.
- Nothing deletes an object when its lock passes. The owner deletes it by
  hand when the record it backs is swept; `register/` is kept for good.
- Objects may be encrypted with `age` before upload (optional). If so, the
  private key is kept apart from the token.

## 3. Queues

Six: three work queues and their dead-letter queues. `wrangler.jsonc` already
binds all six; they must exist first or the deploy fails.

```sh
wrangler queues create dialed-imports
wrangler queues create dialed-imports-dlq
wrangler queues create dialed-enrichment
wrangler queues create dialed-enrichment-dlq
wrangler queues create dialed-exports
wrangler queues create dialed-exports-dlq
```

`dialed-exports` (task 126, decision D-86) carries the emailed data
export, one ZIP build a delivery (`max_batch_size: 1`). Create it and its
DLQ **before the first deploy that binds them** — any deploy of PR #132 or
later.

The DLQs are consumed, not just written to — a dead-lettered job has to land
somewhere a human sees it (resilience law 6), which `handleQueueBatch` does
by reporting each to Sentry.

`dialed-enrichment` has no producer yet (lane 107 owns it). It is bound and
consumed so the binding exists before the code that fills it.

## 4. Cron triggers

Declared in `wrangler.jsonc` and created by the deploy itself — nothing to do
by hand. Listed here because they were absent entirely until recently, so both
the daily digest and the weather retry silently never ran.

| Schedule     | Handler                                                   |
| ------------ | --------------------------------------------------------- |
| `0 12 * * *` | daily digest (also drains the outbox and re-dispatches)   |
| `0 * * * *`  | weather retry (lane 103)                                  |
| `30 * * * *` | enrichment retry (lane 107)                               |
| `15 * * * *` | screening retry, report reconciliation, stale-claim sweep |

`test/bindings-conformance.test.ts` fails CI if this list and
`src/modules/ops/desk/crons.ts` disagree. After deploying, confirm all four
appear under Workers → dialed → Settings → Triggers.

**Each cron checks in with Sentry Crons** (OPS-3): `in_progress` when it
starts, `ok` or `error` when it ends. The monitors create themselves on
their first firing — the schedule rides on the first check-in — so there is
nothing to set up in Sentry beyond the DSN. A monitor that misses its
window raises an issue.

**Every Sentry plan includes one cron monitor**, and extra monitors come
out of a pay-as-you-go budget, which only paid plans have ($0.78 a month
each on Team). On the free Developer plan, whichever cron checks in first
takes the one slot. Make it `weather-retry`, because the hourly cron
notices a Worker-wide stop within the hour: under Crons, activate
`weather-retry` and deactivate whatever else took the slot.

**`/api/health` covers the crons without a monitor** (design 162). Any
cron whose `cron_checkpoints` heartbeat is more than two periods old makes
it answer 503, so the uptime check pages, and its operator report names
the cron in `staleCrons`. A cron
that has never run is not stale, so a fresh deployment is healthy before
its first firing.

## 5. Secrets

`wrangler secret put <NAME>` for each. None of these belong in
`wrangler.jsonc` — it is committed.

**Or all at once with the first upload**: `wrangler deploy --secrets-file
<file>`, a dotenv file of `NAME=value` lines (how the first deploy set
them). Check two things in it before the upload, because neither fails
loudly:

- **The shell's own environment wins.** A variable of the same name
  exported in the shell that runs `wrangler` replaces the file's value
  (`env | grep -E '^(NAME|NAME2)='` for the names in the file).
- **`$` is expanded.** `$NAME` or `${NAME}` inside a value is replaced by
  that variable, or by nothing, so a generated secret that contains a
  `$` arrives shorter. Write it as `\$`, or generate secrets without one
  (`openssl rand -hex 32`).

Both read from Wrangler 4.160's bundle (`parseAndExpandDotEnv` and its
dotenv-expand 13). Delete the file after the upload; the owner's copy
lives in the password manager.

| Secret                        | Required   | Without it                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `API_SESSION_SECRET`          | **yes**    | Signs the app's session bearers (design 370), on an auth instance of its own. Without it the app's sign-in, sign-out and session rows are each a reported 500; the web is untouched. ≥32 random bytes (`openssl rand -base64 32`), never `BETTER_AUTH_SECRET`'s or `API_TOKEN_SECRET`'s value (the instance refuses both). Rotating it signs every app session out |
| `BETTER_AUTH_SECRET`          | **yes**    | The Worker does not start: auth refuses to build without it. Use ≥32 random chars (`openssl rand -base64 32`)                                                                                                                                                                                                                                                      |
| `VISUAL_CROSSING_API_KEY`     | **yes**    | No weather resolves; every run falls back to manual temp                                                                                                                                                                                                                                                                                                           |
| `STRAVA_CLIENT_ID`            | for Strava | The connect screen renders a "not configured" state                                                                                                                                                                                                                                                                                                                |
| `STRAVA_CLIENT_SECRET`        | for Strava | As above                                                                                                                                                                                                                                                                                                                                                           |
| `STRAVA_WEBHOOK_VERIFY_TOKEN` | for Strava | The subscription handshake rejects; pick any long random string and reuse it in step 6                                                                                                                                                                                                                                                                             |
| `STRAVA_WEBHOOK_PATH_SECRET`  | for Strava | The webhook answers 404 to everything, Strava's handshake included; pick a different long random string (URL-safe: `openssl rand -hex 32`) and use it as the callback URL's last segment in step 6                                                                                                                                                                 |
| `STRAVA_SUBSCRIPTION_ID`      | for Strava | Every webhook event is dropped (fail closed). It exists only once step 6's subscription call returns it, so it is set then, not now (D-208)                                                                                                                                                                                                                        |
| `GARMIN_API_KEY`              | optional   | "Import from Garmin" is not drawn (plan 160). The owner's Garmin Connect Personal API key, which is personal to them; it expires on a date they pick when they make it, so put a renewal in the calendar a week before                                                                                                                                             |
| `GARMIN_OWNER_USER_ID`        | optional   | As above. The owner's dialed.run user id: the only account the import is for, because the key may be used only for its holder's own data                                                                                                                                                                                                                           |
| `SENTRY_DSN`                  | strongly   | Errors go nowhere. This is the only place terminal failures surface for a solo operator                                                                                                                                                                                                                                                                            |
| `GOOGLE_CLIENT_ID`            | optional   | Google sign-in button 500s — set **both** or neither                                                                                                                                                                                                                                                                                                               |
| `GOOGLE_CLIENT_SECRET`        | optional   | As above                                                                                                                                                                                                                                                                                                                                                           |
| `OPENAI_API_KEY`              | **yes**    | Photo screening cannot run, so every photo stays `pending` — **no entry photo is ever publicly visible** — product extraction stops at the declared rungs, and handle screening falls back to the word list alone: every handle claimed is stored `unknown` and the hourly re-ask waits for a key                                                                  |
| `ADMIN_USER_IDS`              | **yes**    | Comma-separated user ids. Unset means nobody is an admin: the Desk and the review queue answer not-found to everyone, the owner included                                                                                                                                                                                                                           |
| `FIRECRAWL_API_KEY`           | optional   | A shop that refuses a Worker (11 of 14 sampled) is a failed fetch, and its product gets no composition                                                                                                                                                                                                                                                             |
| `TURNSTILE_SECRET_KEY`        | **yes**    | Turnstile fails closed: every sign-up and access request is refused, and Sentry says why                                                                                                                                                                                                                                                                           |
| `UNSUBSCRIBE_SECRET`          | **yes**    | Signs unsubscribe links (its own secret, not the auth one). Fails closed: no optional email goes, every link is refused, and `/api/health` names it                                                                                                                                                                                                                |
| `ANALYTICS_SQL_TOKEN`         | strongly   | The daily speed rollup (design 165) cannot read Analytics Engine, so nothing outlives its three months, and the digest says so every day. An account API token with Account › Account Analytics › Read, nothing else                                                                                                                                               |
| `TAKEDOWN_SECRET`             | optional   | Keys the HMAC of a `/takedown` visitor's IP, so the abuse limits (D-118) match a requester by IP as well as email. Without it they match by email alone; nothing fails. Any long random string                                                                                                                                                                     |
| `CLOSED_ADDRESS_SECRET`       | optional   | Keys the fingerprint the account purge keeps of a closed account's addresses for 3 years, so sign-up refuses them (SA-L09). Without it a closed account is purged with nothing kept and no sign-up is refused; nothing fails. Rotating it forgets every closed address. Any long random string                                                                     |
| `MODERATION_THRESHOLDS`       | **yes**    | The moderation thresholds, as JSON (`safety/screening/thresholds.ts`). Its value is not in this repo: it is in the owner's private deploy notes. Fails closed: every report hides at once, photo screening pauses (photos stay `pending`), and the hourly sweep reports it until it is right                                                                       |

**Vars, not secrets** — printed into the page or read as configuration.
They live in `wrangler.jsonc`'s `vars` block (owner-approved, 2026-09-26),
which `test/bindings-conformance.test.ts` checks:

| Var                    | Value                                                                                         | Without it                                                                                                                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_URL`      | `https://app.dialed.run` (set; D-99)                                                          | Auth does not start, so neither does the Worker: it starts only on a lower-case `https://` origin, or plain http to `localhost` or `127.0.0.1` (`deploymentOrigin`). Secure cookies and rate limiting follow the https scheme |
| `TURNSTILE_SITE_KEY`   | empty until the widget exists — **set it**                                                    | The widget renders nothing, and verification refuses                                                                                                                                                                          |
| `PUBLIC_PHOTOS_ORIGIN` | `https://photos.dialed.run` (set) — must equal `lib/public-photos.ts`'s, which the CSP admits | The switch for world photos (D-153): empty or unset, no photo is copied to `PUBLIC_PHOTOS` and `/k` shows none; copies already there are still deleted. Leave it set only once §2's public photo bucket steps are done        |
| `CF_ACCOUNT_ID`        | empty — **set it** to the account's id                                                        | The daily speed rollup (design 165) has no SQL API endpoint to ask, and the digest says so every day                                                                                                                          |

**Local dev and CI override `BETTER_AUTH_URL`** in `.dev.vars`
(`http://localhost:<port>`; CI's e2e job writes `http://localhost:3000`).
Without the override, local sign-in fails on Better Auth's origin check —
every cookie-bearing POST from `localhost` is refused 403
`INVALID_ORIGIN`, since the configured origin is `https://app.dialed.run` —
and the https posture turns the rate limiter on, which e2e's many
sign-ups from one address would trip. (Not the `__Secure-` cookie:
Chromium accepts that on `localhost`.) **Every existing checkout needs the
line added to its `.dev.vars`.**

**The app is `app.dialed.run`** (D-99; owner, 2026-11-16): `dialed.run`
is the marketing site, served from elsewhere. `wrangler.jsonc` attaches
`app.dialed.run` as a Custom Domain (`routes`, `custom_domain: true`), and
Cloudflare creates its DNS record and certificate on the first deploy.
There is no workers.dev host and no preview URL (`workers_dev` and
`preview_urls` are `false`). `BETTER_AUTH_URL` is `https://app.dialed.run`:
Better Auth trusts only that origin, so on any other host every
cookie-bearing POST (sign-in, sign-up, sign-out) is refused 403
`INVALID_ORIGIN`, and OAuth `redirect_uri`s point there. Before the first
deploy, `app.dialed.run` must have no CNAME record (Cloudflare refuses a
Custom Domain on one); a deploy from CI replaces any other record on that
hostname without asking, so nothing else may live there.

`NODE_ENV` is not needed: OPS-4 sets Better Auth's rate limiter and secure
cookies explicitly from `BETTER_AUTH_URL`'s scheme (audit finding 0.7).

**Not a Worker secret**: the `dialed-evidence` R2 API token (§2, D-148)
is to create before friends and is held by the owner alone, outside
Cloudflare's secret store and outside this repository.

Locally and in CI, Cloudflare's documented test keys stand in for
Turnstile: site key `1x00000000000000000000AA` and secret
`1x0000000000000000000000000000000AA` always pass.

## 6. Strava webhook subscription

Only after the worker is deployed and reachable — Strava validates the
callback synchronously by calling it.

```sh
curl -X POST https://www.strava.com/api/v3/push_subscriptions \
  -F client_id=$STRAVA_CLIENT_ID \
  -F client_secret=$STRAVA_CLIENT_SECRET \
  -F callback_url=https://<deployed-host>/api/strava/$STRAVA_WEBHOOK_PATH_SECRET \
  -F verify_token=$STRAVA_WEBHOOK_VERIFY_TOKEN
```

Strava immediately GETs the callback with `hub.challenge`; `verifyStravaChallenge`
echoes it only when mode and token match, so the `verify_token` here must be
byte-identical to the secret in step 5. The callback URL's last segment must
be `STRAVA_WEBHOOK_PATH_SECRET` from step 5, byte for byte: every other path
answers 404, the handshake included.

Strava answers the call with the subscription, `{"id": <number>}`. Set it
as a secret, `wrangler secret put STRAVA_SUBSCRIPTION_ID`, with that
number (D-208): until then the webhook drops every event, ours included.
It is a secret rather than a var because it is known only now, after the
deploy, and a var lives in the committed `wrangler.jsonc`.

Strava allows **one subscription per application**. A staging environment
needs its own Strava app, not a second subscription.

## 7. GitHub

- **Environment `production`** — `ci.yml`'s deploy job runs in it. Set
  its deployment branches to `main` only, and put the two Cloudflare
  secrets below **in the environment, not in the repository's secrets**, so
  no other job can read them. Dependency updates merge themselves
  (`docs/dependencies.md`). The build runs every package's code, so it
  runs in `ci.yml`'s `bundle` job, which has no environment; the deploy
  job downloads that build, installs with `--ignore-scripts`, and runs
  only Wrangler with the token (SA-L10). A compromised package that
  survived the cooldown can still change the bundle the Worker runs, but
  the token never shares a job with its code.
- **Secret `CLOUDFLARE_API_TOKEN`** (environment `production`) — the
  deploy job needs it to deploy and to apply migrations. Scope it to this
  account, with **Workers Scripts: Edit** and **D1: Edit**, and nothing
  else: no DNS, no zone settings, no R2, no other account. **Those two
  were enough** for the first pipeline deploy (2026-11-28): it applied
  the migrations, attached the `app.dialed.run` Custom Domain and set the
  queue and cron triggers. Set an expiry and rotate it when it lapses.
- **A new account has no workers.dev subdomain** until Workers & Pages is
  opened once in the dashboard. Open it before the first deploy, even
  though the app serves no workers.dev host.
- **Secret `CLOUDFLARE_ACCOUNT_ID`** (environment `production`) —
  `ci.yml`'s deploy step passes it to Wrangler alongside the token.
  Workers → Overview shows it.
- **Secrets `R2_STATIC_ACCESS_KEY_ID` and `R2_STATIC_SECRET_ACCESS_KEY`**
  (environment `production`) — an R2 API token with **Object Read &
  Write** on **`dialed-static` only** (§2), read by the one step of
  `ci.yml` that uploads the card assets through R2's S3 API. A
  bucket-scoped token cannot use the REST API Wrangler's object commands
  call, which is why the upload is not Wrangler. Its TTL is one year,
  like every secret (D-235); the rotation is tracked as #1677.
- **The dependency automation** — an App, two environments
  (`dependabot-merge`, `dependabot-review`) with the App's key and a
  spend-capped Anthropic key, and the repository settings that go with
  them: auto-merge on, Dependabot alerts and security updates on, fork PRs
  approved for every outside contributor, allowed actions limited, SHA pins
  required (the workflow lockfile satisfies it, D-182). The steps are `docs/dependencies.md` §Setup. None of it blocks
  the first deploy, and all of it should be in place before friends are.
- **Variable `DEPLOY_ENABLED=true`** — `ci.yml`'s deploy job is gated on it
  and skips otherwise. It is deliberately opt-in so the first deploy is a
  decision rather than a side effect of a merge. The job is also gated on
  `github.event_name == 'push'`, and `push` only fires for `main`, so no
  pull request can reach it however it is targeted.
- **Branch protection on `main`** — already configured (ruleset "main
  protection"): no deletion, no force-push, PR required, and
  `Lint, typecheck, test, build`, `e2e`, `e2e (build)`, `guardrails`,
  `Mutation` and `Protected paths` must pass (`e2e (build)` is added by
  design 156's setup; `Protected paths` and its `owner-approved` label by
  the owner, once `protected-paths.yml` is on main).
  There are no bypass actors, including the owner, and the automation App
  must never become one.
- **`wrangler.jsonc` goes on the Protected paths list** (owner,
  2026-11-29; #1304). Every merge to main deploys, so an edit to its
  bindings, routes, vars or crons is a production change. Until #1304
  lands, a PR that edits only `wrangler.jsonc` passes `Protected paths`
  without the label, as #1223 did.

## 8. After the first deploy

- `GET /api/health`, **signed in as an operator** (design 237): anyone
  else gets only `ok`, `version` and `at`, with 200 or 503. Expect every
  check `ok`, `staleCrons` empty and `missing` empty. A failure here
  names the binding, and `missing` names a required var by its own name
  (`BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `UNSUBSCRIBE_SECRET`), which
  is faster than reading a stack. Either makes it answer 503. `config`
  shows every value in the deployment plan's §2 as `set` or `missing`;
  read it against the stage you are deploying for. The daily digest names
  the missing ones that are required or needed by a stage.
- Confirm all four cron triggers are listed under Settings → Triggers.
- Confirm the six queues show a consumer attached.
- **Prove Sentry delivers, from a fetch and from a cron**, before relying on
  it to tell you about anything. The two paths end their invocation
  differently, and the audit's finding 0.4 was that a report which does not
  outlive its invocation can be cancelled in flight; OPS-1 hands every send
  to `waitUntil`, and this is where that is checked against the real thing.
  - **Fetch**: `curl -X POST https://<host>/api/strava/$STRAVA_WEBHOOK_PATH_SECRET -d 'not json'`.
    The webhook reports "strava webhook body is not JSON" and still answers 200.
  - **Cron**: the first hourly firing after the deploy opens and closes a
    Sentry Crons check-in; seeing `weather-retry` go green under Crons is a
    send from the cron path. For an _error_ from a cron, run the Worker
    locally with the production DSN in `.dev.vars` and fire a schedule it
    does not know: `npx wrangler dev --test-scheduled`, then
    `curl "http://localhost:8787/__scheduled?cron=*/7+*+*+*+*"`. The cron
    reports "unrecognized cron fired".
- **Sentry's alerts are made under Monitors › Alerts › Create Alert**
  (the screens moved; checked 2026-11-28). Production has both rules
  below: "Daily digest" and "Repeating error".
- **The Sentry alert rule** (deployment plan §5): an alert whose trigger
  is "An event or issue activity is captured", Sentry's every-event
  trigger, filtered to the tag `digest = daily`. The digest sends
  one event per anomaly kind, tagged `digest_kind`, and fingerprints it by
  kind and day, so each day's anomalies arrive as a new issue as well.
  The hourly firings report too (design 162). They are tagged
  `digest = hourly` and fingerprinted by cron and day, so Sentry's default
  new-issue alert covers them, at most once per cron per day. They need no
  rule of their own, and they must not match the daily rule, which fires
  on every event.
- **A Sentry issue-frequency rule**: an alert that fires when an issue
  has more than 5 events in one hour. The default rule fires once, when an
  issue is new. Without this rule, a storm of an error Sentry already knows
  about pages nobody. The number is low because the reporter sends one
  kind of caught error at most once a minute in an isolate
  (`src/modules/ops/sentry/repeats.ts`), so a storm reaches Sentry as a
  few events an hour from each isolate, not one per request.
- **A Cloudflare monitor for what Sentry cannot see** (R-170). Sentry hears
  only from code that is still running. It hears nothing when the platform
  kills a Worker for CPU or memory, and nothing when the app returns a 5xx
  on purpose. Cloudflare's HTTP error-rate alert is Enterprise-only, but
  custom monitors (Alerts → Monitors, in beta on 2026-10-31) are on our
  plan. Create a **Threshold** monitor on the Workers events dataset for
  the `dialed` Worker: count invocations whose outcome is not `ok`
  (`exception`, `exceededCpu`, `exceededMemory`) or whose response status
  is 500 or above, and fire when there are more than 10 in 5 minutes. Send
  it to the same place as the Sentry alerts. The field names come from
  Cloudflare's docs and are unverified; confirm them in the dataset's
  field picker, and record here anything that differs. Start with the
  threshold at 10 and tune it once real traffic shows the baseline.
- **Every alert rule filters `environment:production`.** Each event and
  check-in is tagged `production` only when `BETTER_AUTH_URL` is the
  production origin, and `development` otherwise, so a local or CI run
  holding a real DSN cannot page you.

- **Speed (design 165).** Four owner steps, then a check:
  - **Turn tracing on** in `wrangler.jsonc`:
    `"observability": { "enabled": true, "traces": { "enabled": true } }`.
    First, in `wrangler dev` with tracing on, open a run and read one D1
    span: if it records bound values (an email, a note), add
    `"persist": false` under `traces` or a line to the privacy policy
    before deploying it (design 165, open question 5).
  - **The WAF rate-limiting rule** for `/api/vitals`: 60 requests a
    minute per IP, beside the other rules in the deployment plan's §7.
  - **`ANALYTICS_SQL_TOKEN` and `CF_ACCOUNT_ID`** (§5). Until both are
    set, the daily digest says the rollup is not configured.
  - **The dashboards**: `docs/ops/performance-dashboards.md` (Grafana over
    `VITALS`, and the Cloudflare "Performance" dashboard over Workers
    Logs).
  - **Check**: open any screen, switch tabs, and in Workers Logs find no
    `vitals-refused` line; the next day's digest should carry no `speed`
    line about configuration, and `perf_daily` in `dialed-ops` should have
    yesterday's rows.
- **Which queries cost the most** (design 182):
  `npx wrangler d1 insights dialed-core --sort-by reads --time-period 7d --limit 10`
  ranks the week's queries by rows read on real data (`--sort-type avg`
  for the dearest per call; `dialed-weather` and `dialed-ops` alike).
- **Asking the speed data a question by hand.** The SQL API takes the
  query as the body (`curl -H "Authorization: Bearer $TOKEN" --data
"<sql>" https://api.cloudflare.com/client/v4/accounts/$ACCOUNT/analytics_engine/sql`).
  Weight everything by `_sample_interval`: Analytics Engine samples at
  volume, so a plain `count()` or `quantile` is wrong. Filter on `blob1`
  always: browser metrics and the server's `server` points share the
  dataset. Two to start from:

  ```sql
  -- Yesterday's LCP p75 per screen, phones only.
  SELECT index1 AS route,
    quantileExactWeighted(0.75)(double1, _sample_interval) AS p75,
    sum(_sample_interval) AS n
  FROM dialed_vitals
  WHERE blob1 = 'LCP' AND blob3 = 'narrow'
    AND timestamp > NOW() - INTERVAL '1' DAY
  GROUP BY route ORDER BY p75 DESC

  -- Server p95 per screen and deploy, successful responses, this week.
  SELECT index1 AS route, blob4 AS deploy,
    quantileExactWeighted(0.95)(double1, _sample_interval) AS p95
  FROM dialed_vitals
  WHERE blob1 = 'server' AND blob3 = '2xx'
    AND timestamp > NOW() - INTERVAL '7' DAY
  GROUP BY route, deploy ORDER BY route
  ```

  The layout (which blob is what) is `src/modules/ops/speed/vitals.ts`'s header;
  the queries the code runs are `src/modules/ops/speed/vitals-queries.ts`.

- **One-time steps (design 187).** Each runs once, at the first deploy.
  - **Owner: let the marketing site solve Turnstile** (round 31, #367).
    The site's request-access form posts to `/api/access-requests`, and
    the server only accepts a challenge solved on `dialed.run`. In
    Turnstile → the widget → Hostnames, add `dialed.run` beside the app's
    host, `app.dialed.run`. Check: a request from the live form lands in D7 and the visitor
    ends on `dialed.run/invite/sent`, not `?error=turnstile`.

## 9. Deploying, rolling back and restoring

There is no staging environment (D-171). Production deploys get guard
rails instead (design 186, #504).

### How a deploy reaches runners

`ci.yml` does not deploy straight to 100%. Three jobs, `deploy`, `smoke`
and `promote`, keep the Cloudflare token away from Playwright's runner
(SA-L10; `docs/ops/gradual-deploy.md` says why). Together they:

1. migrates the three databases (as before);
2. uploads the new version (`wrangler versions upload`), which serves
   nothing;
3. deploys it at **0%** beside the version serving now;
4. runs `e2e/smoke/production.smoke.ts` against it through Cloudflare's
   version override, so no runner is sent to it first;
5. on a pass, moves it to 100%. On a failure, it puts the old version
   back at 100%. There is no 10% soak until #505 gives one an error-rate
   signal to watch (owner, 2026-11-10), so after a deploy the owner watches
   Sentry and rolls back by hand;
6. applies cron triggers (`wrangler triggers deploy`), which an upload
   does not.

**Step 3 exists because of a Cloudflare constraint:** "A version override
will only be applied if the specified version is in the current
deployment"
([version overrides](https://developers.cloudflare.com/workers/versions-and-deployments/version-overrides/)).
A 0% share counts as in the deployment. A deployment serves at most two
versions.

**The smoke test checks the version that answered first.**
`/api/health` names the version (`version`). An override Cloudflare does
not apply falls back to the deployment's split without saying so, so
without that check the spec would pass on the old code. The spec is
read-only: health, the signed-out landing, and logging in as the smoke
account to read its closet.

**During a shift, both versions share D1, R2 and the queues.** That is
safe only because migrations are expand→contract (resilience law 8, so
the old version runs against the new schema) and a queue message is a
wire format between two deploys (law 9, so either version can consume
the other's messages). Cloudflare's docs do not say which version runs
crons and queue consumers mid-shift, so assume either can. A change that
breaks either law cannot ship this way. Split it across two deploys.

**Secrets:** `wrangler secret put` "creates a new version of the Worker
and deploys it immediately", which skips every step above. To change a
secret through the guard rails, use `wrangler versions secret put <NAME>`,
which only uploads a version, and then deploy that version the same way.

**The smoke account (owner, once, after the first deploy and before
applying the job).** It is a **system account** (design 193, #533):
invisible to runners, with no findable profile, no search result and no
counts, and refused every write another runner would see. The mark is the
column `user_profiles.system_account`, which no app code writes. These
steps set it before the address is confirmed, because an unconfirmed
account is already unfindable, so there is no moment anyone could find it.

1. **An invite code.** While sign-up is invite-only, make one in
   Desk › Codes, with one use (owner, 2026-11-10).
2. **Sign up** with it, at an address on the owner's domain:
   `smoke@dialed.run`, which the catch-all delivers (owner, 2026-11-29).
   Don't confirm the address yet.
3. **O0:** claim the handle `smoke_test`. This creates the profile row the
   next step marks.
4. **Mark it**, and check that exactly one row says so:

   ```sh
   npx wrangler d1 execute dialed-core --remote --command \
     "UPDATE user_profiles SET system_account = 1 WHERE username = 'smoke_test'"
   npx wrangler d1 execute dialed-core --remote --command \
     "SELECT user_id, username FROM user_profiles WHERE system_account = 1"
   ```

5. **Confirm the address** from the email.
6. **Settings:** default audience **Private**, "Public profile" off (the
   default), and "Count my runs in anonymous totals" **off**. Never log a
   run as it. D-108's published totals count private runs, and the spec
   never writes one, so the setting is the second guard.
7. **Add one garment** named exactly **`Smoke test shirt`**, with **no
   brand**. A brand would create a shared product row other runners could
   meet in autocomplete. The spec looks for this name. If a brand was made
   by mistake, clear it on the garment, then delete the product and brand
   rows once no garment points at them.
8. Put its address and password in the GitHub environment `production` as
   **`SMOKE_EMAIL`** and **`SMOKE_PASSWORD`** (§7's rules: environment, not
   repository).

**Rotation (owner, 2026-11-10):** yearly, or on any suspected leak.
Change the password in Settings › Password, then update `SMOKE_PASSWORD`
in the GitHub `production` environment in the same sitting.
Until both match, the next deploy's smoke step fails closed: it rolls back
and nothing ships.

**Removal:** sign in as it and use Settings › Delete account. The normal
purge removes it. Remove the two secrets and the gradual job's smoke step
first, or every deploy rolls back.

To run the same check by hand against a version (find ids with
`wrangler deployments status`):

```sh
SMOKE_BASE_URL=https://app.dialed.run SMOKE_VERSION_ID=<id> \
  SMOKE_EMAIL=… SMOKE_PASSWORD=… \
  npx playwright test --config playwright.smoke.config.ts
```

Any request can be sent to a deployed version the same way:
`curl -H 'Cloudflare-Workers-Version-Overrides: dialed="<id>"' https://app.dialed.run/api/health`.

### Security fixes (D-204)

Once dialed.run is deployed, a PR that fixes a security finding is deployed
as soon as it merges: `ci.yml`'s deploy job runs on that push to `main`,
and nothing holds it for a batch (`DEPLOY_ENABLED` stays on). The owner
checks that the version reached 100%.
Its diff is public from the moment the PR opens, so keep the PR open only
as long as its checks take; the time from merge to 100% is the window.
The fix's design doc is in the private home (`.claude/rules/publishing.md`,
§Security fixes).

### Rolling back the Worker

```sh
# The version before the latest, at 100%. A message skips the prompts.
npx wrangler rollback --message "<why>"
# Or a named version (wrangler deployments list / versions list).
npx wrangler rollback <version-id> --message "<why>"
```

- Mid-shift, `wrangler versions deploy <old-id>@100% --yes` does the same
  thing and is what the job runs on a failed smoke test.
- Only the 100 most recent versions can be rolled back to. A rollback is
  refused if the target version binds an R2 bucket or queue that no
  longer exists
  ([rollbacks](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)).
- **Rolling back code does not undo data.** "Resources connected to your
  Worker will not be changed during a rollback": D1, R2 and the queues
  stay exactly as the bad version left them. Rows it wrote are still
  there, and so are messages it queued. A bad write needs the restore
  below, and a bad R2 delete needs §10.
- **It does not undo migrations either** (below).
- **It does not detach a Custom Domain.** A rollback moves the version,
  not the routes: `api.dialed.run` stays attached. A version from before
  design 346's dispatch (PR #1719) has no API side, so on that host it
  serves the whole app until the next deploy. Past that version, roll
  forward instead; or, if a rollback must go that far, first remove
  `api.dialed.run` under the Worker's Settings › Domains & Routes, and
  let the next deploy's `wrangler triggers deploy` attach it again.

### Restoring a database (D1 Time Travel)

D1 keeps 30 days of point-in-time history on the Paid plan (7 on Free),
to the minute, with no setup
([Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/)).
Queries in flight when a restore starts are cancelled with an error.
Bookmarks older than 30 days are invalid.
A restore is **destructive and in place**: it overwrites the live database.

```sh
# Where the database is now — note the bookmark, so the restore itself
# can be undone.
wrangler d1 time-travel info dialed-core

# Restore to a moment (unix seconds or RFC 3339) or to a bookmark.
wrangler d1 time-travel restore dialed-core --timestamp=2026-10-01T09:00:00Z
wrangler d1 time-travel restore dialed-core --bookmark=<bookmark>
```

**The two databases restore independently, and nothing makes them agree.**
There is no cross-database transaction to rewind to, so decide per
incident:

- **Core only** (a bad write, a bad delete, a bad migration in core) is
  safe on its own. The weather cache is keyed by place and hour, not by
  run, so it stays valid; a band a runner set after the restore point is
  left in `manual_conditions` pointing at a run that no longer exists,
  which nothing reads.
- **Weather only** loses cache rows and bands newer than the restore
  point while core still says `weather_status = 'attached'` or `'manual'`
  for the runs that used them. The retry cron only re-drives `pending`, so
  those runs would show no conditions for good. **Restore weather to the
  same moment as core**, or not at all; a cache row is cheap to fetch
  again, and core's statuses are what decide whether it is.
- **Both, to the same timestamp**, is the default when in doubt.

**`wrangler rollback` does not roll back migrations.** It points traffic at
the previous Worker version and leaves both databases exactly as they are.
That is survivable only because migrations are expand→contract (resilience
law 8): the previous version still runs against the expanded schema. When
the migration itself did damage, restore the database to before it and
then roll the code back. The restore also rewinds `d1_migrations`, so the
same migration applies again on the next `migrations apply` — fix or
remove it before the next deploy.

R2 has no point-in-time history; §10 is the photo backup that stands in for it.

## 10. Backing up R2 (the photo backup)

R2 keeps no versions and has no Time Travel. An object deleted or
overwritten is gone, and so is a bucket someone deletes. So the daily
digest copies the photos only a runner could replace into a second
bucket, `dialed-media-backup` (D-172, #420, design 186; the code is
`src/modules/ops/daily/media-backup.ts`).

**How it works.** Each daily firing lists `MEDIA` and `MEDIA_BACKUP` under
`items/` and `entries/` and compares them. It copies any object the backup
lacks, or holds an older copy of (each copy carries its source's etag as
`sourceEtag`). At most 1000 copies a firing; the rest wait for the next
day, and the digest says how many. Nothing records "since when", so a
firing that dies halfway leaves nothing to reconcile: the next one sees
the same difference.

**A deleted photo leaves the backup 30 days later** (#529). A copy whose
photo is gone moves to `gone/<key>`, and the firing deletes any `gone/`
object more than 30 days old. Without that, the backup would keep every
photo a runner ever deleted, which the privacy policy does not allow.

**A quarantined photo is never in the backup** (D-70). A quarantine
deletes the backup's copies of what it took, under their keys and under
`gone/`, once its record lands. Each firing reads every quarantine
record's scope first (the photo's key, the kit's prefix or the garment
photo's version). It never copies a photo a record covers, even while the
original's delete is still owed. It deletes a covered copy instead of
moving it to `gone/`, and a covered `gone/` copy at any age, so a
quarantine's failed delete is retried the next day. If the records cannot
be read, the firing copies nothing and its check-in closes as an error.

**What the daily digest says** (kind `media-backup`): nothing when every
photo is backed up; "N photos left for the next firing" when the cap was
reached; and "N copies or deletes failed" (the next firing retries them).

**Owner's setup, once, before friends:**

1. Create the bucket (§2) **before the deploy that binds it**: the
   binding is already in `wrangler.jsonc`, and a deploy whose bucket does
   not exist fails. `wrangler r2 bucket create dialed-media-backup
--location enam`.
2. **Lock `quarantine/` instead of copying it** (#530). In the dashboard:
   R2 → `dialed-media` → Settings → Bucket lock rules → add a rule for
   prefix `quarantine/`, retention **365 days**. Locks refuse deletion and
   overwrite and take precedence over lifecycle rules
   ([bucket locks](https://developers.cloudflare.com/r2/buckets/bucket-locks/)).
   The quarantine purge runs a year after the report, which is never
   earlier than a year after the upload, so the lock never blocks it.

**What is in `dialed-media` (`MEDIA`), by key prefix, and what losing it
costs:**

| Prefix                                       | What                                                                                              | If it is lost                                                                                                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `items/<user>/<item>/…`                      | Garment photos (the original and its variants)                                                    | **From the backup** (below). Without it, unrecoverable: the garment row keeps a `photo_key` pointing at nothing, and only the runner has the original.                                                                       |
| `entries/<user>/<entry>/<photo>`             | Entry photos                                                                                      | **From the backup.** Without it, unrecoverable the same way: the entry, its kit and verdict survive, and the photo is a missing image.                                                                                       |
| `quarantine/entries/…`, `quarantine/items/…` | Entry and garment photos copied aside by a suspected-CSAM quarantine, preserved for a year (D-70) | **Not in the backup** (#530), and the backup holds no copy of the original either (above). The original was deleted in the same step, so this copy is the only one; the bucket lock (step 2) is what stops it being deleted. |
| `products/<product>/snapshot-*.html`         | The product page enrichment fetched                                                               | Re-fetchable. The extracted fields are already in D1; a lost snapshot only means re-running extraction has to fetch the page again.                                                                                          |
| `health-probe`                               | `/api/health`'s probe (a `head`, never written)                                                   | Nothing.                                                                                                                                                                                                                     |

**`dialed-imports` (`IMPORTS`)** holds uploaded `.fit`/`.gpx`/`.tcx` files
under `imports/<user>/<import>.<ext>`, for as long as the run (§2, D-110),
and deletes a file when its run or account is deleted. The run itself is in
D1, so losing the bucket loses imports still waiting in the queue, which
fail and dead-letter (the runner sees that import failed and can upload the
file again), and the originals of runs already parsed — which cost the
re-parse D-110 keeps them for, never a run. **It does not need a backup**:
a copy of GPS traces somewhere else is a copy the deletion paths cannot
reach.

The backup holds `items/` and `entries/`. It does not hold
`quarantine/` (the bucket lock above protects that prefix instead),
`products/` (re-fetchable) or `health-probe`.

**Restoring a photo from the backup.** Copy it back by key. Restore only a
photo that some row still points at: a key whose garment or entry row is
gone was deleted on purpose, and that includes photos removed by
moderation or a takedown. Restoring one of those would bring back what a
runner or the Desk removed.

```sh
# Is it there? (A deleted one is under gone/.)
wrangler r2 object get dialed-media-backup/<key> --file /tmp/photo --remote
wrangler r2 object put dialed-media/<key> --file /tmp/photo --remote
```

**A D1 restore does not bring R2 back with it.** Restoring core to before
a photo was removed brings back a row whose object is gone from `MEDIA`.
If the photo was deleted within the last 30 days, its copy is under
`gone/<key>` in the backup, and the copy above restores it.

**What the backup does not cover.** It is in the same Cloudflare account
as `MEDIA`, so losing the account loses both. The off-Cloudflare option
(`rclone sync` with a read-only R2 token, on a schedule) is the one that
survives that. It needs a workflow, a secret and a line in the privacy
policy naming a second processor. It is not built.
