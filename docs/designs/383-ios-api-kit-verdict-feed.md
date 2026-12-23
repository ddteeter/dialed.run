# Design: 383 the app's API for a kit, a verdict and the feed

> Lane 33a, wave 33, PR 3. For #1913 (API-13a), in the two PRs its plan names:
> the kit and the verdict (3a), then the feed's reads (3b).
> Plan: `docs/ios/workplan/02-api.md` §API-13a. Builds on designs 374 and 378.

## Problem

The friends loop is: a run arrives, the runner says what they wore, then how it
felt. None of that has a `/v1` operation, so the app can add a piece but not
wear it.

## Approach

Design 374's pattern: the bodies the web's server functions call are exported
from `feed/ops`, `onboarding/ops` and a new `safety/ops`, and each row calls the
same one.

On the wire an entry is a **kit** and its id a `kitId`, as the product says it.
A garment is a piece.

### PR 3a: paths

| id                | method and path                        | mirrors                  |
| ----------------- | -------------------------------------- | ------------------------ |
| `kitOptions`      | `GET /v1/runs/{runId}/kit-options`     | `attachContextQuery`     |
| `suggestedKit`    | `GET /v1/runs/{runId}/suggested-kit`   | `prefillForRunQuery`     |
| `runRemovals`     | `GET /v1/runs/{runId}/removals`        | `runRemovalsQuery`       |
| `attachKit`       | `POST /v1/kits`                        | `attachKitAction`        |
| `kit`             | `GET /v1/kits/{kitId}`                 | `entryDetailQuery`       |
| `submitVerdict`   | `POST /v1/kits/{kitId}/verdict`        | `submitVerdictAction`    |
| `kitSignals`      | `GET /v1/kits/{kitId}/signals`         | `bandSignalsQuery`       |
| `bandRuns`        | `GET /v1/band-runs`                    | `bandRunsQuery`          |
| `bandVerdicts`    | `GET /v1/band-verdicts`                | `verdictBandCountsQuery` |
| `closetPieceWear` | `GET /v1/closet/pieces/{pieceId}/wear` | `itemBandWearStatQuery`  |
| `accountTotals`   | `GET /v1/account/totals`               | `countInTotalsQuery`     |

Every gate is `requireUserId`, the gate each mirrored function takes. The five
band reads take the band's floor in Celsius as a query value.

### A. Attaching a kit

- **`header-key`**, because the web's own body takes a key: the plan says
  "idempotent by its natural key", but one entry per run is not enough. A repeat
  that arrives after the kit was taken back must make nothing, and only the key
  knows that (design 321).
- It answers 201, `Location` and the kit's id. A run that has a kit already
  answers that kit's id, as the web does; it never replaces the pieces.
- Another runner's run is a 404, the same as no run, so an id says nothing about
  what exists. The web's function tells the two apart by class.
- A piece that is retired, or not the runner's, is `CONFLICT`: the closet moved
  on since the picker loaded. Both answer alike. The function throws the plain
  `ForbiddenError` for this and for another's run, so the piece's refusal
  becomes a subclass, `UnusablePieceError`. The web's behaviour is unchanged.

### B. The verdict

- **`natural-key`**: the save is held to the kit's `revision`, and one that asks
  for what the kit already holds is answered as saved.
- A kit changed since is `CONFLICT`; the app reads it again.
- It answers `{ data: { id } }`, not the kit: the app reads the kit when it
  needs the new revision.
- Someone else's kit is a 404.

### C. The kit read

- The owner's members (`effort`, `revision`, each piece's `flag`) are left out
  for anyone else, as the function leaves them out.
- Photos are the app's own paths, never the stored key. The photo's row is in
  PR 3b, and the app has no build before both are out.
- Conditions have one wire shape, used by the kit, the options, the suggestion,
  the band's runs and, in 3b, the feed. It keeps the provider's credit and
  whether the reading is the runner's own.
- `kitOptions` says `weatherPending`, so the app can say the suggestion is on
  its way.
- `suggestedKit` answers `{ data: {} }` with no `kit` when there is nothing near.

- The verdict and the audience take the read API's words (`a_bit_cold`,
  `shared`), in what the app sends too.
- A removal comes as the one sentence its author is told, so the app words
  nothing itself.
- A runner's id is Better Auth's, not a ULID.
- The reads that only count or list the runner's own (the suggestion, the
  removals, the signals, the wear) answer nothing for a run, a kit or a piece
  that is not theirs, as the web's do. The rest answer 404.

### D. PR 3b: the feed

| id                | method and path                         | mirrors                       |
| ----------------- | --------------------------------------- | ----------------------------- |
| `feed`            | `GET /v1/feed`                          | `followingFeedQuery`          |
| `feedPlace`       | `GET /v1/feed/place`                    | `feedConditionsQuery`         |
| `feedConditions`  | `GET /v1/feed/conditions`               | `yourConditionsQuery`         |
| `savedConditions` | `GET /v1/feed/conditions/saved`         | `compactConditionsQuery`      |
| `kitPhoto`        | `GET /v1/kits/{kitId}/photos/{photoId}` | `routes/feed/photo.$.tsx` GET |

- A feed card and the kit read share one shape; the card adds `pieceNames`. The
  page's cursor is opaque, in the run cursor's form (a time, then an id).
- `lat` and `lng` take two decimals at most: nothing finer is sent.
- The conditions are left out when the reading is not known, and `matched` below
  the privacy floor. The summary comes as the web's sentence, and each group with
  its share (`all`, `most`, `some`), so the app holds no wording rule.
- The photo is found by its two ids, then `photoResponse` decides who sees it. No
  photo, another kit's and one not the viewer's to see are the same 404.

`fileReportAction` stays pending (API-14b): the friends build opens the web's
report form.

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- Screens implemented: none
- Protected files: `test/architecture/` (the parity rows and pin,
  `api-thrown.test.ts` for `UnusablePieceError`, and `module-shape.json` where
  `npm run modules:pin` adds or lowers a pin); `stryker.conf.json` if a new `ops`
  folder is not already in it.

## Test plan

All vitest, `worker` project.

- `test/api/kit.test.ts`: an attach, its repeat (the first kit's id, one row), a
  repeat after the kit is taken back (makes nothing), another's run, a retired
  piece, another's piece, a bad key; the options with weather, without, and
  pending; the suggestion and none.
- `test/api/verdict.test.ts`: a save and its repeat, a stale revision, another's
  kit; the kit as its owner and as another runner see it, a private kit as a
  stranger; each band read, the wear, the removals, the totals setting.
- `test/api/operations.test.ts`: the new `repeats` values.

## Issues

- Advances: #1913 (3a). 3b closes it.

## Open questions

None.
