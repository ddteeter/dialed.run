# Design: 346 the read API's first slice (#438)

> Builds design 130 as the first slice of the iOS API (#765), in the order
> the owner set on #438 (2026-12-06). Design 130 stays the record of the
> API's shape; this doc says what is built now, what changed since 130 was
> written, and in which PRs. The first of #438's three security rounds, a
> review of this design, has run, and this revision builds in the owner's
> decisions that followed it. Each PR is reviewed before it merges.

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
This slice bounds an unauthenticated request without that limiter
(§Cost of a refused request).
**Settled elsewhere:** the shoe review's history is the blog's to solve;
`drn_` is not registered for secret scanning in v1; Round 30's signed-out
entry landing is not built, because the API links only public runs
(owner, 2026-12-06).

## Approach

### Decisions this builds on (owner, #438, 2026-12-06)

- **Design 130 is amended three ways** (iOS plan S-06): error codes are
  upper case; the bearer plugin, when #765 turns it on, is accepted on the
  API host only (§Host and dispatch says on what conditions); "read-only
  is structural" applies to `drn_` tokens only.
- **Expiry:** an optional expiry date at minting, empty by default. The
  gate refuses a token past it with its own code. Settings' list and the
  export show it.
- **`since`** means started-since. No `updated_at`; `ETag` carries
  unchanged re-fetches.
- **Moderation:** hidden and removed entries read as `private`.
- **`redirect` stays** the log-in return parameter; Round 30's `next` is
  the board's name for it (a design delta).
- **Copy the boards don't give goes to Design** (Design 411, #1655). The
  lane builds on marked placeholders.
- **Migrations:** core `0011_add_api_tokens`, a number wave 28 left
  unused (law 11; coordinator, 2026-12-07), and
  `0013_add_entry_items_item_index`, past wave 30's `0012` (coordinator,
  2026-12-11).
- **The `api.dialed.run` route** goes in `wrangler.jsonc` under the
  `owner-approved` label. The deploy pipeline attaches the custom domain
  (§Deploy steps).
