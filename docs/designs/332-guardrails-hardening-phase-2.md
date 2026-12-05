# Design: 332 guardrails hardening, phase 2

## Problem

Phase 1 (measured on main, 2026-12-03, no change) found compiler flags that
cost almost nothing, two places where D1's per-statement limits will fail at
scale, a platform limit only convention protects, and 27 type assertions in
shipped code. This lane lands the seven the owner approved, one PR each,
smallest first (#1520).

## Approach

| PR  | issue | change                                                                                                                                                                                                                                                                                                                        |
| --- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | #1521 | `noImplicitOverride` in `tsconfig.json`; 0 sites. Also this doc.                                                                                                                                                                                                                                                              |
| 2   | #1522 | `noImplicitReturns`; its 4 sites return `undefined` explicitly, behaviour unchanged.                                                                                                                                                                                                                                          |
| 3   | #1523 | `claimDuePurges` claims at most one page of due holds (a subquery with a `LIMIT` under the `UPDATE`), so the read-back stays under 100 ids; the next sweep takes the rest.                                                                                                                                                    |
| 4   | #1524 | Desk search matches a prefix by position (`instr(…) = 1`) instead of `LIKE`, so no pattern limit applies and nothing needs escaping. Runner search, which has the same flaw at 60 characters, answers a query that could not start a handle with nothing before the query, so its `LIKE` stays at 41 bytes or less.           |
| 5   | #1525 | a type-aware rule in `eslint/` (beside `batch-guarded.ts`): a bucket's `delete` whose argument's type is an array is refused outside `src/lib/sql/r2-delete.ts`; the 3 sites go through `deleteKeys`.                                                                                                                         |
| 6   | #1526 | one `*.bin` declaration in `src/vite-env.d.ts` (the one tsconfig includes tests too); both copies are deleted.                                                                                                                                                                                                                |
| 7   | #1527 | `consistent-type-assertions: never` for `src/`; `only-throw-error` allows TanStack Router's `Redirect`; a `no-restricted-syntax` selector refuses `as unknown as` everywhere, tests included. 27 sites replaced (zod parses, `isOneOf`, `keysOf` and `nonEmpty` helpers, a `.brand` parse, a declared `FaceDetector` global). |

PRs 1, 2, 5 and 7 touch human-managed files and carry `owner-approved`.
Every PR stands alone on main.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none**
- Screens: Desk · Runners search and runner search (PR 4) answer long
  queries instead of failing; nothing they show changes.

## Test plan

- PR 1–2, 6: `tsc` is the test; PR 2's sites keep their existing tests.
- PR 3 (worker): `claimDuePurges` with 101+ due holds claims one page and
  returns it; a second sweep takes the rest; nothing stays `purging`.
- PR 4 (worker, unit): long Desk queries match by prefix, any case; runner
  search finds a 20-character handle whole and nobody one character past
  it; `canStartAHandle` at each bound. The local D1 does not enforce the
  50-byte limit, so the tests pin the behaviour, not the refusal.
- PR 5 (node): `RuleTester` cases for the rule: an array refused, a string
  key allowed, `deleteKeys`' own file allowed.
- PR 7: unit tests for `isOneOf` and `keysOf`, each branch observed; the
  replaced sites keep their existing tests, and Stryker covers the changes.

## Issues

- Closes: #1521–#1527, one per PR.
- Opens (filed before code): #1528–#1533; toolkit #284–#286.

## Open questions

- PR 3's page size: 50 holds a sweep (well under 100 and under the batch
  sizes the purge already runs). Proceeding on it unless vetoed.
- PR 4: no index is lost. The Desk's `LIKE` on `LOWER(email)`, inside an
  `OR`, could not use one either; runner search keeps its index-served
  `LIKE`.
