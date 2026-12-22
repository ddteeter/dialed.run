# Design: 377 the app's API, first fixes

> Lane 33a, wave 33, PR 1. Closes #2064, #2034, #2035, #2071, #2072.

## Problem

Five gaps left by the app's sign-in and closet operations. The document does
not say when a refused caller may try again, a sign-in's 429 does not say it
either, and a sign-in whose answer is unusable leaves a session nobody holds.
A piece's last-worn time is when its kit was logged, and a token's piece can
read as in use when it is retired.

## Approach

- **#2064.** Design 374's PR already wrote the session rows into the document
  (methods, bodies, the session scheme, each gate's refusals). What was left is
  `Retry-After`, now a header on every documented 429.
- **#2034.** The forwarder reads the wait from the limit that refused: Better
  Auth's `X-Retry-After` per address, or the app's `until` per account. The
  frame sends it as `Retry-After`. A limit that says neither gets the token
  limiter's minute, since every 429 carries the header (D-252).
- **#2035.** When a 2xx has no bearer or no readable user, the forwarder ends
  the session by its raw token (from the bearer, or the body) and then throws.
  `endApiSessionOf` in `auth/api-sessions` does the delete.
- **#2071.** The closet's shared history read takes `runs.startedAt`. Every
  entry has a run (`run_id` is NOT NULL and the read inner-joins it), so there
  is no log-time fallback. **The web changes too**: an old run imported today
  no longer keeps a piece out of the retire suggestions.
- **#2072.** `retired` moves into `pieceCoreShape()`, so a token's piece, the
  app's piece and a paired piece all say it. Additive under D-255, so it is
  optional on a token's piece and a paired piece, and always sent.

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- Screens implemented: none
- `/v1`: `retired` on a token's piece and on a paired piece; `Retry-After` on
  sign-in's 429.

## Test plan

All vitest, `worker` project.

- `test/api/auth.test.ts`: both limits' waits through the real instance; the
  wait's parsing; the session ended for each unusable answer, with the row gone
  and another runner's kept.
- `test/api/closet-wire.test.ts`: a run a year old, logged today.
- `test/api/pieces.test.ts`: a retired piece with no date.
- `test/api/openapi.test.ts`: the header on a 429 and on no other status.

## Issues

- Closes: #2064, #2034, #2035, #2071, #2072.
- Opens: none.

## Open questions

None.
