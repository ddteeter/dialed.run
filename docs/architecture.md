# dialed.run — Architecture

One Worker, SSR-first, everything on the Cloudflare $5 plan. This document is
the shared map: humans review against it, agents build against it. Its
diagrams are views of the model in `docs/diagrams/`, published at
[ddteeter.github.io/dialed.run](https://ddteeter.github.io/dialed.run/) from
`main` (`npm run diagrams` opens your branch's copy). **If your change alters a boundary shown here, update the
model in the same PR** (skill `architecture-diagrams`).

Supersedes `plan/docs/architecture.md` (htmx/Hono replaced by TanStack Start;
same backend shape).

## System context

The picture is the [`index`](https://ddteeter.github.io/dialed.run/#/view/index/) view of the model in `docs/diagrams/` (the
people, the app and every system it calls), and [`platform`](https://ddteeter.github.io/dialed.run/#/view/platform/) is the same app
opened up: the Worker with each database, bucket and queue bound to it.
`npm run diagrams` opens both. The databases, buckets, queues and crons in
them are generated from `wrangler.jsonc` and the cron registry
(`docs/diagrams/structure.generated.c4`), so they cannot differ from what
is bound.

Two things on the edge of the picture are not drawn, because no element
kind fits them. Public pages (`/kit/<id>`, `/@handle`, the kit's card) are
served from Workers Caching for 60 seconds by `Cache-Tag`, and the Worker
purges by tag on a retraction. A public kit's photo is read from
`photos.dialed.run`, the zone cache in front of `dialed-public-photos`,
where the CSAM Scanning Tool runs.

Key decisions embedded here:

- **Strava data never enters the feed or the recommender.** The webhook is a
  reminder trigger only; run records are first-party (manual or file import).
- **Three D1 databases**: `dialed-core` (users, closet, runs, feed),
  `dialed-weather` (observations cache) and `dialed-ops` (design 165).
  Weather grows unbounded; isolating it protects the core DB from the 10 GB
  per-database cap. Ops holds data about the app, never about anyone, and
  nothing that must commit in one batch with a core write (law 8c): today
  only `perf_daily`, the daily speed rollup the cron reads from Analytics
  Engine's SQL API. `opsDb()` is the bare binding, so the primary; it has
  no replication and no request reads it.
- **Reads may come from a D1 read replica; writes' checks never do**
  (design 143, D-123). Replication is on for core and weather. Every query
  goes through `src/env/d1.ts`: `coreDb()`/`weatherDb()` read through the
  request's D1 session, opened lazily in `lib/sql/d1-session.ts` from the
  newest of the device's `d1b` cookie and the runner's stored
  `user_profiles.d1_bookmark`, so nobody reads older than their own last
  write. `primaryCoreDb()` (Better Auth, the auth gates, the denylist, the
  abuse limits) and `verifiedUserId()`'s pin read the primary. Queue
  consumers and crons have no request scope, so they read the primary.
  `test/architecture/d1-access.test.ts` keeps everything else off the bare
  bindings.
- **One rule decides public visibility** (106). `modules/safety` owns
  `publiclyVisibleEntry()`, and `modules/feed` imports it rather than
  writing `audience = 'runners'` at each of its five read sites. The arrow
  therefore runs feed → safety, not the reverse: safety knows about entries,
  and nothing in safety imports feed.
- **One rule decides whether a product link shows** (design 163).
  `safety`'s `deniedDomainsOf` answers a batch of links in one read of
  `domain_denylist`, where a denied host denies every host under it. The
  save's refusal (`isDeniedDomain`) asks it on the primary. Every surface
  that shows a link asks `closet`'s `allowedLinksOf` (or garment detail's
  `linkDetailOf`), on its replica, so a link denied after it was saved
  drops everywhere at once. Nothing but `safety` names the table.
- **A photo has a second gate, and it is a different question** (106). The
  entry rule answers "may this post be seen"; `isPhotoPubliclyVisible()`
  answers "has this image been screened", and a photo needs both. They are
  separate because a screening verdict is not a moderation decision: a
  runner's public post can carry a photo the classifier has not passed, and
  the post stays while the photo does not. Three reads consult it — the
  photo route, entry detail and the feed list — and for a while none did,
  which meant `screen_status` was written by four paths and read by none.
- **Photo screening calls out to OpenAI's moderation endpoint**, not to
  Workers AI — the catalogue has one image classifier (`resnet-50`,
  ImageNet classes) and no content-safety model. It is a secret, so no new
  binding; the retry is the `screening-retry` cron reconciling rows still
  marked `pending`, because that marker already exists (law 8c) and a queue
  would be the over-engineered version.
- **Handle screening asks the same endpoint, and re-asks the same way**
  (task 126 PR B). A claim it cannot answer is stored
  `user_profiles.username_screen = 'unknown'`, and the `screening-retry`
  firing re-drives it through the dispatch's `DailyUpkeep.rescreenHandles`.
  No new cron.
- **The runner's time zone is cached on the profile and derived, never
  typed** (design 142). `user_profiles.time_zone` has two writers, both in
  onboarding and both from weather's `timeZoneAt`: the place writer, which
  saves the place with a NULL zone and fills it afterwards via `waitUntil`,
  and the hourly fill's compare-and-set. Each only fills or replaces the zone
  for the current place. That is the provider's reading for now, read for
  its zone, so there is no second way to call Visual Crossing. It is never
  cached: the hour is still in progress, and the observation cache keeps
  only hours that have settled (D-156). A failed lookup saves the
  place with a NULL zone, and that NULL beside coordinates is the marker the
  `:00` firing's last step, `fillMissingTimeZones`, re-drives (law 8c,
  reconciliation). `ops` imports onboarding's index for it directly, because
  onboarding's barrel never reaches `ops`. No new cron. The one read is
  onboarding's `runnerTimeZone`: the profile, then the latest observed run,
  then UTC.
- **Import from Garmin** (`modules/runs/garmin/`, plan 160) is a second
  front door on the import pipeline, for the owner alone: the request lists
  their recent runs and fetches the picked one's `.FIT` (one attempt, 10 s),
  then hands it to `startImport` like an upload. Nothing new is bound: two
  secrets, and the existing `IMPORTS` bucket and queue.
- **Weather is an adapter** (`modules/weather/provider/`). Visual Crossing is
  the first implementation; swapping providers is a one-directory change.
  (The design artboards label the forecast "NWS" — that's a design delta, not
  a decision; see `docs/design-deltas.md`.) Weather also reads/writes
  `runs.weather_status` in `dialed-core` directly, since that status lives
  on the run, not the cache, and in the same batch writes its half of
  `run_conditions`, the copy of a settled run's conditions in core (D-175,
  design 189). The derivation of a run's conditions from the cache lives in
  weather (`run-conditions.ts`) for that reason; other modules reach cached
  conditions only through weather's `index.ts` reads.
  The hourly retry cron is dispatched from `modules/dispatch/scheduled.ts`.

  **Its attribution line is not in the module** (moved by task 115).
  `WeatherAttribution` is an anchor and a sentence, imports nothing from
  weather, and Visual Crossing's free tier requires it _wherever
  conditions are shown_ — a rule about every screen, which is what `ui/`
  is for. It had to move rather than merely wanting to: reaching it meant
  importing the weather **barrel**, which exports `attachObservation`,
  which reaches `src/env`, which is a bare re-export of
  `cloudflare:workers`. Rolldown cannot strip a module-scope import it
  must keep, so one attribution line in a client component broke
  `npm run build` outright. Deep-importing past the barrel is not the
  alternative — dependency-cruiser forbids it. So the weather barrel's
  public API is now three entries, not four.

## Frontend architecture (TanStack Start)

- **SSR-first**: every page renders on the Worker; hydration gives the
  app-like interactions the design needs (picker sheets, multi-select,
  transitions) without a separate SPA or API layer.
- **Server functions are the API.** Mutations and loads are typed server
  functions in modules, invoked from loaders/components — no hand-rolled JSON
  endpoints except `src/routes/api/` for machine callers (Strava webhook,
  health checks) and the marketing site's request-access form (design
  187), which parse with zod like any trust boundary.
