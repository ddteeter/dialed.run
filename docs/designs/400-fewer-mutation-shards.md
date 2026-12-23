# Design: #2022 fewer Mutation shards per PR

## Problem

Mutation is what a PR waits for: last to finish on 16 of the 20 PR commits that
went green with e2e run, 2026-12-16 to 12-22, and 2,118 of the week's runner-hours
against CI's 90 (design 399). PRs were 1,266 of them. 39 PR runs of 44 or more
shards used 1,122.

## What was tried on paper

Each option was replayed on that week's jobs with #1888's Dependabot cap and seed
assumed, first come first served, 40 at once. Twenty commits is a small sample.

| option                                                        | PR hours | green, busy: median / p90 | green, quiet: median |
| ------------------------------------------------------------- | -------- | ------------------------- | -------------------- |
| #1888 alone                                                   | 839      | 77 / 109 min              | 86 min               |
| + a dependency bump that no test can feel runs no extra shard | 734      | 77 / 99                   | 62                   |
| + a faster dry run (#1891) as well                            | 592      | 65 / 93                   | 62                   |

**Packing shards into fewer jobs is not worth it.** Kept shards share test files,
so at most 12 jobs, one dry run each, would cut lane PRs' hours by about a
quarter. But what a shard re-tests is not known when the jobs are cut, and a pack
that draws two slow shards is the new longest job: the quiet median went from 86
to 143 min, the busy one from 77 to 122. Even with the costs known, quiet stayed
at 86 and busy only reached 70.

## Approach

**1. Let the reports decide whether a dependency bump matters (in #1888's PR).**
`EVERY_SHARD` in `scripts/mutation-shards/select.ts` holds `package.json` and
`package-lock.json`, so a linter bump runs all 48. The workflow already hashes the
packages that can change a verdict (every runtime dependency and the test stack),
and the selector is only given reports measured under the PR's own hash.

- Hash moved: no report matches, so every shard is kept as "no report to read".
  Same as today.
- Hash the same: the reports are read, and the PR's other files choose the shards.

So the two files leave the list. Seven full runs that week, about 121 hours, had
the same hash and no other file on the list: ESLint, Sentry CLI and Cloudflare
tooling bumps, and one lane PR.

**2. A faster dry run (#1891, next).** Starting each test file is most of it. It
needs its proof first: the same mutants killed with isolation off.

**What is given up.** A bump outside the hash that does change a verdict is caught
by main's cold run after the merge, not on the PR. The seed already trusts the same
hash for kills, and CI's test job still runs the whole suite on every PR.

## Contract touches

- Schema, routes, bindings, screens, workflows: **none**.
- Label: `scripts/mutation-shards/select.ts`. It ships with #1888's change, so the
  two cost one 48-shard run.

## Test plan

- Vitest (node), `test/scripts/mutation-shards.node.test.ts`: a lockfile change
  with a report for every shard keeps none; with no report, every one; with a
  source change beside it, that file's shard.

## Issues

- Relates to #2022, which stays open for #2021's shard merge, and to #1891.

## Open questions

- `static-budget.json` alone kept every shard on 4 runs (80 hours). It changes a
  check after the run, not a verdict. #2021's sweep is still editing it, so it is
  left for after.
