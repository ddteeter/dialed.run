# Design: 363 mutation cost: the lockfile rule, a static-mutant budget, lazy schemas

> Wave 29, lane 29d. #1665 parts 2 and 3 (#1341, #570, #905), #1668, and
> the lint half of #1679. Two PRs: **src/test** (the schemas, the flips,
> the lint) ships in order; **tooling** (workflow, selector, budget,
> `stryker.conf.json`, `dependabot.yml`) merges last in the wave.

## Problem

Static mutants set a cold run's cost, and the selector still runs every
shard for any lockfile change. Measured on main's run 47865530250 (the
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

## 1. The lockfile rule (#1665 part 2)

**Recommended: only the shards whose code loads a changed package.**

- `graph.ts` keeps each file's package imports (today :153-159 drops
  every `node_modules/` edge), type-only ones still left out. A literal
  `import("@mediapipe/tasks-vision")` (`detect.ts:182`) is an edge like
  any other.
- New `deps.ts` reads both lockfiles (zod-parsed) and calls a package
  changed when anything in its resolved closure changed: version,
  integrity, an entry added or dropped. It walks `dependencies`,
  `optionalDependencies` and `peerDependencies`, nested
  `node_modules/` first, as node resolves.
- A changed package counts as a change to every file that imports it,
  and rules (a) to (f) of design 360 then decide, as they do for a
  changed file. A test helper or setup file that imports it keeps every
  shard, as today.
- **Every shard runs** when a changed package is in the harness's
  closure: what `vitest*.config*`, `vite.config.ts` and the setup files
  import, `@stryker-mutator/*`, and the digest's test stack. That keeps
  vite, playwright (Chromium for the `browser` project) and
  `@cloudflare/vitest-pool-workers`. Also when `package.json` changes
  anything but its dependency fields (`scripts.stage:mediapipe`,
  `imports`), or `deps.ts` cannot read a lockfile.
- **The digest.** The inline script (`mutation.yml:107-130`) moves to
  `scripts/mutation-shards.ts --digest <package.json> <lock>`, and a
  test pins that it gives the same value for the same inputs, so main's
  stored reports stay valid. Selection reads reports under the
  **merge base's** digest. A shard it keeps still seeds under the
  head's digest, so after a runtime bump it runs cold, as today.
  Today a bump finds no report under the new digest, so the selector
  keeps every shard. The new rule fixes that.

**Why it is safe.** A package can change a mutant's result only through
code that loads it, or through the harness that runs every test. Both
are covered above. Main's push run stays the backstop.

**The gap #1665's follow-up named.** The browser tests fetch
`/mediapipe/wasm`, which `stage:mediapipe` copies out of the package.
The graph cannot see that read. The package edge from `detect.ts`
covers it. Without that edge, only the digest covered it, because the
package is in `dependencies`.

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
- `garments.ts`: the form and garment schemas become builders. 13 src
  files compose them at load (account, closet, enrichment, feed,
  onboarding, safety, three `lib/contracts` files). The list goes to
  the coordinator before any edit. Types become
  `z.infer<ReturnType<typeof x>>`. The tuples and `as const` tables
  stay: Stryker makes no mutants of them at all.
- `stryker.conf.json`'s comments say so (tooling PR).

## 4. #1668 and #1679

- **#1668:** apply each flipping mutant by hand, run its related
  vitest projects, and find what errors outside a test. The likely
  cause is the `browser` project, where a crash beats a node test's
  kill. Make the test fail cleanly.
- **#1679 lint half:** the 23 findings on #1647's CI run: 2
  `noWaitAfter` (`gaps.audit.spec.ts:377`, `:623`), 2 fixed waits
  (`e2e/support/demo.ts:94`, `scripts/diagram-record.ts:100`), and 19
  zod `message` → `error` in 9 src files and `eval/call/run.ts`.
  Re-checked against the new versions before pushing. **The bundle
  half waits** for the coordinator (#1647 needs a human review).

## Contract touches

No schema, routes, bindings or screens. The `lib/contracts` exports
change from values to builders, with the same types and the same
behaviour.

## Test plan

- node: `test/scripts/mutation-shards.node.test.ts` gets the package
  edges, the closure diff, the harness fallback, the digest pin, and
  the budget checker on hand-built reports.
- node: `test/architecture/static-budget.node.test.ts`;
  `workflow-floor.test.ts` pins the budget step and the merge-base
  digest.
- worker/ui: the existing tests call the builders. New tests for
  `place-name.ts`'s tables and each builder's refusals where the static
  mutants had none. Each converted file's mutants are re-measured with
  `--mutate <file>` and the `json` reporter. The PR states the static
  count before and after.

## Issues

- Closes: #1341, #570, #905, #1668; #1665 when the tooling PR merges.
  #1679 stays open for its bundle half.
- Opens: `nav-types.ts` (211 min) and `contracts/access.ts` (191 min)
  are the next static costs. Pinned by the budget, not in this lane.

## Open questions

- Budget defaults (20 per file, 100 per shard) are my choice. A tighter
  default means more pins.