- **Route ownership = directory ownership** (see contracts). Route files are
  thin; modules hold logic and components.
- **View layer**: five-tab shell (`ui/Layout`): Feed · Closet · +Add · Call
  (teaser until the call epic) · You. Mobile-first for logging, desktop-first
  for the closet — both responsive, no separate builds.
- **Navigation is typed at the edge, not at the screen** (design round 12,
  task 117). `src/lib/nav-types.ts` holds the `NAV` table and answers
  `(from, to, isBack)` with the view-transition types the browser gets;
  `src/router.tsx` passes that function to `defaultViewTransition` and holds
  no logic, because nothing can import it (`routeTree.gen` pulls every route,
  a route pulls server functions). No component knows a navigation type, and
  `cut` is spelled `false`, which skips the transition rather than running an
  empty one. `src/ui/motion.css` says what each type looks like.
- **Offline is deliberately out of scope for v1** (decision D-07). Nothing may
  preclude a later service-worker/PWA layer: no reliance on in-memory session
  state across navigations, all mutations idempotent where the contract allows.

  Two module-scope records do survive client-side navigation — `FlowStep`'s
  last step and `TabBar`'s last tab — and they are inside this rule rather
  than exceptions to it. Both are written only from an effect, so the server
  never sees one; both carry presentation and never correctness; and both
  degrade to their SSR answer (no move, no tab lit) on a cold load, which is
  what a service worker would serve. Nothing reads them to decide what to
  write.

## Module dependency graph (enforced by dependency-cruiser)

