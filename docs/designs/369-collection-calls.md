# Design: 369 a test file calls no production code while it is collected

## Problem

A production call in a test file's module scope, a `describe` body or an
`it.each` table runs while Vitest collects the file, so Stryker cannot
place its mutants: they are static and re-run every related test (design
363). A hang costs a shard about 34 worker-minutes (#1702); a throw breaks
collection and the mutant is never scored (#1703). The static budget
(#1341) counts the result but cannot name the line (#1844).

## Approach

**One node test**, `test/architecture/collection-calls.node.test.ts`,
building the TypeScript program as `counted-plurals` does. It fails a call
or `new` into a `src/` file a Mutation shard mutates, made at a file's top
level or in a function that runs at once (a `describe` body, `vi.hoisted`
and `vi.mock` factories, an iterator's callback, an IIFE). It also follows
a function declared under `test/` that is itself called at collection: the
issue's prototype stopped there, and missed 5 sites (`configuredHolds()`).
`it`, `test`, `before*`, `after*` and `spec` bodies, other declared
functions, and callbacks it cannot place (`vi.fn`, `waitFor`) are exempt.

**"Holds mutants" is derived:** the scan asks `scripts/mutation-shards/select.ts`
(`shardsOf`, `isInScope`), so `src/env`'s handles (the issue's 18
`primaryCoreDb` hits) and `functions.ts` drop out with no allowlist.
`acceptance/` is not read: Stryker does not run it.

**Every site moves, so the check allows none** (owner, 2026-12-13: one PR).
124 sites in 60 files, each now built when a test runs: a constant becomes
a function the tests call (memoised for `createAuth`'s instance); a
`describe`'s value is set in a `beforeAll`; an `it.each` row holds the
input or a factory, or writes out a short fixed output (`01JA…XYZ0`),
which also observes it. The shared fixtures keep their exports
(`email/helpers.ts` builds the registry in `owedTo()`,
`feed/conditions-fixture.ts` makes `span` a getter). No assertion changes;
two `it.each` titles name the input instead of a computed value. The
issue's Timeout clusters (`reviewFloorsOf`, `shortId`, `parseLegalDoc`,
`duplicatesReport`, `casesFrom`) are among them; #1731 keeps the
module-scope code in `src/modules/auth`.

## Bundled: the static and unscored mutants beside it

The owner asked for one PR to buy down as much of this as is reasonable
(2026-12-13), so three neighbours ride with it.

- **#1701, `src/lib/nav-types.ts`.** The navigation table (84 of the
  file's 186 mutants static, about 226 worker-minutes on main) is built by
  `navRows()` on call, about forty small objects a navigation.
- **#1702, `src/lib/contracts/access.ts`.** Its four static Timeouts
  (the invite pattern's `u` flag, the blocked names, the closed-address
  and sign-in-limit copy) and their neighbours become functions:
  `inviteShape()`, `blockedNames()`, `regionCopy()`,
  `regionBlockedCopy()`, `addressClosedCopy()`, `signInLimitedCode()`.
  The pattern drops `u`: its alphabet and prefix are ASCII.
  `auth-copy.ts`'s Google refusals follow (`googleRefusals()`), since they
  read that copy at load. Readers call the functions; two `it.each` tables
  write the region copy out rather than call it at collection.
- **#1850, a RuntimeError mutant counts.** `budget.ts` reads each
  mutant's `statusReason`, mutator and place, holds each file in the
  shard to a pin in `static-budget.json`'s `runtimeErrors` (0 by
  default), and prints each one over with its reason, from the same
  workflow step. Pins begin at main's run 49118823533: `e2e/support/caption.ts`
  4, `e2e/support/voice.ts` 4, `scripts/diagrams/record.ts` 3. Its two
  `src/` hits are fixed instead:
  - `BulkPaste.tsx`: a test unmounts it under fake timers and expects no
    timer left, so dropping `gcTime: Infinity` fails a test rather than
    `test/dom-setup.ts`'s `afterAll`. The issue's general fix (the setup
    failing a test, not the file) is not attempted here.
  - `photos.ts`: the `true` mutant of "which guard missed" is equivalent
    (a miss of the garment's guard rolls back the key's row, so there is
    no copy's answer to find), and its only effect was an unhandled
    rejection from `?? Promise.reject(…)` that Stryker could not print.
    Any miss now asks for the copy's answer and throws "not found"
    without one, so the mutant is gone.

## Contract touches

- Schema, routes, bindings, queues, crons: **none**.
- **Protected path:** the `test/architecture/` files and `scripts/`
  need the `owner-approved` label (#1844, #1850). No workflow edit: the
  RuntimeError check rides the existing budget step.

## Test plan

- `collection-calls.node.test.ts` (vitest, `node`): no site in the suite;
  in-memory probes against the real `src/` that fail a call at top level,
  in a `describe` body, an `it.each` row, `vi.hoisted`, a `.map` callback,
  an IIFE, and a local and an imported helper called at collection; and
  quiet for test and hook bodies, an uncalled helper, `vi.fn`, a type
  import and `coreDb()`.
- The 60 moved files pass with their importers.
- `nav-types.ts`, `access.ts`, `auth-copy.ts`, `photos.ts` and
  `BulkPaste.tsx` stay at 100% under Stryker, with no static Timeout.
- `mutation-static-budget.node.test.ts`: RuntimeError mutants counted
  per file with place, mutator and first line of reason; a file over its
  pin or the 0 default fails, one under says its pin can fall, a file the
  report does not hold is not judged; the CLI fails on one and prints it.
  `static-budget.node.test.ts` holds the new pins to real, mutated files
  above 0.
- `bulk-paste.dom.test.tsx`'s new test fails with `gcTime: Infinity`
  removed.
- **Replay:** a top-level `reviewFloorsOf(thresholds)` back in
  `moderation.test.ts` fails the scan at that line.

## Issues

- Closes: #1844, #1701, #1702, #1850. Opens: none.

## Open questions

- None. Proceeding on: following test helpers called at collection, which
  keeps the issue's exemption for every other declared function.
