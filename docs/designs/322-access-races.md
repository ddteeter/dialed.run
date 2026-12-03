# Design: 322 access-confirm races

## Problem

Au5's two steps each have a duplicate that counts twice. Two opens of one
confirm link at once (a mail scanner and the runner, a double press) both
read the ask as unconfirmed, and both count against the address's
confirmed asks for the day (#1279, #1411: one bug, filed twice). A request
whose answer is lost, then retried, keeps a second ask, sends a second
confirm email and spends a second confirm link (#1280, law 8b). Apart from
those, `BETTER_AUTH_URL` passes with a path, a query or a fragment, and
every email link would then point at a wrong path (#1288).

## Approach

**Confirm (#1279, #1411).** `confirmAccessAsk`'s update takes
`confirmed_at IS NULL` beside the id, wrapped in `guarded()` and run with
`runGuarded()` (design 277). The count and the request's upsert sit after
it in the same batch, so an open that loses the race rolls its whole batch
back and writes nothing. It answers the same receipt, as a second open
already does. A guard before it, which only finds the ask, tells a lost
race from an ask that was swept or purged since the read. That case
answers as an unknown link.

**Request (#1280).** The form's key, minted when the form mounts
(`useIdempotencyKey`), rides in `requestAccessInput`. A new nullable
`access_asks.idempotency_key` carries it, with a unique index on
`(email, idempotency_key)`. The scope is the address, as `/takedown`'s
signed-out form is scoped to its requester's address: if a runner fixes a
typo in the address and sends again on the same mount, the corrected
address still gets its link. `requestAccess`'s batch puts the ask's insert
first, guarded on `ON CONFLICT DO NOTHING`, so a repeat rolls back with
nothing kept, counted or sent, and answers `sent`. On a real deployment
the address's count follows, then a delete of the ask that is held to the
count refusing it, so an ask past the limit is still not kept. A repeat
is also looked for on the primary before the visitor's own count
(`access`), as `/takedown` does. A retry of a visitor's fifth request is
then not refused as a sixth, and it spends none of their tries.

The marketing site's cross-site POST (`/api/access-requests`) sends no
key. It writes `NULL`, which a unique index never matches, so that path
behaves as it does today. #1462 asks the site's form to send one.

**Origin (#1288).** `isServedOrigin` also requires
`new URL(origin).origin === origin`. That refuses a path (a trailing `/`
included), a query, a fragment, user info, a default port spelled out, and
a host that is not lower-case.

Files: `account/access/access.ts`, `account/access/components/RequestAccess.tsx`,
`account/inputs.ts`, `account/functions.ts`, `auth/create-auth.ts`,
`db/schema-core.ts` and core migration 0008. No route change: the route
passes the server function through as it is.

## Contract touches

- Schema: core **0008** `add_access_ask_idempotency_key`. Additive: a
  nullable column and a unique index. Old rows hold `NULL`.
- New route files, bindings, queues, crons: **none**.
- Screens: Au5, no visible change. `verification-class.test.ts`:
  `requestAccessFn` moves from `idempotent` to `{ key: "requestAccessInput" }`.

## Test plan

All in vitest (`worker` and `ui`). No journey changes, because nothing a
runner sees changes.

- `test/account/invites.test.ts`, confirm: two confirms of one ask racing
  in one `Promise.all` count once and put one request on D7. A guard that
  misses writes nothing.
- `test/account/invites.test.ts`, request: a repeat of one key (lost
  answer, retry) keeps one ask, sends one link and counts one confirm
  link. The same key with another address keeps both. A request with no
  key (the site's) keeps every request. Past the address's limit, a keyed
  ask is still not kept.
- `test/account/inputs.test.ts`: `requestAccessInput` requires the key.
- `test/account/access-pages.dom.test.tsx`: the form sends one key, and
  sends the same key again on a retry after an error.
- `test/auth/create-auth.test.ts`: refuses a path, a trailing slash, a
  query, a fragment, user info, `:443`, and an upper-case host.

## Issues

- Closes: #1279, #1411, #1280, #1288.
- Opens: #1462, the marketing site's request form sends no idempotency
  key.

## Open questions

None. The scope choice the issue left to this design is the address (see
above).
