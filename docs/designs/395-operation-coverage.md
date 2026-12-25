# Design: 395 every `/v1` operation has an acceptance spec, or a reason

> Lane 33b, wave 33. Closes #1907 (API-06b).
> Plan: `docs/ios/workplan/02-api.md` §API-06b.

## Problem

Nothing fails when an operation joins `/v1` with no acceptance spec. The HTTP
driver (design 371, B3) read one operation, `/v1/pieces`.

## Approach

**Coverage is watched, not declared.** `acceptance/hosts/coverage/operations.host.ts`
runs the HTTP hosts' specs on a transport that notes each operation that
answered with a success. It fails an operation that is neither asked nor in
`acceptance/operations-not-covered.ts`, a row there that a spec now asks, a row
for no operation, and a row with no reason. A refusal covers nothing. Neither
does the sign-in the driver sets a new runner up with, or removing the sign-in
spec would go unseen.

**The driver has two callers.** `/v1` answers a personal token and the app's
session through different operations, so the same spec runs as each:

- `token`: `pieces`, `piece`, `pieceRuns` and `runs`.
- `app`: `closet`, `closetPiece`, `addClosetPiece`, `closetPieceBands`,
  `startLinkRead`, `linkRead`, `call`, `sign-in`, `session`, `sign-out`, the
  four launch reads of the account, and design 383's kit loop: `kitOptions`,
  `suggestedKit`, `attachKit`, `kit`, `submitVerdict`, `kitSignals`, `bandRuns`,
  `bandVerdicts`, `closetPieceWear` and `feed`.

`acceptance/hosts/http/callers.ts` says which features run as which. A step a
caller cannot make stays the in-process driver's.

**Nine new specs**: a piece opens for its runner alone, a pasted link is read
once, a piece counts its bands, a runner is let in at launch, signs in and out,
counts down to the first Call, is offered a kit for a run, opens a kit, and has a
verdict count in its band. The feed's spec and the verdict's now run over HTTP as
the app. The in-process driver answers the new steps
through the web's own auth endpoints and the `ops/` doors.

Three givens several specs repeated are now steps in `acceptance/dsl/steps.ts`:
`judgedAt` (runs judged at one feel), `trainersWornOnce` and `topsJudged`.

## Not covered, and why

A row in `acceptance/operations-not-covered.ts` is one of two kinds, so a gap
cannot settle in as an answer.

- **Fixed, for good:** `meta` and `bands` answer the same words to everyone. The
  plan asks for a spec of `meta`; a spec must be able to fail against a driver
  that knows nothing (`acceptance-sabotage.test.ts`), and one of a constant
  states nothing a runner sees.
- **Waits, with the issue that brings the spec:** `closetPhoto` and `kitPhoto`, for
  a photo to upload (#2146); and `feedPlace`, `feedConditions`,
  `savedConditions`, `runRemovals` and `accountTotals`, each for a step the DSL
  does not have (#2183).

## Contract touches

- Schema, bindings, routes, screens, `src/`: **none**.
- Protected files: **none**. `.fallowrc.jsonc` gains a 65-token minimum for clones
  between test files (owner, 2026-12-22): the opening every spec has is 50 to 58
  tokens, and a setup really copied between two was 69.

## Test plan

Vitest, in the `acceptance` project: the coverage check with its own cases, and the
specs on their hosts. The check began in `test/`, where Stryker ran it, and every
spec with it, for each mutant they reach; design 282 keeps the specs out of
Stryker's run, so it moved to a host. Taking away a spec that
alone asks an operation fails the coverage test; tried by hand for the first six
new specs, not for the three in `specs/kit`.
