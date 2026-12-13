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

## Contract touches

- Schema, routes, bindings, queues, crons: **none**.
- **Protected path:** the new `test/architecture/` file needs the
  `owner-approved` label (#1844).

## Test plan

- `collection-calls.node.test.ts` (vitest, `node`): no site in the suite;
  in-memory probes against the real `src/` that fail a call at top level,
  in a `describe` body, an `it.each` row, `vi.hoisted`, a `.map` callback,
  an IIFE, and a local and an imported helper called at collection; and
  quiet for test and hook bodies, an uncalled helper, `vi.fn`, a type
  import and `coreDb()`.
- The 60 moved files pass with their importers.
- **Replay:** a top-level `reviewFloorsOf(thresholds)` back in
  `moderation.test.ts` fails the scan at that line.

## Issues

- Closes: #1844. Opens: none.

## Open questions

- None. Proceeding on: following test helpers called at collection, which
  keeps the issue's exemption for every other declared function.
