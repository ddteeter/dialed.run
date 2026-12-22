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

1. **Each module gets one `ops/` sub-module** (re-ruled; it supersedes "the
   body stays where it lives"). When a module gets its first `/v1` row, it
   gains `<module>/ops/`, whose door is the module's operation surface. The
   web's handler and the `/v1` row call the same name from that door. The
   shared bodies move into `ops/`; the helpers they call stay where they are.
   Parent doors never grow (their budget is 0), which is why the first answer
   could not hold: the closet's door had none of the names the app needs.
2. **The app gets rows of its own.** `/v1/closet/pieces…` on the session mirror
   the web's closet. The `/v1/pieces` token reads stay as they are. The app's
   piece extends the token piece's common members.
3. **The `api` module's fan-out is not measured**, like `dispatch`'s
   (`scripts/modules/shape.ts`): the API is glue over every module (D-252,
   design 261 ruling 10's reason).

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
stays beside the test, because nothing the Worker ships reads it (agreed with
the coordinator).

**B2. The shared-body pattern: `closet/ops/`.** `listItems` and
`getItemDetailWithPairs` leave `service.ts`, and `getItemPhotoObject` leaves
`photos.ts`, for `closet/ops/`. They keep calling `service.ts`'s helpers, as
`closet/pieces` and `closet/drafts` already do. Its door also re-exports
`isPhotoBeingChecked` and a new `photoVersion` from `photo-url.ts`. Those are
helpers, and they stay put, because the closet's components import that file
and must not reach a door that reaches `env`. The parent door loses
`listItems` and `getItemPhotoObject` (21 → 19, pin lowered); its other users
import from `closet/ops`.

`test/architecture/ops-are-shared.test.ts` covers every function an operation
mirrors. The handler is its gate plus one call to a name imported from
`<module>/ops` (the `db()` handle and the validator aside), and the mirroring
row's `run` in `src/modules/api/` calls that same name: read as text, through
the API module's own declarations. The photo route's GET is held the same way.
`session` mirrors three functions that read request headers and cannot share a
body, so its mirror row says so (`answersApart: why`, a list that only
shrinks).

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
npm script, run locally against these rows, and its workflow is the new file
below.

## Contract touches

- Schema: **none**. Bindings, queues, crons: **none**. Routes: **none**. The
  API is served by `src/server.ts`'s dispatch.
- Screens: none on the web. Wire: three new `/v1` rows (D-255: additive).
- Protected paths (owner-approved label): `test/architecture/` (the parity
  files, `ops-are-shared`, `module-shape.json`), `scripts/modules/shape.ts`,
  and `.github/workflows/api-contract.yml`.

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

## Open questions

- The Schemathesis workflow is a new file in this PR,
  `.github/workflows/api-contract.yml`, which calls `npm run api:contract`. It
  waits on the owner's grant (asked with its diff and runner cost).
- Teaching the assembler the session scheme, and emptying api-2's skip list,
  is this lane's, after the rebase (coordinator, 2026-12-20).
