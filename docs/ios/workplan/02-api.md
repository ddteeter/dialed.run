# iOS plan: the app's API and auth

This file plans the `/v1` JSON API the iOS app calls and how a runner signs in
from the app: packages API-01 to API-20, all in the web repo. `docs/ios/README.md`
is the index of the iOS plan, and `09-order.md` holds the order the packages run
in. Decision ids (D-252 to D-256, and the plan's B-, S-, A- and X- ids) are
defined in `docs/decisions.md` and `00-decisions.md`.

## Status

| id        | title                                                | status | cut       | phase |
| --------- | ---------------------------------------------------- | ------ | --------- | ----- |
| API-01    | App Attest spike                                     | open   | `ios-v1`  | P8    |
| API-02    | APNs HTTP/2 spike                                    | open   | `ios-v1`  | P8    |
| API-03    | Header-taking auth gates                             | done   | –         | –     |
| API-04    | Request placement scope                              | built  | `friends` | P1    |
| API-05a   | API skeleton, `GET` rows, personal tokens            | done   | –         | –     |
| API-05b   | Session frame                                        | built  | `friends` | P1    |
| API-06a   | Parity gate                                          | built  | `friends` | P1    |
| API-06b   | Operation coverage                                   | open   | `friends` | P1    |
| API-07a–c | OpenAPI assembler, shape, open-enum and lint tests   | built  | `friends` | P1    |
| API-07d   | Compatibility job and validation corpus              | open   | `friends` | P1    |
| API-08a   | Bearer sessions: sign in, session, sign out          | built  | `friends` | P1    |
| API-08b   | Sign-up and reset rows, bot check by host            | open   | `ios-v1`  | P8    |
| API-09a   | Per-token limiter                                    | done   | –         | –     |
| API-09b   | Session and anonymous limiters                       | open   | `friends` | P1    |
| API-10    | First session operations and the shared-body pattern | open   | `friends` | P1    |
| API-11a   | Account state for the gates                          | open   | `friends` | P1    |
| API-11b   | The rest of account, auth, email, notifications      | open   | `ios-v1`  | P8    |
| API-12a   | Add by link, units and zone, the Call                | open   | `friends` | P1    |
| API-12b   | The rest of closet, products, onboarding             | open   | `ios-v1`  | P8    |
| API-12c   | Photo uploads for a piece and an entry               | open   | `friends` | P1    |
| API-13a   | Kit, verdict and feed reads                          | open   | `friends` | P1    |
| API-13b   | The rest of feed                                     | open   | `ios-v1`  | P8    |
| API-14a   | Run read for the loop                                | open   | `friends` | P1    |
| API-14b   | The rest of runs, safety                             | open   | `ios-v1`  | P8    |
| API-15a   | Health run intake                                    | open   | `friends` | P1    |
| API-15b   | Offline replay                                       | open   | `ios-v1`  | P8    |
| API-16    | ID-token sign-up and Google                          | open   | `ios-v1`  | P8    |
| API-17    | Sign in with Apple, native and web                   | open   | `ios-v1`  | P8    |
| API-18    | App Attest build                                     | open   | `ios-v1`  | P8    |
| API-19    | Push                                                 | open   | `ios-v1`  | P8    |
| API-20    | Universal links                                      | open   | `ios-v1`  | P8    |

"Built" means built on an unmerged branch: the sessions branch
(`feat/ios-api-sessions`, #1796, #1797, #1799) or the OpenAPI branch
(`feat/ios-acceptance-http`, #1798, #1800). When both merge, the committed
`openapi/v1.json` is regenerated to carry the session rows.

## Design

### Where the API stands

The API is a second thin glue layer over the same service modules the web's
server functions call (D-252). TanStack server functions speak a private wire
format, so the app never calls them. The API is not built as TanStack server
routes either: code that imports `@tanstack/react-start/server` cannot be
imported by tests, so it would sit outside the mutation ratchet.

On main (design 346, D-230): `src/modules/api/` (`dispatch`, `serve`,
`operations`, `match`, `problems`, `meta`, `pieces`, `deps`, `rate-limit`),
contracts in `src/lib/contracts/api-v1/`, and the host registry
`src/lib/api-origin.ts` (`API_ORIGIN = "https://api.dialed.run"`). Rows on main:
`GET /v1/meta`, and `GET /v1/pieces` and `GET /v1/pieces/:pieceId`, which take a
personal `drn_` token only and carry no photo.

- **Dispatch** (`src/modules/api/dispatch.ts`) sorts each request three ways.
  The API host is `api` and loses its `Cookie` header. The configured origin's
  host is `app` and loses `Authorization`. Any other host is refused. When the
  configured origin is plain `http` on a local host (dev, e2e, the simulator),
  `/v1/…` on it is the API too. The mount reads the configured origin, never
  the request's URL, so no `https` deployment has it. The production route for
  the API host is in `wrangler.jsonc` and attached by the deploy pipeline.
- **No D1 bookmark on the API side.** The API reads each request as its own D1
  scope from the primary's bookmark (`src/modules/api/serve.ts`). The plan's
  `X-D1-Bookmark` header is not built. Add it only if a read-after-write test on
  the API fails without it.

### The operation table

One table, `src/modules/api/operations.ts`, feeds the router, the OpenAPI
assembler and the parity gate. A row has, as built: `id` (its `operationId`),
`path` (a `URLPattern` pathname with `:camelCase` parameters; the OpenAPI
document writes them `{camelCase}`), `method`, `scheme` (`none`, `apiToken` or
`session`), and strict zod schemas for `params`, `query`, an optional JSON
`body`, and `response`. Constructors: `openOperation`, `tokenOperation`,
`sessionOperation`. A session row names the request gate it asks (one of
`SessionGateName` in `src/lib/contracts/api-v1/sessions.ts`); its `run` is
handed the session that gate held. A row that takes no body never reads one.
A wrong method answers 405 with `Allow`.

`Method` is `"GET" | "POST"` today. The first row that needs `PUT`, `PATCH` or
`DELETE` adds it.

Path and method conventions (A-01, A-02), held by the spec lint:

- collections are plural kebab-case nouns; path parameters and JSON members
  are camelCase;
- no verbs in paths and no `:action` custom methods: an action is a
  sub-resource that `PUT` sets and `DELETE` clears
  (`PUT /v1/entries/{entryId}/useful`);
- `GET` and `DELETE` carry no body; `PUT` replaces the whole resource; `PATCH`
  merges the fields sent;
- a create answers `201` with `Location`, a delete `204`, and a replayed create
  answers what the first call answered;
- `/v1/auth/*` keeps Better Auth's paths (`/v1/auth/sign-in/email`), the one
  named exception.

Each package writes its path table in its design doc before code.

**Wire rules** (D-252, A-05, A-06). Times are RFC 3339 UTC strings
(`z.iso.datetime()`) on the wire; the services keep epoch seconds, and the
row's mappers convert in plain functions, not zod transforms, which
`z.toJSONSchema` cannot represent. An idempotency key travels in the
`Idempotency-Key` header; the API layer copies it into the service's existing
`idempotencyKey` body field. A list follows `/v1/pieces`'s page shape and
cursor (`src/lib/contracts/api-v1/reads.ts`); lists that are unbounded on the
web stay unbounded in v1.

**Response schemas.** Server functions return inferred types, so each mirrored
operation needs a hand-written response schema in
`src/lib/contracts/api-v1/<area>.ts`. Each is pinned to the service's return
type with a type-level test (`expectTypeOf<…>().toEqualTypeOf<z.input<…>>()`,
or `toMatchTypeOf` where the wire is a projection), so `tsc` fails when a
service's shape drifts. Reuse the existing contract schemas (`garmentSchema`,
the verdict scale) rather than restating them. This is the largest cost of the
API.

### Errors and refusals

Every non-2xx answer is an RFC 9457 problem (A-03), `application/problem+json`,
with a stable `code` clients switch on. Codes, statuses and titles live in one
table, `src/lib/contracts/api-v1/problem-table.ts`. The session codes are
`AUTH_REQUIRED`, `CREDENTIALS_REFUSED`, `ACCOUNT_UNAVAILABLE`,
`TERMS_NOT_ACCEPTED`, `EMAIL_UNCONFIRMED`, `ACCOUNT_LEAVING` and `FORBIDDEN`.
Their titles are placeholders until Design words them (#1879).

- 401 means a missing or dead session and nothing else: the app's outbox pauses
  on 401 (PLAT-05 in `03-platform.md`).
- **Refusals returned as values (A-04).** Some services return a refusal as a
  value (account deletion's `{ status: "reauth" | "wrong-password" |
"password-limited" }`). On the API a value meaning the request did not happen
  becomes a problem; a value describing a handled request (`already`, `gone`,
  `kitDiffers`) stays `200`. The row declares its refusal variants and their
  status and code; the frame maps them; the service and the web are unchanged.
  The row's success schema excludes the variants, and the type pin fails when a
  service gains a variant that is in neither.
- A thrown module error class maps to a problem through a table, with a
  default-deny test: a new error class with no row fails it.

### Sessions (D-254)

App sessions are bearer tokens on the API host only. The web stays cookie-only
and keeps its session length.

- `src/modules/auth/api-sessions/` is a sub-module with its own Better Auth
  instance (`instance.ts`), built from the same `instance-parts` as the web's,
  with three differences: `bearer({ requireSignature: true })` and no TanStack
  cookie plugin; its own secret, `API_SESSION_SECRET` (`secret.ts`), which it
  refuses to share with the web's or the personal tokens'; and the app's
  session life, 30 days renewed at most daily, never past a year from the
  sign-in (`src/modules/auth/session-life.ts`, `API_SESSION`). The web's
  `WEB_SESSION` is 7 days with no cap. It has no social provider yet (API-16
  and API-17 add them).
- The instance is built on first use, so a deployment without the secret still
  serves the web and the token rows.
- Sign-in (`src/modules/api/auth-forward.ts`) sends the API's instance a new
  request: a fixed path from `FORWARDED_PATHS`, a fixed header list (the body
  type and the Worker's own `cf-connecting-ip`, no `Origin`, no cookie), and a
  body rewritten from the parsed fields. It takes back the signed bearer
  (sent as `set-auth-token`) and the user in the contract's shape, never the
  raw session token or a `Set-Cookie`. A Better Auth refusal becomes a catalog
  code.
- Rows: `POST /v1/auth/sign-in/email` (open), `POST /v1/auth/sign-out` (gate
  `requireUserIdWhileLeaving`) and `GET /v1/session` (gate
  `requireUserIdBeforeTerms`; answers `{ user: { id, email, emailConfirmed,
hasPassword } }`; mirrors `getSession`, `signedInQuery`,
  `optionalAccountQuery`).
- `docs/architecture.md` §Authentication carries the as-built text on the
  sessions branch.

### Request placement scope

Every request runs inside a placement scope (`src/modules/auth/placement/`).
`src/server.ts` opens it with `inPlacement(request, work)` from the Worker's own
request, before dispatch to either side. The placement is read once, from
Cloudflare's `cf` on that request. Auth's sign-up hooks
(`src/modules/auth/access-hook.ts`) read it back with `requestPlacement()`, so
whatever request Better Auth is later handed, it answers from the same
placement. Each
`AccessGate` (`src/modules/account/access/access.ts`) must say how it places a
sign-up through the required `signUpPlacement`: the app's gate is
`"from-the-request"` and refuses a sign-up outside any scope; `"none-in-tests"`
is for tests and the acceptance driver only.

### The parity gate (D-253)

`test/architecture/api-parity.test.ts` holds every server function to one place
in `test/architecture/api-parity-lists.ts`: mirrored by an operation
(`OPERATION_MIRRORS`), or one row in `PLACES`, which is `pending`, `desk`,
`{ webOnly: reason }` or `{ replaced: reason }`. The pending rows only shrink,
and the test pins their count. When the last module's operations land,
`IS_PARITY_COMPLETE` turns true and no row may be pending. The classing rule
(owner, 2026-12-11): whatever a signed-in runner does on the web is an app
operation; Desk screens are excluded; pages reached only from an email link
stay on the web; personal API token management stays on the web. Placing a new
function where the rule does not settle it is a product call: ask.

Read the pending list from that file, never from this plan. The functions each
package below names are the friends loop's; the rest of a module's pending rows
belong to that module's `ios-v1` half.

### Contract pipeline (D-255)

- `src/modules/api/openapi.ts` (design 371) assembles an OpenAPI 3.1 document
  from the rows with `z.toJSONSchema`. Responses are written open (an object
  takes unnamed members, an enum any value of its type, a `oneOf` anything
  beside its members), so a shipped app reads an answer a later deploy
  extends. Requests stay closed. Discriminated unions carry a `discriminator`
  over component members; nullable is a type array.
- `openapi/v1.json` is committed and written by `npm run openapi`.
  `test/api/openapi-drift.test.ts`, `openapi-shape.test.ts`, `open-enums.test.ts`
  and `openapi-lint.node.test.ts` (Spectral) hold it.
- `GET /v1/meta` gains `minimumAppVersion` (S-05), an optional member, from a
  constant in `src/modules/api/meta.ts`. Below it, the app shows a blocking
  update screen.
- The breaking-change job (oasdiff) and the validation corpus (S-26) are
  API-07d. The generated Swift client is committed under `ios/` and built by
  PLAT-13 (`03-platform.md`); no package in this file writes Swift.

### Rate limits

A per-token limiter exists: `READ_API_LIMITER`, read only in
`src/modules/api/rate-limit.ts`, asked after the gate and keyed by the token.
The per-address bound on the API host is a zone rule (#1700), not a binding.
Sign-in is limited by Better Auth's own limiter. API-09b adds a limiter for
session rows (keyed by session after the gate) and one for sessionless rows
(keyed by `cf-connecting-ip`). Every 429 is `RATE_LIMITED` with `Retry-After`.
The IETF `RateLimit` headers are deferred.

### Health runs and offline writes (S-08, S-19, X-05, X-07, X-09)

The server side of Health intake (API-15a, `friends`) and offline replay
(API-15b, `ios-v1`). In the friends build the app writes straight to the API,
but runs still carry phone-made ids and idempotency keys.

1. **Phone-made ids.** Run creates accept an optional `runId` (ULID), and in
   `ios-v1` kit attach accepts an optional `entryId`. The id is the row's
   primary key and its idempotency key. A replay by the same user returns the
   stored row. The same id held by another user answers `409 CONFLICT` with no
   detail. An id whose ULID time is more than 24 hours ahead of server time is
   refused (400).
2. **Health intake.** `POST /v1/runs/health` records `source = "health"`. The
   body is `.strict()` and carries only: `startedAt`, `durationS`, `distanceM`,
   `indoor`, `rpe` (the workout's effort score, from which the server derives
   `effort` as for a watch file), `lat` and `lng` (the start point), and
   `externalId` (the Health workout's identifier, for de-duplication). The
   server rounds the start point to two decimals before any use or storage.
   Never sent: route, heart rate, energy, cadence, power, the writing app's
   name. The list is one constant, `HEALTH_RUN_FIELDS`, in
   `src/lib/contracts/runs.ts`.
3. **De-duplication.** A UNIQUE `(user_id, source, external_id)` index. Two
   runs of one user overlap when their `[start, start + duration]` intervals
   intersect for at least half of the shorter run. Health intake returns the
   existing run (`deduplicated: true`, its canonical `runId`) for the same
   `externalId` or an overlapping run of any source; file and Garmin imports
   return the existing run when it overlaps a Health run. The first arrival
   wins. The client rewrites its local run id when the canonical one differs.
4. **Published anonymous totals.** Health-sourced runs are not counted in
   published anonymous totals (D-256). A constant `SOURCES_IN_PUBLISHED_TOTALS`
   is applied in every aggregate that publishes them.
5. **Weather on arrival.** Every run create path, Health included, starts the
   same conditions lookup a manual run starts, from the rounded start point.
6. **The later change wins** (`ios-v1`). "Later" is the write that reaches the
   server later; the device's tap time plays no part. Verdict, tags, flags and
   audience are one unit, written whole in arrival order. An additive column
   `outfit_entries.verdict_edited_at` records the server time of the last
   accepted write; no write is refused for being older.
7. **Composite logging** (`ios-v1`). `POST /v1/log` runs create-run,
   attach-kit and submit-verdict in order; each step is replay-safe, so the
   whole is replay-safe without being atomic. When attach finds an entry with a
   different kit it answers `200` with the stored kit and `kitDiffers: true`.
   A kit naming an item retired since the app cached the closet answers
   `422 FIELD_REFUSAL` naming the item. `TERMS_NOT_ACCEPTED`, `ACCOUNT_LEAVING`
   and `AUTH_REQUIRED` are documented on every logging operation so the client
   leaves those writes queued.

## Done

- **API-03**: #1708. `src/modules/auth/request-gates.ts` (`gatesFor(headers, side,
terms?)`) and `src/modules/auth/require-user.ts`; the sessions branch adds the
  API's callers, pinned by `test/architecture/request-gates.test.ts`.
- **API-05a**: #1719 and #1872 (design 346). Built differently from the plan:
  three-way dispatch in `src/modules/api/dispatch.ts`, the host registry in
  `src/lib/api-origin.ts`, one `operations.ts` with `path`, `scheme`, `params`,
  `query` and `response` per row, and the API host's route in `wrangler.jsonc`.
- **API-09a**: #1872. `READ_API_LIMITER` and `src/modules/api/rate-limit.ts`,
  keyed by token. The per-address bound is a zone rule (#1700).

## Packages

### API-01 App Attest spike

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** a written answer, backed by a committed workerd test, to whether a
  Worker can verify an App Attest attestation and assertion with no new
  dependency.
- **Paths:** `test/attest/platform-primitives.test.ts` (new); a design doc (new).
- **Depends on:** none.
- **Steps:**
  1. In the worker test project, check whether `node:crypto`'s
     `X509Certificate` parses Apple's App Attest root and verifies a P-384
     chain signature; check WebCrypto verifies ECDSA P-256 and P-384 after a
     DER-to-raw `r||s` conversion.
  2. Decode an attestation object with a minimal CBOR decoder written for the
     test.
  3. Verify one publicly available sample attestation (licence permitting)
     through every step of Apple's list
     (https://developer.apple.com/documentation/devicecheck/validating-apps-that-connect-to-your-server)
     except the environment check.
  4. Record in the design doc which primitives work and the method API-18 uses.
- **Verification:** the test passes in the worker project.
- **Done when:** the test is committed and the doc names the method, or the doc
  records which step failed.
- **Stop and ask:** if any step fails. Fallbacks, each an owner decision: a
  server dependency for the verification; or no native sign-up, with the app
  linking to the web's sign-up.

### API-02 APNs HTTP/2 spike

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** proof that a production Worker's `fetch` reaches APNs over HTTP/2,
  with no APNs key and no device.
- **Paths:** a throwaway Worker under `scripts/spikes/` (new, deleted in the same
  PR); a design doc (new).
- **Depends on:** none.
- **Steps:**
  1. A Worker POSTs to the APNs sandbox device endpoint with a dummy token and
     no authorization, and returns APNs' status, `apns-id` and body.
  2. The owner deploys it to a throwaway `workers.dev` name, then deletes it.
  3. An APNs JSON reason (for example `MissingProviderToken`) shows the HTTP/2
     exchange happened; a connection error shows it did not.
- **Done when:** the doc records pass or fail with the raw response, and the
  throwaway code is gone from the branch.
- **Stop and ask:** before the deploy (owner step). If it fails, the fallback is
  a small HTTP/2 relay: new infrastructure and an owner decision.

### API-04 Request placement scope

- **Status:** built, unmerged (sessions branch). **Cut:** `friends`.
  **Phase:** P1.
- **Goal:** auth's sign-up hooks read the request's placement from a per-request
  scope opened at the Worker's entry, so every sign-up path answers from the
  Worker's own request (Design, "Request placement scope").
- **Paths:** `src/modules/auth/placement/` (`scope.ts`, `index.ts`),
  `src/server.ts`, `src/modules/auth/access-hook.ts`,
  `src/modules/account/access/access.ts`, `test/auth/placement.test.ts`,
  `test/auth/access-hook.test.ts`, `test/architecture/sign-up-placement.test.ts`,
  `acceptance/drivers/api/account.ts`.
- **Depends on:** none.
- **Steps (as built):**
  1. `inPlacement(request, work)` and `requestPlacement()` over
     `AsyncLocalStorage`; the placement is read once from the request's `cf`.
  2. `src/server.ts` opens the scope for every request before dispatch.
  3. The sign-up hooks read `requestPlacement()`.
  4. `AccessGate.signUpPlacement` is required: `"from-the-request"` for the
     app's gate, which refuses a sign-up outside any scope; `"none-in-tests"`
     for tests and the acceptance driver.
- **Left:** merge with the sessions branch.
- **Verification:** `test/auth/placement.test.ts` and the access-hook tests:
  a sign-up placed in a blocked region is refused `REGION_BLOCKED` on every
  sign-up path; a sign-up outside any scope is refused. `test/architecture/sign-up-placement.test.ts`:
  `"none-in-tests"` is written in `src/` only where its type is declared, and
  the app's gate places from the request. Stryker 100% on the sub-module.
- **Done when:** merged; the web's sign-up e2e is unchanged.
- **Stop and ask:** none expected.

### API-05b Session frame

- **Status:** built, unmerged (sessions branch). **Cut:** `friends`.
  **Phase:** P1.
- **Goal:** rows that take an app session and a JSON body, behind the same frame
  as the token rows.
- **Paths:** `src/modules/api/{operations,serve,dispatch,answers,session-view}.ts`,
  `src/modules/api/deps.ts` (`ApiDeps.sessionGate`, `apiBodyLimitFor`),
  `src/lib/contracts/api-v1/{sessions,problem-table,problems}.ts`,
  `test/api/{session-frame,dispatch,serve,problems,host-separation,d1-order}.test.ts`.
- **Depends on:** API-03.
- **Built:** `method` and `body` per row, `sessionOperation`, the 405 with
  `Allow`, the session gate on `ApiDeps`, the body ceiling, the session problem
  codes.
- **Left, with the first write row (API-12a or API-13a, whichever lands
  first):**
  1. `Idempotency-Key`: the frame reads the header, validates it as a ULID and
     copies it into the service's `idempotencyKey` field. A `POST` row that
     creates a row declares how it is idempotent (`header-key`, `client-id`, or
     a natural key); a test fails one that declares none.
  2. The value-refusal mapping (A-04): a row declares its variants; the frame
     maps them; the type pin covers them.
  3. The thrown-error map with its default-deny test (Design, "Errors and
     refusals").
  4. `PUT`, `PATCH` and `DELETE` in `Method`, with the first row that needs each.
  5. The 405's title, which today says the API only reads, is reworded with the
     session titles (#1879).
- **Verification:** the session-frame and host-separation suites: a cookie never
  authenticates on the API host; a bearer never authenticates a server
  function; `set-auth-token` never appears on an app-host answer.
- **Done when:** merged, and the left items land with the first write row.
- **Stop and ask:** titles are user-facing wording (Design).

### API-06a Parity gate

- **Status:** built, unmerged (sessions branch). **Cut:** `friends`.
  **Phase:** P1.
- **Goal:** every server function has exactly one place against the API, and the
  pending list only shrinks (D-253).
- **Paths:** `test/architecture/api-parity.test.ts`,
  `test/architecture/api-parity-lists.ts`.
- **Depends on:** API-05b.
- **Built:** the classing, the fixture tests (an unplaced function, a row naming
  no function, a Desk row on a function the Desk gate does not guard, an
  operation with no mirror row, pending rows once `IS_PARITY_COMPLETE`), the
  pinned pending count. `confirmEmailFn` and `readEmailLinkFn` are web-only by
  the owner's ruling (2026-12-12): confirm-email links open the browser until
  universal links (API-20) are decided.
- **Left:**
  1. Route handlers join the gate. They have verification classes in
     `test/architecture/verification-class.test.ts` already; the lists class
     functions only. The closet and feed photo GETs are pending app operations;
     `routes/api/vitals.ts` is replaced by `POST /v1/metrics`; the others are
     web-only or Desk.
  2. The class-match rule, with the first mirrored write row: an operation's
     gate must match the verification class of the functions it mirrors.
  3. Mirror data moves from `OPERATION_MIRRORS` onto the rows when the rows
     carry it.
- **Verification:** a scratch server function with no row fails the test.
- **Done when:** merged; route handlers and the class-match rule are in.
- **Stop and ask:** a function the classing rule does not settle.

### API-06b Operation coverage

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** every `/v1` operation has an acceptance spec run through the HTTP
  driver, or a named exclusion.
- **Paths:** `acceptance/drivers/http/` (from the OpenAPI branch), the shared
  specs (#1039) and their third list, a coverage test (new).
- **Depends on:** both branches merged; API-07a–c.
- **Steps:**
  1. A test reads the operation table and the specs the HTTP driver runs, and
     fails an operation with neither a spec nor an exclusion row with a reason.
  2. Specs for the rows that exist: meta, the token reads, sign-in, session,
     sign-out.
- **Verification:** removing a spec makes the test fail.
- **Done when:** the test runs in CI and every row is covered.
- **Stop and ask:** none expected.

### API-07a–c OpenAPI assembler, shape, open-enum and lint tests

- **Status:** built, unmerged (OpenAPI branch). **Cut:** `friends`.
  **Phase:** P1.
- **Goal:** `npm run openapi` writes `openapi/v1.json` from the table,
  deterministically, held by drift, shape, open-enum and lint tests.
- **Paths:** `src/modules/api/openapi.ts`, `openapi/v1.json`,
  `test/api/{openapi,openapi-drift,openapi-shape,open-enums}.test.ts`,
  `test/api/openapi-lint.node.test.ts`, `test/api/openapi-document.ts`,
  design 371.
- **Depends on:** API-05a.
- **Left:**
  1. Regenerate `openapi/v1.json` once the session rows merge; the session
     scheme joins `apiToken` as a security scheme.
  2. Run swift-openapi-generator once over the document and record that it
     accepts the open enums, the discriminated unions, nullable type arrays,
     `date-time` strings and `application/problem+json` answers. No generator
     has read the document yet. This can run with REPO-09 or PLAT-13; until it
     does, a shape the generator refuses is found late.
- **Verification:** two consecutive `npm run openapi` runs are byte-identical; a
  scratch row with a verb in its path fails the lint.
- **Done when:** merged and regenerated; the generator run is recorded.
- **Stop and ask:** if the generator cannot read the discriminator shape, before
  adding a zod-to-OpenAPI library.

### API-07d Compatibility job and validation corpus

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** a CI job that refuses a breaking change to the contract, in place
  before the first TestFlight build, which is the first installed app to lag a
  deploy (S-05, D-255); and the validation corpus the Swift client's tests
  replay (S-26).
- **Paths:** `.github/workflows/` (owner), `test/api/validation-corpus/` (new),
  `openapi/validation-corpus.json` (new).
- **Depends on:** API-07a–c.
- **Steps:**
  1. Write the job, pinned: `oasdiff breaking --fail-on ERR` of the branch's
     `openapi/v1.json` against `main`, and later against each
     `api-floor/<appVersion>` tag still at or above `minimumAppVersion`.
  2. Check, in a scratch spec, whether oasdiff flags a new response enum value.
     The open-enum test covers it either way.
  3. The corpus: authored inputs per operation, and `npm run openapi` also writes
     each input's zod verdict (accept, or the issue paths and codes). Its reader
     is PLAT-13; the corpus may land with PLAT-13's first need.
- **Verification:** a scratch PR that removes a response member fails the job.
- **Done when:** the job is applied and green on `main`.
- **Stop and ask:** the workflow is the owner's to apply, with its pinned
  install. Whether a break against `main` fails or warns before the App Store
  release is the owner's call when applying it.

### API-08a Bearer sessions: sign in, session, sign out

- **Status:** built, unmerged (sessions branch, #1799). **Cut:** `friends`.
  **Phase:** P1.
- **Goal:** the app signs in with email and password against `/v1`, holds a
  signed bearer, makes session calls, and signs out (D-254).
- **Paths:** `src/modules/auth/api-sessions/` (`instance.ts`, `gate.ts`,
  `refusals.ts`, `secret.ts`, `index.ts`), `src/modules/auth/session-life.ts`,
  `src/modules/api/auth-forward.ts`, `src/modules/api/session-view.ts`,
  `src/lib/contracts/api-v1/auth.ts`,
  `test/api/{auth,session-endings,host-separation}.test.ts`,
  `test/wrangler.test.jsonc`, design 370.
- **Depends on:** API-04, API-05b.
- **Built:** the API's own instance and secret; the three rows; the web left at
  7 days and cookie-only (this amends S-04, which had both surfaces at 30 days).
- **Left:**
  1. Merge. `API_SESSION_SECRET` is set on the Worker.
  2. Sign-in's 429 carries no `Retry-After` yet; add it (D-252) with API-09b.
  3. An e2e through the local Worker's `/v1` mount: sign in, read
     `/v1/session`, sign out, and a later call is `AUTH_REQUIRED`.
- **Verification:** an unsigned raw token is refused; a bearer from the API's
  instance never reads as a web cookie; sign-out ends the row; the cap holds a
  renewed session to a year from sign-in.
- **Done when:** merged; the e2e passes; the web's sign-in e2e is unchanged.
- **Stop and ask:** none open.

### API-08b Sign-up and reset rows, bot check by host

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** native sign-up through `/v1`, with the bot check chosen by host
  (B-06, S-09). In the friends build sign-up stays on the web.
- **Paths:** `src/modules/api/auth-forward.ts` (`FORWARDED_PATHS`),
  `src/modules/api/operations.ts`, `src/modules/account/access/access.ts`,
  tests.
- **Depends on:** API-08a.
- **Steps:**
  1. `POST /v1/auth/sign-up/email`, with the invite code and birth date in
     `x-invite-code` and `x-birth-date` headers. It signs nobody in, as on the
     web.
  2. The `AccessGate` chooses Turnstile on the app host and App Attest on the
     API host. Until API-18, the API host's verifier accepts only
     `attestation: "test"` on the local posture and refuses everything else, so
     native sign-up is closed in production and the app links to the web's
     sign-up.
  3. An age refusal on the API host is held server side on the attested-key row
     (API-18) and on device in the Keychain (PLAT-13).
- **Done when:** a local sign-up with test attestation passes; an `https`
  sign-up without attestation is refused (test).
- **Stop and ask:** D-250 keeps password reset on the web. Ask before adding a
  `request-password-reset` row; the plan had one whose link opens the browser.

### API-09b Session and anonymous limiters

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** a limiter on session rows and one on sessionless rows (S-07), and a
  `Retry-After` on every 429 (D-252).
- **Paths:** `src/modules/api/rate-limit.ts`, `src/modules/api/deps.ts`,
  `src/modules/api/operations.ts`, `wrangler.jsonc` (owner),
  `test/wrangler.test.jsonc`, `test/bindings-conformance.test.ts`,
  `test/api/rate-limit.test.ts`.
- **Depends on:** API-05b.
- **Steps:**
  1. Each row names the limiter it takes: session (keyed by session id after
     the gate), anonymous (keyed by `cf-connecting-ip`) or auth (Better Auth's
     own). Proposed binding names: `API_LIMITER`, `API_ANON_LIMITER`.
  2. A refusal answers `429 RATE_LIMITED` with `Retry-After`. Sign-in's
     Better Auth 429 gets `Retry-After` too.
  3. Both bindings go in the test config, each with one reader asserted by
     `bindings-conformance`.
- **Verification:** fake-limiter tests per class.
- **Done when:** a refused call answers the problem with 429 and `Retry-After`
  in tests, for every class.
- **Stop and ask:** two new bindings in `wrangler.jsonc` and their limits are the
  owner's.

### API-10 First session operations and the shared-body pattern

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** the first operations that mirror server functions on the app's
  session, served end to end, and the pattern every later operation follows so
  web and API behaviour cannot drift: the closet list, one piece, and the closet
  photo with a bearer.
- **Paths:** `src/modules/closet/functions.ts` (`listItemsFn`, `getItemFn`), the
  shared-body file (per question 1, new), `src/lib/contracts/api-v1/` (closet
  schemas, new), `src/modules/api/operations.ts`, `src/routes/closet/photo.$itemId.$size.ts`
  (whose module function the photo row calls), `test/api/`,
  `test/architecture/ops-are-shared.test.ts` (new), `.github/workflows/`
  (owner).
- **Depends on:** API-05b, API-06a, API-07a–c, API-08a merged.
- **Steps:**
  1. Settle the two questions below with the owner.
  2. Move `listItemsFn` and `getItemFn` bodies into shared functions; each
     server function becomes its gate plus one call; the API row calls the same
     function. `createServerFn` itself is never wrapped.
  3. Response schemas with photos, and type pins.
  4. The rows, and the closet photo GET on the API host with a bearer, calling
     the module function the web's photo route calls, with the same `ETag` and
     `private, immutable` caching. Output mappers write photo URLs as API paths;
     public photos on the public photo host are absolute and need no auth.
  5. Remove the mirrored functions from the pending list; regenerate the spec.
  6. `test/architecture/ops-are-shared.test.ts`: a server function an operation
     mirrors has a handler body that is a gate call plus one shared call,
     nothing else.
  7. Write the Schemathesis CI job (A-08) for the owner: pinned image, fixed
     seed, a seeded bearer session, against the local Worker's `/v1` mount. It
     fails on a 5xx, an undocumented status or content type, or a body that
     fails its schema. Confirm the current version and check names before
     writing it. Run it locally against these rows.
  8. e2e: sign in, list a seeded closet, fetch one photo with the bearer.
- **Verification:** `ops-are-shared` fails on a scratch handler with extra logic;
  the local Schemathesis run is green and fails on a scratch row that answers an
  undocumented status; spec drift green.
- **Done when:** the spec carries the rows; PLAT-13 can generate from it; the
  Schemathesis job is in the PR for the owner.
- **Stop and ask:** blocked on two open questions. Do not pick.
  1. **Where shared operation bodies live.** The plan's rule (Q-01) was one
     `ops.ts` per module, `src/modules/<module>/ops.ts`. It predates design
     261's sub-modules and narrowest-door rule. Options: (a) one `ops.ts` per
     module beside `functions.ts`; (b) each shared body in the sub-module that
     already holds the code it calls (for the closet, `closet/` or
     `closet/pieces/`), exported through that sub-module's door. The answer
     sets the `ops-are-shared` test's shape and the module ratchet's counts.
  2. **One closet read or two.** `/v1/pieces` and `/v1/pieces/:pieceId` serve
     personal tokens today, with no photo, and are classed as token reads that
     mirror no server function. Options: (a) the same rows also take the app's
     session (two schemes on one row) and gain a photo member, so they mirror
     `listItemsFn` and `getItemFn`; (b) separate session rows for the app (for
     example `GET /v1/closet/items`), leaving the token reads as they are. The
     answer also names the photo path.
     Also owner steps: the Schemathesis workflow and its pinned image.

### API-11a Account state for the gates

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** the reads the app's root gate needs at launch so it can send a runner
  to the web when the account is not ready, and the minimum app version.
- **Paths:** `src/modules/account/functions.ts`, `src/modules/onboarding/functions.ts`,
  the shared-body files (per API-10), `src/lib/contracts/api-v1/` (new schemas),
  `src/modules/api/operations.ts`, `src/modules/api/meta.ts`,
  `src/lib/contracts/api-v1/meta.ts`, tests.
- **Depends on:** API-10.
- **Steps:**
  1. Path table in the design doc.
  2. Rows for `handleGateQuery` (no handle yet), `requiresOnboardingQuery`
     (onboarding not finished) and `ownAccountQuery` (the confirm-email state
     beyond `/v1/session`'s `emailConfirmed`). The friends build hands each off
     to the web: handle, onboarding and sign-up stay there.
  3. Terms and leaving need no new row: every session row gated by
     `requireUserId` already refuses with `TERMS_NOT_ACCEPTED` or
     `ACCOUNT_LEAVING`, and the app opens the web for both. `termsPromptQuery`,
     `acceptTermsFn`, `leavingQuery` and `keepAccountFn` stay pending for
     API-11b.
  4. `minimumAppVersion` in `GET /v1/meta`, an optional member from a constant
     in `src/modules/api/meta.ts`.
- **Verification:** per row: a missing session is refused with the right code,
  the gate class is enforced, invalid input is `INVALID_REQUEST`, output parses.
- **Done when:** the three leave the pending list; `/v1/meta` carries the
  version.
- **Stop and ask:** none expected.

### API-11b The rest of account, auth, email, notifications

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** every pending `account`, `auth`, `email` and `notifications` row has
  an operation, plus `POST /v1/metrics`.
- **Paths:** those modules' `functions.ts`, the shared-body files,
  `src/lib/contracts/api-v1/`, `src/modules/api/operations.ts`, tests.
- **Depends on:** API-11a.
- **Steps:**
  1. Path table in the design doc; per function, the shared body, schema, pin,
     row, golden test and corpus inputs; remove it from the pending list.
  2. `requestDeletionFn` declares its refusal variants (A-04): `reauth` and
     `wrong-password` are 403 `REAUTH_REQUIRED` and `WRONG_PASSWORD`;
     `password-limited` is 429 `RATE_LIMITED` with `Retry-After`.
  3. `POST /v1/metrics` (native-only) hands MetricKit summaries to the sink the
     web's vitals route uses; the payload schema is set with PLAT-07b.
- **Done when:** no pending row left for these modules.
- **Stop and ask:** a function the classing rule does not settle.

### API-12a Add by link, units and zone, the Call

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** the operations the friends loop needs to add one piece by pasting a
  link, show a piece's detail, and read the Call, beyond API-10's closet reads.
- **Paths:** `src/modules/enrichment/functions.ts`, `src/modules/closet/functions.ts`,
  `src/modules/feed/functions.ts`, `src/modules/notifications/functions.ts`,
  `src/modules/call/functions.ts`, the shared-body files,
  `src/lib/contracts/api-v1/`, `src/modules/api/operations.ts`, tests.
- **Depends on:** API-10; API-05b's left items for the first write.
- **Steps:**
  1. Path table in the design doc.
  2. Link read: `readProductLinkFn` (a `POST` that starts the read) and
     `linkReadQuery` (poll it).
  3. Save: `createItemFn`, idempotent by `Idempotency-Key` (law 8b).
  4. Piece detail and its context: `garmentBandCountQuery`, `viewerZoneFn`,
     `viewerUnitsQuery`.
  5. The Call: `callTabQuery`.
  6. Single-link add does not use drafts; bulk paste is API-12b.
- **Verification:** golden tests per row; a `createItemFn` replay with the same
  key returns the first piece; spec drift green.
- **Done when:** these leave the pending list.
- **Stop and ask:** none expected.

### API-12b The rest of closet, products, onboarding

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** every remaining pending `closet`, `products`, `onboarding` and
  `enrichment` row: drafts (bulk paste), edit, retire, delete, product
  corrections, onboarding and settings.
- **Depends on:** API-12a.
- **Steps:** as API-11b. The photo functions are API-12c's.
- **Done when:** no pending row left for these modules.
- **Stop and ask:** none expected.

### API-12c Photo uploads for a piece and an entry

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** the app adds, replaces and removes a closet piece's photo, and adds
  and removes a kit's photos, on its session; and the generated contract carries
  the photo limits PLAT-06 reads.
- **Paths:** `src/modules/closet/functions.ts`, `src/modules/feed/functions.ts`,
  the shared-body files (per API-10), `src/modules/api/operations.ts`,
  `src/modules/ops/edge/body-cap.ts`, `src/lib/contracts/api-v1/`,
  `src/lib/photo-constraints.ts` and `src/lib/photo-pipeline.ts` (read, not
  copied), tests.
- **Depends on:** API-10; API-12a (the first write with an `Idempotency-Key`);
  API-13a (the attach that makes the entry).
- **Covers four server functions**, and no others:

  | function                                       | what the web does with it                                                          |
  | ---------------------------------------------- | ---------------------------------------------------------------------------------- |
  | `uploadPhotoFn` (`closet/functions.ts`)        | sets a piece's one photo; a second upload replaces it                              |
  | `removePhotoFn` (`closet/functions.ts`)        | removes the photo the runner was shown, named by its `photoKey`                    |
  | `uploadPhotoAction` (`feed/functions.ts`)      | adds one photo to an entry, up to `maxPhotosPerEntry`; called only while attaching |
  | `deleteEntryPhotoAction` (`feed/functions.ts`) | removes one of the runner's own entry photos                                       |

- **Steps:**
  1. Path table in the design doc. A photo's removal is a `DELETE` with no body,
     so the design says how the row carries the `photoKey` that stops a late
     retry from removing a newer photo.
  2. A multipart row kind. The API reads JSON bodies only today, under a 1 MB
     ceiling outside `/v1/auth/` (`apiBodyLimitFor`). The higher ceiling applies
     to the multipart rows alone, is derived from `maxPhotoBytes`, and the body
     is still read only after the row's gate. Every other row keeps its ceiling.
  3. The four rows, with the same fields and parse functions as the web and the
     key in `Idempotency-Key`. They keep the web functions' verification class
     (`unconfirmed`).
  4. The refusals the web puts in words are problems the app can tell apart: the
     day's uploads are used up, earlier photos are still being checked, the kit
     already has its four, and a file that is the wrong type, too large or not
     readable. A new problem code is additive.
  5. The limits in the generated contract, each derived from its web constant:
     `allowedPhotoTypes`, `maxPhotoBytes`, `maxPhotosPerEntry` and
     `photoLongEdge`. The design names where they sit in the spec.
  6. Remove the four from the pending list; regenerate the spec.
- **Verification:** golden tests per row, the multipart ones with a real JPEG
  fixture; an upload replayed with its key answers with the first photo and
  stores nothing; a fifth photo is refused; another runner's piece or entry
  answers 404; a body over the ceiling is a 413 on a multipart row, and a JSON row
  still refuses one over 1 MB; a request with no session is refused before its
  body is read; a contract test pins each limit to its constant.
- **Done when:** the four leave the pending list; the limits are in the spec; a
  second-model review of the diff is answered, since this is a new write path
  with its own body limit.
- **Stop and ask:** a limit that has to differ from the web's.

### API-13a Kit, verdict and feed reads

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** attach a kit to a run, give a verdict, and read the feed and
  conditions, on the app's session. Two PRs: writes, then reads.
- **Paths:** `src/modules/feed/functions.ts`, `src/modules/onboarding/functions.ts`,
  `src/modules/safety/functions.ts`, the shared-body files,
  `src/lib/contracts/api-v1/`, `src/modules/api/operations.ts`,
  `src/routes/feed/photo.$.tsx` (whose module function the photo row calls),
  tests.
- **Depends on:** API-10; API-05b's left items.
- **Steps:**
  1. Path table in the design doc.
  2. Kit: `attachContextQuery`, `prefillForRunQuery`, `bandRunsQuery`,
     `attachKitAction` (idempotent by its natural key, one entry per run).
  3. Verdict: `entryDetailQuery`, `submitVerdictAction`, `bandSignalsQuery`,
     `verdictBandCountsQuery`, `itemBandWearStatQuery`, `countInTotalsQuery`,
     `runRemovalsQuery`.
  4. Feed: `followingFeedQuery` (its existing cursor, opaque on the wire),
     `feedConditionsQuery`, `yourConditionsQuery`, `compactConditionsQuery`,
     and the feed photo GET with a bearer.
  5. The friends build's Report row opens the web's report form, so
     `fileReportAction` stays pending (API-14b).
- **Verification:** golden tests; a cursor round trip over two pages; an attach
  replayed returns the first entry.
- **Done when:** these leave the pending list.
- **Stop and ask:** none expected.

### API-13b The rest of feed

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** every remaining pending `feed` row: Useful, follow, search,
  profiles, entry edits, changing pieces, the verdict backlog. The photo
  functions are API-12c's.
- **Depends on:** API-13a.
- **Steps:** as API-11b. Actions are sub-resources (`PUT` and `DELETE
/v1/entries/{entryId}/useful`). `followAction` and `setUsefulAction` keep the
  `verified` class.
- **Done when:** no pending `feed` row left.
- **Stop and ask:** none expected.

### API-14a Run read for the loop

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** the run read the attach screen and the run card need.
- **Paths:** `src/modules/runs/functions.ts` (`getRunSummaryFn`), the shared-body
  files, `src/lib/contracts/api-v1/`, `src/modules/api/operations.ts`, tests.
- **Depends on:** API-10. Lands with API-15a.
- **Steps:** the `getRunSummaryFn` row, with its conditions status, so the app
  shows conditions as pending until they arrive; anything else the run card
  reads, named in the design doc.
- **Done when:** the row is in the spec and leaves the pending list.
- **Stop and ask:** none expected.

### API-14b The rest of runs, safety

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** every remaining pending `runs` and `safety` row: run lists, manual
  and file runs, import status, report, block.
- **Depends on:** API-14a.
- **Steps:** as API-11b. `startFileImport` is multipart. Whichever of API-11b to
  API-14b lands last sets `IS_PARITY_COMPLETE`.
- **Done when:** `api-parity.test.ts` passes with no pending row.
- **Stop and ask:** none expected.

### API-15a Health run intake

- **Status:** open. **Cut:** `friends`. **Phase:** P1.
- **Goal:** `POST /v1/runs/health` records a run from Apple Health with a
  phone-made id, the strict field list and de-duplication (Design, "Health runs
  and offline writes", items 1 to 5; D-256).
- **Paths:** `src/lib/contracts/runs.ts` (`runSources`, `HEALTH_RUN_FIELDS`,
  `SOURCES_IN_PUBLISHED_TOTALS`), `src/modules/runs/service.ts`, an overlap
  rule file in `src/modules/runs/` (new), `src/db/schema-core.ts` and a core
  migration, `src/modules/api/operations.ts`, `test/idempotency.test.ts`,
  `test/api/` (new tests).
- **Depends on:** API-14a; API-05b's `Idempotency-Key`; the schema protocol's
  stop.
- **Steps:**
  1. Design doc first. It lists every aggregate that publishes anonymous totals.
     It answers whether Health intake is its own path or `submitManualRun` with
     a new source. It reconciles the overlap rule with the existing duplicate
     guard (`duplicateRunWhere` in `runs/service.ts`).
  2. `health` joins `runSources`; `external_id` column and the UNIQUE
     `(user_id, source, external_id)` index (expand only).
  3. Phone-made `runId` on the create, with the 409 and future-time rules.
  4. The strict body and the rounding.
  5. The overlap rule, on Health intake and on file and Garmin imports.
  6. `SOURCES_IN_PUBLISHED_TOTALS` in every listed aggregate.
  7. The conditions lookup on arrival.
- **Verification:** (a) the same workout from two devices is one run; (b) a file
  import overlapping a Health run returns the Health run; (c) a body with an
  extra field, for example heart rate, is refused; (d) a start point with four
  decimals is stored with two; (e) a Health run changes no published total;
  (f) another user's `runId` answers 409; (g) a create replayed three times
  yields one run.
- **Done when:** all green; spec regenerated.
- **Stop and ask:** `health` in `runSources` is a contract change and the column
  and index are a schema change (`.claude/rules/schema.md`). Also: if excluding
  Health from an aggregate changes a number the web already shows; whether the
  in-app conditions consensus counts Health runs, which D-256 does not settle;
  any change to the field lists.

### API-15b Offline replay

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** the server side of the offline queue (Design, "Health runs and
  offline writes", items 6 and 7).
- **Paths:** `src/modules/feed/entries/`, `src/modules/feed/attach/`,
  `src/db/schema-core.ts` and a core migration, `src/modules/api/operations.ts`,
  tests.
- **Depends on:** API-12c, API-13b, API-14b, API-15a.
- **Steps:**
  1. Read `src/modules/feed/entries/entries.ts` first: confirm the verdict write
     is a plain overwrite.
  2. Phone-made `entryId` on kit attach.
  3. Arrival-order writes for the verdict unit; additive `verdict_edited_at`.
  4. `POST /v1/log`; `kitDiffers`; the retired-item refusal (check what attach
     throws for a retired item today).
  5. Entry photos follow through API-12c's operation, naming the `entryId` and
     keyed by `Idempotency-Key`.
- **Verification:** a `log` replayed three times yields one run and one entry; a
  phone verdict replayed after a web edit replaces it, and a web edit arriving
  after replaces that; a retired item answers 422 naming it.
- **Done when:** all green; spec regenerated.
- **Stop and ask:** the column is a schema change.

### API-16 ID-token sign-up and Google

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** native social sign-up and sign-in with an ID token, carrying the
  invite and age checks, and Google sign-in from the app.
- **Paths:** `src/modules/auth/access-hook.ts`, `src/modules/auth/api-sessions/instance.ts`,
  `src/modules/auth/create-auth.ts`, `src/modules/api/auth-forward.ts`,
  `test/auth/` (new tests).
- **Depends on:** API-08b.
- **Steps:**
  1. A social sign-up is named `"social"` in `signUpKind`, whatever the
     provider.
  2. On `/sign-in/social` carrying `idToken`, the create hooks read the invite
     code and birth date from `x-invite-code` and `x-birth-date`, as the email
     path does. The redirect flow keeps reading OAuth state.
  3. The API's instance gains Google, with `clientId` holding the web and iOS
     client IDs. `POST /v1/auth/sign-in/social` takes an ID token only.
  4. A test social provider with a fake key set, enabled only on the local
     posture (check whether Better Auth supports a custom ID-token verifier;
     if not, a stub provider passed to `createAuth` in tests only).
- **Verification:** an ID-token sign-up with valid headers creates the account;
  without the invite header it is refused `INVITE_MISSING`; an under-age birth
  date is refused; the redirect flow still reads OAuth state; the placement
  scope applies; the test provider cannot be enabled on `https` (test).
- **Done when:** those tests are green and an e2e signs up and in through the
  test provider on `/v1`.
- **Stop and ask:** the iOS OAuth client ID is an owner step.

### API-17 Sign in with Apple, native and web

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** Sign in with Apple on the web and from the app, and Apple tokens
  revoked at account deletion
  (https://developer.apple.com/documentation/signinwithapplerestapi/revoke_tokens).
- **Paths:** `src/modules/auth/` (provider config, a client-secret file, new),
  `src/modules/auth/api-sessions/instance.ts`, `src/modules/account/data/`
  (deletion), the web sign-in and sign-up components,
  `src/modules/ops/edge/security-headers.ts`, `public/_headers`, tests.
- **Depends on:** API-16; the paid Apple Developer account (organisation
  enrolment).
- **Steps:**
  1. The client secret is an ES256 JWT minted at run time from the key secret
     and cached, so it never silently expires.
  2. Provider config with both audiences (Services ID and bundle ID);
     `https://appleid.apple.com` joins `trustedOrigins` and CSP `form-action`.
  3. A web button, worded by Design.
  4. At deletion the app sends a fresh `authorizationCode`; deletion exchanges
     it and revokes. If revocation fails, deletion proceeds and the answer names
     Apple's manual page (https://support.apple.com/en-us/102571).
  5. Check on a preview deployment that the web's `form_post` callback
     completes.
- **Done when:** both sign-ins create one account for the same Apple ID;
  deletion calls revoke in a test.
- **Stop and ask:** the Services ID, key, return URL and private relay setup are
  owner steps; stop if the `form_post` callback fails.

### API-18 App Attest build

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** native sign-up and access requests in production carry a valid App
  Attest assertion (B-06), and fail closed (S-09).
- **Paths:** `src/modules/attest/` (new), `src/modules/account/access/access.ts`,
  `src/modules/auth/access-hook.ts`, a core migration (`attest_challenges`,
  `attested_keys`), `src/modules/api/operations.ts`, `test/attest/` (new).
- **Depends on:** API-01, API-08b; the paid Apple Developer account.
- **Steps:**
  1. `GET /v1/attest/challenge` and `POST /v1/attest/keys`, verified by
     API-01's method against Apple's list.
  2. Sign-up and `requestAccessFn` carry `X-Attest-Key` and
     `X-Attest-Assertion`; the server checks the signature, a rising counter and
     the challenge, then advances the counter.
  3. The age refusal is stored as `refused_until` on the key row.
  4. Fixtures: one development attestation and assertion recorded from a real
     device (key id and public key only), with a tampered variant per check.
- **Done when:** production API-host sign-up requires a valid assertion; the
  local test mode is unreachable on `https` (test).
- **Stop and ask:** new tables (schema protocol); recording fixtures needs an
  on-device run on an iPhone; stop if real attestations fail verification.

### API-19 Push

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** every bell notification kind can reach a registered iPhone through
  APNs (X-02, X-08).
- **Paths:** `src/modules/push/` (new), `src/modules/notifications/`,
  `src/lib/contracts/` (notification kinds and push text, new),
  `src/modules/ops/outbox/`, `src/modules/email/` (settings),
  `src/modules/account/purge/`, the ban path in `src/modules/safety/runners/`,
  a core migration.
- **Depends on:** API-02, API-11b; the paid Apple Developer account.
- **Steps:**
  1. Tables `push_devices` and `push_preferences`; `PUT` and
     `DELETE /v1/push/devices/{token}` (idempotent by token, with
     `environment`, `appVersion` and `healthAuthorized`). Sign-out, session
     revocation, purge and ban delete a user's devices.
  2. The notification kinds become one zod enum in `src/lib/contracts/`.
     `content_removed` and `content_hidden` cannot be switched off;
     `content_kept` and `report_kept` default off. The notification settings
     read and save gain the push switches.
  3. A `push` outbox kind written in the bell row's batch, with a duplicate bell
     row writing no push.
  4. The APNs client with an injected transport, a cached provider JWT, and
     response handling (410 disables a device).
  5. Lock-screen text is generic per kind and names no subject; the app shows
     detail after unlock.
  6. `strava_reminder` is skipped for a user with an active device whose
     `healthAuthorized` is true (S-13).
- **Done when:** a bell row on a seeded account pushes to a device; a 410
  disables the device row.
- **Stop and ask:** the APNs key secrets; the per-kind text is owner-written;
  new tables; stop if the production send fails after API-02 passed.

### API-20 Universal links

- **Status:** open. **Cut:** `ios-v1`. **Phase:** P8.
- **Goal:** the Apple app site association file is served, so shared kit and
  profile links open the app (S-11)
  (https://developer.apple.com/documentation/xcode/supporting-associated-domains).
- **Paths:** a builder in `src/modules/ops/` (new), `src/server.ts`, a test
  (new).
- **Depends on:** API-05a; the paid Apple Developer account (Team ID and bundle
  ID).
- **Steps:**
  1. Build the JSON from one app-id constant; serve
     `/.well-known/apple-app-site-association` on the app host before TanStack,
     as `application/json`, with no cookie. `webcredentials` lists the app.
  2. Components: `/kit/*` and `/@*`; exclude `/account/reset*`, `/desk/*`,
     `/api/*`, `/takedown*` and `/account/unsubscribe*`.
  3. Signed out, the app opens a shared link in the in-app browser; signed in,
     it opens the native screen.
- **Done when:** tapping a `/kit/<id>` link on a device opens the app.
- **Stop and ask:** whether confirm-email links (`/account/verify`) open the app
  is open: the owner's ruling keeps them on the web for now.