The graph is the [`modules`](https://ddteeter.github.io/dialed.run/#/view/modules/) view of the model in `docs/diagrams/`: every
module, and an arrow wherever one's service code imports from another. It
is generated from the imports themselves, as dependency-cruiser resolves
them (`npm run diagrams:generate`; `npm run diagrams:check` fails when it
is stale), so it is the graph as it is, not as someone last drew it.

To stay readable, the map leaves out four modules' arrows: `dispatch`,
the queue and cron handlers, which imports the modules whose work it runs;
`email`, which every module that sends mail imports; and the arrows into
`ops` and `safety`, which most modules import. For all of one module's
arrows, hover it, choose "Browse relationships" and set the scope to
Global. That also shows the dotted arrows the map never draws: a pair
where only a module's wiring (its `functions.ts` and its components)
imports from the other, which is mostly the auth gates, the error reporter
and another module's component.

The graph draws modules only. Route files import modules and are imported
by nothing, and `src/server.ts` hands the scheduled handler and the queue
handler what `ops` cannot import without a cycle (below).

Rules: modules import foundation freely; cross-module imports go through the
target module's `index.ts`; only `env/` reads bindings; route files import
modules but are imported by nothing; no cycles.

**The modules have a direction** (D-207, design 262): no module reaches
itself through what it imports. `no-circular` holds cycles between files,
and that stops holding cycles between modules once an importer takes a
sub-module's door instead of the parent's. So the module ratchet
(`test/architecture/module-shape.node.test.ts`) counts the fewest imports
to cut so that the modules fall into one order, pinned and only falling.
Components and type imports count. Each `functions.ts` and the
composers (the dispatch and the purge) are outside it, because joining
the modules is their job, and the floor units count apart from their
parents, so a module `ops` or `safety` imports may still import them.
Both lists are `DIRECTION_LISTS` in `scripts/modules/direction.ts`. `npm run modules:pin -- --print` names the imports to cut. The
`modules` view above draws service code only, so a component's import the
direction counts may be an arrow it does not show.

**`safety` stays under the content it moderates** (design 261 ruling 6).
The arrow runs `feed` → `safety` (above, "One rule decides public
visibility"), and nothing in `safety` imports `feed`, `closet` or
`products`. The cost is five of Moderation's facts kept on other areas'
rows and written by `safety`: `outfit_entries.moderation_status`,
`entry_photos.screen_status`, `wardrobe_items.visibility`,
`products.status` and `user_profiles.banned_at` (design 260). The owner
map of table writers lists them as `safety`'s own, and a Desk decision
on content is carried out in `feed/moderation`. #1056 watches for the
day this stops being the right cut.

`lib` is foldered by where its code may run, and two dependency-cruiser
rules hold the split (R-50's bug class, made visible in the path):
`lib/contracts/` (domain truth and derived tables, behind the
`lib/contracts.ts` barrel) and the root files are isomorphic;
`lib/sql/` (drizzle/D1 helpers, the outbox wire format, queue batches, R2
paging) is **server-only** — `lib-sql-is-server-only` keeps it out of every
route file and `.tsx` component; `lib/browser/` (session memo, the zod
jitless head script, the theme's device cache and head script) is **client-only** — `lib-browser-is-client-only`
keeps it out of `src/server.ts`, every `functions.ts`, and the queue
consumers and cron handlers the Worker entry wires.

Task 126 (ACC-9) added account deletion's purge, now the sub-module
`modules/account/purge/`, whose door is **not** re-exported by `account`'s
barrel and is imported by nothing but the dispatch. It calls `feed`'s
delete primitives, and both `feed` and `ops` import `account`'s barrel, so
a barrel export, or an import from `ops`, would be a cycle. The dispatch
(`modules/dispatch/`, design 253) is the one module nothing imports but the
Worker entry, so it imports the purge's door and runs it on the daily
firing (`liveUpkeep`; `test/architecture/daily-upkeep.test.ts` reads that
wiring). The imports consumer still takes an injected `owe` for the Strava
deauthorization's email. Its reason, `ops`' outbox importing `runs`, is
gone since design 256 (#886): `ops/outbox` imports no feature module, and
dropping the injection is #923.

The emailed data export (task 126 PR 2b-3, ACC-10) is wired the same way.
Its job, `account_export`, rides its own queue, `dialed-exports` (decision
D-86), whose wire format and consumers are `account`'s
(`account/data/export-queue.ts`). The dispatch runs them: `handleQueueBatch`
calls `exportConsumersFromEnv()` for the two `dialed-exports` queues (a
test hands in its own `ExportConsumers`), and `liveUpkeep` runs
`sweepExports` on the hourly `0 * * * *` firing. Both come from the
sub-module `account/export-build/`, whose door the barrel does not
re-export and only the dispatch imports — which also keeps the zip library
out of every route's reach, and so out of the client bundle.

Lane 101 added `CLOSET/PROD -->|index.ts only| AUTH`: every `closet.*` /
`products.*` server function scopes its query to the signed-in user, which
means checking the session itself (server functions are directly callable —
a route-level check alone isn't a security boundary). Both modules import
only `auth`'s `index.ts` (the Better Auth instance), the same surface
`modules/auth/functions.ts` itself uses.

## Authentication

Asked during the PR #4 review and not written down anywhere, which is how a
mechanism that is obvious to whoever wired it becomes invisible afterwards.

**Cookie sessions, not stateless JWTs.** Better Auth with the
`tanstackStartCookies()` plugin: a session row in `DIALED_CORE` keyed by an
opaque token in an HttpOnly cookie. Sessions being rows means revocation is
real — delete the row — rather than waiting out a token's expiry.

**One mechanism for both surfaces.** A route loader and a server function are
both just requests carrying that cookie, and server functions are RPC to the
same origin, so the cookie rides along with no extra work. That is why a
single session lookup serves the UI and its server functions.

**A second host, kept apart (design 346).** `api.dialed.run` serves the API's
`/v1/…` (`modules/api`). `server.ts` asks `dispatchOf` which side a
request is for before anything else: the API's host goes to `serveApi` without
its `Cookie` header, the app's host goes to TanStack Start without its
`Authorization` header, and any other host is a 421. So the session cookie is
read on the app's host alone, and a read token (from design 346's PR 4) on the
API's alone. On a local `http` origin the API is mounted under `/v1/` on the
app's host instead, for dev and e2e. A read, from the token to the answer, is
the [`readApiStory`](https://ddteeter.github.io/dialed.run/#/view/readApiStory/)
view of the model in `docs/diagrams/`; its contract is `docs/contracts.md`
§The read API, v1.

Each row of the API's operation table names its method and its credential
(design 370): none, a personal read token (`apiToken`), or a session
(`session`, naming the request gate it asks). A token's rows are `GET`s, so a
personal token only reads. A request is matched on its path, then its method
(a 405 names the methods the path has), then asks its row's gate, and only
then are its parameters, query and body parsed. Only a row that takes a body
reads one, under `body-cap.ts`' ceiling for `/v1/`.

**The app's sessions are bearers, on an instance of their own (design 370
§A3).** `auth/api-sessions` builds a second Better Auth instance for the API's
host: the bearer plugin with signatures required, no social provider, a 30-day
session renewed daily and capped at a year from sign-in, and its own secret,
`API_SESSION_SECRET`, which it refuses to share with the web's or the read
tokens'. The web's instance never carries the bearer plugin, so neither host's
credential passes on the other. Both keep their sessions in the one table, so
whatever ends a runner's sessions on the web (Sign out everywhere, a password
reset or change, a ban, the start of a deletion, the per-account cap) ends
their bearers too. The API's sign-in sends that instance a request built in
`api/auth-forward.ts` (a fixed path, a fixed list of headers, the body written
again from the parsed fields) and takes back only the user and the bearer. The
session gate reads only `Authorization` and asks the same request gates the
web does (`gatesFor`), so a ban, a deletion or unaccepted terms refuse a
bearer as they refuse a cookie.

Four entry points, all in `modules/auth`, differing only in what they do when
there is no session:

| call                          | for                                 | on no session                  |
| ----------------------------- | ----------------------------------- | ------------------------------ |
| `requireUserId()`             | server functions                    | throws `AuthRequiredError`     |
| `requireSession()`            | route loaders                       | redirects to `/auth/login`     |
| `sessionFromRequest(request)` | raw `server.handlers` routes        | returns `null`, caller decides |
| `getSession()`                | anything rendering signed-out state | returns `null`                 |

`sessionFromRequest` exists because a raw handler has a `Request` rather than
TanStack's server context, so it cannot read headers the way the other two do.

**Detect the unauthenticated case with `isAuthRequired(error)`, never
`instanceof`.** A server function's rejection is structured-cloned across the
RPC boundary and arrives without its prototype, so `instanceof` returns false
in exactly the place the answer matters. The guard checks a `code` property,
which survives the trip.

An eslint rule rejects a module-local `requireUserId` or a direct
`auth.api.getSession` outside `modules/auth`. Four hand-written copies had
already become three incompatible error types before that rule existed, which
left no caller able to tell "session expired, sign in again" from "something
broke".

## Import pipeline (lane 102)

The file path is the [`importStory`](https://ddteeter.github.io/dialed.run/#/view/importStory/) view of the model in `docs/diagrams/`:
the upload, the queue, the consumer and the weather attach
([`weatherStory`](https://ddteeter.github.io/dialed.run/#/view/weatherStory/)), one step at a
time, with what makes each step safe to repeat. [`importUpload`](https://ddteeter.github.io/dialed.run/#/view/importUpload/) is the
guards before a file is stored, and [`importRecovery`](https://ddteeter.github.io/dialed.run/#/view/importRecovery/) is what
happens when a step is lost.

The Strava path is not drawn, because it carries no run. The webhook's
route checks the verify token, parses the event and enqueues a
`ReminderJob` (the athlete id and the dedupe key, nothing else) on the
same queue. The consumer dedupes it and leaves a notification and, if the
runner allows it, a reminder email. No activity data is stored.

The attach comes last: the import is done before its conditions are asked
for, and the upload screen keeps polling while the run is `pending`.

Manual entry is a plain server function: parse `RunDraft`, insert as
`pending`, answer, and ask for the weather after the answer under
`waitUntil` (`saveManualRun`), so the save never waits on the provider. Any
failure — the provider, or the Worker dying first — leaves the run
`pending` for the hourly retry (law 5, law 8c).

Either way, only **finished hours** are fetched (D-156): an hour is asked
for once it has settled, two hours after it ends, because the observation
cache is shared by everyone in the cell and never refreshed. The attach
takes the settled hours and leaves the run `pending` for the rest, which
the hourly `weather-retry` cron fills as they settle. The cron's five-hour
give-up window opens when the run's last sampled hour settles, not when
the run started.

## Product enrichment pipeline (lane 107)

The flow is the [`enrichmentStory`](https://ddteeter.github.io/dialed.run/#/view/enrichmentStory/) view of the model in
`docs/diagrams/`, with [`enrichmentExtraction`](https://ddteeter.github.io/dialed.run/#/view/enrichmentExtraction/) for the
fetch and the read, and [`enrichmentRecovery`](https://ddteeter.github.io/dialed.run/#/view/enrichmentRecovery/) for a lost step.
A link pasted before the piece is named is read on its own (design 318):
[`linkReadStory`](https://ddteeter.github.io/dialed.run/#/view/linkReadStory/), with
[`linkReadRecovery`](https://ddteeter.github.io/dialed.run/#/view/linkReadRecovery/) for a lost step. A save whose link
has a read uses it rather than asking for enrichment.
A product link a page prints opens through `/out` (design 364, #1680), which
redirects to the garment's stored link and counts the open:
[`linkOutStory`](https://ddteeter.github.io/dialed.run/#/view/linkOutStory/).

Pasted product URL → server function validates https + resolves/creates the
product row (garment saves immediately, never blocked) → enqueue EnrichJob on
`dialed-enrichment`. Consumer: bounded fetch of the page (10s timeout, 6 MB
cap, https only, no private address space) — direct from the Worker first,
and through Firecrawl's proxy when the shop refuses a Worker, which 11 of 14
sampled retailers do (`FIRECRAWL_API_KEY`; absent, the refusal is a failed
fetch and nothing more) → snapshot raw HTML to R2 →
extraction ladder: JSON-LD Product schema → Shopify `/products/<handle>.json`
→ OG tags → LLM rung (page text → `extractedProductSchema` via the
`ExtractionModel` adapter). Best data wins per field; typed columns get the
recommender-relevant core, `extracted` JSON keeps the rest and the
precedence ledger. No shop image is copied or shown (D-176): runners'
photos are the only pictures. Failures mark
`extraction_status='failed'` and never surface as user errors — user-entered
fields are always the floor (law 5). Extraction is idempotent (a redelivery
reuses a snapshot fetched inside the last hour) and re-runnable over stored
snapshots (D-31). The enqueue is reconciliation, not a transaction: the row
goes `pending` first, the send is a fast path, and the `enrichment-retry`
cron (`30 * * * *`) re-dispatches anything still pending after fifteen
minutes.

**What a paste reaches** (design 163). A product is resolved from the typed
brand and model before any page is read, so a link with no brand and model,
or from a runner who has not confirmed their address (D-113 Q1), reads
nothing until those exist. The link fills `products.source_url` where it is
still NULL, so a product first made from a typed name is read when its
first link arrives; a product's link is never replaced. Enrichment writes
the shared product, never the garment. Garment detail reads the outcome
(`linkDetailOf`: found, nothing, couldn't read with or without the first
day's retries, reading, no brand and model, unconfirmed) and names the
page's domain only if the denylist allows it. Nothing notifies a runner of
a late result.

## Feed read paths (lane 104)

The reads are the [`followingStory`](https://ddteeter.github.io/dialed.run/#/view/followingStory/) and
[`consensusStory`](https://ddteeter.github.io/dialed.run/#/view/consensusStory/) views of the model in
`docs/diagrams/`. A public kit's photos are
[`publicPhotosStory`](https://ddteeter.github.io/dialed.run/#/view/publicPhotosStory/), with
[`publicPhotosWithdraw`](https://ddteeter.github.io/dialed.run/#/view/publicPhotosWithdraw/) for a kit taken back and
[`publicPhotosRecovery`](https://ddteeter.github.io/dialed.run/#/view/publicPhotosRecovery/) for a lost step.

**Following feed** — fanout-on-read, one indexed query driven from the
authors: the viewer's followees (`follows(follower_id, followee_id)`) plus
the viewer, `CROSS JOIN`ed to each author's newest page of shared entries
past the cursor (`outfit_entries(user_id, audience, moderation_status,
created_at)`), then ordered by `created_at DESC, id DESC` and cut to the
page. Rows scanned are at most a page per author — they scale with who
the viewer follows, not with the site. No feed table, no write
amplification. In the app, photos are not public bucket URLs: every photo is served by the Worker
(`routes/feed/photo.$.tsx`), which checks visibility and screening before it
reads R2. Task 128 (SAF-7) moves public-entry photos to short-lived signed
URLs, cacheable for their TTL (decision D-46).

**The one exception is a PUBLIC kit on the open web** (D-153, design 163
step 8): each of its screened photos is copied to `dialed-public-photos`
(binding `PUBLIC_PHOTOS`) under a random 128-bit key, with
`Cache-Control: public, max-age=60`, and `/kit/<id>` shows it from
`photos.dialed.run`, where Cloudflare's cache and its CSAM Scanning Tool
front the bucket. `public_photos` records every object there.
`ops/public-web/public-photos.ts` reconciles the bucket against the open web's rule
(a `pass` photo on a kit `worldVisibleEntry()` admits): the edge purge that
every retraction already sends syncs the kits and runners it names, and
the `:15` firing sweeps everything and deletes objects no row names.
`PUBLIC_PHOTOS_ORIGIN` is the switch; unset, nothing is copied.

**Your conditions (E2-lite)** — the consensus block only in v1: recent shared
entries (3 days, widened once to 14) whose runs' judged conditions fall
within a proximity window of the viewer's current conditions (±3°C on
feels-like, same precip class), aggregated to per-UI-group wear counts
("15/18 wore long sleeve"). Since #409 (D-175) the match is found in core,
through `run_conditions`' band index, rather than by reading every shared
entry in the window and then each run's weather in `DIALED_WEATHER`, so
what it reads grows with the runs that match. Audience, moderation and the
totals opt-out are read live in the join. Manual-source conditions are
excluded. Stranger cards and follow CTAs are the full-E2 epic, post-MVP.

## Composing across modules

One module needs a control another module owns. Feed's entry detail needs
W1's report button; the button opens a sheet with a reason list, its own
copy, and a server function behind it, and all of that belongs to
`modules/safety`.

**Feed may not import it, and the rule is load-bearing rather than tidy.**
`modules/safety`'s barrel reaches D1, and `EntryDetail` is in the client
bundle — so the import would put the drizzle schema in the browser, which
tsc, eslint, dependency-cruiser and the test suite are all blind to (see
§Module dependency graph, and CLAUDE.md for the two times it happened).

**The seam is a `ReactNode` prop, composed by the route.**

```
routes/feed/entry.$entryId.tsx     imports BOTH modules — it is a route,
  │                                 it is not in the client bundle's
  │                                 import graph the same way, and wiring
  │                                 is the only thing it is allowed to do
  ├── modules/safety   → <ReportAffordance … />
  └── modules/feed     → <EntryDetail reportAffordance={…} />
                              │
                              └── renders the node. Does not know what a
                                  report is, cannot reach D1, stays
                                  testable in the ui project.
```

**Not a callback.** The thing feed must not import is not the _function_ —
it is the sheet and its copy, which a callback would still have to render
from inside feed. A node moves the whole subtree across; a callback moves
only the verb.

**A refusal every screen answers the same way is answered at the root.**
Useful, report, follow and an email change wait for a confirmed address
(design 133, decision D-113). The server decides — `auth`'s
`verifiedUserId` refuses with `EMAIL_UNCONFIRMED`, never the page's own
idea of the address, which is as old as its loader; the code crosses the
response through `lib/auth-signal`'s `signalAdapter`, registered in
`src/start.ts`, because Start's own serializer keeps only an error's
message — and the client answers that refusal once: `__root.tsx` provides `ui`'s
`UnconfirmedRefusalAnswer` with `account`'s `confirmEmailOnRefusal`, a
`ConfirmGate` (`sheet: ({ open, trigger }, onClose) => ReactNode`) whose
sheet asks for the address as it opens. `useFormSubmit` and
`useControlAction` open it on the refusal, led by the control's
`confirmTrigger`, with no band and nothing announced — as the terms
refusal opens the terms prompt (D-96). The render function is the one
place a callback is right here: the open state is the root's, and the
subtree still moves across whole. Before this, each screen built its own
sheet and threaded a guard to every control, and a refusal reached a
sheet only where a screen had remembered to wire one.

**A server-side check owned by another module is a required argument.**
`safety`'s ban lift owes the reopen email through `ops`, which it could
not import while the outbox imported `safety` (until design 256), and an
optional step is a door nobody has to close. So the owing is a required
parameter (`Reopening`), and `safety/functions.ts` wires `ops`'s own
outbox into it — glue, which is all a server-function file may be.
`safety` may import `ops/outbox` now; whether `Reopening` goes is #924. (Report's address check used to be
the example; it is the verification gate's now.)

Raised as a question on PR #73 ("do we need to adjust the rules?"), and
written down here because the answer is no but nothing recorded it — the
next lane that needs a cross-module control should find this rather than
re-derive it.

## Rungs of verification

| Rung                       | Runs                          | Tools                                                                                    |
| -------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------- |
| Stop gate (per agent turn) | diff-scoped                   | eslint, tsc                                                                              |
| Commit gate                | merge-base diff + whole graph | + knip, dependency-cruiser                                                               |
| CI (authoritative)         | whole repo                    | + vitest (workers pool), Playwright on dev and on the build, `wrangler deploy --dry-run` |

Dependency updates merge themselves on CI's required checks when semver
calls them compatible; the rest wait for a person, with a Claude impact
review (`docs/dependencies.md`, design 156).

## Runtime resilience & solo-ops posture

Design target: **weeks of unattended operation**; the system reports by
exception, the human never polls dashboards.

What picks up a lost step is drawn per flow in the model in
`docs/diagrams/`: [`importRecovery`](https://ddteeter.github.io/dialed.run/#/view/importRecovery/),
[`enrichmentRecovery`](https://ddteeter.github.io/dialed.run/#/view/enrichmentRecovery/),
[`linkReadRecovery`](https://ddteeter.github.io/dialed.run/#/view/linkReadRecovery/),
[`publicPhotosRecovery`](https://ddteeter.github.io/dialed.run/#/view/publicPhotosRecovery/),
[`exportRecovery`](https://ddteeter.github.io/dialed.run/#/view/exportRecovery/),
[`deletionRecovery`](https://ddteeter.github.io/dialed.run/#/view/deletionRecovery/),
[`screeningRecovery`](https://ddteeter.github.io/dialed.run/#/view/screeningRecovery/),
[`outboxRecovery`](https://ddteeter.github.io/dialed.run/#/view/outboxRecovery/) and
[`removalRecovery`](https://ddteeter.github.io/dialed.run/#/view/removalRecovery/). The rest is below, in
words.

- **Queues**: `max_retries: 3` with delayed retry; DLQ bound and consumed —
  a dead-lettered job becomes a user-visible failure + Sentry event, never
  silence.
- **Gave up** (R-119; Operator Screens D6, a section of the Desk's Today):
  every job the system stops retrying writes a `gave_up` row in the batch
  that marks its own status — the imports and enrichment DLQs through
  `giveUpEach` (`src/modules/ops/gave-up/gave-up.ts`), enrichment's terminal page
  refusal, and the weather cron's five-hour cap. Enrichment is listed only
  once the hourly sweep stops re-driving a product (its first day): a
  failure inside the day is parked on the product (`extraction_error`,
  `extraction_tries`) and the enrichment sweep lists it, clearing them in
  the same batch, the hour the day runs out. A later success clears it
  (enrichment's write-back, weather's `setStatus` on resolve). Today lists
  the rows, its rail carries the count, and the digest adds one line when
  it is above zero. Retry re-arms the job's own marker and re-sends an
  existing message type (law 9); Drop deletes the row. A dead letter's
  tries are its queue's `max_retries + 1`, from `queueRegistry`, which
  `test/bindings-conformance.test.ts` pins to `wrangler.jsonc`. Photo
  screening never gives up: its sweep retries `pending` forever, and a
  photo still pending a day after upload goes to the Desk's review queue
  instead of Gave up (D-157, `safety/screening/stuck.ts`), as `unscreened` or
  `missing_file`, since Review is where photos are decided. Drawn as
  [`screeningStory`](https://ddteeter.github.io/dialed.run/#/view/screeningStory/)
  and [`screeningRecovery`](https://ddteeter.github.io/dialed.run/#/view/screeningRecovery/).
- **Two systems, one outbox** (law 8c): a write that owes work to another
  system records the debt in the generic `outbox` table in the same
  `db.batch()` as the change, runs the work as a fast path, and deletes the
  row on success. The daily digest drains what is left
  (`modules/ops/outbox/outbox.ts`): due rows per kind, capped, claimed by a
  compare-and-swap on `next_attempt_at`, dispatched by `kind` to an
  idempotent handler, backed off on failure, and named in the digest once
  they pass five attempts or carry a kind the running build cannot read.
  One debt has an end: a runner's email the sender refuses for its address
  (a suppressed address, a message its validation refuses) is retried
  eight times, a little over five days, then deleted unsent and reported
  once, with its ids and the sender's code (SA-L22, design 244). An
  operator's email is never closed.
  The first kind is `photo_delete` (Remove, Replace and Delete on a
  garment); `strava_revocations` predates it and keeps its own table. The
  second is `email` (task 126): anything a runner did not just ask for — an
  email-change notice, the run reminder, an invite, the digest — is owed in
  the same batch as its event, keyed by its writer, optionally held back
  (`notBefore`), and drained on the three hourly firings as well as the
  digest, so a held reminder goes within the half hour it falls due. The
  third is `product_link` (design 133, D-113 Q1): confirming an address
  owes the link of the runner's typed garments to the shared products,
  in the confirmation's batch. It has no fast path: the dispatch binds
  `closet`'s `productLinkHandler` to `linkTypedGarments` for the `:00`
  firing and the digest (`DailyUpkeep`), which drain it as a scheduled kind.
  **Each handler lives with what it touches** (design 256): the R2-only
  ones beside the outbox (`ops/outbox/storage-handlers.ts`), the email's in
  `ops/owed-email`, the product link in `closet` and a run's band in
  `weather`. `ops/outbox` imports none of them, so any module may owe and
  settle. A fast path passes a map of its own kinds' handlers to
  `settleOutbox`, and the dispatch assembles the full registry for the
  drains (`dispatch/outbox-handlers.ts`). Drawn as
  [`outboxStory`](https://ddteeter.github.io/dialed.run/#/view/outboxStory/)
  and [`outboxRecovery`](https://ddteeter.github.io/dialed.run/#/view/outboxRecovery/).
- **A copyright hold** (D-130, design 149) is **reconciliation**: the
  `copyright_holds` row is the marker. A takedown hides and writes it in
  one batch; the daily firing (the dispatch's `DailyUpkeep.sweepCopyrightHolds`, `feed`'s)
  restores on its day, or claims it `purging` and deletes it with the R2
  debt and `purged` in one batch — a claim whose batch failed is taken
  over by the next sweep. A court action holds it from both (D-146) until
  the Desk's "Case over: delete", which claims it `purging` the same way,
  or "Case over: restore". A removal request (design 136) holds its
  subject the same way until the Desk takes it down or declines it. Drawn as
  [`removalStory`](https://ddteeter.github.io/dialed.run/#/view/removalStory/),
  [`removalDecision`](https://ddteeter.github.io/dialed.run/#/view/removalDecision/),
  [`copyrightHoldStory`](https://ddteeter.github.io/dialed.run/#/view/copyrightHoldStory/)
  and [`removalRecovery`](https://ddteeter.github.io/dialed.run/#/view/removalRecovery/).
- **Account deletion** (task 126, ACC-9) is **reconciliation**, not an
  outbox: the claim row in `account_deletions` is the durable "not
  finished" marker. A request writes it with every session's deletion and
  the "delete scheduled" email in one batch; the runner's content is
  hidden through safety's one visibility rule while it exists. After seven
  days the daily firing claims due rows (lease an hour, three a firing) and
  purges step by step — `manual_conditions` in `DIALED_WEATHER` first,
  then Strava, feed's SAF-3 deletes (which owe the R2 prefixes), the
  closet and uploads (their R2 owed to the drain), and last, in one batch,
  every remaining row, Better Auth's, and the claim. Each step deletes what
  is left, so a purge that stops anywhere is finished by the next firing.
  The purge also lists and deletes the runner's export ZIPs. A closed
  account, which cannot sign in, reaches the same claim two ways (design
  289): through a single-use link the Desk emails to its own address
  (`email_verifications`, purpose `delete`, 7 days), whose page spends it
  with no session; or through an "Under 18" closure, which writes the
  claim in the ban's batch. `account_deletions.cause` says which: Reopen
  cancels an `under_18` claim, and a claim the runner chose (`asked`)
  holds the account closed. An "Under 18" closure also marks the claim
  (`closed_under_18_at`), a runner's own earlier one included, and an age
  closure's purge keeps no address fingerprints. Drawn as
  [`deletionStory`](https://ddteeter.github.io/dialed.run/#/view/deletionStory/),
  [`deletionLinkStory`](https://ddteeter.github.io/dialed.run/#/view/deletionLinkStory/),
  [`deletionForAge`](https://ddteeter.github.io/dialed.run/#/view/deletionForAge/),
  [`deletionPurge`](https://ddteeter.github.io/dialed.run/#/view/deletionPurge/)
  and [`deletionRecovery`](https://ddteeter.github.io/dialed.run/#/view/deletionRecovery/).
- **Data export** (task 126, ACC-10) is **reconciliation** too:
  `data_exports.status` is the marker. A request writes the `pending` row,
  then sends `account_export` on `dialed-exports` (its own queue and DLQ,
  decision D-86); a lost send is re-sent by the hourly sweep. The consumer
  claims (`building`, a fresh `claim_id`), streams the ZIP into `IMPORTS`
  under `exports/{userId}/{exportId}/{claimId}.zip` one file at a time,
  then — only if it still holds the claim — marks it `ready` and owes the
  `export_ready` email in one batch, the email as an `INSERT … SELECT` that
  owes nothing unless the export became ready under that claim. A build
  that lost its claim deletes its own ZIP. The DLQ marks it `failed`, which
  the Settings row shows. The sweep claims expired ZIPs (`expiring`),
  deletes each, then its row, and deletes a week-old failure's ZIP with
  its row; an R2 lifecycle rule on `exports/` (8 days, D-85) is the net
  behind it. Drawn as
  [`exportStory`](https://ddteeter.github.io/dialed.run/#/view/exportStory/)
  and [`exportRecovery`](https://ddteeter.github.io/dialed.run/#/view/exportRecovery/).
- **Email** (task 126, decision D-42): `modules/email` is the only sender
  and the only reader of the `send_email` binding `EMAIL`
  (`test/bindings-conformance.test.ts` pins both). What the runner just
  asked for — a confirm link, a reset link, an email change — is sent now,
  one attempt (law 3), and its page's Resend is the retry: those carry a
  live token, which an outbox row should not hold. Everything else rides
  the `email` outbox kind above. The one email a runner can switch off is
  the Strava run reminder (`notification_preferences`); it carries
  one-click `List-Unsubscribe` and a signed, never-expiring link.
- **Alerting is exception-based**: the daily digest raises Sentry events
  **only when** thresholds trip, one per anomaly kind, fingerprinted by kind
  and day and tagged `digest_kind`, so every day's anomalies are a new issue
  an alert rule can fire on (OPS-2; the rule itself is a deployment step).
  Every Sentry send is registered with `waitUntil`, so it outlives the
  invocation that made it — fetch, queue or cron (OPS-1). The digest also goes
  by email every day (Operator Screens D5, OPS-11), only to operators
  whose address is confirmed. A skipped operator is marked in
  `cron_checkpoints` (`digest-unconfirmed`) in the same batch, and Today
  says so that day. The Desk's Today (`/desk`) renders the same counts
  from the same query.
- **A cron that stops firing is noticed**: each of the four crons opens and
  closes a Sentry Crons check-in, and the monitor config rides on the
  opening one, so a monitor creates itself (OPS-3). The digest cannot be its
  own dead-man switch — a digest that never runs reports nothing.
- **Uptime**: free external ping (e.g. UptimeRobot) against `/api/health`,
  which answers 200 or 503 to anyone and says why only to an operator
  (design 237): each binding by name, the missing configuration, stopped
  crons and every deployment value as set or missing. Anyone also gets the
  Worker version that answered (`version`, from `CF_VERSION_METADATA`), which the deploy's
  smoke test checks (design 186).
- **Backups**: D1 Time Travel gives 30-day point-in-time restore with zero
  setup — the recovery story is "restore to timestamp", and the two
  databases restore independently; the steps are `docs/deployment.md` §9.
  R2 originals are the photo source of truth; derived sizes are
  regenerable. The daily digest copies garment and entry photos into
  `dialed-media-backup` (`ops/daily/media-backup.ts`, D-172, design 186), and a
  deleted photo's copy leaves 30 days later; `docs/deployment.md` §10.
- **Deploys**: on a push to `main` with `DEPLOY_ENABLED`, after the unit
  job and both e2e legs, the deploy job applies both databases' migrations
  and then deploys gradually, in the `production` environment that holds
  the Cloudflare secrets (design 186, `docs/ops/gradual-deploy.md`):
  upload, 0% plus a production smoke test through the version override on
  a runner without the token, then 100%. Both versions share D1 and the queues mid-shift. A rollback
  (`wrangler rollback`) rolls code back and never a migration or data, which is why
  migrations stay expand→contract and queue messages stay a wire format
  (laws 8 and 9); `docs/deployment.md` §9.
- **Abuse without moderators**, built and not:
  - **Built**: Turnstile's verification (`ops/edge/turnstile.ts`, fail closed) and
    widget (`ui/Turnstile.tsx`), which task 126 places on sign-up and request
    access; hard size and type caps on every upload.
  - **Built (OPS-4)**: Better Auth's own rate limiter, on for an https
    origin (`BETTER_AUTH_URL`) rather than by `NODE_ENV`, keyed on
    `cf-connecting-ip`, with its counters in D1 (`rate_limit`) so every
    isolate shares them; secure cookies on the same condition.
  - **Built (task 126)**: invite-only sign-up (decision D-39). Turnstile,
    then an open invite code, on both email and Google sign-up, and the
    code claimed as the account is created (`auth/access-hook.ts`);
    everyone else can request access, and codes and requests live on Desk
    D7.
  - **Not built, and not code**: WAF and rate-limiting rules at the zone,
    which need the custom domain (deployment plan). A Workers Rate Limiting
    binding would be a `wrangler.jsonc` change, which is the owner's.
- **Security headers** on every response the Worker generates, set in
  `server.ts` around the framework's fetch, and on the static assets through
  `public/_headers`, since the assets layer answers those without running
  the Worker (OPS-8). A request that throws gets the platform's error page
  without them. A report-only CSP reporting to Sentry (the static copy has
  no report-uri, which comes from a secret),
  `frame-ancestors 'none'`, HSTS, Referrer-Policy, Permissions-Policy and
  nosniff. Inline script runs on a per-request nonce (`lib/csp-nonce`:
  minted in `server.ts`, stamped on the framework's scripts through
  `router.tsx`'s `ssr.nonce`), never on `'unsafe-inline'`.
- **Caching the build**: `public/_headers` also gives `/assets/*`, the
  hashed build files, a year and `immutable` (#1250). Nothing else there is
  hashed, and documents are the Worker's, `private, no-store`.
- **A ceiling on every request body**, applied in `server.ts` before the
  framework reads it (`modules/ops/edge/body-cap.ts`, SA-L05): a multipart upload
  up to the largest file any upload takes plus a megabyte, anything else a
  megabyte. Over it, by `Content-Length` or by counting, the answer is 413.
- **A size budget on the client entry chunk**: `npm run check:bundle`,
  which `postbuild` runs, fails a build whose entry chunk is over
  **280,000 bytes** (measured at 269,735 raw, 85.5 kB gzipped, on
  2026-09-30). The number, and what raising it should come with, live in
  `scripts/check-bundle.ts`; the build prints the size every time.
- **The Desk** (`/desk`, decision D-35): the operator's surface, behind the
  admin gate as not-found for anyone else. Task 125 built the shell and
  Today; 126 adds Access (D7), 128 the ban panel and Runners.

## Launch gate vs post-MVP

**Launch gate** (must merge before public sign-ups): Task 106 trust & safety
floor — photo screening via OpenAI's `omni-moderation-latest`, report→hide→review, link hygiene,
ban mechanics — plus the dashboard-side CSAM scanning tool and a
published privacy policy (R-105). MVP lanes
101–105 + 107 can land and be dogfooded privately without it.

**Post-MVP** (see `docs/post-mvp.md` — documented so agents don't build
toward the wrong future): the call epic (recommendation engine, vision
capture, bulk import, kits, full confidence ladder), full E2 + discovery,
gear gaps, comments, offline/PWA, affiliate engine, Polar/Fitbit adapters
behind `RunSource`, iOS app. None of these justify speculative abstraction
now — `RunSource`, `WeatherProvider`, and the nullable recommender-ready
columns (`effort`, `thermal_level`, garment attributes, `est_temp_*`) are the
only seams built ahead of need, deliberately.

**Being built**: the personal read API (read-only tokens, `api.dialed.run/v1`)
for the owner's blog — `docs/designs/130-read-api.md`, built as the first
slice of the iOS API by `docs/designs/346-read-api-first-slice.md` (#438).
