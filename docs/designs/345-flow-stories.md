# Design: 345 four flows' stories match the code (`flow-stories`)

## Problem

Diagram audits listed where the stories of four flows in
`docs/diagrams/flows/` (export, outbox, feed, public-photos) differ from the
code. A reader trusts a story in place of the code, so each is a wrong
answer waiting. This lane makes each story say what `main` does.

## Approach

Docs only: four `.c4` files and `model.c4`. Each difference is re-read
against `main` (c76943d29; `feed.c4` again after #1643), then: the story is
fixed (the default, in the audit's words where they hold); or it is already
true; or the code is wrong, and an issue in the code's area says so. No code
changes, comments included. Past fourteen steps a part moves to a
sub-story; every step keeps a resolving `// source:`.

## Contract touches

None: no schema, routes, bindings or screens. Two `model.c4` elements: the
feed's photo route and its compact Conditions line (#1000 D10, #1555 D2).

## Test plan

`npm run diagrams:check`; `diagram-sources.node.test.ts`; each view
rendered and read; `npm run diagrams:record` for the PR.

## Issues

- Closes: #996, #1217, #997, #1218, #998, #1221, #999, #1222, #1000,
  #1555, #1001, #1556, #1630, #1631, #1632.
- Opens: #1652 (an export's email grace runs from the build's start),
  #1653 (four code comments that misstate their code).

## Resolutions

"Story": the story now says what the code does.

- **`exportStory`** (#996 D2, D3, D7, D8; #1217 D7, D10, D11): story. 14 steps, unchanged;
  D3 names both buckets in one step to stay at 14.
- **`exportRecovery`** (#997 D1, D4, D5, D6; #1218 D1, D6, D12, D14, D15): story. 16 steps,
  with a new `opt` for a failed mark the dead-letter queue drops.
  #1218 D13: story (the 15 minutes run from the build's start); the code
  should run them from the write, **#1652**. #1218 D1's comment in
  `export-sweep.ts`: **#1653**.
- **`outboxStory`** (#998 D1–D7, D15; #1221 D1, D6): story. 11 steps. D1:
  the withdrawn record is now decided inside the batch. #1221 D1: the
  purge's closet has a fast path now, so it is not listed as drain-only.
- **`outboxRecovery`** (#999 D8–D14; #1222 D10, D14–D16, D18, D19): story. 16 steps,
  with the send to the sender and the sent mark drawn. #999 D14: the
  Desk's line is a total, not by kind. #1222 D19: one event a firing,
  grouped into one Sentry issue a cron a day. Comments in `outbox.ts` and
  `scheduled.ts`: **#1653**.
- **`followingStory`** (#1000 D2–D7, D9, D10; #1555 D1, D2, D4, D8): story. 9 steps.
  #1000 D2 in #1555 D2's form (the compact line is no longer awaited);
  #1000 D3 already true (Show more reads the cursor since #1355). #1000 D10:
  new sub-story `feedPhotoStory` (4 steps) and element
  `cf.app.feed.entries.photo`; the compact line gets `cf.app.feed.compactQuery`.
- **`consensusStory`** (#1001 D1, D8, D11; #1556 D10): story. 11 steps.
- **`publicPhotosStory`** (#1630 D1–D5): story. 10 steps; D3 is a new step.
- **`publicPhotosWithdraw`** (#1631 D7): story. 6 steps.
- **`publicPhotosRecovery`** (#1632 D6, D8, D9): story. 9 steps; D8 is a new
  `opt`. D6's comment in `public-photos.ts`: **#1653**.

## Open questions

None.
