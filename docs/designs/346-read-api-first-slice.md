# Design: 346 the read API's first slice (#438)

> Builds design 130 as the first slice of the iOS API (#765), in the order
> the owner set on #438 (2026-12-06). Design 130 stays the record of the
> API's shape; this doc says what is built now, what changed since 130 was
> written, and in which PRs. The build waits for the design security
> review's answers, and each PR is reviewed before it merges.

## Problem

The owner's blog wants a "Real-World Conditions" block on its apparel
reviews, read from dialed.run (design 130 §Problem). The app has no
credential but the session cookie, so a program cannot read a runner's
data. This lane adds `api.dialed.run`: a host that serves a versioned JSON
API, read-only personal tokens a runner mints in Settings, and design 130's
`GET /v1/...` reads. It is built as the first slice of the iOS API (the iOS
plan's decision S-06, work packages API-03 and API-05), so #765 extends
this router rather than replacing it.

**Out of scope, waiting for #765:** the OpenAPI pipeline, the parity gate,
bearer sessions (Better Auth's `bearer` plugin), the `X-D1-Bookmark`
header, `minimumAppVersion`, the anonymous limiter and anything iOS-only.
**Settled elsewhere:** the shoe review's history is the blog's to solve;
`drn_` is not registered for secret scanning in v1.

## Approach

### Decisions this builds on (owner, #438, 2026-12-06)

- **Design 130 is amended three ways** (iOS plan S-06): error codes are
  upper case; the bearer plugin, when #765 turns it on, is accepted on the
  API host only; "read-only is structural" applies to `drn_` tokens only.
- **Expiry:** an optional expiry date at minting, empty by default. The
  gate refuses a token past it, as it refuses a revoked one. Settings' list
  and the export show it.
- **`since`** means started-since. No `updated_at`; `ETag` carries
  unchanged re-fetches.
- **Moderation:** hidden and removed entries read as `private`.
- **`redirect` stays** the log-in return parameter; Round 30's `next` is
  the board's name for it (a design delta).
- **Copy the boards don't give goes to Design** (Design 411, #1655). The
  lane builds on marked placeholders.
- **Migrations:** core `0013_add_api_tokens` and
  `0014_add_entry_items_item_index`, renumbered at build if wave 28 leaves
  0011 or 0012 unused (law 11).
- **The `api.dialed.run` route** goes in `wrangler.jsonc` under the
  `owner-approved` label; the custom domain is a deploy step.
- **Already decided and written:** D-103 (tokens read while behind on the
  terms; revoke stays allowed; create waits on Accept) and D-104 (the
  "new API token" security email). No new rows are needed for those.

### Shape

```mermaid
sequenceDiagram
  participant C as Caller (blog build)
  participant S as server.ts
  participant A as modules/api
  participant G as auth/api-tokens (the apiToken gate)
  participant L as READ_API_LIMITER
  C->>S: GET https://api.dialed.run/v1/pieces/{pieceId}/runs<br/>Authorization: Bearer drn_…
  S->>A: isApiRequest(url) → serveApi(request, deps)
  A->>A: GET only; match the operation table; Cookie never read
  A->>G: tokenHolder(headers)
  G->>G: zod parse, SHA-256, one primary read (token, deletion claim, ban)
  G-->>A: { userId, tokenId, includesPrivate, lastUsedAt } or a refusal
  A->>L: limit({ key: tokenId })
  A->>A: core batch, then weather reads, joined in code
  A-->>C: 200 JSON + ETag, 304, or application/problem+json
```

### Host and dispatch (API-05)

- **One host registry:** `src/lib/api-origin.ts` exports `API_ORIGIN`
  (`https://api.dialed.run`), beside `lib/public-origin.ts`'s
  `PUBLIC_ORIGIN`, because `server.ts`, `modules/api` and
  `test/bindings-conformance.test.ts` all read it. The conformance test
  asserts `wrangler.jsonc`'s `routes` are exactly the app's and the API's
  custom domains (law 10).
- **`server.ts` gains one branch,** before `isServerFnWithoutId` and
  `boundedRequest`: a request for which `isApiRequest(url)` holds goes to
  `serveApi`, timed by `timeRequest` and leaving through `secureResponse`
  like every Worker response. Everything else goes to TanStack Start as
  today. That branch is the only unmutated new line.
- **The API host serves only `/v1/*`, and only `GET`.** Any other method
  is 405 with `Allow: GET`, answered before anything reads a body. No
  `Access-Control-*` header is ever sent. Every response carries
  `Cache-Control: private, no-store`, so Workers Caching never stores one.
- **The app host never serves `/v1/*`,** except through the local path
  mount (iOS plan R-1): when the app origin is plain `http` to `localhost`
  or `127.0.0.1`, `/v1/*` on it is served as the API host, so local dev and
  e2e reach the API without a second host. No `https` origin has the
  mount. The local-host list moves from `auth/create-auth.ts`'s
  `LOCAL_HOSTS` to `lib/`, so auth's origin check and the mount read one
  list.
- **Credentials are kept to their host.** The app's session cookies are
  `__Host-better-auth…` (host-only by their prefix), and the API handler
  never reads a `Cookie` header. On the app host, `server.ts` drops any
  `Authorization` header before TanStack Start sees it, so a `drn_` token
  is read on the API host alone, by its `GET` operations alone. That is
  "read-only is structural" for `drn_` tokens.
- **Its own D1 scope.** `serveApi` runs in `runInD1Scope` with no device
  bookmark (reads may come from a replica; the gate reads the primary) and
  never sets the `d1b` cookie. `respondInD1Scope` is unchanged.
- **The operation table** (`modules/api/operations.ts`) is the iOS plan's
  row cut to what this slice uses: `id`, `path` (`URLPattern`, `{camelCase}`
  parameters), `scheme` (`none` or `apiToken`), `query` (a zod schema;
  unknown parameters are refused) and `run`. #765 adds the other fields.
  A test holds every row's scheme: only `meta` is `none`.
- **`GET /v1/meta`** answers `{ "apiVersion": 1 }`, with no token.
- **Errors are RFC 9457 problems,** `application/problem+json`:
  `{ type, title, status, detail?, code, issues? }`. `code` is the stable
  member callers switch on; `type` is
  `https://api.dialed.run/problems/<code in kebab case>`; `title` is fixed
  per code; `detail` never echoes input; `issues` (zod paths) only on 400.
  The code table lives in `lib/contracts/api-v1/problems.ts`. An
  unexpected throw is 500 `INTERNAL`, reported to Sentry with the route,
  user id and token id, never the request or its headers.

| status | code                   | when                                                               |
| ------ | ---------------------- | ------------------------------------------------------------------ |
| 304    | —                      | `If-None-Match` matches the `ETag`                                 |
| 400    | `INVALID_REQUEST`      | a parameter fails its schema, or is unknown                        |
| 401    | `INVALID_TOKEN`        | missing, malformed or unknown; `WWW-Authenticate: Bearer …`        |
| 401    | `TOKEN_REVOKED`        | the token was revoked (130's decision 4)                           |
| 401    | `TOKEN_EXPIRED`        | the token is past its expiry date                                  |
| 403    | `ACCOUNT_LEAVING`      | the account is set to be deleted (Keep restores the token)         |
| 403    | `ACCOUNT_CLOSED`       | the account is closed (lifting the closure restores the token)     |
| 404    | `NOT_FOUND`            | no such path, or a piece that is absent or another runner's        |
| 405    | `METHOD_NOT_ALLOWED`   | anything but `GET`                                                 |
| 429    | `RATE_LIMITED`         | the limiter said no; `Retry-After: 60`                             |
| 500    | `INTERNAL`             | an unexpected throw, reported                                      |
| 503    | `UPSTREAM_UNAVAILABLE` | a weather read failed (130 §Errors: no silent degrade for callers) |

### Header-taking gates (API-03)

`src/modules/auth/request-gates.ts` exports `gatesFor(headers)`, which
returns each session gate (`requireUserId`, `verifiedUserId`,
`optionalVerifiedUserId`, `requireUserIdBeforeTerms`,
`requireUserIdWhileLeaving`, `optionalUserId`, `currentSessionId`,
`requireSignedInSince`, and the password check and change) over
`requestSession(headers)` and the decisions already in `terms-gate.ts`,
`leaving-gate.ts` and `session-user.ts`. `require-user.ts` becomes one line
per gate over `getRequestHeaders()`. No behaviour changes; the gates
become reachable from a `Headers` value and mutation-tested. Nothing in
this slice calls them from the API (no operation takes a session); #765's
session rows will. `gatesFor` is not added to auth's `index.ts`, whose
parent door is pinned at 14.

### The apiToken gate

`tokenHolder(db, headers, now)` in the new sub-module
`src/modules/auth/api-tokens/`, reached through its own `index.ts` (auth's
barrel reaches TanStack Start through `require-user.ts`, so `modules/api`
could not be tested through it, and its door is pinned). It is the one
gate for the `apiToken` scheme, and `modules/api` is its one caller.

1. **Parse.** The header goes through a zod schema:
   `Bearer drn_` and 43 base64url characters. Anything else is
   `INVALID_TOKEN`, with no database read.
2. **Read.** SHA-256 of the whole token, lowercase hex (the hash
   `lib/confirm-token.ts` already computes, shared, not restated), then one
   statement on the primary: the `api_tokens` row by its unique hash, with
   the owner's `account_deletions` claim and `user_profiles.banned_at`
   joined on `user_id`. One round trip; revocation and expiry take effect
   on the next request.
3. **Decide,** in a pure function over that row and `now`, in this order:
   no row → `INVALID_TOKEN`; revoked → `TOKEN_REVOKED`, reported to Sentry
   with the token id and user id (a revoked token still in use is
   something the owner should see); `expires_at <= now` →
   `TOKEN_EXPIRED`; banned → `ACCOUNT_CLOSED`; any deletion claim →
   `ACCOUNT_LEAVING` (`standingFrom`, the leaving gate's own reading). The
   terms are not asked (D-103). Otherwise the holder:
   `{ userId, tokenId, includesPrivate, lastUsedAt }`.
4. **After the gate:** `READ_API_LIMITER.limit({ key: tokenId })` (60 a
   minute, per token, never per address), then the operation, then
   `last_used_at` through `waitUntil`, written only when null or more than
   an hour old (130 §`last_used_at`), a failure caught and reported (law 5).

**Ban and leaving are read at the gate, not written into the tokens.**
Design 130 revoked tokens in `banUser`'s batch. Reading the ban here keeps
`safety` out of auth's table, and makes a lifted closure restore the
tokens as Keep restores them after a deletion is cancelled.

### Tokens

- **Value:** `drn_` + base64url of 32 bytes from `crypto.getRandomValues`.
  Shown once, in the create response; only its hash is stored. Never
  logged, emailed or reported.
- **`api_tokens`** (core, `0013_add_api_tokens`): `id` (ULID; the limiter
  key and what logs name), `user_id`, `name` (1–40, schema in
  `lib/contracts/api-tokens.ts` so the form reads it too), `token_hash`,
  `includes_private` (fixed at creation), `created_at`, `last_used_at`,
  `expires_at` (nullable), `revoked_at` (nullable). Indexes:
  `UNIQUE api_tokens_hash (token_hash)`,
  `api_tokens_user_created (user_id, created_at)`. The row outlives a
  revoke, which is what makes `TOKEN_REVOKED`; the purge removes it.
- **Create** (`createApiTokenFn`; input: `name`, `includesPrivate`,
  `expiresOn` (optional) and `idempotencyKey`): law 8b's key goes in
  `idempotency_keys` under a new kind, `api_token`, as design 321's keys
  do (a TS enum value, no migration). One guarded batch claims the key,
  inserts the token only while the runner has fewer than 10 unrevoked tokens
  (the condition in the insert's SQL, `guarded()`), and owes the
  `api_token_created` email in the outbox (D-104, law 8c). A replay answers
  the first call's row without the value and says so. `expiresOn` is a date
  after today in the runner's zone; the token works through that day.
- **List** (`apiTokensQuery`) and **Revoke** (`revokeApiTokenFn`) use
  `requireUserIdBeforeTerms` (D-103). Revoke is
  `UPDATE … SET revoked_at WHERE id AND user_id AND revoked_at IS NULL`; a
  token already revoked answers as revoked, another runner's as not found.
  The list is the unrevoked tokens, newest first, so it holds at most 10;
  an expired one stays, marked, until it is revoked.
- **The email** (`api_token_created`): name, scope, created time, expiry
  if set, and the token id for "This wasn't me", which opens
  `/account/tokens?revoke=<tokenId>`: signed in, Round 30's 6e confirm
  sheet; signed out, log-in with `redirect` back. Opening it changes
  nothing; only the sheet's Revoke does. `ops/owed-email/still-true.ts`
  marks the kind `"always"`.
- **Settings › Account › API tokens:** a new account section, `tokens`,
  reached from a row on Account. `ApiTokens.tsx` draws Round 30's 6a–6e
  plus the expiry field, on marked placeholders where the boards give no
  words. Behind on the terms the list shows, Revoke works, and Create
  shows round 30 #4a's hint.
- **Account purge:** `apiTokens` joins `byUserId` in
  `account/purge/purge.ts` and `test/account/purge.test.ts`'s footprint;
  that delete is the table's way out (`tables-leave`).
- **Export:** `tokens.csv` (name, scope, created_at, last_used_at,
  expires_at, revoked_at), every row the account holds, never the hash.

### Endpoints (`https://api.dialed.run/v1/…`, `GET`, `apiToken`)

Design 130 §Endpoints holds: camelCase; `{ data, next, includesPrivate }`
for lists and `{ data, includesPrivate }` for one object; both units for
every measure; ISO 8601 instants with the run's offset; `limit` defaults
to and caps at 200; `cursor` is opaque base64url of the sort key, parsed by
zod; visibility and paging are SQL, never a filter after `LIMIT`.

| endpoint                                                | PR  |
| ------------------------------------------------------- | --- |
| `/v1/pieces` and `/v1/pieces/{pieceId}`                 | 4   |
| `/v1/pieces/{pieceId}/runs?asOf=&since=&cursor=&limit=` | 5   |
| `/v1/runs?from=&to=&since=&cursor=&limit=`              | 5   |
| `/v1/bands`                                             | 5   |

What is true now that 130 predates:

- **Visibility is the audience** (D-109, D-151), read through `safety`'s
  `publiclyVisibleEntry()`, the anonymous form of the one visibility rule,
  so a shared-only token sees exactly the runs that rule shows strangers.
  A run's `visibility` is `audienceWord` of its entry's audience when the
  rule passes, else `private`: `shared`, `public` or `private`. Hidden and
  removed entries read as `private`.
- **`entryUrl`:** a `public` run's is `/kit/{entryId}` (the open web, which
  a signed-out reader can open); a `shared` run's is
  `/feed/entry/{entryId}`; on `PUBLIC_ORIGIN`. A private run has none.
- **`kit[]`** is `id`, `name`, `flag`. The per-item note was cut (D-160).
- **`sky`:** an observed run's is `PRECIP_WORD` of its precipitation class
  (`dry`, `damp`, `rain`); a manual band's is the runner's pick, from
  `manualSkies`, which adds `snow`.
- **`timeZone`:** runs hold no zone; it is `runZoneOf(observed, runner's)`,
  the rule the run screens use, or `null`, in which case `startedAt` is UTC.
- **`/v1/bands`** derives from `bandFloorC` and `bandLabel`, now in
  `lib/contracts/temperature.ts`. With no guide artifact yet, every band is
  `guidePublished: false`; the answer is computed and carries an `ETag`,
  with no Cache API entry until there is an artifact to cache.
- **Weather** comes through the weather barrel (`conditionsForRuns`) and is
  joined to the page in code: `DIALED_WEATHER` is a separate database (the
  exception `.claude/rules/server.md` names, said in a comment).
- **`ETag`** is a SHA-256 of the body; a match is 304 with no body. It
  saves transfer, not D1 reads (130 §Cost controls).

### The PRs, in order

Each PR passes the commit and push gates, gets
`npm run review:codex -- --astra`, and is reviewed before merge. Labels:
every PR touching a protected path (`wrangler.jsonc`,
`stryker.conf.json`, `test/architecture/**`) needs `owner-approved`.

1. **Header-taking gates (API-03).** _Builds_ `auth/request-gates.ts`;
   `require-user.ts` becomes one line per gate. _Tested by_
   `test/auth/request-gates.test.ts`: each gate against no session, an
   unknown one, unconfirmed, confirmed, behind on the terms and leaving.
   _Done when_ every gate is reachable from `Headers`, no existing
   assertion changed, and Stryker is at 100%.
2. **Skeleton and host (API-05).** _Builds_ `lib/api-origin.ts`; the
   local-host list in `lib/`; `modules/api` (`serve.ts`, `operations.ts`,
   `match.ts`, `problems.ts`, `meta.ts`, `index.ts`);
   `lib/contracts/api-v1/{problems,meta}.ts`; `server.ts`'s branch and the
   app host's `Authorization` drop; the route in `wrangler.jsonc`; design
   130's amendments; a D-row for #438's answers; the API entry in
   `docs/diagrams/`; the deploy-steps file. _Tested by_
   `test/api/{serve,host-separation,operations,problems}.test.ts`,
   `test/bindings-conformance.test.ts`, and a `/v1/meta` step in the
   production smoke (`e2e/smoke/production.smoke.ts`), which is what
   proves the route and `server.ts`'s branch on a deploy. _Done when_
   `/v1/meta` serves on the local mount, host separation is green, and
   both new globs are in `stryker.conf.json`'s array at 100%.
3. **Tokens in Settings.** _Builds_ migration 0013 and `apiTokens`;
   `auth/api-tokens/` (format, hash, create, list, revoke); the three
   server functions; `ApiTokens.tsx` and the `tokens` section with
   `?revoke=`; the email kind; `tokens.csv`; the purge line; the
   table-owners line. _Tested by_ `test/auth/api-tokens.test.ts`,
   `ApiTokens.dom.test.tsx`, the purge, export and email tests, the
   `verification-class` and `terms-exempt` rows, and a mint-and-revoke step
   in `e2e/account/account.journey.spec.ts`. _Done when_ a runner mints,
   copies once, lists and revokes, and the email is owed in the mint's
   batch; demo video attached.
4. **The gate and the closet.** _Builds_ `tokenHolder`; `READ_API_LIMITER`
   in both wrangler configs and `api/rate-limit.ts`, its one reader;
   `/v1/pieces` and `/v1/pieces/{pieceId}`; `last_used_at`;
   `lib/contracts/api-v1/reads.ts`. _Tested by_
   `test/auth/token-holder.test.ts`,
   `test/api/{pieces,rate-limit,last-used}.test.ts`, bindings-conformance,
   and the journey's step reading `/v1/pieces` with the minted token
   through the local mount, then again after Revoke. _Done when_ a token
   reads its closet, and revoked, expired, leaving and closed each refuse
   with their code.
5. **The runs.** _Builds_ migration 0014; `/v1/pieces/{pieceId}/runs`,
   `/v1/runs`, `/v1/bands`; run shaping, cursors, `ETag`; the read flow's
   story in `docs/diagrams/`. _Tested by_
   `test/api/{piece-runs,runs,bands,etag,query-plans}.test.ts` and
   `test/lib/api-v1.test.ts`. _Done when_ 130 §Test plan's cases for these
   endpoints pass and every statement plans as an index `SEARCH`.
6. **The signed-out entry landing** (Round 30 #5), if it stays here (Open
   3). _Tested by_ `feed`'s decision tests, dom tests and the feed
   journey's signed-out step. _Done when_ any id, real or made up, renders
   the same landing, and Log in returns to the entry.

## Contract touches

- **Schema (additive, proceed):** `0013_add_api_tokens`,
  `0014_add_entry_items_item_index` (an index on `outfit_entry_items`,
  `item_id` then `entry_id`); `idempotency_keys.kind` gains `api_token`
  (TS only).
- **Bindings (owner-approved label):** the `api.dialed.run` custom-domain
  route (PR 2); `READ_API_LIMITER` in `wrangler.jsonc` and
  `test/wrangler.test.jsonc` (PR 4, see Open). No new secret.
- **New module:** `src/modules/api` (named by the owner on #438). It
  imports `auth/api-tokens`, `safety/rules`, `weather` and `ops/sentry`;
  nothing imports it but `server.ts`.
- **New sub-module:** `src/modules/auth/api-tokens/` (own door; auth's
  parent door stays at its pin).
- **Contracts:** `lib/contracts/api-v1/` (problems, meta, reads; v1's field
  set pinned with `z.toJSONSchema`), `lib/contracts/api-tokens.ts`, the
  `api_token_created` email kind (law 9). Within v1, only new optional
  fields; anything else is `/v2/`.
- **Routes:** no new route file. `routes/account/$section.tsx` wires the
  `tokens` section (and `?revoke=`).
- **Screens:** Settings › Account › API tokens (Round 30 #6, plus expiry).
- **Docs:** `docs/architecture.md` §Authentication (no longer "no bearer
  path") and the request flow; `docs/contracts.md` (the v1 contract);
  `docs/designs/130-read-api.md` (amended, pointing here);
  `docs/decisions.md` (a row for #438's answers, numbered at build);
  `docs/design-deltas/346-read-api.md`;
  `docs/launch/deployment-plan/346-read-api.md` (§1: the `api.dialed.run`
  custom domain and its certificate; §6: the limiter's billing check;
  Stage 0: the blog's token is minted only after the post-deploy review).
- **Files other work may also touch:** `src/server.ts`, `wrangler.jsonc`,
  `test/bindings-conformance.test.ts`, `test/wrangler.test.jsonc`,
  `src/db/schema-core.ts` and core migrations, `eslint/table-owners.ts`,
  `account/purge/purge.ts`, `account/export-build/export-sheets.ts` and the
  export README, `account/route-decisions.ts` (sections),
  `onboarding/components/Settings.tsx` (Account's rows),
  `routes/account/$section.tsx`, `lib/contracts/email{,-kinds}.ts`,
  `email/content.ts`, `ops/owed-email/still-true.ts`,
  `auth/create-auth.ts`, `stryker.conf.json`,
  `test/architecture/{verification-class,terms-exempt}.test.ts`,
  `docs/diagrams/`.

## Test plan

Worker project unless marked; design 130 §Test plan's cases carry over,
moved to `test/api/` and changed as above. Beyond them:

- **Host separation:** the app host drops `Authorization`, so a `drn_`
  bearer reaches no server function; the API host never reads `Cookie` and
  never sets one; no `https` origin has the path mount; non-`GET` is 405
  before a body is read; every response is `private, no-store`.
- **Gate:** each refusal in its order, with no read for a malformed
  header; expiry at the boundary second; a closed then reopened account,
  and a leaving then kept one, read again; behind on the terms still reads.
- **Tokens:** the cap holds under two concurrent creates (the guard); a
  replay returns the row without the value; the email row is in the mint's
  batch and never holds the value; `?revoke=` changes nothing until the
  sheet's Revoke.
- **Problems:** every code has a status, title and `type`; `detail` never
  echoes input.
- **Architecture rows:** `verification-class` (`apiTokensQuery`,
  `revokeApiTokenFn`, `createApiTokenFn`); `terms-exempt`
  (`requireUserIdBeforeTerms` gains the first two). The token gate is not a
  server function, so `terms-exempt` cannot name it; its worker test pins
  that it never asks the terms.
- **ui:** `ApiTokens.dom.test.tsx` (6a–6e, the cap, expiry, behind on the
  terms, the failure band).
- **e2e (journey):** `e2e/account/account.journey.spec.ts` gains a step:
  mint (PR 3), read `/v1/pieces` through the local mount with Playwright's
  `request` (PR 4), revoke, read again for `TOKEN_REVOKED`. It is a
  journey because it crosses a new gate and `server.ts`'s unmutated
  branch, which no vitest test reaches. The production smoke's `/v1/meta`
  step (PR 2) checks the route on each deploy, read-only as that spec
  must be.
- **Mutation:** `src/modules/api/**/*.ts` and
  `src/lib/contracts/api-v1/**/*.ts` join `stryker.conf.json`'s array in
  PR 2; `auth/**` already covers the sub-module and `request-gates.ts`.

## Issues

- **Closes:** #438 (in PR 5, or PR 6 if the landing stays in this lane).
- **Relates:** #765 (this is its first slice), #1655 (the missing copy).
- **To open, by the coordinator:** timing names for API requests in the
  speed rollup; the anonymous limiter with #765.

## Open for the coordinator

1. **The limiter binding's label.** The grant on #438 names the route.
   Design 130 recorded `READ_API_LIMITER` as pre-approved (owner,
   2026-10-03). _Recommend:_ confirm with the owner that PR 4's
   `ratelimits` entry (both configs) rides the same label, under 130's name.
2. **The create function's class.** 130 used `requireUserId`; the email
   goes to the account's address and the token reads private runs.
   _Recommend:_ `verified` (`verifiedUserId`, D-113's "trusts the
   address"). It is a product call, so it needs the owner's yes.
3. **The signed-out landing (Round 30 #5).** 130 includes it; #438's scope
   names tokens and endpoints; Round 30 assigns it to 129 and 126.
   `requireSignedIn` already carries `redirect`, and a `public` run's link
   opens signed out. _Recommend:_ keep it as PR 6 here, separable, after
   the blog's reads ship.
4. **Ban at the gate, not in `banUser`'s batch** (above). _Recommend:_ the
   gate, so `safety` writes nothing of auth's and a lifted closure
   restores tokens; 403 `ACCOUNT_CLOSED`.
5. **`TOKEN_EXPIRED` as its own code.** The owner said "refuses it as it
   refuses a revoked one". _Recommend:_ its own 401 code, so a build can
   say "expired" rather than "revoked", with no Sentry report.
6. **Where the Account row sits.** Round 30 put tokens "below Strava";
   Strava has since moved to Settings' Connections row. _Recommend:_ a
   row on Account opening the `tokens` section, asked in the #1655
   comment.
7. **Labels per PR.** PRs 2, 3 and 4 touch protected paths
   (`wrangler.jsonc` in 2 and 4; `stryker.conf.json` in 2;
   `test/architecture/` in 3). _Recommend:_ ask the owner for the three
   labels at dispatch, reading the list off each diff before it ships.
8. **Overlap.** PR 3 touches `account`, `onboarding`, `email` and
   `ops/owed-email`; PR 2 touches `server.ts` and `auth/create-auth.ts`.
   _Recommend:_ clear these against wave 29's other lanes at dispatch.

## Where design 130 and the iOS plan differ from main

- **130:** the module is `modules/api`, not `modules/read-api`; tokens are
  a sub-module (`auth/api-tokens/`), not `auth/api-tokens.ts`, because
  auth's door is pinned and its barrel reaches TanStack Start.
- **130:** visibility is the audience through `publiclyVisibleEntry()`,
  not `is_public`; `public` joins `shared` and `private`; a public run
  links to `/kit/{entryId}`.
- **130:** `kit[]` has no `note` (D-160); `sky` follows `PRECIP_WORD` and
  `manualSkies`; `timeZone` is `runZoneOf`'s.
- **130:** `bandFloorC` and `bandLabel` already live in
  `lib/contracts/temperature.ts`; `requireSignedIn` already carries
  `redirect`; D-103 and D-104 are already written.
- **130:** idempotency uses `idempotency_keys` (design 321), not a column;
  `token_prefix` is dropped (Round 30's rows do not show it); ban is read
  at the gate; `tokens.csv` has six columns, with expiry and revocation.
- **130:** errors are RFC 9457 problems with upper-case codes; tokens can
  expire; `/v1/bands` is not cached until a guide artifact exists;
  migrations are 0013 and 0014, not "past 0043".
- **130 and the iOS plan:** the host registry is `lib/api-origin.ts`, not
  "beside `ops/crons.ts`" (now `ops/desk/crons.ts`) or `ops/hosts.ts`.
- **iOS plan:** `require-user.ts` already reads `requestSession(headers)`
  (read once per request, #565), so `gatesFor` builds on that, not on
  `auth.api.getSession` directly.
- **iOS plan:** the API host needs no `X-D1-Bookmark` here (its one write
  is `last_used_at`); it runs a D1 scope of its own and sets no cookie.
- **iOS plan:** `apiPathMount` is not added to `deploymentPosture`; the
  local-host list moves to `lib/` and the mount reads it.
- **iOS plan:** the route is the lane's under `owner-approved`, not an
  owner step; `/v1/meta` has no `minimumAppVersion` yet; the operation row
  carries only the fields this slice reads.
