# Design: 376 CI velocity: Mutation's runner hours, the gate's dry run

> Wave 32, lane 32c. #2022, #1888, #2045, #1882, #2057, then #1891.
> Every figure is from the week 2026-12-13 to 12-20 (99 Mutation and 99
> Guardrails runs, their jobs and steps from the Actions API; 192 shard
> logs from four runs) or from a local spike on 2026-12-20.

## Problem

Mutation used **2,275 runner-hours** that week: main 992 (31 runs),
Dependabot PRs 898 (33 runs, 320 of them in runs cancelled by a rebase),
other PRs 385 (33 runs). A PR shard waited p90 51 min for a runner; a
Dependabot shard p50 43 min. Each 48-shard run spends **12.7 h in dry
runs, 9.6 h of it harness overhead** (net test time 3.1 h): on a warm PR
that is 76% of its 16.7 h. Setup steps are small (about 1 min a shard).

## Approach, one PR per change, measured saving per week

| #   | change                                                                                                                                                                                                               | where                                      | saving (estimate from the week)                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| 1   | #2057: drop Playwright, the apt step, MediaPipe staging, `GH_TOKEN` and `actions: read` from the guardrails job; 0.25.0 skips Stryker at `ci` (log: "skipped by config at ci: stryker"), and nothing else reads them | `guardrails.yml`                           | 0.3–0.7 of a 1.6 min job, about 1 h                                                                      |
| 2   | #2045: `timeout-minutes: 10` on setup-node and `npm ci` (p50 0.15 and 0.3 min, max 0.5 outside the incident); drop `check-latest`                                                                                    | `mutation.yml`                             | the tail: one 6 h held runner and a lost 60 h main run                                                   |
| 3   | #1888: Dependabot PRs seed from main's report unless the test stack moved (owner, 12-15), via a second digest of `RUNS_THE_TESTS` only, recorded beside each report; cap a Dependabot run at 8 shards at once        | `mutation.yml`, `main-mutation-reports.sh` | 12 cold runs at about 60 h each become about 13–16 h: **roughly 450–550 h**, and no more 48-shard bursts |
| 4   | Narrow `EVERY_SHARD`'s `.github/workflows/` to `mutation.yml`: a `ci.yml` or `guardrails.yml` edit changes no verdict                                                                                                | `select.ts`                                | about 17 h per workflow-only PR                                                                          |
| 5   | #1882: `shell: bash` on the budget step (approved 12-13)                                                                                                                                                             | `mutation.yml`                             | correctness, not hours                                                                                   |
| 6   | #2022/#1891: no per-file isolation under Stryker                                                                                                                                                                     | `vitest.config.ts`                         | see the spike: up to about 6 h per 48-shard run, and minutes off every push gate                         |

**#1882's precondition fails today.** Main's newest full run
(50651763570) prints 14 "Over budget" lines in 8 shards, among them
`products/brand-domains.ts` (137 against the default 20), `auth` (418 /
388), `lib/sql` (118 / 112). With pipefail, every PR running those
shards goes red. PR 5 is built and held until main's run prints none;
the fixes are static-sweep's (#2021). Pins are never raised.

**The spike (6).** 20 `worker` files run serially, as Stryker runs them:
40.0 s isolated (tests 12.4, setup 8.2, import 14.2, transform 3.0)
against 18.9 s with `--no-isolate` (setup 0.9, import 5.3). 20 `ui` files:
26.3 s against 16.0 s (setup 6.1 → 0.1). So per file, the migrations
(0.4 s) and the module graph (0.7 s) are most of the overhead. But state
leaks: 4 of 520 worker tests and 5 of 567 ui tests failed. Static
mutants: Stryker's vitest runner reports `reloadEnvironment: true` without
reloading (stryker-js#6209), and depends on a fresh vitest worker per
mutant run, measured there for the standard pools. PR 6 lands only if,
with the leaking tests fixed, a static-heavy shard's and a plain shard's
kill sets match with `isolate` on and off. If the Workers pool reuses its
worker, a local runner plugin (`appendPlugins`) reporting
`reloadEnvironment: false` makes Stryker restart it around static
mutants. #2063 (faster per-file migrations, about 0.3 s of each worker
file's 1.3 s) is the fallback; the split is on #1891.

**Not this wave:** merging shards waits on #2021 (a merged `lib` shard
reaches GitHub's 360 min today); main's cold-on-every-merge cadence is
the owner's call after #2021 (12-15).

## Contract touches

None: no schema, routes, bindings or screens. PRs 1–3 and 5 are in the
forbidden zone, each by the owner's grant, recorded on its issue.

## Test plan

- PR 3: `test/scripts/mutation-seed.node.test.ts` (node), which already
  runs the workflow's seed step: a Dependabot PR with only runtime bumps
  seeds; one that moves a test-stack package runs cold.
- PR 4: `test/scripts/mutation-shards.node.test.ts` (node): a
  `ci.yml`-only diff keeps no shard; a `mutation.yml` diff keeps every one.
- PR 1, 2: before and after job and step times from the Actions API.
- PR 6: kill-set diff of two shards, `isolate` on and off, under Stryker.

## Issues

- Closes: #2057, #2045, #1888, #1882 (PR 5), #1891 (the split above).
- #2022 stays open for the shard merge after #2021.

## Open questions

- The cap of 8 for Dependabot: a seeded run is about 48 dry runs of
  about 16 min, so about 1.6 h of wall time at 8.