- **Labels:** `owner-approved` is granted for PR 2 (the route and the
  `stryker.conf.json` entry), PR 3 (its new `test/architecture/` rows) and
  PR 4 (`READ_API_LIMITER` in both wrangler configs, 130's name). The
  coordinator asks for the label as each PR opens and after any re-push.
- **Already decided and written:** D-103 (tokens read while behind on the
  terms; revoke stays allowed; create waits on Accept) and D-104 (the
  "new API token" security email).

After the design review, the owner decided (these revise design 130 where
they differ):

- **What a token reads, and the caller decides.** Every response carries
  visibility indicators: each run's `visibility` (`private`, `shared` or
  `public`), and for each piece whether it is on a shared or a public run
  and whether the runner's closet is public. Minting defaults to
  **Everything**, with an opt-in cap, **Shared and public only**, for a
  token kept somewhere less trusted: a capped token sees only shared and
  public runs, only the pieces on them, and no run titles (D-197: "Only
  you see the title"). This replaces 130's "Shared entries only" /
  "Include my private entries" choice, and `includes_private` becomes
  `scope`.
- **Run links:** `entryUrl` only for public runs (`/kit/{entryId}`). No
  signed-out entry landing, so #438 closes with PR 5.
- **Weather:** the API returns no provider readings. A run carries its
  band and its verdict.
- **Run source:** every run carries its `source` and device. Garmin-
  imported runs are included for the owner's own account, with Garmin
  credited on each run (D-149). Wider Garmin availability is gated
  separately and is not part of this lane.
- **Creating a token** needs a confirmed address (`verified`) and a
  proof: an account with a password gives that password; an account that
  signs in only with Google gives a one-use link emailed to its address,
  which works within the hour (owner, 2026-12-13). The password change, reset and
  sign-out-everywhere screens list the runner's live tokens with a revoke
  link; they don't revoke them.
- **Token format:** tokens are signed with a new Worker secret, so a
  malformed or forged token is refused before any database read. The
  secret goes in the deploy checklist. A Cloudflare rate-limiting rule on
  `/v1/` is an owner deploy step.
- **Account standing:** a banned or leaving account's token gets one
  code, `ACCOUNT_UNAVAILABLE` (403). The gate reads the ban, so lifting a
  ban restores the tokens. `TOKEN_EXPIRED` is its own 401, with no Sentry
  report.

### Shape

```mermaid
sequenceDiagram
  participant C as Caller (blog build)
  participant S as server.ts
  participant A as modules/api
  participant G as auth/api-tokens (the apiToken gate)
  participant L as READ_API_LIMITER
  C->>S: GET https://api.dialed.run/v1/pieces/{pieceId}/runs<br/>Authorization: Bearer drn_…
  S->>A: dispatchOf(url, origin) → api: serveApi(request without Cookie, deps)
  A->>A: GET only; match the operation table
  A->>G: tokenHolder(headers)
  G->>G: zod parse, HMAC check (no read), one primary read (token, deletion claim, ban)
  G-->>A: { userId, tokenId, scope, lastUsedAt } or a refusal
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
- **Dispatch is one pure function.** `dispatchOf(url, configuredOrigin)`
  in `modules/api/dispatch.ts` answers `api`, `app` or `refuse`, with the
  request that side may see:
  - `api` when the URL's hostname is `API_ORIGIN`'s, whatever the port
    (Cloudflare proxies HTTPS on several ports, and the URL's origin then
    carries one). The request goes on without its `Cookie` header.
  - `app` when the hostname is the configured origin's
    (`BETTER_AUTH_URL`). The request goes on without its `Authorization`
    header.
  - `refuse` for any other host: a 421 with no body, never the app.
  - **The local path mount** (iOS plan R-1): when the **configured** origin
    is plain `http` to a host in the local-host list, `/v1/*` on it is
    `api`, so local dev and e2e reach the API without a second host. The
    mount reads the configured origin, never the request URL, so no
    `https` deployment has it. The local-host list moves from
    `auth/create-auth.ts`'s `LOCAL_HOSTS` to `lib/`, so auth's origin
    check and the mount read one list.

  `server.ts` gains one branch, before `isServerFnWithoutId` and
  `boundedRequest`, that switches on `dispatchOf`'s answer: `api` goes to
  `serveApi`, timed by `timeRequest` and leaving through `secureResponse`
  like every Worker response; `app` goes to TanStack Start as today. That
  switch is the only unmutated new line; the hosts and both header strips
  are in `dispatch.ts`, which the mutation ratchet covers, and its test
  asserts the headers each side receives.

- **The API host serves only `/v1/*`, and only `GET`.** Any other method
  is 405 with `Allow: GET`, answered before anything reads a body. No
  `Access-Control-*` header is ever sent. Every response `serveApi` makes
  (200, 304, every problem, 405) carries `Cache-Control: private,
no-store`; a test holds that for each.
- **What answers before the Worker.** Workers Static Assets serves
  `public/` and the built client files, and Workers Caching serves a
  cached public page, on every host the Worker has and before it runs; the
  cache key holds the path, not the host. So on the API host it is the
  Worker that answers only `/v1/*`: `robots.txt`, `/assets/*` or a cached
  `/kit/{id}` page can be served there as on the app host. Nothing
  token-scoped is ever stored, because every API response is `private,
no-store` and a request carrying `Authorization` bypasses the cache. A
  guard test keeps `public/` free of documents: no `.html`, `.htm` or
  `.xml`, and no `.svg` holding `<script`, an `on…=` attribute or
  `javascript:`. When `/v1/bands` is cached later, it uses the Cache API
  inside the Worker, keyed by the full URL, never a public
  `Cache-Control`.
- **Credentials are kept to their host.** The app's session cookies are
  `__Host-better-auth…` (host-only by their prefix), the API side never
  receives a `Cookie` header (which also covers the local mount, where the
  app and the API share an origin), and the app side never receives an
  `Authorization` header. So a `drn_` token is read on the API host alone,
  by its `GET` operations alone. That is "read-only is structural" for
  `drn_` tokens.
- **The bearer plugin's conditions (130's amendment, written in PR 2).**
  #765 turns `bearer()` on only with all three of the iOS plan's S-03
  strips: `Authorization` from app-host requests and `Cookie` from
  API-host requests (both built here), and `set-auth-token` from app-host
  responses (#765's, since no response carries it until the plugin is on);
  and with a journey step proving that a session bearer sent to an
  app-host server function is refused as signed out. Until then the
  `Authorization` strip is evidenced by `dispatch.ts`'s test alone, since
  nothing on the app host reads the header today.
- **Its own D1 scope.** `serveApi` runs in `runInD1Scope` with no device
  bookmark and never sets the `d1b` cookie. The gate's read on the primary
  runs before any `coreDb()` read, so the request's core session starts
  from the primary's bookmark (`constraintOf`,
  `lib/sql/d1-session.ts`), and a runner's own last write is never read
  older (D-123). A worker test pins that order. `respondInD1Scope` is
  unchanged, and nothing stores a bookmark for the API's one write
  (`last_used_at`).
- **Plain `http`.** The zone's Always Use HTTPS answers `http://` with a
  redirect at the edge, before the Worker, on every host in the zone; the
  deploy steps check it on `api.dialed.run`.
- **The operation table** (`modules/api/operations.ts`) is the iOS plan's
  row cut to what this slice uses: `id`, `path` (a `URLPattern`
  pathname with `:camelCase` parameters, `/v1/pieces/:pieceId`; this doc
  and the contract write them OpenAPI's way, `{pieceId}`, which
  `URLPattern` would read as literal text), `scheme` (`none` or `apiToken`),
  `params` (a strict zod object for the path's parameters; one that does
  not parse is a 404), `query` (a strict zod object; unknown parameters
  are refused), `response` (a schema per scope that the answer is parsed
  through before it is sent) and `run`. The table is built on first use
  (`operations()`), not at module scope. #765 adds the other fields.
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

| status | code                   | when                                                                           |
| ------ | ---------------------- | ------------------------------------------------------------------------------ |
| 304    | —                      | `If-None-Match` matches the `ETag` (weak comparison)                           |
| 400    | `INVALID_REQUEST`      | a parameter fails its schema, or is unknown                                    |
| 401    | `INVALID_TOKEN`        | missing, malformed, not signed by this deployment, or unknown                  |
| 401    | `TOKEN_REVOKED`        | the token was revoked (130's decision 4)                                       |
| 401    | `TOKEN_EXPIRED`        | the token is past its expiry instant                                           |
| 403    | `ACCOUNT_UNAVAILABLE`  | the account is closed or set to be deleted; one body for both                  |
| 404    | `NOT_FOUND`            | no such path, or a piece that is absent, another runner's or outside the scope |
| 405    | `METHOD_NOT_ALLOWED`   | anything but `GET`                                                             |
| 429    | `RATE_LIMITED`         | the limiter said no; `Retry-After: 60`                                         |
| 500    | `INTERNAL`             | an unexpected throw, or `API_TOKEN_SECRET` unset; reported                     |
| 503    | `UPSTREAM_UNAVAILABLE` | a weather read failed (130 §Errors: no silent degrade for callers)             |

Every 401 carries a challenge (RFC 9110 §15.5.2): `WWW-Authenticate:
Bearer error="invalid_token"` for the four token failures, and `Bearer`
alone, with no `error`, when no `Authorization` header came (RFC 6750
§3.1). A malformed header is 401, not RFC 6750's 400, so every credential
failure is one status for a caller. The problem body's `code` carries the
reason; the challenge has no `error_description`.

### Header-taking gates (API-03)

`src/modules/auth/request-gates.ts` exports `gatesFor(headersNow)`, which
returns each session gate (`requireUserId`, `verifiedUserId`,
`optionalVerifiedUserId`, `requireUserIdBeforeTerms`,
`requireUserIdWhileLeaving`, `optionalUserId`, `currentSessionId`,
`requireSignedInSince`, and the password check and change) over
`requestSession(headersNow())` and the decisions already in `terms-gate.ts`,
`leaving-gate.ts` and `session-user.ts`. `require-user.ts` becomes one
statement, `export const { requireUserId, … } = gatesFor(getRequestHeaders)`
(a gate reads the headers when asked, so the gates are made once; one
wrapper per gate read as a clone to `dupes`). No behaviour changes; the gates
become reachable from a `Headers` value and mutation-tested. Nothing in
this slice calls them from the API (no operation takes a session); #765's
session rows will. `gatesFor` is not added to auth's `index.ts`, whose
parent door is pinned at 14.

**Found while building PR 1, for #765 (corrected by the security read of
PR 1):** the session is read through the app's instance, whose
`tanstackStartCookies` plugin writes any cookie Better Auth sets through
TanStack's `setCookie`, inside a `try` that swallows the failure. So
outside a TanStack request a cookie write is lost, silently, and the gate
still decides: a cookie naming a session no longer there is refused as
signed out (its clearing is lost); a valid session past its refresh age
reads, and its refreshed cookie is lost; and `changeCurrentPassword`
ends every session while the new session's cookie is lost, so the runner
gets `changed` and is signed out on their next request (second-model
review, PR 1). Under vitest the plugin's import of
`@tanstack/react-start/server` itself fails, before that `try`, which is
why the test's unknown session is a cookie whose signature is not the
app's, refused before any read. Nothing in this slice reads a cookie
outside TanStack (the API side never receives a `Cookie`). A bearer
session (#765) reads through the same instance, so #765 decides, from
that production behaviour, whether it gets an instance without the
plugin and how it returns a new session to a bearer caller. Until then
only `require-user.ts` calls `gatesFor`
(`test/architecture/request-gates.test.ts`).

### Tokens

- **Format.** `drn_`, then base64url of 32 bytes from
  `crypto.getRandomValues`, then base64url of the HMAC-SHA-256 of those
  bytes under `API_TOKEN_SECRET`: `drn_` and 86 characters. The signature
  is what lets the gate refuse a malformed or forged token before any
  database read. The key comes from `lib/hmac-key.ts`, the one place a
  secret becomes a `CryptoKey`.
- **`API_TOKEN_SECRET`** is a new Worker secret, its own, as
  `UNSUBSCRIBE_SECRET` is: rotating `BETTER_AUTH_SECRET` leaves tokens
  alone, and no other signature in the app can stand in for a token's.
  Rotating it refuses every token ever minted, so it is set once, and a
  rotation is a stop-and-ask with a re-mint plan. Unset, nothing fails
  open: Create is refused, every `apiToken` request is 500 `INTERNAL`
  (reported, law 6), and `/api/health` names it. It is declared in
  `src/env/env.d.ts`, given a test value in `test/wrangler.test.jsonc` and
  `.dev.vars.example`, listed in `ops/desk/deployment-config.ts`, and
  added to §2 of the deploy steps; `test/ops/deployment-config.node.test.ts`
  holds the row and the entry together (law 10).
- **Where the value goes.** Only into `createApiTokenFn`'s response body
  and the show-once sheet's component state. Never into a URL, loader
  data, router state, browser storage, the outbox, an email, a log line
  or a Sentry event. Only its SHA-256, lowercase hex, is stored (the hash
  `lib/confirm-token.ts` already computes, shared, not restated). The
  platform's own request logs are a deploy-step check (§Deploy steps).
- **`api_tokens`** (core, `0011_add_api_tokens`): `id` (ULID; the limiter
  key and what logs name), `user_id`, `name` (1–40, schema in
  `lib/contracts/api-tokens.ts` so the form reads it too), `token_hash`,
  `scope` (`everything` or `shared_and_public`, fixed at creation; the
  tuple `apiTokenScopes` in `lib/contracts/api-tokens.ts`), `created_at`,
  `last_used_at`, `expires_at` (nullable), `revoked_at` (nullable),
  `revoked_reported_at` (nullable; the revoked-token report's own claim,
  gate step 6).
  Indexes: `UNIQUE api_tokens_hash (token_hash)`,
  `api_tokens_user_created (user_id, created_at)`. The row outlives a
  revoke, which is what makes `TOKEN_REVOKED`; the purge removes it.
- **Expiry.** `expiresOn` is parsed by zod as a calendar date strictly
  after today in the runner's zone; anything else is refused in the
  form's band. It is stored as an instant fixed at mint: `expires_at` is
  the start of the day after `expiresOn`, on the runner's own clock as
  it is at mint: `user_profiles.time_zone`, else the device's zone
  (`viewerZone`, R-96 (3), #1110), else UTC. Settings says its days on the
  same clock, so the day picked is the day shown and emailed. A later
  zone change does not move it, and the gate's `expires_at <= now`
  is the whole check. Settings, the email and `tokens.csv` print that
  instant (the CSV in ISO 8601 UTC).
- **Create** (`createApiTokenFn`; input: `name`, `scope` (default
  `everything`), `expiresOn` (optional), `currentPassword` or `link`
  (optional, never both) and `idempotencyKey`):
  - **Gate:** `verifiedUserId` (D-113: the address is where the token's
    only notice goes, and "This wasn't me" is the way back).
  - **The proof, by the account's kind** (`pressOf` in
    `auth/api-tokens/create.ts`). An account with a `credential` row
    gives its current password, through `checkOwnPassword` and its
    per-runner try count; it refuses `wrong-password` or
    `password-limited`, and a link sent by such an account answers
    `link-run-out`. The decision is `provedPress` in
    `account/data/proof.ts`, which Delete account reads too; for a new
    token it never takes a fresh sign-in, and Delete account's path for
    an account with no password is unchanged. An account with none gives the
    emailed link (below): with no link it answers `needs-password`, and a
    link that is spent, run out, another runner's or not one answers
    `link-run-out`. A replay of the key answers first, so a retry after
    the link is spent still gets its token.
  - **The emailed link** (`auth/api-tokens/link.ts`, owner, 2026-12-13).
    "Email me a link" (`sendTokenLinkFn`, `verified`) claims an
    `email_verifications` row of purpose `token` (a TS enum value, no
    migration) for `TOKEN_LINK_TTL_S`, one hour, held in the claim's SQL to
    an account with no password and no live link; counts it under the
    address's link sends (the `verify` kind's 5 an hour, "That's 5 links
    this hour."); and sends `api_token_link` to the account's own address
    at once, not through the outbox, since it carries a live link. A
    failed send withdraws the claim. The link opens
    `/account/tokens?link=…`; the page reads it with `tokenLinkQuery` on
    that section alone, and a live one opens Create with no password
    field.
  - **One guarded batch** claims law 8b's key in `idempotency_keys` under
    a new kind, `api_token` (a TS enum value, no migration), counts the
    create under a new per-runner limit, `api-token-runner` (10 a day, in
    `ops/limits`' `LIMIT_OF`, through `countLimit` and `limitAllowed`),
    inserts the token only while the runner has fewer than 10 unrevoked
    tokens and the day's count allows it (both conditions in the insert's
    SQL, `guarded()`), and owes the `api_token_created` email in the outbox
    (D-104, law 8c). A link's proof adds its spend, guarded, after the
    key, with the link's expiry in its WHERE, so a cap or day refusal
    rolls it back. The key, the cap and the day's count carry distinct
    guard labels, so a replay, a full list and the day's limit each answer
    as themselves. The limit is on creating, never on the email: every
    token that exists had its email owed.
  - A replay answers the first call's row without the value and says so.
  - `api-token-runner` joins `lib/contracts/rate-limits.ts`' kinds and the
    purge's `RUNNER_COUNTS`.
- **List** (`apiTokensQuery`) and **Revoke** (`revokeApiTokenFn`) use
  `requireUserIdBeforeTerms` (D-103). Revoke is
  `UPDATE … SET revoked_at WHERE id AND user_id AND revoked_at IS NULL`; a
  token already revoked answers as revoked, another runner's as not found.
  The list is the unrevoked tokens, newest first, so it holds at most 10;
  an expired one stays, marked, until it is revoked.
- **The email** (`api_token_created`): fixed words first (a token that can
  read {scope} was created on your account; if it wasn't you, revoke it),
  then the token's name, quoted, as plain text; the created time, the
  expiry if set, and the token id for "This wasn't me", which opens
  `/account/tokens?revoke=<tokenId>`: signed in, Round 30's 6e confirm
  sheet; signed out, log-in with `redirect` back. Opening it changes
  nothing; only the sheet's Revoke does. The sheet looks the id up among
  the viewer's own unrevoked tokens; any other id shows the list with no
  sheet and no name. Its rows in `lib/contracts/email.ts`:
  `CONFIRMED_ADDRESS_REQUIRED` is `false` (a security notice goes to
  whatever address the account has, as `email_changed` and
  `account_closed` do) and `PREFERENCE_OF` has none (transactional,
  D-104). `ops/owed-email/still-true.ts` marks the kind `"always"`.
  Because the email links there, `/account/tokens` is one of
  `EMAIL_LINK_LANDINGS` and so opens without a handle: a runner with no
  handle, or one a moderator renamed, may make and revoke tokens (the
  owner, 2026-12-10: fine as is).
- **The recovery screens list live tokens.** Change password's done
  state, and Sign out everywhere's row in Settings (beside its button,
  which signs the runner out at once, so the list is read before it),
  list each unrevoked token (name, scope, last used) with a link to
  `/account/tokens?revoke=<id>`, and say the tokens keep working.
  A reset signs every session out, so its done screen says the same and
  links to the tokens section through log-in; the `reset_password` email
  lists the tokens by name with the same links. Auth reads that list where
  `create-auth.ts`'s `sendResetPassword` hands the reset to the mailer, so
  `account` imports nothing of auth's. None of them revokes a token: a
  password change must not break a runner's build.
- **Settings › Account › API tokens:** a new account section, `tokens`,
  reached from a row on Account. `ApiTokens.tsx` draws Round 30's 6a–6e
  plus the scope choice (Everything, the default; Shared and public only),
  the expiry field and the password, on marked placeholders where the
  boards give no words. For an account with no password and no live link,
  Create gives way to the owner's ask (2026-12-13): "Accounts that sign
  in with Google confirm by email. We’ll send a link to {address}. It
  works once, within the hour." and an "Email me a link" pill; a spent
  link says so above it. Behind on the terms the list shows, Revoke
  works, and Create shows round 30 #4a's hint.
- **Account purge:** `apiTokens` joins `byUserId` in
  `account/purge/purge.ts` and `test/account/purge.test.ts`'s footprint;
  that delete is the table's way out (`tables-leave`).
- **Export:** `tokens.csv` (name, scope, created_at, last_used_at,
  expires_at, revoked_at), every row the account holds, never the hash.

### The apiToken gate

`tokenHolder(db, headers, now, secret)` in the new sub-module
`src/modules/auth/api-tokens/`, reached through its own `index.ts` (auth's
barrel reaches TanStack Start through `require-user.ts`, so `modules/api`
could not be tested through it, and its door is pinned). It is the one
gate for the `apiToken` scheme, and `modules/api` is its one caller.

1. **Parse.** The header is matched against one regular expression
   (`token.ts`'s `BEARER`): `Bearer drn_` and 86 base64url characters. No
   header is `INVALID_TOKEN` with the bare challenge; anything else that
   fails, an empty header included, is `INVALID_TOKEN` with the
   `invalid_token` challenge (credentials came). No read.
2. **Verify.** The signature is checked under `API_TOKEN_SECRET` with
   `crypto.subtle.verify` (the platform's comparison, not a hand-written
   one). A token this deployment did not sign is `INVALID_TOKEN`. No read.
3. **Remembered refusals.** An isolate keeps, for 60 seconds, the hashes
   it has refused `TOKEN_REVOKED`, `TOKEN_EXPIRED`, or `INVALID_TOKEN`
   for a signed token with no row, none of which ever becomes valid again
   (a mint shows its value only once its batch has committed the row),
   and answers them without a read. Never `ACCOUNT_UNAVAILABLE`: Keep and
   a lifted ban restore those tokens.
4. **Read.** One statement on the primary: the `api_tokens` row by its
   unique hash, with the owner's `account_deletions` claim and
   `user_profiles.banned_at` `LEFT JOIN`ed on `user_id`, so a runner with
   no profile row or no claim reads. Closure is `banned_at IS NOT NULL`
   and nothing else (`safety/runners/bans.ts`: a ban is one fact), so
   `system_account` is not read here, and an unbanned system account's
   token reads. Revocation and expiry take effect on the next request.
5. **Decide,** in a pure function over that row and `now`, in this order:
   no row → `INVALID_TOKEN`; revoked → `TOKEN_REVOKED`;
   `expires_at <= now` → `TOKEN_EXPIRED`, never reported; banned, or any
   deletion claim (`standingFrom`, the leaving gate's own reading) →
   `ACCOUNT_UNAVAILABLE`. The terms are not asked (D-103). Otherwise the
   holder: `{ userId, tokenId, scope, lastUsedAt }`.
6. **A revoked token in use is reported once an hour a runner.** On
   `TOKEN_REVOKED`, `waitUntil` runs a conditional `UPDATE` of the row's
   `revoked_reported_at` alone, whose `WHERE` holds while no token of the
   runner's (this one included) has `revoked_reported_at` within the
   hour, and only when it changed the row does it report, through
   `reportException`, with `fingerprint: ["api-token-revoked", tokenId]`,
   the token id and the user id. That is one report per runner per hour
   across every isolate, however many revoked tokens they hold, and one
   Sentry issue per token. A claim or send that fails is itself reported
   and rejects nothing (laws 5 and 7). The claim is
   not `last_used_at`: a token used at 10:00 and revoked at 10:05 must
   still report a try at 10:10 (second-model review, PR 1).
   **A known limit (second-model review, PR 2):** the claim commits before
   the report is sent, so a report the isolate never sends (it stops, or
   Sentry is unreachable) is lost, and the next try in that hour reports
   nothing. A try after the hour reports again, so only a token tried
   within one hour and never again goes unseen. PR 4 decides whether that
   is worth an outbox row (law 8c) written in the claim's batch; the
   owner is the only user until launch.
7. **After the gate:** `READ_API_LIMITER.limit({ key: tokenId })` (60 a
   minute, per token), then the operation, then `last_used_at` through
   `waitUntil`, for every request that passed the gate whatever it
   answered (a 2xx, 304, 4xx or 429), written only when null or more than
   an hour old (130 §`last_used_at`), a failure caught and reported
   (law 5).

**Ban and leaving are read at the gate, not written into the tokens.**
Design 130 revoked tokens in `banUser`'s batch. Reading the ban here keeps
`safety` out of auth's table, makes a lifted ban restore the tokens as
Keep restores them after a deletion is cancelled, and keeps a closed
runner's build from reporting as a revoked token every night. One code
for both standings lets a build act the same way, and the runner learns
the reason in the app. It says only that the account can't be read now: a
leaving account's tokens read `INVALID_TOKEN` once the purge removes
them.

### Cost of a refused request

- **A malformed or forged token** costs one Worker invocation and no D1
  read (gate steps 1–2), from however many addresses it comes.
- **A real token that is refused** costs one primary read, and for a
  revoked or expired one, or a signed one with no row, at most one a
  minute per isolate (step 3).
- **One source's invocations** are bounded at the zone: a Cloudflare
  rate-limiting rule on the path prefix `/v1/`, per IP (an owner deploy
  step, in place before PR 4 deploys). It matches the path, not the host:
  only the API host serves `/v1/`, and a path rule can be written on any
  plan.
- **A valid token's operations** are bounded by `READ_API_LIMITER`; 130
  §Cost controls' arithmetic holds for them. The gate's own primary read
  (step 4) runs before the limiter, since the limiter is keyed by the
  token id the read finds, so that read is bounded by the zone rule above,
  not by the limiter.

### Endpoints (`https://api.dialed.run/v1/…`, `GET`, `apiToken`)

Design 130 §Endpoints holds where this section does not change it:
camelCase; `{ data, next, scope }` for lists and `{ data, scope }` for one
object; both units for every measure; ISO 8601 instants with the run's
offset; `limit` defaults to and caps at 200; `cursor` is opaque base64url
of the sort key, parsed by zod; visibility, scope and paging are SQL,
never a filter after `LIMIT`.

| endpoint                                                | PR  |
| ------------------------------------------------------- | --- |
| `/v1/pieces` and `/v1/pieces/{pieceId}`                 | 4   |
| `/v1/pieces/{pieceId}/runs?asOf=&since=&cursor=&limit=` | 5   |
| `/v1/runs?from=&to=&since=&cursor=&limit=`              | 5   |
| `/v1/bands`                                             | 5   |

**What a token reads, by scope:**

|                    | `everything`     | `shared_and_public`                                                                          |
| ------------------ | ---------------- | -------------------------------------------------------------------------------------------- |
| runs               | every run        | runs whose entry passes `publiclyVisibleEntry()`                                             |
| pieces             | the whole closet | pieces on at least one such run; any other is 404 `NOT_FOUND`, the same body as a made-up id |
| run title          | yes              | never                                                                                        |
| run effort         | yes              | never                                                                                        |
| a kit piece's flag | yes              | never                                                                                        |
| moving time, climb | yes              | always `null`                                                                                |
| run band           | set, or observed | observed or `null`, never the one the runner set                                             |

The last five follow one rule: a capped token reads what another
signed-in runner sees of a shared kit in the app (owner, 2026-12-18 and
2026-12-19; the design first held back the title alone). Title, effort
and flag are shown to a kit's own runner alone. Moving time and climb
are shown to others only on the open web's kit page, never on a shared
kit's card or page, so the capped scope answers `null` for both on every
run. Every screen another runner sees reads `observationsForRuns` alone,
so under the capped scope a band the runner set is neither read nor
answered, and the run's clock is the observation's zone, else the
runner's.

Each scope has its own schema, its keys pinned by a test
(`test/lib/api-v1-reads.test.ts`), so a field added later is given to a
scope deliberately.

**Visibility indicators:**

- **A run's `visibility`** is `public` when its entry passes
  `worldVisibleEntry()` (D-151), `shared` when it passes
  `publiclyVisibleEntry()` but not that, and `private` otherwise: no
  entry, a `private` or `groups` audience, or an entry hidden or removed.
  Both rules are `safety`'s, read as SQL.
- **A piece** carries `onSharedRun` and `onPublicRun` (whether it is on
  at least one run of that visibility, each an `EXISTS` on 0013's index)
  and `closetPublic`, the open web's own rule for showing the closet
  (public profile on, closet on, the runner in standing). The build lifts
  that condition out of `feed/public-web/public-profile.ts`'s
  `publicProfileRead` into one predicate on `feed/public-web`'s door,
  which the page and the API both read.
- **`entryUrl`** is `PUBLIC_ORIGIN/kit/{entryId}` for a `public` run, and
  absent for `shared` and `private` runs. To link a run from the blog, the
  runner makes its kit public.

**A run** (both run endpoints): `id`, `startedAt` (with its offset),
`timeZone`, `title` (`everything` only), `distance`, `durationS`,
`movingS`, `elevation`, `indoor`, `effort` (`everything` only), `band`,
`verdict`, `kit`,
`visibility`, `entryUrl` (public runs only), `source` and `device`.

- **`kit[]`** is `id`, `name`, and under `everything` `flag`. The
  per-item note was cut (D-160).
  The page's pieces are read by id and `user_id`, the holder's.
- **`timeZone`** is `runZoneOf(observed, runner's)`, the rule the run
  screens use, or `null`, in which case `startedAt` is UTC.
- **`band`** is `{ id, source }` or `null`. `id` is a `/v1/bands` id.
  `source` is `observed` (the band of the weather at the run, from its
  feels-like through `bandFloorC`) or `manual` (the band the runner
  picked, through `bandFloorOf`, which moves from `runs/run-conditions.ts`
  to `lib/contracts/temperature.ts` beside `bandFloorC`). No temperature,
  feels-like, wind or sky leaves the API. The page is read as the run
  screens read it (`runs/service.ts`' `conditionsFor`):
  `observationsForRuns` and `manualReadingsForRuns` for every run on the
  page, a band winning, so a manual band on a run with no place is kept.
  The contract says a caller counting measured conditions skips
  `manual`, as the app's own aggregates do. That is `everything`'s
  reading; `shared_and_public` answers `observed` or `null` (the scope
  table above).
- **`source`** is `runs.source` (`manual`, `file` or `garmin`). **`device`**
  is `runs.device_name`: for a `garmin` run, the credit line Garmin's API
  names ("Garmin", or "Garmin {model}"), the text `ui/GarminAttribution.tsx`
  draws; `null` for every other run. The contract says a caller that shows
  a `garmin` run shows `device` beside it (D-149).
- **`garmin` runs** are served only when the holder is the account
  `runs/garmin`'s `garminConfigFor` names (the import's own gate, D-149's
  phase 1); for any other holder the runs statement leaves them out,
  beside the visibility clause and before `LIMIT`. Opening Garmin to more
  runners is gated separately, and that change decides whether the API
  serves their runs.
- **`since`** finds new runs only. The contract says so: a run can leave a
  token's view at any time (made private, hidden, removed or deleted), and
  a deletion shows only as absence, so a caller that publishes re-reads
  the whole range (cheap with `ETag`) at least as often as it publishes.
- **`/v1/bands`** derives from `bandFloorC` and `bandLabel`, in
  `lib/contracts/temperature.ts`. With no guide artifact yet, every band is
  `guidePublished: false`; the answer is computed and carries an `ETag`,
  with no Cache API entry until there is an artifact to cache.
- **Weather** comes through the weather barrel and is joined to the page
  in code: `DIALED_WEATHER` is a separate database (the exception
  `.claude/rules/server.md` names, said in a comment). A failed read is 503.
- **`ETag`** is a SHA-256 of the body; a match is 304 with no body, and
  `If-None-Match` compares weakly (RFC 9110 §13.1.2), so the `W/` form the
  edge's compression can make still matches. The gate runs first, so a
  refused token with a matching `If-None-Match` gets its refusal, never a 304. It saves transfer, not D1 reads (130 §Cost controls).

### The PRs, in order

Each PR passes the commit and push gates, gets
`npm run review:codex -- --astra` and the second security round's review,
and merges with no open finding of medium or higher. Labels as granted
above.

1. **Header-taking gates (API-03).** _Builds_ `auth/request-gates.ts`;
   `require-user.ts` becomes one statement over it. _Tested by_
   `test/auth/request-gates.test.ts`: each gate against no session, an
   unknown one, unconfirmed, confirmed, behind on the terms and leaving.
   _Done when_ every gate is reachable from `Headers`, no existing
   assertion changed, and Stryker is at 100%.
2. **Skeleton and host (API-05).** _Builds_ `lib/api-origin.ts`; the
   local-host list in `lib/`; `modules/api` (`dispatch.ts`, `serve.ts`,
   `operations.ts`, `match.ts`, `problems.ts`, `meta.ts`, `index.ts`);
   `lib/contracts/api-v1/{problems,meta}.ts`; `server.ts`'s switch on
   `dispatchOf`; the route in `wrangler.jsonc`; design 130's amendments,
   the bearer plugin's conditions among them; a D-row for #438's answers;
   the API entry in `docs/diagrams/`; the deploy-steps file (§1, §7);
   `docs/ops/gradual-deploy.md`'s step 5 saying `triggers deploy` also
   attaches routes and custom domains. No production-smoke step yet: the
   pipeline attaches `api.dialed.run` only after this PR's version is at
   100%. _Tested by_
   `test/api/{dispatch,serve,operations,problems}.test.ts` (the dispatch
   cases: each host, `:8443`, an unknown host, the mount only from a
   local `http` configured origin, and the headers each side receives),
   `test/ops/public-files.node.test.ts` and
   `test/bindings-conformance.test.ts`. _Done when_ `/v1/meta` serves on
   the local mount, every dispatch case is green, and both new globs are
   in `stryker.conf.json`'s array at 100%.
3. **Tokens in Settings.** _Builds_ migration 0011 and `apiTokens`;
   `API_TOKEN_SECRET` (env, test configs, deployment config, the §2 row);
   `auth/api-tokens/` (format and signature, hash, create with its proof
   and day count, list, revoke); the three server functions;
   `ApiTokens.tsx` and the `tokens` section with `?revoke=`; the email kind
   and its two table rows; `tokens.csv`; the purge lines; the
   table-owners line; a `/v1/meta` step in the production smoke
   (`e2e/smoke/production.smoke.ts`), which reaches the uploaded version
   through the smoke's version override. _Tested by_
   `test/auth/api-tokens.test.ts`, `ApiTokens.dom.test.tsx`, the purge,
   export, email and deployment-config tests, the `verification-class`
   and `terms-exempt` rows, and a mint-and-revoke step in
   `e2e/account/account.journey.spec.ts`. _Done when_ a runner with a
   confirmed address and a fresh proof mints, copies once, lists and
   revokes, the email is owed in the mint's batch, and the eleventh create
   in a day is refused; demo video attached.
4. **The gate and the closet.** _Builds_ `tokenHolder`; `READ_API_LIMITER`
   in both wrangler configs and `api/rate-limit.ts`, its one reader;
   migration 0013; `/v1/pieces` and `/v1/pieces/{pieceId}` with both
   scopes and the piece indicators (and the `feed/public-web` predicate);
   `last_used_at` and the revoked-token report; the recovery screens' token
   lists and the `reset_password` email's; `lib/contracts/api-v1/reads.ts`.
   A token reads nothing before this PR, so the recovery lists ship with
   it. The frame switches exhaustively on `operation.scheme` (a `never`
   default, no fallthrough), and the gate runs inside `runInD1Scope`
   between match and handle, so a 401 comes before a 400; a table test
   sends every `apiToken` row with no `Authorization` and gets a 401 with
   a bare `Bearer` challenge, its handler never called (PR 3 left this
   for here, where `tokenHolder` is built). _Tested by_ `test/auth/token-holder.test.ts`,
   `test/api/{pieces,rate-limit,last-used,d1-order}.test.ts`,
   bindings-conformance, the recovery screens' dom tests, and the
   journey's step reading `/v1/pieces` with the minted token through the
   local mount, then again after Revoke. _Done when_ a token reads its
   closet in each scope; revoked, expired, closed and leaving each refuse
   with their code; `READ_API_LIMITER` and `API_TOKEN_SECRET` are bound
   and asserted; and the owner has the zone's `/v1/` rule in place before
   it deploys.
5. **The runs.** _Builds_ `/v1/pieces/{pieceId}/runs`, `/v1/runs`,
   `/v1/bands`; run shaping per scope (visibility, `entryUrl`, `band`,
   `source` and `device`, the `garmin` clause, title); `bandFloorOf`'s
   move to `lib`; cursors, `ETag`; the read flow's story in
   `docs/diagrams/`; the v1 contract in `docs/contracts.md`. For the
   OpenAPI document (#765), each operation row names the problem codes
   its handler can answer (the gate's follow from `scheme`), so the rows
   that read weather list `UPSTREAM_UNAVAILABLE` (503); and each scope's
   piece schema carries a name (zod `meta({ id })`, through a registry
   the document builds, since schemas are built on call) that the
   piece answers reference rather than repeat. §PR 5, as planned says
   how. _Tested by_
   `test/api/{piece-runs,runs,run-shape,bands,etag,query-plans}.test.ts`,
   `test/lib/api-v1-{reads,runs,bands}.test.ts` and
   `test/lib/temperature.test.ts`. _Done when_ 130 §Test plan's cases for
   these endpoints pass as rewritten below, and every statement plans as
   an index `SEARCH`. Closes #438.

### PR 5, as planned (wave 31)

What the entry above leaves open, settled before the code.

- **Files.** `lib/contracts/api-v1/runs.ts` (a run per scope, the two
  pages, the run queries and their cursor, the verdict's wire words) and
  `bands.ts` (the band list, a band's id, `/v1/bands`' answer);
  `modules/api/runs.ts` (the statements and the two pages),
  `run-shape.ts` (a row, its kit and its conditions as a run; pure)
  and `etag.ts`. `operations.ts` and `serve.ts` gain lines and
  lose none (the session rows of design 370 land in the same files).
- **A row names its own problems.** Each row carries `problems`: the
  codes it can answer besides its frame's (the gate's, the limiter's, a
  refused query or body, an unexpected throw). A read's own codes are
  two: `NOT_FOUND`, for a row whose path names a thing, and
  `UPSTREAM_UNAVAILABLE`, for one that reads weather. Design 370's
  sign-in row names the refusals it forwards the same way. The list is
  held true by the frame, not by a second copy: a `run` that answers
  `NOT_FOUND` or a refusal, or throws the weather read's failure, on a
  row that does not name the code is a reported 500; and a test holds
  every row with a path parameter to `NOT_FOUND`.
- **A weather read that fails** throws `UpstreamUnavailable` with its
  cause; the frame reports the cause (law 7: the operation, the runner
  and the token, never the request) and answers 503. The token is still
  marked used.
- **Names for the document.** `apiSchemaNames()` makes a zod registry
  (`{ id }`), never the global one. `operationRows(names)` hands it to
  the contract's builders, which build each scope's piece once
  (`PieceRecordEverything`, `PieceRecordSharedAndPublic`) and each
  scope's run once (`RunRecordEverything`, `RunRecordSharedAndPublic`),
  add each to the registry, and build the answers that hold them over
  those same schemas. So `z.toJSONSchema(answer, { metadata: names })`
  writes a `$ref` to `#/$defs/<id>` where the piece or the run stands.
  With no registry handed in, a row's schemas are as before. The run is
  named for the reason the piece is: two answers hold it. An id is never
  a row's id and a scope (`PieceEverything`): design 371's document
  names each row's answer that way.
- **`ETag`** is on every 200 a token's row answers, and on no other
  response: `"` + the body's SHA-256 in base64url + `"`. `If-None-Match`
  is read as a list, each member compared weakly, and `*` matches. A
  match is a 304 with the `ETag`, `private, no-store` and no body.
- **A run's instants and measures.** `startedAt` is written in
  `timeZone` with its offset (`2026-03-03T06:42:00-05:00`), or in UTC
  (`Z`) when `timeZone` is `null`, or when that zone's offset then had
  seconds (Monrovia's until 1972), which an offset cannot say.
  `distance` is `{ mi, km }` to two
  places; `elevation` is `{ m, ft }` in whole units, or `null`. Each
  measure's bound is the one a run is written under (`RUN_SECONDS_MAX`,
  `RUN_METERS_MAX`, `RUN_CLIMB_METERS_MAX` in `lib/contracts/runs.ts`),
  in the member's unit, so a run the app stored is one the API answers.
  `verdict` is design 130's wire word (`way_cold`, `a_bit_cold`,
  `dialed`, `a_bit_warm`, `way_warm`) or `null`, from a
  `Record<VerdictValue, …>`; `kit` is in the order the pieces were put
  on it, as the kit's page reads it, and `[]` for a run with no kit.
- **A band's id** is `<floorC>-<ceilingC>c` (`0-5c`, `-5-0c`,
  `-20--15c`). `/v1/bands` answers `{ data, scope }`, coldest first,
  each band `id`, `floorC`, `ceilingC`, `labelC`, `labelF` (`bandLabel`'s
  text), `guidePublished` and `guideUrl` (`null` until a guide exists).
  The list runs from −60 °C to 60 °C (owner, 2026-12-15), wider than
  the twelve bands R2b offers, because an observed feels-like is not
  held to those (a winter run at −25 °C is one), and a run's `band.id`
  must be an id the list holds. A reading outside the list has no band
  (`null`).
- **The run queries.** `asOf` and `to` take a date (through the end of
  that UTC day) or an instant (through it); `since` and `from` take a
  date (from the start of that UTC day) or an instant. `/v1/runs` with
  both `from` and `since` starts at the later. `cursor` is the sort key
  of the following page's first run, `started_at` then `id`, in
  base64url; `limit` is as on `/v1/pieces`.
- **The statements.** A piece's runs: the piece by id, owner and scope
  (PR 4's read, so a piece outside the scope is a made-up id's 404),
  the page from `entry_items_item` through each kit to its run, and the
  runner's zone, in one batch. The window: `runs_user_started`, each
  run's kit by `entries_run`. Both order by `started_at` then `id`,
  newest first, and take the scope, the `garmin` clause, the dates and
  the cursor in SQL. Then the page's kits (chunked by entry) and the
  weather's two reads, joined in code.
- **No new journey step.** The token's journey step (PR 4) already
  crosses the gate and `server.ts`'s switch; the run reads are held by
  the worker tests, and by the HTTP acceptance driver when design 371's
  B3 hosts them.
- **Nothing to deploy:** no binding, secret, migration or owner step.

## Contract touches

- **Schema (additive, proceed):** `0011_add_api_tokens` (the columns
  above, `scope` and `expires_at` among them),
  `0013_add_entry_items_item_index` (an index on `outfit_entry_items`,
  `item_id` then `entry_id`); `idempotency_keys.kind` gains `api_token`
  and the rate-limit kinds gain `api-token-runner` (TS only).
- **Bindings (owner-approved label):** the `api.dialed.run` custom-domain
  route (PR 2); `READ_API_LIMITER` in `wrangler.jsonc` and
  `test/wrangler.test.jsonc` (PR 4). **New secret:** `API_TOKEN_SECRET`
  (PR 3), in the deploy steps.
- **New module:** `src/modules/api` (named by the owner on #438). It
  imports `auth/api-tokens`, `safety/rules`, `weather`, `ops/sentry`,
  `feed/public-web` and `runs/garmin`, each through its door; nothing
  imports it but `server.ts`.
- **New sub-module:** `src/modules/auth/api-tokens/` (own door; auth's
  parent door stays at its pin).
- **Contracts:** `lib/contracts/api-v1/` (problems, meta, reads; one
  pinned field set per scope), `lib/contracts/api-tokens.ts` (name, scopes),
  the `api_token_created` email kind and its two rows (law 9), and the
  `reset_password` email's token list (sent at once, not queued). Within
  v1, only new optional fields; anything else is `/v2/`.
- **Routes:** no new route file. `routes/account/$section.tsx` wires the
  `tokens` section (and `?revoke=`), and the recovery screens' token lists.
- **Screens:** Settings › Account › API tokens (Round 30 #6, plus scope,
  expiry and proof); the token list on Change password, Sign out
  everywhere and the reset's done screen.
- **Docs:** `docs/architecture.md` §Authentication (no longer "no bearer
  path") and the request flow; `docs/contracts.md` (the v1 contract);
  `docs/designs/130-read-api.md` (amended, pointing here);
  `docs/decisions.md` (a row for #438's answers, numbered at build);
  `docs/design-deltas/346-read-api.md` (including that "This wasn't me"
  opens a confirm rather than revoking, narrowing D-104's "a link that
  revokes it"); `docs/deployment.md`'s secrets table;
  `docs/ops/gradual-deploy.md`; `docs/launch/deployment-plan/346-read-api.md`
  (§Deploy steps).
- **Files other work may also touch:** `src/server.ts`, `wrangler.jsonc`,
  `test/bindings-conformance.test.ts`, `test/wrangler.test.jsonc`,
  `.dev.vars.example`, `src/env/env.d.ts`,
  `ops/desk/deployment-config.ts`, `src/db/schema-core.ts` and core
  migrations, `eslint/table-owners.ts`, `account/purge/purge.ts`,
  `account/data/deletion.ts`, `account/export-build/export-sheets.ts` and
  the export README, `account/route-decisions.ts` (sections),
  `account/verification/verification.ts`,
  `account/terms/components/AccountWhileBehind.tsx`,
  `onboarding/components/Settings.tsx` (Account's rows, Sign out
  everywhere), `auth/components/{ChangePassword,ResetPassword}.tsx`,
  `routes/account/$section.tsx`, `lib/contracts/email{,-kinds}.ts`,
  `lib/contracts/rate-limits.ts`, `lib/contracts/temperature.ts`,
  `ops/limits/rate-limit.ts`, `runs/run-conditions.ts`,
  `feed/public-web/public-profile.ts`, `email/content.ts`,
  `ops/owed-email/still-true.ts`, `auth/create-auth.ts`,
  `stryker.conf.json`,
  `test/architecture/{verification-class,terms-exempt}.test.ts`,
  `docs/diagrams/`.

## Test plan

Worker project unless marked; design 130 §Test plan's cases carry over,
moved to `test/api/` and changed as above (its "manual bands give low and
high" becomes "a manual band reads as its band, `source: manual`"; its
`banUser` case becomes the gate's). Beyond them:

- **Dispatch and hosts:** `dispatchOf` for the app host, the API host,
  each on `:8443`, an unknown host (421, never the app), and the local
  mount (only from an `http` configured origin on a local host); the app
  side never receives `Authorization` and the API side never receives
  `Cookie`; non-`GET` is 405 before a body is read; every `serveApi`
  response (200, 304, each problem, 405) is `private, no-store`.
- **Static files (node):** `public/` holds no `.html`, `.htm` or `.xml`,
  and no `.svg` with `<script`, an `on…=` attribute or `javascript:`.
- **Gate:** each refusal in its order; no read for a missing, malformed
  or wrongly signed token; a remembered `TOKEN_REVOKED` answered without a
  read inside 60 seconds and read again after; no remembering of
  `ACCOUNT_UNAVAILABLE`; expiry at the boundary second; a closed then
  reopened account, and a leaving then kept one, read again; a banned and
  a leaving account get byte-identical bodies; a runner with no profile
  row and one with no deletion claim read; an unbanned system account
  reads; behind on the terms still reads; every 401 carries its
  challenge, a missing header the bare one and an empty one the
  `invalid_token` one; a signed token with no row answered from memory
  inside 60 seconds.
- **Revoked-token report:** two uses of one revoked token within the
  hour report once, whichever isolate each runs in (the claim is the
  row's); two revoked tokens of one runner used within the hour report
  once, and another runner's still reports; a token used, then revoked,
  then tried within the hour of that use reports; its fingerprint names
  the token; an expired token never reports; a claim that fails is
  reported and rejects nothing.
- **`last_used_at`:** a 200, 304, 400, 404 and 429 under a stale value
  each move it; a failed write leaves the response intact.
- **D1 order:** the gate's primary read runs before any `coreDb()` read,
  and the operation's core session starts from the primary's bookmark.
- **Tokens:** the cap holds under two concurrent creates (the guard); the
  eleventh create in a day is refused and writes no token and no outbox
  row; a replay, a full list and the day's limit answer differently; a
  replay returns the row without the value; a create without a fresh
  proof is refused (`wrong-password`, `password-limited`); an account with
  no password and no link is refused (`needs-password`), however fresh
  its sign-in; the emailed link (`test/auth/api-token-link.test.ts`) is
  sent once an hour while live, never to an account with a password,
  withdrawn on a failed send, spent in the mint's batch, refused when
  spent, run out, another runner's or forged, and left live by a cap or
  day refusal; an
  unconfirmed runner's create is refused; the email row is in the mint's
  batch and never holds the value; `api_token_created` renders and sends
  to an unconfirmed recipient; `?revoke=` changes nothing until the
  sheet's Revoke, and another runner's id shows no sheet and no name; a
  token minted in one zone still expires at its minted instant after a
  zone change; a past or same-day `expiresOn` is refused.
- **Scope:** under `shared_and_public`, `/v1/pieces` omits a never-shared
  piece and one worn only on private, hidden or removed kits, and that
  piece's `/v1/pieces/{id}` and `/runs` are 404 with a made-up id's body;
  no run has a `title`; 250 private runs and 1 shared one return the
  shared one. Under `everything`, the whole closet and every run. Each
  scope's output parses against its pinned schema.
- **Runs:** `visibility` for each audience and moderation state;
  `entryUrl` only on `public` runs; a manual band on a run with no place
  keeps its band; no temperature, feels-like, wind or sky field exists;
  `device` is `device_name` on a `garmin` run and `null` on others;
  `garmin` runs are left out for any holder but the Garmin account,
  before `LIMIT`; a kit's pieces are read by the holder's id.
- **`ETag`:** a weak `If-None-Match` matches; a revoked token with a
  matching `If-None-Match` is 401, not 304.
- **Problems:** every code has a status, title and `type`; `detail` never
  echoes input.
- **Deployment config (node):** the §2 row for `API_TOKEN_SECRET` and
  its `deployment-config.ts` entry agree; `/api/health` names it when
  unset.
- **Architecture rows:** `verification-class` (`apiTokensQuery`,
  `revokeApiTokenFn`, `createApiTokenFn: "verified"`,
  `sendTokenLinkFn: "verified"`, `tokenLinkQuery: "unconfirmed"`);
  `terms-exempt` (`requireUserIdBeforeTerms` gains `apiTokensQuery`,
  `revokeApiTokenFn` and `tokenLinkQuery`). The token gate is not
  a server function, so `terms-exempt` cannot name it; its worker test
  pins that it never asks the terms.
- **ui:** `ApiTokens.dom.test.tsx` (6a–6e, scope, the cap, expiry, the
  proof, behind on the terms, the failure band, and that the value is
  gone from the document once the sheet closes); the recovery screens'
  token lists.
- **e2e (journey):** `e2e/account/account.journey.spec.ts` gains a step:
  mint (PR 3), read `/v1/pieces` through the local mount with Playwright's
  `request` (PR 4), revoke, read again for `TOKEN_REVOKED`. It is a
  journey because it crosses a new gate and `server.ts`'s unmutated
  switch, which no vitest test reaches. The production smoke's
  `/v1/meta` step (PR 3) checks the route on each deploy, read-only as
  that spec must be.
- **Mutation:** `src/modules/api/**/*.ts` and
  `src/lib/contracts/api-v1/**/*.ts` join `stryker.conf.json`'s array in
  PR 2; `auth/**` already covers the sub-module and `request-gates.ts`.

## Deploy steps

`docs/launch/deployment-plan/346-read-api.md`, under the plan's own
headings:

- **§1 Cloudflare account and domain.** Before PR 2 deploys, make sure
  `api.dialed.run` has no CNAME record. Never attach it by hand: PR 2's
  promote job (`wrangler triggers deploy`) creates it once PR 2's version
  serves 100%. A rollback to a version before PR 2 leaves the domain
  attached, and the API host then serves that older app until the next
  deploy: roll forward instead, or detach the domain with the rollback.
  Check that `http://api.dialed.run/v1/meta` gets the edge's redirect to
  `https` (Always Use HTTPS).
- **§2 Vars and secrets.** `API_TOKEN_SECRET`: a secret, any long random
  string, set once before PR 3 deploys; read by `auth/api-tokens`;
  without it no token mints and every token request is a reported 500.
  Rotating it refuses every token.
- **§6 Spend caps.** The limiter binding's billing check (130 §Cost
  controls).
- **§7 Abuse controls at the zone.** A rate-limiting rule on the path
  prefix `/v1/`, per IP, well above one build's needs (130 §Cost
  controls: 30–90 requests a build), in place before PR 4 deploys.
- **Stage 0, platform checks.** API responses keep `Authorization` out of
  logs; the deploy steps check this before the first token is minted.
  After the first authenticated API request, search Workers Logs (free
  text, every field) for `drn_` over that window, and the traces too once
  tracing is on; nothing may match. If anything does, stop and ask before
  the blog's token is minted (turning invocation logs off is the fallback,
  and it drops the app's request logs too). The same search is due before
  any Logpush job or Tail Worker is added. The blog's token is minted only
  after the post-deploy security round.

Each owner step is also a `kind:owner-question` issue in Needs owner.

## Issues

- **Closes:** #438 (in PR 5).
- **Relates:** #765 (this is its first slice), #1655 (the missing copy).
- **To open, by the coordinator:** timing names for API requests in the
  speed rollup; the anonymous limiter with #765.
- **For #765, as a comment:** the bearer plugin's conditions (above), and
  a list of runs that left a token's view since a date, if a `since`
  caller ever needs one.

## Open for the coordinator

Settled by the owner, 2026-12-06 (recorded on #438):

1. **The recovery flows' emails.** The reset email (`reset_password`) lists
   the live tokens; Change password and Sign out everywhere show the list on
   screen. No new email kinds.
2. **`sky`.** Left out of v1; it can come back as an optional field.
3. **D-144 for an observed band.** The v1 contract asks a caller that shows
   bands to carry D-144's credit line. Each band says whether it is
   `observed` or `manual`; there is no credit field.
4. **The CI e2e secret.** Granted: PR 3 adds one CI-only
   `API_TOKEN_SECRET` line to the `.dev.vars` step in
   `.github/workflows/ci.yml`, as `UNSUBSCRIBE_SECRET`'s is, under PR 3's
   `owner-approved` label.
5. **`ci.yml`'s promote comment.** It says `triggers deploy` applies crons;
   it also attaches routes and custom domains. The owner corrects it when
   next in that file; PR 2 corrects `docs/ops/gradual-deploy.md`.
6. **Copy for Design 411 (#1655).** The new strings (the scope choice and
   its labels, the proof field, the email's fixed first lines, the recovery
   screens' token lists, `ACCOUNT_UNAVAILABLE`'s title, and the reopen
   email's line that tokens work again) are added to #1655.

Settled by Round 70 (2026-12-06): every string #1655 listed, and the Account
row ("API tokens" after Password, before Sign out everywhere; value "2 LIVE ›"
or "None ›"). The owner accepted the copy as proposed. The words are in
`docs/design-deltas/round-70.md`; build them word for word.

Still open:

1. **Overlap.** PR 3 touches `account`, `onboarding`, `email`, `ops`;
   PR 4 touches `auth` components, `account/verification` and
   `feed/public-web`; PR 5 touches `runs/run-conditions.ts` and
   `lib/contracts/temperature.ts`; PR 2 touches `server.ts` and
   `auth/create-auth.ts`. _Recommend:_ clear these against wave 29's other
   lanes at dispatch.

## Where design 130 and the iOS plan differ from main

- **130:** the module is `modules/api`, not `modules/read-api`; tokens are
  a sub-module (`auth/api-tokens/`), not `auth/api-tokens.ts`, because
  auth's door is pinned and its barrel reaches TanStack Start.
- **130:** `includes_private` is `scope` (`everything`, the default, or
  `shared_and_public`); the envelope carries `scope`; a capped token sees
  only the pieces on shared or public runs, and no run titles.
- **130:** visibility is the audience through `publiclyVisibleEntry()` and
  `worldVisibleEntry()`, not `is_public`; `public` joins `shared` and
  `private`; only a public run has an `entryUrl`, to `/kit/{entryId}`;
  pieces carry `onSharedRun`, `onPublicRun` and `closetPublic`.
- **130:** a run's `conditions` are replaced by `band` (`{ id, source }`):
  no temperature, feels-like, wind or sky; runs carry `source` and
  `device`.
- **130:** `kit[]` has no `note` (D-160); `timeZone` is `runZoneOf`'s.
- **130:** tokens are signed with `API_TOKEN_SECRET` (130 held a pepper
  would buy nothing; the signature is for refusing without a read);
  `token_prefix` is dropped (Round 30's rows do not show it); idempotency
  uses `idempotency_keys` (design 321), not a column; tokens can expire;
  creating one needs `verified` and a fresh proof, and is counted per day;
  `tokens.csv` has six columns.
- **130:** ban is read at the gate, not revoked in `banUser`'s batch; ban
  and leaving share `ACCOUNT_UNAVAILABLE`; errors are RFC 9457 problems
  with upper-case codes and a challenge on every 401.
- **130:** no signed-out entry landing; `bandFloorC` and `bandLabel`
  already live in `lib/contracts/temperature.ts`; D-103 and D-104 are
  already written; `/v1/bands` is not cached until a guide artifact
  exists; migrations are 0011 and 0013, not "past 0043".
- **130 and the iOS plan:** the host registry is `lib/api-origin.ts`, not
  "beside `ops/crons.ts`" (now `ops/desk/crons.ts`) or `ops/hosts.ts`.
- **iOS plan:** `require-user.ts` already reads `requestSession(headers)`
  (read once per request, #565), so `gatesFor` builds on that, not on
  `auth.api.getSession` directly.
- **iOS plan:** of S-03's three strips, this slice builds the
  `Authorization` strip on the app host and the `Cookie` strip on the API
  host; the `set-auth-token` strip waits for #765, which turns the plugin
  on only with it. Dispatch is three-way (`api`, `app`, `refuse`).
- **iOS plan:** the API host needs no `X-D1-Bookmark` here (its one write
  is `last_used_at`); it runs a D1 scope of its own and sets no cookie.
- **iOS plan:** `apiPathMount` is not added to `deploymentPosture`; the
  local-host list moves to `lib/` and the mount reads it, against the
  configured origin.
- **iOS plan:** the route is the lane's under `owner-approved`, attached
  by the pipeline, not an owner step; `/v1/meta` has no
  `minimumAppVersion` yet; the operation row carries only the fields this
  slice reads.
