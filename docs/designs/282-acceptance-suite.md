# Design: 282 the acceptance suite, P0

## Problem

#1039 P0. The core loop (add a piece, log a run, wear it, give a verdict,
see it in the feed) is stated once in domain language, as specs over a
`Runner`. It runs on every `npm test` through an in-process API driver.
The web driver (P2) and the iOS driver (P3) then add surfaces without
restating the behaviour. The rules come before the second spec does.

## Approach

```
acceptance/
  behaviours.ts               # the catalog: id → one line from the loop
  dsl/                        # Runner, ports, Result/Refusal, spec(), ok(),
                              # the registry, tag matching, refusal mapping
  specs/<feature>/*.accept.ts # domain language only; import acceptance/dsl
  drivers/api/                # in-process: one adapter file per port
  drivers/sabotage/           # null and refusing drivers, no Worker
  hosts/api/<feature>.host.ts # wraps each matching spec in a vitest test()
```

- **A spec** is `export default spec(title, { surfaces }, body)`. `spec()`
  builds a value and holds no state. A host passes a glob of spec modules
  to `registryOf()`, which refuses a module with no spec and a duplicate
  title, and `specsFor(registry, surface)` keeps the ones tagged for that
  surface. The body gets `{ runner, newRunner, expect }`. A second runner
  (a follower) comes only from `newRunner()`.
- **Writes return `Result<T>`.** A refusal is
  `{ ok: false, reason: "invalid" | "forbidden" | "not-found" | "conflict", field? }`.
  `ok()` unwraps or throws with the refusal. Refusal mapping is pure:
  `attempt(write, classify)` catches, asks the driver's `classify` for a
  reason, and rethrows anything it does not recognise. `fieldOf` reads
  the first issue's path from a zod-shaped error without importing zod.
- **Vocabulary that restates the product** (`Verdict` −2..+2, piece
  categories, the audience as `private | shared`) lives in `dsl/`, which
  imports nothing from `src/`. Tests in `test/acceptance/` pin each one
  against its source (`verdictScale`, `garmentSchema.options`,
  `writableAudienceSchema`).
- **The API driver** binds each port in one file: `account.ts`,
  `closet.ts`, `runs.ts` and `feed.ts`. Each one parses with the same
  `inputs.ts` schema object its server function parses with, then calls
  the same service function with the signed-up runner's id. It imports
  those through the door where a door holds them, and deep only where none
  does (the debts below).
- **A fresh runner per spec, through real sign-up.** `createAuth` is
  built with the production `accessGate`. Turnstile is passed (the pool
  cannot reach Cloudflare), and the invite code comes from account's
  `createInviteCode` (deep: no door holds it). The driver signs up with admission headers, opens
  the confirm link the recorded mail carries, and claims a handle through
  `claimUsername`.

## P0 tier's limits (what the in-process driver does not run)

It bypasses each server function's glue: `requireUserId`,
`requireSession`, `verifiedUserId`, the terms gate, rate limits on the
request path, and TanStack's serialisation. No session is ever made: the
adapters act as the signed-up runner's id. Sign-up fakes the three
outside calls the pool cannot make: Turnstile passes, the
breached-password screen answers clean, and the handle screen answers
clear. The production instance's session plugins (ban gate, deletion
gate, cookies) are not on the driver's `createAuth`. **No spec claims cover for a
gate.** P1's HTTP driver and P2's web driver carry those claims. Runs
carry no place, so no weather is fetched. Conditions are out of P0.

## Deep imports (debt; one adapter file each, re-pointed at rebase)

Each import is through a door where one holds the name. A sub-module's
door counts (`feed/entries`, `feed/following`, `account/verification`).
Every one of these clears at P1's `ops.ts`, if it hasn't cleared earlier.

| adapter      | deep import                                                                                                                         | clears at |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------- | --------- |
| `closet.ts`  | `closet/inputs.ts:29,41,132` (filters, item id, new item); `closet/service.ts:1013` (`withResolvedProduct`)                         | C1        |
| `runs.ts`    | `runs/service.ts:228,503` (`saveManualRun`, `listRunPage`); `runs/inputs.ts:38,189`; `runs/run-months.ts:7`; `feed/inputs.ts:32,72` | C3        |
| `feed.ts`    | `feed/inputs.ts:154,156,168` (user id, feed, handle)                                                                                | C3        |
| `account.ts` | `auth/create-auth.ts:304` (`createAuth`); `account/access/invites.ts:408` (`createInviteCode`); `lib/contracts/{access,age}.ts`     | C2        |

## Contract touches

- Schema, bindings, routes, screens: **none**.
- Owner grants, asked through the coordinator: `.dependency-cruiser.cjs`
  (#1039 group 1's four rules); `eslint.config.js` and
  `@vitest/eslint-plugin` (group 2).
- Protected paths: `stryker.conf.json` (the DSL's pure files join `mutate`),
  `test/architecture/` (`harness-timeouts`, the catalog, sabotage).
- `vitest.config.ts`: a fifth project, `acceptance`, left out under Stryker
  (`STRYKER_MUTATOR_WORKER` set; owner decision 4). `knip.json`: the
  acceptance entries.

## Test plan

- `test/acceptance/{registry,tags,refusal,result}.test.ts` (unit): the
  DSL's pure parts, killing tests, 100% in the ratchet.
- `test/acceptance/vocabulary.test.ts` (unit): the pins above.
- `test/architecture/acceptance-catalog.test.ts`: every `Covers:` id is
  in the catalog, every catalog id is in exactly one spec, and no id is
  cited that is not in the catalog.
- `test/architecture/acceptance-sabotage.test.ts`: every spec fails
  against both the null and the refusing driver.
- `harness-timeouts.test.ts`: five projects.
- The specs (acceptance project, API driver): closet/add-piece,
  closet/retired-piece-keeps-its-miles, runs/log-by-hand,
  verdict/verdict-on-the-run, feed/shared-reaches-followers. No
  Playwright spec: P2's.

## Issues

- Part of #1039 (P0). Call specs (`CallPort`) follow once Epic 200's
  (#1102) core is on `main`. They run against sabotage only until then,
  and the catalog lists them as not yet bound.

## Open questions

- Guess: one host file per feature, so each feature's specs get their
  own D1 (the pool isolates per file).
