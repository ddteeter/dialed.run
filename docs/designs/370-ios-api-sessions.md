# Design: 370 the app's API: parity gate, session frame, bearer sessions

> Lane API-1 of the iOS foundations (#765). Four slices on one branch,
> each its own PR, in this order: **A1** the parity gate (#1797), **A2**
> the session frame (#1796), **A3** bearer sessions (#1799), **A4** the
> placement scope (#1799's last slice). It extends design 346's router and
> keeps design 130 as the record of the read API's shape. A2 and A3 each
> change a security property that design 346 states, so each has its own
> section here and is read by the security audit before any code. Both
> edit files design 346's PRs 4 and 5 are still changing, so their sections
> are revised against those PRs when they merge, before code.

## Problem

The iOS app talks to the same Worker as the web, over `api.dialed.run`.
Today that host answers `GET` for personal read tokens and nothing else.
The app needs to sign in, hold a session and sign out there, and every
feature a runner has on the web has to reach the app or be left out on
purpose. This lane builds the check that holds the second, the request
frame and credential for the first, and one change to where sign-up reads
a request's placement, which the app's sign-up needs later.

## Decisions this builds on (owner, 2026-12-11)

- **Classing rule for the parity gate:** whatever a signed-in runner does
  on the web is an app operation; Desk screens are excluded; pages reached
  only from an email link stay on the web; API-token management stays on
  the web. The functions added since the iOS plan's inventory are classed
  by that rule in the table below, for the owner to correct.
- **A second auth instance for the API host only.** The bearer plugin is
  on it and never on the web's. This rewords design 130's amendment 2,
  which had one instance and three header strips.
- **Session length:** 30 days in the app, renewed daily while in use, and
  no app session lives past one year from its sign-in, however recently it
  was used (owner, 2026-12-12). The web stays at 7 days.
- **The API's auth instance signs with a secret of its own** (owner,
  2026-12-12), `API_SESSION_SECRET`, never the web's.
- **Error titles** for the new problem codes are marked placeholders, with
  one Design ask for the words (as #1655 did for the token errors).
- **The placement scope (the iOS plan's API-04)** is this lane's last
  slice.

## A1. The parity gate (#1797)

A default-deny architecture test: every server function is exactly one of
**mirrored** (a `/v1` operation names it), **pending** (an app operation
not built yet) or **excluded** (Desk, web-only, or replaced by something
the app has instead).

- `test/architecture/api-parity-lists.ts`: `PLACES`, one row per server
  function that no operation mirrors (`"pending"`, `"desk"`,
  `{ webOnly: why }` or `{ replaced: why }`), so a function cannot be
  both pending and excluded; `IS_PARITY_COMPLETE`; and
  `OPERATION_MIRRORS` (per operation id, the functions it mirrors or why
  it has none). The table sits beside the test, not in `src/modules/api`,
  because it is data about the source tree and nothing the Worker ships
  reads it. An operation's `mirrors` moves onto its row when rows carry
  more than the read API needs (#765). It is a data table, every row the
  shape of every other, so it has an entry in `.fallowrc.jsonc`'s `ignore`
  list (owner, 2026-12-12); the rules stay in the test file, in scope.
- `test/architecture/api-parity.test.ts`: reads each `functions.ts` as
  text through `serverFunctionsIn` (the names `verification-class` uses)
  and imports the operation table. One pure function takes the functions,
  the operation ids and the table and returns every failure, so the same
  rules run over the real tree and over fixtures.

The rules:

1. A function with no place fails; so does one that has a row and that
   an operation also mirrors.
2. A row, or a `mirrors` member, that names no function fails.
3. A `desk` row on a function the Desk's gate does not guard fails.
4. Every operation has a row in `OPERATION_MIRRORS`, and a row names an
   operation that exists. A row with no mirrors says why (`mirrorsNone`):
   `meta`, and a personal token's reads, which the app's session never
   reaches.
5. The `pending` rows only shrink: one that has an operation fails (rule
   1), their count is pinned, and there are none once
   `IS_PARITY_COMPLETE` is true.

Not built yet, and why:

- **Route handlers.** `verification-class` holds the reader for them, and
  another lane is moving it into `source-text.ts` this week. The handlers
  join in a later commit on this branch, once that move is on main, with
  the iOS plan's decisions for them. Rule 3 reads the Desk's gate from the
  body's text until then, and from `classOf` after.
- **The class-match rule** (an operation's gate equals the class of the
  functions it mirrors) needs the first mirrored row, so it lands with it.

**The pin on the pending count** (owner, 2026-12-12): until session
operations can be written (after A3, and the two rulings #765 still needs
on how an operation shares a server function's body), a new runner-facing
server function has nowhere to go but `pending`. So a lane that adds one
adds its row and raises the pin by one, in a protected file the owner
labels. Once operations can be written the pin is never raised.

### The functions added since the iOS plan's inventory

The plan classed the 160 functions of 2026-11-14. Three are gone, four
moved module and keep their decision, and these 27 are new:

| function                                                                                                                        | class       | decision      | by                                                    |
| ------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------- | ----------------------------------------------------- |
| account `confirmAccessFn`                                                                                                       | sessionless | web-only      | an email link's landing                               |
| account `confirmDeletionLinkFn`                                                                                                 | sessionless | web-only      | an email link's landing                               |
| account `readDeletionLinkFn`                                                                                                    | sessionless | web-only      | an email link's landing                               |
| account `readEmailLinkFn`                                                                                                       | sessionless | web-only      | an email link's landing (see below)                   |
| account `howItWorksPageQuery`                                                                                                   | sessionless | web-only      | a page of fixed words, as the legal texts (see below) |
| auth `apiTokensQuery`                                                                                                           | unconfirmed | web-only      | token management stays on the web                     |
| auth `createApiTokenFn`                                                                                                         | verified    | web-only      | token management stays on the web                     |
| auth `revokeApiTokenFn`                                                                                                         | unconfirmed | web-only      | token management stays on the web                     |
| call `callTabQuery`                                                                                                             | unconfirmed | app operation | a runner's own Call                                   |
| closet `pasteDraftsFn`, `listDraftsFn`, `readWaitingDraftsFn`, `getDraftFn`, `addDraftFn`, `addFilledDraftsFn`, `removeDraftFn` | unconfirmed | app operation | a runner's own drafts                                 |
| enrichment `readProductLinkFn`, `linkReadQuery`                                                                                 | unconfirmed | app operation | a runner reads a shop's link                          |
| feed `piecesContextQuery`, `changePiecesAction`, `judgeBacklogKitAction`, `compactConditionsQuery`                              | unconfirmed | app operation | a runner's own kit, verdict and conditions            |
| safety `blockedCountQuery`                                                                                                      | unconfirmed | app operation | a runner's own Settings                               |
| safety `deskDomainsQuery`, `undenyDomainAction`, `unblockTakedownRequesterAction`, `sendDeletionLinkAction`                     | admin       | Desk          | the Desk                                              |

Two rows the rule does not settle on its own:

- **`readEmailLinkFn`** is the confirm link's landing as it opens, and
  the rule makes it web-only. The iOS plan had made its other half,
  `confirmEmailFn`, an app operation, for a confirm link that opens the
  app, which waits on universal links. Both are web-only now (owner,
  2026-12-12): the confirm link opens in the browser until universal
  links are decided, and the two rows move together if they are.
- **`howItWorksPageQuery`** reads only the reader's bell for a page of
  fixed words. Classed with `legalPageQuery` and `openSourcePageQuery`,
  which the plan left on the web.

## A2. The session frame (#1796)

**What changes in what design 346 states.** "The API host serves only
`GET`" becomes "each operation row names its method". The property that
statement was carrying, that a personal token only reads, is kept and
moves onto the rows: a token row's method is `GET` by its type, a table
test holds every `apiToken` row to it, and a `drn_` token presented to a
row of any other scheme is refused. Design 130's amendment 3 already says
"read-only is structural" is about `drn_` tokens only.

Revised against design 346's PR 4 (merged 2026-12-13), whose frame this
extends: `serveApi` today refuses any method but `GET` before it matches
a path, and the rows are built by `operation` (no credential) and
`tokenOperation` (`apiToken`), each row's `handle` parsing its path
parameters, then its query, then calling its `run`.

- **Method on the row** (`operations.ts`, `match.ts`, `serve.ts`). An
  open row and a session row name their method; a token row has none to
  name and is `GET`. Matching is on path, then method. A path no row has
  is `NOT_FOUND`. A path some row has, under a method none of them has,
  is `METHOD_NOT_ALLOWED` with `Allow` listing that path's methods. The
  method check moves from before the match to after it.
- **The order of a request:** path, then method (a `NOT_FOUND` or a
  `METHOD_NOT_ALLOWED` reads no body), then the row's gate, then the
  row's own parsing (path parameters, query, body), then the handler. A
  caller the gate refuses has no body read: a test hands the frame a body
  stream and fails if a refused request pulls from it.
- **A bounded body.** `body-cap.ts` gains the ceiling for `/v1/` (auth's
  8 KiB under `/v1/auth/`, the non-multipart ceiling elsewhere; nothing on
  the API side is multipart). The frame hands each row a way to read the
  body under that ceiling through `readCappedBytes`, and a row calls it
  only when it declares a body, after its path parameters and query
  parse. A row with no body schema never reads a body. The read counts the
  bytes it streams and stops at the ceiling, whatever `Content-Length`
  says or does not say. Over the ceiling is a problem,
  `PAYLOAD_TOO_LARGE` (413), not the app side's plain text, since every
  answer the API makes is JSON or a problem.
- **A body schema on the row.** A row that takes a body declares a strict
  zod object, as `params` and `query` are. A body that is not JSON, or
  that the schema refuses, is `INVALID_REQUEST` carrying each issue's
  path and zod's code: never zod's message, and never a value the caller
  sent. A test sends a sentinel value in a refused body and fails if it
  appears anywhere in the response.
- **What a handler is handed:** the parsed params, query and body, the
  session its gate read, and (A3) the caller's address, never the
  `Request`. So no path reaches a handler with a body its row did not
  declare. A body is read only when its `Content-Type` names JSON
  (`application/json`, with any parameters, in any case); any other, or
  none, is answered as a body that is not JSON, without a byte read, so a
  form or `text/plain` post is never parsed.
- **A third scheme, `session`.** A session row names its gate, one of
  `request-gates.ts`' gates that answer a runner's id (`requireUserId`,
  `verifiedUserId`, `requireUserIdBeforeTerms`, and A3's
  `requireUserIdWhileLeaving`, which sign-out names), so
  `verification-class` reads its class as it reads a server function's.
  The frame asks `ApiDeps`' session gate for that gate over the request's
  headers, inside the D1 scope and before the row's parsing. As the token
  gate does, it answers by value, a held session or a refusal, never a
  throw. The token gate and the session gate are separate cases of one
  exhaustive switch on the row's scheme: a row has one scheme, and no
  request is tried against both.
- **A credential of the other kind is refused by its shape**, before any
  lookup, with the answer an unknown credential gets on that row, so the
  answer does not say which kind was sent: a `drn_` value on a session
  row is `AUTH_REQUIRED` before the session gate is asked (a test's stub
  gate fails if it is), and a bearer that is not a `drn_` token on a
  token row is `INVALID_TOKEN` with no read, which the token gate already
  does (its parse and signature steps).
- **Session problem codes** (`lib/contracts/api-v1/problems.ts`):
  `AUTH_REQUIRED` (401, whose challenge follows the token codes': bare
  `Bearer` when no credential came), the 403s `TERMS_NOT_ACCEPTED`,
  `EMAIL_UNCONFIRMED`, `ACCOUNT_LEAVING` and `FORBIDDEN`, and
  `PAYLOAD_TOO_LARGE` (413). Titles are placeholders until Design words
  them.
- **The refusals are the codes.** The session gate's refusal is typed as
  those five codes, as the token gate's is typed as its four, so the
  frame answers it with no table of its own. The one map, from each error
  the request gates throw to its code, is in A3, where the API's gates
  are built over them: `AuthRequiredError`, `TermsNotAcceptedError`,
  `EmailUnconfirmedError`, `AccountLeavingError` and `SystemAccountError`
  (`FORBIDDEN`). Default deny: a test reads every error class
  `auth-error.ts` declares and fails on one the map does not name, and a
  throw the map does not name is the reported 500 it is today. A problem
  carries its code's fixed title, never an error's `message`.
- **Until A3, no session is held on the API side.** `apiDeps` binds the
  session gate to one that refuses every request (`AUTH_REQUIRED`), so the
  scheme fails closed in the deploy between the two slices. No row uses
  the scheme before A3.
- **What does not change:** no `Access-Control-*` header; every response
  `private, no-store`; the `Cookie` strip on the API side and the
  `Authorization` strip on the app side; the token gate, its limiter and
  its codes.
- **Not in this slice:** `Idempotency-Key`, value refusals, the
  `X-D1-Bookmark` header and `minimumAppVersion` arrive with the first
  write operation; a per-session limiter and the anonymous limiter are new
  bindings (the owner's), and land before the first data operation takes a
  session. Of A3's three rows, sign-in alone is held to a limit: Better
  Auth's own, per address (below). `GET /v1/session` and sign-out reach
  the instance through `auth.api`, which Better Auth's router limit does
  not count, so they have none yet; only a bearer whose signature
  verifies costs a D1 read, and the per-session limiter lands before the
  first data row takes a session.
  Nothing design 346's PR 5 adds (the run rows, `ETag`, each row's list of
  problem codes, the v1 contract in `docs/contracts.md`) is touched here.

Read by the security audit on 2026-12-12, before code; what it asked for
is in the points above. The revision against PR 4 went to it before code
as well. It reads the slice again when its tests are green, before the PR
ships.

## A3. Bearer sessions (#1799)

**What changes in what design 346 and design 130 state.**
`docs/architecture.md` says the app has one credential and no bearer path. After
this slice a session can be held two ways, each on its own host: a cookie
on the app's host, read by the web's auth instance, and a signed bearer on
the API's host, read by a second instance that only the API side builds.
Design 130's amendment 2 is reworded to say so.

- **`src/modules/auth/api-sessions/`**, a sub-module with its own door,
  as `auth/api-tokens/` is (`modules/api` cannot import auth's barrel,
  which reaches TanStack Start). It holds the API side's instance, built
  on first use from `createAuth` with the same database, mail, access
  gate, ban and deletion gates and hooks as the web's, and with:
  - `bearer({ requireSignature: true })`, and no `tanstackStartCookies`
    (whose cookie writes are lost outside a TanStack request);
  - a 30-day session renewed daily. The web's 7 days and daily renewal
    become explicit in its config instead of Better Auth's defaults;
  - the one-year cap: the API side's session reader refuses a session
    made more than a year ago and ends its row. It reads the row's
    `createdAt`, which no renewal moves. And a renewal never sets the
    row's expiry past `createdAt` plus one year;
  - no social provider, and `API_SESSION_SECRET` as its secret. The
    instance is not built on a secret shorter than 32 bytes, or on one
    equal to the web's or to `API_TOKEN_SECRET`, so a mis-set secret
    cannot leave two of the three on one key.
- **`createAuth`** takes the session lifetime in its config; the plugin
  list is already the caller's. **`gatesFor`** is handed the session
  reader and the instance it uses for the password checks, so the same
  gates run over either instance; `require-user.ts` hands it the web's and
  `api-sessions` the API's, and `request-gates.test.ts` pins those two
  callers by name. Beside them, `api-sessions` holds A2's map from each
  error the gates throw to its problem code, with its default-deny test,
  and answers the frame by value. **`session-once.ts`** holds a request's session by the
  credential its side reads: the `cookie` header on the app side, the
  `authorization` header on the API side.
- **The web's instance never has the plugin.** A test builds the web's
  plugin list and fails on `bearer`; another signs in through the web's
  instance and asserts no `set-auth-token` header. With the plugin absent
  and the `Authorization` strip in `dispatch.ts`, a session bearer sent to
  an app-host server function reads as signed out; the journey step
  design 130's amendment asks for is written in this slice and runs with
  the e2e suite.
- **Each transport signs with its own secret** (owner, 2026-12-12).
  Better Auth signs a session's token with the instance's secret, and the
  cookie and the bearer carry the same signed value. The API's instance
  is built with `API_SESSION_SECRET`, a secret of its own as
  `API_TOKEN_SECRET` is. So a bearer does not verify as the web's cookie,
  nor a cookie's value as a bearer, and each kind of session keeps its
  own lifetime: the transports are apart by signature as well as by the
  header strips. Unset, the API's instance is not built (`createAuth`
  already refuses an unset secret) and every row that needs it is a
  reported 500, fail closed. Two tests: a web cookie's value sent as a
  bearer to `GET /v1/session` is `AUTH_REQUIRED`, and a bearer's value
  sent as the web's session cookie reads as signed out.
- **What else an instance's secret signs**, read from Better Auth's
  source at the installed version (1.7.29), and what the API's instance
  does of each:
  - the session token's signature, in the cookie and in the bearer: the
    one thing it issues and reads;
  - the "don't remember me" cookie: written only for a sign-in that asks
    not to be remembered, and the sign-in row's body has no such field;
  - Better Auth's own email-verification tokens: neither instance issues
    one. The app confirms addresses with its own links, kept in D1 as
    hashes, and `/verify-email`, `/send-verification-email` and
    `/change-email` are closed paths;
  - the OAuth state cookie and the account-linking token: only with a
    social provider, and the API's instance has none;
  - the session-data cookie ("cookie cache") and the account cookie:
    configured on neither instance;
  - provider tokens on `account` rows: never stored
    (`withoutProviderTokens`), so nothing is encrypted.

  A reset link's token is random and kept in D1 as its hash, not signed,
  so it does not depend on which instance made it. So nothing the API's
  instance signs is read by the web's, nor the other way round. A later
  row that could change that (a sign-up or a reset from the app) re-reads
  this list first.

- **Three rows** (`operations.ts`), their schemas in
  `lib/contracts/api-v1/auth.ts`:
  - `POST /v1/auth/sign-in/email` (open):
    `src/modules/api/auth-forward.ts` builds a new request for the API
    instance, at a fixed Better Auth path the row names, never one the
    caller chose. Two things go along and nothing else of the caller's:
    the body, written again from what the row's strict schema parsed
    (never the caller's bytes), and `cf-connecting-ip` from the Worker's
    own inbound request, which Cloudflare's edge sets and which is the
    one address auth's limiter keys on. The headers it sends are a
    fixed list in code, and a test fails on any other. No `Origin` is
    sent, and the API instance trusts no origin but its own. Two things
    come back: the
    `set-auth-token` header, by an allowlist of that one name, and the
    `{ user }` body, parsed through a strict schema in the contract, not
    passed through. No `Set-Cookie` leaves the API side, and the raw
    token is in no body (a test holds both).
  - `POST /v1/auth/sign-out` (session): ends the session's row.
  - `GET /v1/session` (session): what `getSession`, `signedInQuery` and
    `optionalAccountQuery` answer the web, whose `pending` rows go.
    No other Better Auth endpoint is reachable on the API side: the
    forwarder holds an allowlist of exactly these rows' paths, and a test
    holds it against `closed-paths.ts` so the two lists cannot disagree
    about a path.
- **Refusals stay in the catalog, and say what the web's say.** Each
  refusal a forwarded row can get from Better Auth or the app's hooks
  (wrong address or password, the sign-in limit, a closed or leaving
  account) is mapped to a problem code by a table; one that is not in the
  table is a reported 500. An unknown address and a known one with the
  wrong password get the same status, code and body, and a test compares
  them. A code that says something about an account (closed, leaving,
  banned) is answered only once the password has been checked and is
  right.
- **Limits.** Sign-in keeps what the web's has: Better Auth's own limit
  per address (counted in D1, so both instances share the counters) and
  the app's count of tries per account. Tests: two addresses are counted
  apart, and an `X-Forwarded-For` the caller sends changes neither count.
- **Every ending reaches a bearer.** The token does not rotate when its
  row is renewed, so a session ends when its row does. Both instances
  keep sessions in the one table, so what ends a runner's sessions on the
  web ends their bearers too: sign-out, Sign out everywhere, a password
  reset or change (wherever it ends sessions today), a ban, the start of
  an account's deletion, and the per-account cap on sessions, which
  counts both kinds. One test per ending: after it, `GET /v1/session`
  with the old bearer is `AUTH_REQUIRED`. The one-year cap has its own:
  a session made over a year ago and used yesterday is refused, and its
  row is gone.

- **Alike answers on every session row** (the security audit, 2026-12-13).
  Sign-in answers an unknown address and a wrong password alike (above).
  `GET /v1/session`, which renews, and `POST /v1/auth/sign-out` answer
  alike, status, code, challenge and body, for a bearer whose row is
  gone, one whose signature is wrong, one whose row has expired and one
  whose row is past the one-year cap; a test compares each against the
  gone row's answer.
- **Gates by what a row writes.** None of A3's rows writes anything
  another runner sees. A later session row that does takes
  `verifiedUserId`, as the web's server function does; where its row is
  pinned is asked of the verification table's owner when that row comes.
- **What a 500 reports.** When the forwarder or a session row reports a
  500, the report names the row and the error's class, and nothing else
  of the exchange: no request or response body (so no password), no
  `Authorization` header, no `set-auth-token` (law 7). A test fails the
  forwarded call and reads what was reported. Better Auth's own logger
  and its endpoints' errors, on both instances, pass every value through
  `withoutBoundValues` before anything is written
  (`auth/auth-logs.ts`), and a refusal it answers on purpose is not
  logged. A session whose row is deleted while Better Auth renews it
  reads as none, so `AUTH_REQUIRED`.
- **Before deploy.** `API_SESSION_SECRET` is set with `wrangler secret put`
  before this slice deploys. It is a step in the deploy checklist, named
  in the PR's "Before deploy" section and in what goes to the security
  audit; no value is written anywhere.

Stops (ask before going on): Better Auth's origin check refusing a `POST`
with no `Origin` header; anything that needs `trustedOrigins` beyond the
API's host; the bearer plugin behaving differently from the above at the
pinned version.

Read by the security audit on 2026-12-12 and again on 2026-12-13, before
code; what it asked for is in the points above. It reads the slice again when its tests are
green, and its check of the deployed API host is run again after this
slice deploys, before the app ships.

## A4. The placement scope (#1799, last slice)

Sign-up decides by where a request was placed (Cloudflare's `cf`). This
slice moves that reading into a request-wide scope:
`src/modules/auth/placement/` holds the placement
(`AsyncLocalStorage`, as `lib/sql/d1-session.ts` does for D1),
`server.ts` opens it once from the Worker's own request before either
side is dispatched, and the sign-up hooks read it from the scope instead
of from the request object Better Auth hands them. A forwarded request
(A3's sign-in, later the app's sign-up) is a new `Request`, and the scope
is what carries the placement to it. A hook that runs with no scope open
refuses. A request with no `cf` (local dev) is placed nowhere, as now.
The placement is read from the request's `cf` object only, never from a
header.

**Every gate says where it places a sign-up** (the security audit,
2026-12-13). `AccessGate.signUpPlacement` is required, with no default,
so a gate built without it does not compile. The app's gate
(`account/access`' `accessGate()`) is `"from-the-request"`: the hook
reads the scope, and with none open it refuses, first, before the gate
is asked anything or a row is written. The other value,
`"none-in-tests"`, places a sign-up nowhere; it is written in `src/`
only in the type that declares it, and only `test/**` and
`acceptance/**` use it (`test/architecture/sign-up-placement.test.ts`,
which also pins the app's gate). The acceptance suite's in-process
driver, which makes accounts with no request, is one of them (API-2's
file, with its owner's OK).

Files: `src/modules/auth/placement/` (new), `src/server.ts`,
`src/modules/auth/access-hook.ts`, `src/modules/account/access/access.ts`,
`acceptance/drivers/api/account.ts`.

## Contract touches

- Schema changes needed: **none**. The session table exists.
- New route files: **none**.
- New bindings/queues/crons: **none**.
- **One new secret**, `API_SESSION_SECRET` (A3; owner, 2026-12-12). In
  A3's PR: `src/env/env.d.ts`, the Desk's deployment config
  (`src/modules/ops/desk/deployment-config.ts`), the table in
  `docs/deployment.md` §5, and a file in `docs/launch/deployment-plan/`.
  The owner sets it with `wrangler secret put` before the slice deploys,
  and the deploy step says to check it is set before deploying. No value
  is written anywhere.
- Screens implemented: **none**.
- `docs/contracts.md`: the session operations and the new problem codes
  join the v1 contract design 346's PR 5 writes (A2, A3).
- `docs/architecture.md`: the API side (A2); §Authentication (A3).
  `docs/designs/130-read-api.md`: amendment 2 reworded (A3).
- `docs/diagrams/`: the API entry's guards (A2); the session flow (A3).
- Protected paths (the `owner-approved` label): A1 two new
  `test/architecture` files and `.fallowrc.jsonc`; A3
  `request-gates.test.ts`, the table's file and, if the new door
  reports a name, `knip-doors.json`. Auth's parent door stays at its pin.

## Test plan

All vitest. The one Playwright step is named below.

- A1, `test/architecture/api-parity.test.ts` (worker): the real tree has
  no failure; it finds the functions it checks; then, over fixtures, one
  case per rule: an unclassified function, a mirrored function that
  still has a row, a stale row, a stale mirror, a `desk` row on a
  function the Desk's gate does not guard, an operation with no row, a
  row with no operation, a pending count above or below its pin, a
  pending row once complete.
- A2: `test/api/{serve,operations,problems}.test.ts` extended (method and
  path matching, the `Allow` header, the body schema, the session case of
  the switch with a stub gate, each new code; the order, with a body
  stream a refused caller must not pull from; the sentinel value that no
  `INVALID_REQUEST` echoes; a credential of the other kind refused before
  any lookup; the session gate that refuses every request until A3);
  `test/ops/body-cap.test.ts` (the `/v1/` ceilings; the problem on 413,
  for a chunked body with no length and for one longer than its
  `Content-Length`);
  a table test that every `apiToken` row is `GET` and that a `drn_` token
  on a session row is refused.
- A3: `test/auth/api-sessions.test.ts` (the error map: every class
  `auth-error.ts` declares has its code, and a title is never an error's
  message; an unsigned raw token is refused;
  a bearer passes the gate; the lifetime and the one-year cap, with a
  session at 364 days that renews only to the cap; a short secret, the
  web's, or `API_TOKEN_SECRET`'s builds no instance; the web's plugin list; each ending, then
  `AUTH_REQUIRED`); `test/architecture/request-gates.test.ts` (the two
  callers of `gatesFor`);
  `test/api/auth.test.ts` (sign-in's header and body; what the forwarder
  sends and what it takes back; an unknown address and a wrong password
  answered alike; the limits counted per address; sign-out ends the row
  and the next call is `AUTH_REQUIRED`; a request with no `Origin` is
  accepted; the forwarder's allowlist); `test/api/host-separation.test.ts`
  (no `set-auth-token` and no bearer read on the app side; a cookie
  authenticates nothing on the API side; no `Set-Cookie` leaves it; a
  cookie's value is no bearer, and a bearer's value no cookie).
  **Journey step** (Playwright, in `e2e/account/account.journey.spec.ts`):
  a session bearer sent to an app-host server function reads as signed
  out. It crosses the Worker's host switch, which no vitest test does.
- A4: `test/auth/placement.test.ts`: through `createAuth` with stubs, a
  sign-up inside a blocked scope is refused, however the request reached
  auth; one outside any scope is refused before the gate is asked
  anything, and writes no account; an unplaced scope is not blocked; two
  requests in flight at once in one isolate, placed differently, each
  see their own; no header places a request.
  `test/architecture/sign-up-placement.test.ts`: the value that places
  nowhere is written in `src/` only where its type declares it, and the
  app's gate places from the request.

## Issues

- Closes: #1797 (A1), #1796 (A3, which builds its error map; A2 is the
  rest of it), #1799 (A3 and A4).
- Opens: #1879, the Design ask for the new problem titles (and the
  405's, which stops being true once the API takes a `POST`), filed with
  A2.

## Open questions

- None open. The owner answered the pin and the confirm link's two rows
  on 2026-12-12; `howItWorksPageQuery` stands with the fixed pages
  unless the owner corrects A1's table.
