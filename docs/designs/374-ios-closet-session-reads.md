# Design: 374 the app's closet over /v1, the shared-body pattern, the parity gate's rest

> Lane 32a, wave 32. Closes #1797 (API-06a) and #1910 (API-10).
> Plan: `docs/ios/workplan/02-api.md` §API-06a and §API-10.

## Problem

The iOS app's first real screens are the closet: the list, one piece, and its
photo. They need `/v1` operations on the app's session that answer what the web
answers. They also set the pattern every later operation follows, so the web and
the API cannot drift (D-252, D-253). The parity gate (design 370 §A1) still
leaves route handlers out, and it has no rule tying an operation's gate to the
gates of the functions it mirrors.

## Rulings (owner, 2026-12-20, on #1910)

1. **A shared body stays where it lives.** It is the function the server
   function already calls: the module's own file, or a sub-module through its
   door. There is no `ops.ts`.
2. **The app gets rows of its own.** `/v1/closet/pieces…` on the session mirror
   the web's closet. The `/v1/pieces` token reads stay as they are. The app's
   piece extends the token piece's common members.

## Approach

**B1. The parity gate's rest (#1797).** `api-parity.test.ts` reads route
handlers through `routeHandlersIn` (now shared in `source-text.ts`) and places
each one by the plan:

- the closet photo GET is mirrored (B3);
- the feed photo GET is `pending`;
- `api/vitals.ts` is `replaced` (`POST /v1/metrics`, PLAT telemetry);
- `api/auth/$` is `replaced` by `/v1/auth/*`;
- `desk/review-photo` and `api/health` are `desk`;
- the rest are `webOnly` (signed links, Strava, previews, the request-access
  form, CSP reports, `/out`).

Rule 3 reads the Desk's gate through `classOf`. **The class-match rule:** a
session row's gate is at least as strong as each function it mirrors. The order
is no gate < `…WhileLeaving` < `…BeforeTerms` < `requireUserId` <
`verifiedUserId`. A Desk-gated function is never mirrored. `OPERATION_MIRRORS`
stays beside the test, because nothing the Worker ships reads it (open question 3).

**B2. The shared-body pattern.** `test/architecture/ops-are-shared.test.ts`
covers every server function an operation mirrors. The handler must be its gate
plus exactly one call (the `db()` handle and the validator aside). That call's
name must appear among the calls the mirroring row's `run` reaches in
`src/modules/api/` (read as text, followed through the API module's own
declarations). `listItemsFn` → `listItems` and `getItemFn` →
`getItemDetailWithPairs` already have that shape. `session` mirrors three
functions that read request headers and cannot share a body; its mirror row
says so (`answersApart: why`, a list that only shrinks).

**B3. The rows.** All three take the `requireUserId` gate, as both web
functions do.

| id            | path                                                | mirrors                      | 200                                     |
| ------------- | --------------------------------------------------- | ---------------------------- | --------------------------------------- |
| `closet`      | `GET /v1/closet/pieces` (query: the closet filters) | `listItemsFn`                | `{ data: ClosetPiece[], totalCount }`   |
| `closetPiece` | `GET /v1/closet/pieces/{pieceId}`                   | `getItemFn`                  | `{ data: ClosetPieceDetail }`, else 404 |
| `closetPhoto` | `GET /v1/closet/pieces/{pieceId}/photos/{size}?v=`  | the closet photo route's GET | the image, `ETag`, `private, immutable` |

- **Schemas** go in `src/lib/contracts/api-v1/closet.ts`. `ClosetPiece` extends
  the token piece's common members and adds group, range, effective attributes,
  record, `reading` and `photo`. `ClosetPieceDetail` adds defaults, composition,
  link detail and pairs. Times are RFC 3339, and the photo is an API path
  (`/v1/closet/pieces/{id}/photos/card?v=…`, versioned as the web's is). It
  never carries `userId` or `photoKey`. A type test pins each mapper's input to
  the service's return type.
- **The query** is derived from `closetFiltersInput`'s shape, with string to
  number or boolean coercion. The list is unbounded, as on the web.
- **The photo row** calls `getItemPhotoObject`, as the web route does. The
  frame gains one answer kind, `object` (an R2 object or body). It is served
  with the web's headers, and a 304 when `If-None-Match` matches.

**B4. The contract (after api-2 merges, then a rebase).** The assembler learns
the session scheme (bearer security, each gate's refusals) and the photo's
binary answer. `openapi/v1.json` is regenerated. The Schemathesis runner is an
npm script, run locally against these rows. Its workflow file depends on open
question 1.

## Contract touches

- Schema: **none**. Bindings, queues, crons: **none**. Routes: **none**. The
  API is served by `src/server.ts`'s dispatch.
- Screens: none on the web. Wire: three new `/v1` rows (D-255: additive).
- Protected paths (owner-approved label): `test/architecture/` (the parity
  files and the new `ops-are-shared`). A workflow file too, if open question
  1 puts it here.

## Test plan

- Worker, `test/architecture/api-parity.test.ts`: route handlers are placed. A
  fixture covers an unplaced handler, a weaker gate than a mirrored function's,
  and a Desk-gated function that is mirrored.
- Worker, `test/architecture/ops-are-shared.test.ts`: the real tree passes. A
  fixture covers a handler with extra logic, a row that never reaches the shared
  call, and a stale `answersApart`.
- Worker, `test/api/closet.test.ts`: each row over a seeded closet. Covered:
  another runner's piece answers 404 (as a made-up id does), filters, a retired
  piece, the photo's 200, 304 and 404, a personal token refused, and terms not
  accepted. Plus type pins in `test/api/closet-types.test.ts`.
- Journey: extend `e2e/account/account.journey.spec.ts`'s app-session step
  (sign in, list the seeded closet, fetch one photo with the bearer). The
  server hop and R2's bytes over the real dispatch are what only e2e shows.

## Issues

- Closes: #1797, #1910.
- Opens: anything deferred, filed as it comes up.

## Open questions (for the coordinator; building on the first option)

1. Where the Schemathesis workflow file goes (`.github/workflows/` is outside
   this lane): my PR with a grant, or 32b/32c.
2. Whether teaching the assembler the session rows (api-2 skips them) is this
   lane's. Assumed yes, since #1910's done-when needs it.
3. `OPERATION_MIRRORS` stays in `test/architecture/`, not on the rows.
