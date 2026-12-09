# Design: 363 mutation cost: a static-mutant budget, lazy schemas

> Wave 29, lane 29d. #1665 parts 2 and 3 (#1341, #570, #905), #1668, and
> the lint half of #1679. Three PRs: **PR 1** (the lint, place-name, the
> flips) and **PR 2** (the safety and garments builders) ship in order;
> **tooling** (workflow, budget, `stryker.conf.json`, `dependabot.yml`)
> merges last in the wave.

## Problem

Static mutants set a cold run's cost. Measured on main's run 47865530250 (the
newest green, 46 shard reports, each mutant's own `static` flag):
5,113 of 43,515 mutants are static. In the slow shards that is
nearly all the time: summed `duration` of static mutants is 267 of 268
worker-minutes in `lib/contracts/garments`, 242 of 243 in
`lib/place-name`, and 310 of 315 in `lib/contracts/age`.

| file                            | static | static worker-min |
| ------------------------------- | ------ | ----------------- |
| `src/lib/contracts/garments.ts` | 129    | 253               |
| `src/lib/place-name.ts`         | 77     | 242               |
| `src/lib/nav-types.ts`          | 84     | 211               |
| `src/lib/contracts/access.ts`   | 22     | 191               |
| `src/modules/safety/inputs.ts`  | 130    | 69                |

## 1. The lockfile rule (#1665 part 2): unchanged

**Owner, 2026-12-07: a change to `package.json` or `package-lock.json`
keeps running every shard.** No new code. The alternative was a rule
that runs only the shards whose code loads a changed package. It would
hide nothing, but it would save little. Of the last 11 Dependabot group
PRs, the development, cloudflare and tanstack groups (9) each held a
package every test loads (vite, a vite plugin, `@playwright/test`,
`@testing-library/*`). Those PRs would still run every shard, and the
rule would cost about 150 lines to maintain. The table is on #1665.

**The gap #1665's follow-up named** is covered by the same rule. The
browser tests fetch `/mediapipe/wasm`, which `stage:mediapipe` copies
out of `@mediapipe/tasks-vision`, and the import graph cannot see that
read. A bump of the package changes the lockfile, so every shard runs.
The package is in `dependencies`, so the bump also changes the digest,
and every shard runs cold.

## 2. The static budget (#1341, #1665 part 3)

**Measured, not estimated.** An AST count of module-scope literals,
#1341's proposal, was tried against the report. Over 793 files its
absolute error was 3,113 against 5,113 real statics.
A mutant is static when any code runs it at load: another module's
module scope, or a test file's top level or `describe` body. One
example: `call/scorer/personal.ts` counts 1 and has 98. So the check
reads Stryker's own `static` flag, which is stable from run to run
(identical in two main runs). Static **minutes** varied up to 4.5×
between the same two runs, which makes them a flaky gate. They are
reported but not gated.

- `scripts/mutation-shards/budget.ts`: per-file and per-shard static
  counts from a shard's report, checked against
  `scripts/mutation-shards/static-budget.json`. Its defaults are 20 per
  file and 100 per shard. Its pins cover today's files and shards above
  those, at today's counts. **A pin only falls.**
- The `mutate` job runs it after Stryker, so a PR that adds static
  mutants fails its own shard, not main 4 hours later. The job summary
  lists the shard's static minutes.
- `test/architecture/static-budget.node.test.ts` reads
  `stryker.conf.json`: every pin names a shard or a file in that
  shard's scope and sits above the default. A fixed file drops its pin.

## 3. Lazy schemas (#570, #905)

Design 283's pattern: function declarations that build fresh on every
call. Not cached, not `z.lazy`, not arrow consts. A builder that any
module calls at load is static again, so the module-scope composers
convert too. The cascade stops at `functions.ts` and routes, which no
vitest test loads.

- `place-name.ts`: the regex and the tables go behind function
  declarations. Self-contained.
- `safety/inputs.ts`: every schema becomes a builder. Callers are
  `safety/functions.ts`, three route search validators, and tests.
- `garments.ts`: the account forms' schemas (sign-in, sign-up, reset,
  change password and email, deletion, the handle), the coordinates and
  the group tables become builders, and so do the 13 composers that
  built on them at load (account, feed, onboarding, runs, safety, and
  `lib/contracts`' city lookup, runs and takedown). Types become
  `z.infer<ReturnType<typeof x>>`. The tuples and `as const` tables
  stay: Stryker makes no mutants of them at all.
- **Measured, and changed from the plan:** the garment union
  (`garmentBase`, `layered`, `garmentSchema`) stays built at load. One
  build costs about 0.55 ms, and `garment-fields` derives from it the
  lookups the closet calls per field and per row (`hasGarmentAttribute`,
  `garmentTypeOf`): built per call, that is about 55 ms per form render
  and 110 ms of Worker CPU for a 200-row closet page. Caching it would
  count only a file's first test as covering its mutants (design 283).
  So its mutants stay static. Making them not static needs the
  per-category attribute lists as `as const` data that both the union
  and `garment-fields` read, which is a contract change; it is left for
  its own issue.
- `stryker.conf.json`'s comments say so (tooling PR).

## 4. #1668 and #1679

- **#1668, measured:** every flip is the Stryker test runner
  crashing, not a test. Its reason, in both main runs, is
  `@cloudflare/vitest-pool-workers`' "Message sent to Worker before
  initialisation", thrown from vitest's `cancelCurrentRun`. Stryker runs
  with bail, so when a mutant's covering tests span the workerd pool and
  the `browser` project and the browser fails first, the cancel reaches
  the pool before it has started. The race decides `Killed` or
  `RuntimeError`. By hand, `detect.ts:74`'s mutant crashed 3 of 3 runs
  under `--bail 1` and failed cleanly without bail. **The fix** is
  `sequence: { groupOrder: 1 }` on the `browser` project, only under
  Stryker: the workerd tests run first, so a bail never meets a
  half-started pool (5 of 5 clean kills). It goes in the tooling PR,
  because it changes what every shard runs on. `lib/zone-cookie.ts`
  flips the same way. The lasting fix is #502, the pool's successor.
- **#1679 lint half:** the 23 findings on #1647's CI run: 2
  `noWaitAfter` (`gaps.audit.spec.ts:377`, `:623`), 2 fixed waits
  (`e2e/support/demo.ts:94`, `scripts/diagram-record.ts:100`), and 19
  zod `message` → `error` in 9 src files and `eval/call/run.ts`.
  The two fixed waits hold a recorded video for its narration, so the
  rule is off for exactly those two files (owner's grant, 2026-12-07,
  on #1679). With #1647's versions, lint reports no problems. **The bundle
  half waits** for the coordinator (#1647 needs a human review).

## Contract touches

No schema, routes, bindings or screens. The `lib/contracts` exports
change from values to builders, with the same types and the same
behaviour.

## Test plan

- node: `test/scripts/mutation-shards.node.test.ts` gets the budget
  checker on hand-built reports.
- node: `test/architecture/static-budget.node.test.ts`;
  `workflow-floor.test.ts` pins the budget step.
- worker/ui: the existing tests call the builders. New tests for
  `place-name.ts`'s tables and each builder's refusals where the static
  mutants had none. Each converted file's mutants are re-measured with
  `--mutate <file>` and the `json` reporter. The PR states the static
  count before and after.

## Issues

- Closes: #1341, #570, #905, #1668, #1703; #1665 when the tooling PR merges
  (part 2 decided, part 3 done).
  #1679 stays open for its bundle half.
- Opens: #1701 (`nav-types.ts`, 211 min) and #1702
  (`contracts/access.ts`, 191 min), the next static costs, pinned by the
  budget. #1703 (39 `synthetic.ts` mutants that crashed the replay
  test's collection and were never measured) is fixed in PR 1: the
  replay and the personas are built inside the tests.

## Open questions

- Budget defaults (20 per file, 100 per shard) are my choice. A tighter
  default means more pins.
