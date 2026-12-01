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
| `home.ts`    | `onboarding/place-stamp-env.ts:7` (`placeStampsFromEnv`); `onboarding/profile.ts:130` (`saveFoundPlace`)                                                                                                                        |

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
  DSL), `vocabulary` (the pins) and `api-driver` (its readings of a
  refusal, a verdict and a Call, and the held weather).
- `test/architecture/acceptance-catalog.test.ts`: each `Covers:` id is in
  the catalog, each catalog id is in exactly one spec, and no journey
  cites one. `acceptance-sabotage.test.ts`: every spec fails, as itself,
  against both sabotage drivers. `harness-timeouts`: five projects.
- The specs: closet/add-piece, closet/retired-piece-keeps-its-miles,
  runs/log-by-hand, verdict/verdict-on-the-run,
  feed/shared-reaches-followers, the two under call/, and
  cohort/needs-five-runners (sabotage only). No Playwright spec: that is
  P2's.
- The catalog test also checks that a spec has a host exactly when
  nothing it covers is in `notYetBound`.

## The Call's specs

Three specs over a `CallPort` (`forHour(startsAt)`: the confidence, the
verdicts so far, the kit's pieces, the runner count on each cohort line)
and a `world` port for what no runner types (`weatherHolds`,
`nightPasses`). They cover below-threshold, a flagged piece not chosen,
and the five-runner floor. The first two are bound (below); the cohort's
is in the catalog's `notYetBound`, in `specs/cohort/` with no host, and
runs against the sabotage drivers only.

## Binding the Call

The API driver asks the Call the way its server function will, in
process: `homeConditions(runner, hour, { fetch, report })`, then
`callRequestFor(runner, { hourStart, conditions })` from `call/request`,
then `score` from `call/scorer`. Every import is a door. No server
function or route exists yet, so the surface a forecast failure is
reported under (`call.forecast`) is the driver's guess.

- **The view.** `confidence` and `verdictsSoFar` from the result, `kit`
  as its piece ids (empty below the threshold, `hasKit`), and
  `cohortRunners` as `groupRunners` of each kit piece's `cohort-share`
  fact, in kit order. The below-threshold spec asserts the count (14 of
  15), that no kit is offered, and that the fifteenth verdict brings one.
- **A home place.** `newRunner` saves one as Your conditions' Use this
  does (`saveConditionsCityAction`): `placeInput`, Find's stamp from
  `placeStampsFromEnv`, onboarding's `saveFoundPlace`, the product's zone
  fill awaited. A run logged by hand takes it, so its weather is fetched.
- **One driver per spec**, at a place of its own a tenth of a degree from
  the next: specs in one host share a D1 and so the weather cache, and
  two specs' runs on the same mornings would otherwise read each other's
  cached hours.
- **Conditions** (`drivers/api/world.ts`). Nothing is written to the
  weather database. A past run's weather comes from the weather module's
  own fetch: `fetch` is stubbed for the provider's host only, as the
  weather tests stub it, answering the held hour, so the module caches
  and copies it as it would any hour. The Call's forecast is
  `homeConditions`'s `fetch`, answering the held hour. Nothing on the
  Call's path calls `weather`'s `forecast()`, which stores a forecast as
  the hour's observation (#1163). Until a spec arranges weather the
  provider answers 503: runs stay pending and a Call has no forecast.
  `PRECIP_MM` gives each condition class a rain amount, pinned to
  `precipClassOf`.
- **Waiting.** `saveManualRun` and the place's zone fill hand their
  background work to `keepAlive`; the driver collects it and awaits it
  before the step returns, so the next read sees the run's weather.
- **Pins.** `Confidence` is pinned to `call/contract`'s `CONFIDENCES` in
  `test/acceptance/vocabulary.test.ts`.
- **Not bound: the cohort.** `nightPasses` refuses. The cohort cells
  table and its nightly rollup are hard stops in design 194, and the
  request carries no cohort (`NO_COHORT`) until they exist.

Known gaps, written down, not fixed:

- The Call counts a run once its weather has settled (the copy in
  `run_conditions`, D-156), and the Call tab's ladder counts it sooner,
  so the two can disagree about a just-logged verdict for a few hours
  (#1164). The below-threshold spec's runs are weeks old, so each has
  settled by the time it is logged and the spec does not meet it.
- The product's own zone fill after a place save asks `weather`'s
  `forecast()` (#1163), so it caches the hour of the save at the spec's
  place. No spec runs in that hour.
- The binding adds one row to 282's deep-import table, `home.ts`.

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
