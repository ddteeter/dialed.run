# Design: 378 the app's API for launch, add by link, and the Call

> Lane 33a, wave 33, PR 2. Closes #1911 (API-11a) and #1912 (API-12a).
> Plan: `docs/ios/workplan/02-api.md` §API-11a, §API-12a, §API-05b "Left".

## Problem

At launch the app must know whether a runner can use it or must finish
something on the web. Then the friends loop needs to add a piece by link and
show the Call. None of these has a `/v1` operation, and the API has no write
that creates a row yet.

## Approach

Design 374's pattern throughout: a mirrored function's body lives behind its
module's `ops/` door, and the web's server function and the `/v1` row both call
it. `account`, `onboarding`, `enrichment`, `feed`, `notifications` and `call`
gain that door.

### Paths

| id                   | method and path                         | gate                        | mirrors                            |
| -------------------- | --------------------------------------- | --------------------------- | ---------------------------------- |
| `account`            | `GET /v1/account`                       | `requireUserId`             | `ownAccountQuery`                  |
| `accountGate`        | `GET /v1/account/gate`                  | `requireUserIdWhileLeaving` | `handleGateQuery`                  |
| `accountOnboarding`  | `GET /v1/account/onboarding`            | `requireUserId`             | `requiresOnboardingQuery`          |
| `accountPreferences` | `GET /v1/account/preferences`           | `requireUserId`             | `viewerUnitsQuery`, `viewerZoneFn` |
| `startLinkRead`      | `POST /v1/link-reads`                   | `requireUserId`             | `readProductLinkFn`                |
| `linkRead`           | `GET /v1/link-reads/{readId}`           | `requireUserId`             | `linkReadQuery`                    |
| `addClosetPiece`     | `POST /v1/closet/pieces`                | `requireUserId`             | `createItemFn`                     |
| `closetPieceBands`   | `GET /v1/closet/pieces/{pieceId}/bands` | `requireUserId`             | `garmentBandCountQuery`            |
| `call`               | `GET /v1/call`                          | `requireUserId`             | `callTabQuery`                     |

### A. Launch (#1911)

- `accountGate` takes the weakest gate so that "leaving" and "needs-terms" are
  answers. One read then says what to do; the other rows refuse those runners.
- The zone is in `accountPreferences`, beside the units. The web falls back to
  the device's cookie; the app has none, so the member is left out and the app
  reads times on the phone's clock.
- `/v1/meta` gains `minimumAppVersion`, `0.0.0` until an app ships.

### B. Add by link (#1912)

- A link the web answers `unread` was not read, so the API refuses it (A-04):
  not a link is a 400 on `url`; denied is `LINK_DENIED`; over the runner's count
  is a 429 whose `Retry-After` runs to the count's reset; a failure on our side
  is a 500.
- `addClosetPiece` answers 201, `Location` and the new id only. The id is the
  one answer a repeat can give exactly, whatever changed on the piece since.
- A piece not the runner's has a record in no bands, as the web's count says.

### C. The Call (#1912)

`data` is the count or the Call, by `state`. The sentences are the engine's own.
A query value the web would drop is a 400 here.

### D. The frame's part (API-05b's "Left")

- **`repeats`**: every `POST` row says what makes its repeat safe: `header-key`,
  `natural-key` or `creates-nothing`. A test holds the list. A `header-key`
  row's `run` is handed the parsed `Idempotency-Key` and must answer `Created`;
  one that does not, or another row that does, throws. The plan's `client-id`
  waits for a row that needs it.
- **Refusals returned as values (A-04)**: the row's own function maps them in an
  exhaustive `switch`, and the row names the codes in `problems`. The plan has
  the row declare variants for the frame to map. The compiler already fails a
  variant the `switch` lacks, so a declaration would restate the type.
- **Refusals thrown**: `src/modules/api/thrown.ts` maps a class to a code, for a
  row that names that code. `test/architecture/api-thrown.test.ts` lists every
  error class in `lib` and `modules`, so a new one fails until it is placed.
- **New codes**: `LINK_DENIED` (422), and `CONFLICT` (409, a save repeated after
  its piece was deleted). Their titles are placeholders for Design (#1879), as
  the session codes' are. The 405's title still says the API only reads.
- No row here needs `PUT`, `PATCH` or `DELETE`.

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- Screens implemented: none
- Protected files: `stryker.conf.json` (the new `account/ops` folder), and
  `test/architecture/`: the parity rows and pin, `optionalUserId` as a gate the
  shared-body test knows, the new `api-thrown.test.ts`, and `module-shape.json`,
  where `npm run modules:pin` adds a `parentDoor` pin for a module first split.

## Test plan

All vitest, `worker` project.

- `test/api/account.test.ts`: each launch row, with and without a session, and
  the version.
- `test/api/add-by-link.test.ts`: a read started, found again and polled; each
  reason it is refused; a save, its repeat, a bad key, a denied link, and a
  repeat after the piece is deleted; the bands.
- `test/api/call.test.ts`: both states mapped member for member, and the query
  held to the web's.
- `test/api/operations.test.ts`, `openapi.test.ts`: the frame's new answers.

## Issues

- Closes: #1911, #1912.

## Open questions

None.
