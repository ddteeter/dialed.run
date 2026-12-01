# Design: 282 the acceptance suite, P0

## Problem

#1039 P0. The core loop (add a piece, log a run, wear it, give a verdict,
see it in the feed) is stated once in domain language, as specs over a
`Runner`, and runs on every `npm test` through an in-process API driver.
Later surfaces add a driver, not a second copy. The rules land before the
second spec does.

## Approach

```
acceptance/
  behaviours.ts               # the catalog: id → one line from the loop
  dsl/                        # ports, Result/Refusal, spec(), the registry,
                              # tag matching, refusal mapping, shared givens
  specs/<feature>/*.accept.ts # DSL only, each with a Covers: line
  drivers/api/                # in-process: one adapter file per port
  drivers/sabotage/           # null and refusing drivers, no Worker
  hosts/api/<feature>.host.ts # wraps each api-tagged spec in a vitest test()
```

- **A spec** is `export default spec(title, { surfaces }, body)`, a value
  with no state. `registryOf()` reads the spec files' defaults and refuses
  a non-spec and a duplicate title. `specsFor()` keeps a surface's tags,
  and `runSpec()` hands the body `{ runner, newRunner, expect }`.
- **Writes return `Result<T>`**, a value or `{ ok: false, reason, field? }`.
  `ok()` unwraps or fails. `attempt(write, classify)` maps what a write
  threw, and rethrows what the driver does not recognise.
- **Words that restate the product** (`Verdict`, `PieceCategory`,
  `Audience`) are pinned to `src/` by type tests in
  `test/acceptance/vocabulary.test.ts`.
- **The API driver** parses with the server function's own input schema
  and calls its own service function, as the signed-up runner's id.
  Each runner is a real Better Auth sign-up with the production
  `accessGate`, confirmed through the mailed link, with a handle claimed.

## P0 tier's limits

It skips each server function's glue: `requireUserId`, `requireSession`,
`verifiedUserId`, the terms gate, request-path rate limits, serialisation.
No session is made, and the production instance's session plugins are not
on it. It fakes Turnstile (passes), the breached-password screen (clean)
and the handle screen (clear). **No spec claims cover for a gate**: P1's
HTTP driver and P2's web driver carry those. Runs carry no place, so no
weather is fetched.

## Deep imports (debt, all cleared by P1's `ops.ts`)

Doors first. A sub-module's door counts (`feed/entries`, `feed/following`,
`account/access`, `account/verification`, `ops/public-web`, `ops/sentry`).
Design 261 merged before this suite did, and its door rows dropped every
name no source file imported, so at the rebase onto main the drivers
reach those names through their files.

| adapter      | deep import                                                                                                                                                                                                                     |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `closet.ts`  | `closet/inputs.ts`; `closet/service.ts:266,375,1025` (`createItem`, `retireItem`, `withResolvedProduct`)                                                                                                                        |
| `runs.ts`    | `runs/service.ts:233,508`; `runs/inputs.ts`; `runs/run-months.ts:7`; `feed/inputs.ts`                                                                                                                                           |
| `feed.ts`    | `feed/inputs.ts`                                                                                                                                                                                                                |
| `account.ts` | `auth/create-auth.ts:304`; `account/access/invites.ts:432` (`createInviteCode`); `account/handles/username.ts:441` (`claimUsername`); `account/verification/verification.ts:414` (`confirmEmail`); `lib/contracts/{access,age}` |

## Contract touches

- Schema, bindings, routes, screens: **none**.
- Owner's grant (2026-11-26): #1039 group 1's layer rules in
  `.dependency-cruiser.cjs`, five entries (`dsl-knows-no-surface` is two,
  since a dependency type and a path list cannot share a `to`). The
  layers hold only if a tool refuses a crossing. Only dependency-cruiser
  sees imports, and its config is a forbidden zone.
- Owner's grant (2026-11-26): #1039 group 2 as `no-restricted-syntax`
  selectors on `acceptance/specs/**` in `eslint.config.js`, with no
  `@vitest/eslint-plugin` and `spec()` keeping its name. The plugin finds
  test blocks by name (`test`, `it`), and its settings cannot add one, so
  it would not see a spec unless `spec()` became `test()`. Its other rules
  are covered: an assertion that matters by the sabotage test, a unique
  title by `registryOf()`, and no stray `expect` by group 1.
