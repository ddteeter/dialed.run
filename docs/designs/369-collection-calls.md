# Design: 369 a test file calls no production code while it is collected

## Problem

Vitest collects a file by running its module scope, its `describe` bodies
and its `it.each` tables. A production function called there runs before
any test, so Stryker cannot place its mutants: they are static, and each
re-runs every related test (design 363). One that hangs costs a shard about
34 worker-minutes (#1702); one that throws breaks collection, and the
mutant is recorded RuntimeError and never scored (#1703). The static budget
(#1341) counts the result per source file, but cannot name the test line
that causes it (#1844).

## Approach

**One node architecture test**, `test/architecture/collection-calls.node.test.ts`,
building the TypeScript program as `counted-plurals` does. It fails a call
or `new` whose callee is declared in a `src/` file a Mutation shard mutates,
and that runs at collection:

- at a file's top level, or in a function that runs at once: a `describe`
  body, a `vi.hoisted` or `vi.mock` factory, an iterator's callback
  (`rows.map`), an IIFE;
- inside a function declared under `test/` (in the file, or a helper it
  imports) that is itself called at collection. The issue's prototype
  stopped at declared functions; following them finds 5 more sites, all
  of the same kind (`configuredHolds()` calling `photoThresholds`).

Exempt: `it`, `test`, `before*`, `after*` and acceptance `spec` bodies; a
declared function nobody calls at collection; a callback the scan cannot
place (`vi.fn(() => …)`, `waitFor`), which in this suite always runs
inside a test.

**"Holds mutants" is derived, not listed.** The scan asks
`scripts/mutation-shards/select.ts` (`shardsOf`, `isInScope`) whether any
shard mutates the callee's file, so `src/env`'s handles (#1844's 18
`primaryCoreDb` hits) and every `functions.ts` drop out with no allowlist,
and a file that joins the ratchet joins the scan. `acceptance/` is not
read: Stryker does not run it, so it makes nothing static.

**Lands green with per-file pins that only fall** (`PINS` in the test, as
`module-shape.json` and `required-steps` do). A file over its pin fails
with its sites listed; a file under its pin fails until the pin is
lowered. Counts are per file, so moving a line does not churn the list.

**This PR also moves the issue's largest clusters**, 20 sites in 8 files,
the ones that hold the static Timeouts: `reviewFloorsOf` (moderation,
hold-notices, screening, with the thresholds read beside it), `shortId`
in `takedown-pages`' `it.each` rows (now the written-out short form, which
also observes `shortId`'s output), `parseLegalDoc` (legal and open-source
pages), `duplicatesReport` and `casesFrom`. Each becomes a function the
tests call. 104 sites in 52 files stay pinned.

## Contract touches

- Schema changes, route files, bindings, queues, crons: **none**.
- **Protected path:** the new file in `test/architecture/` needs the
  owner's `owner-approved` label (#1844).

## Test plan

- `collection-calls.node.test.ts` (vitest, `node`): the suite against its
  pins; probes typed in memory against the real `src/` that fail a call at
  top level, in a `describe` body, in an `it.each` row, in `vi.hoisted`,
  in a `.map` callback, in an IIFE, and in a local function and an
  imported `test/` helper called at collection; and quiet for `it`,
  `test`, `beforeAll`, `afterEach` and `it.each` bodies, a declared
  function called only from a test, `vi.fn`'s callback, a type import, and
  `coreDb()` (no shard mutates `src/env`).
- The eight moved files pass unchanged in what they assert.
- **Replay:** put `const reviewFloors = reviewFloorsOf(thresholds)` back at
  `moderation.test.ts`'s top level and the scan fails at that line.

## Issues

- Closes: #1844.
- Opens: a burn-down of the 104 pinned sites; `createAuth`'s 7 stay with
  #1731.

## Open questions

- None blocking. Proceeding on: pins rather than fixing all 124 first (the
  issue allows either), and following test-local helpers (the issue
  exempts declared functions; following only those called at collection
  keeps that exemption for every other one).
