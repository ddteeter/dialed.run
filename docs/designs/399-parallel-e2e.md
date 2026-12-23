# Design: #461 e2e in parallel

## Problem

The e2e jobs take 21 to 28 min on dev and 12 to 15 on the build (main's last 6
green runs), nearly all of it Playwright on one worker, because every spec shares
one server and one local D1. The question is what would make a PR green sooner.

## What a PR waits for

Every job from 2026-12-16 to 12-22, 4,469 that ran, against the account's 40 at
once. e2e jobs created while 30 or more others ran are "busy".

| dev leg         | queued, median / p90 | runs, median |
| --------------- | -------------------- | ------------ |
| busy (47 jobs)  | 6 / 75 min           | 24 min       |
| quiet (36 jobs) | 0 / 0 min            | 24 min       |

Mutation used 2,118 of the week's runner-hours, CI 90. Of the 20 PR commits that
went green with e2e run, Mutation finished last on 16, Guardrails on 3, e2e on 1.
"Lint, typecheck, test, build" also takes 23 min, so e2e at 10 would not be what
a PR waits for even with no queue. The week replayed, first come first served:

| time to green, median / p90          | busy (12)    | quiet (8)    |
| ------------------------------------ | ------------ | ------------ |
| observed                             | 93 / 194 min | 74 / 320 min |
| replayed as it was                   | 93 / 256     | 86 / 320     |
| with e2e in shards (5 + 2 verdicts)  | 93 / 257     | 86 / 320     |
| with #1888's Dependabot cap and seed | 77 / 109     | 86 / 320     |

Twenty commits is a small sample, and GitHub does not serve jobs strictly in
order. The shards row is flat because seven jobs join the same queue.

## Approach, in this order

1. **#1888 (built, `ci/w32-mutation-setup`).** Fifteen Dependabot runs used 638
   of PRs' 1,266 Mutation hours: `package-lock.json` keeps every shard, cold. It
   caps them at 8 at once and starts a runtime bump from main's results. The row
   above assumes a seeded shard takes at most 25 min.
2. **#2022, fewer shards per PR.** What is left on a quiet day is Mutation.
3. **One runtime for many database calls (this PR, no grant).** Each
   `withLocalDb` starts and stops a Workers runtime: 637 times on dev in one main
   run, 638 on the build, at best 0.45 s and 0.32 s apart. `keptOpen` shares one
   and closes it after 5 idle seconds. Estimate: 3 min less on each leg, with no
   new job. Three specs deleted their data on a change of URL alone, which the
   slow start had hidden: they wait for the loaded page.
4. **Shards, parked.** Take them up when e2e is often the last check, which also
   needs the test job under about 15 min.

## If shards come back

`--shard=i/n` on separate runners, dev in 3 and build in 2, not a server per
worker: that needs a port, D1 folder, Vite cache, `BETTER_AUTH_URL`, Garmin stub
and accounts for each, edits `vite.config.ts`, and adds a server, a workerd and a
Chromium per worker to a local run. A shard would upload its `visits.jsonl`,
`requests.jsonl` and raw coverage. A verdict job per leg, under today's required
names, joins them and runs the coverage and query gates.

## Contract touches

- None in this PR. Shards would need the owner's grant for `ci.yml`.

## Test plan

- Vitest (node), `test/e2e-support/kept-open.node.test.ts`: sharing, the idle
  close, a call in flight, a failed call, a failed opening.
- No new e2e spec: the suite is the test. Each leg's time is compared with a main
  run under similar load.

## Issues

- #461 stays open, waiting on item 4's trigger. Relates to #1888 and #2022.