- `CLAUDE.md`'s Stack line and `.claude/rules/testing.md` name the
  `acceptance` project and point at `vitest.config.ts` for the list.
- Protected paths: `stryker.conf.json` (`acceptance/dsl/{result,spec,steps}.ts`
  join `mutate`), `test/architecture/`.
- `vitest.config.ts`: a fifth project, `acceptance`, shuffled with its seed
  named beside a failure, and left out under Stryker (owner decision 4).
  `knip.json`: the acceptance entries.

## Test plan

- Unit, in `test/acceptance/`: `result`, `spec`, `steps` (the ratcheted
  DSL), `vocabulary` (the pins) and `api-driver` (its two readings).
- `test/architecture/acceptance-catalog.test.ts`: each `Covers:` id is in
  the catalog, each catalog id is in exactly one spec, and no journey
  cites one. `acceptance-sabotage.test.ts`: every spec fails, as itself,
  against both sabotage drivers. `harness-timeouts`: five projects.
- The specs: closet/add-piece, closet/retired-piece-keeps-its-miles,
  runs/log-by-hand, verdict/verdict-on-the-run,
  feed/shared-reaches-followers, and the three under call/ (sabotage
  only). No Playwright spec: that is P2's.
- The catalog test also checks that a spec has a host exactly when
  nothing it covers is in `notYetBound`.

## The Call's specs (not yet bound)

Three specs over a `CallPort` (`forHour(startsAt)`: the confidence, the
kit's pieces, the runner count on each cohort line) and a `world` port
for what no runner types (`weatherHolds`, `nightPasses`). They cover
below-threshold, a flagged piece not chosen, and the five-runner floor.
They are in the catalog's `notYetBound` and have no host: they run
against the sabotage drivers only. The API driver binds `call` and
`world` in the Call's wiring PR, after Epic 200's engine (#1102) is on
main, with a host for `specs/call/` and a pin of `Confidence` to
`call/contract`. The contract's names come from track A's frozen
skeleton, and nothing here imports it.

## For the successor: binding the Call

1. Bind `call` in a new `drivers/api/call.ts`, the way the Call's route
   loader builds its `CallRequest` and calls `score`. Bind `world` too, and
   re-export `CallPort` and `Confidence` from the DSL barrel (knip drops
   them while unused). Add `hosts/api/call.host.ts`, and take each id out
   of `notYetBound` as its spec passes. The catalog test fails if a host
   and the map disagree.
2. Pin `Confidence` to `call/contract`'s type in
   `test/acceptance/vocabulary.test.ts`.
3. `weatherHolds` stubs the provider at `weather`'s own seam. Never insert
   observations: that would cross `drivers-reach-no-db`. Runs need a place
   to get weather, so `newRunner` saves a home place through onboarding's
   `savePlace`. `saveManualRun` attaches weather in `keepAlive`, so the
   driver hands it one that collects the promises and awaits them before
   the next read.
4. `nightPasses` needs the cohort cells table and the nightly rollup, both
   hard stops in design 194. `call.cohort-five-runners` may stay unbound
   after the other two are bound.
5. At rebase after 261's C1–C3, move each deep import in the table above
   to its new door.

Traps met here:

- The confirm email's plain text wraps links in `[…]`.
- `confirmEmail` and `claimUsername` answer outcomes rather than throwing,
  so the driver checks them.
- Hosts are `*.host.ts`, not `*.test.ts`: sonarjs calls a test file with
  no `test()` call of its own empty.
- A blocked commit leaves a stale guardrails manifest. Once fixed, run the
  `guardrail-fixer` on it before committing again.

## Issues

- Part of #1039 (P0), and #1102 for the Call's specs.

## Open questions

- Not built: group 4's time-budget pin and burn-in. Both choose specs from
  the diff in the pre-push preflight or CI (`.githooks/`, workflows), so
  they wait for the tier's measured time and the owner.
- Guess: one host per feature, so each feature gets its own D1.
