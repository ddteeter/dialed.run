# Design: 305 deterministic checks from the 2026-11-29 bug audit

## Problem

About 130 of the issues filed or closed since 2026-11-15, or open on
2026-11-29, are defects. Most share a few root-cause shapes that recur after
each fix: a read decides a write and the write doesn't check again, a loop's
first throw ends a sweep, a config value counted as set when it is `""`, a
test that reads the clock twice. This doc ranks the deterministic checks that
would catch each shape, and every sub-issue of epic #1330 lists the current
hits its check must fix, so it lands green. A diagram re-audit of ten flows
(2026-11-29/30) added three checks and the next tier's last four items. Security
checks are #970/#971's, not this doc's.

## Approach

Each check is its own PR, in roughly this order (cheap, precise, finds repeats
first):

| issue | check                                                                                                | shape it catches (bugs)         | grant?                        |
| ----- | ---------------------------------------------------------------------------------------------------- | ------------------------------- | ----------------------------- |
| #1332 | one parsed config door in `src/env`: `""` is unset, origins checked                                  | #1212, #1288                    | eslint ban, or a text scan    |
| #1333 | `dialed/batch-guarded` reads an `onConflictDoNothing` claim (beside #1281's three shapes)            | #1086, #1092, #1331             | no                            |
| #1334 | `Record<EmailKind, "always" \| StillTrue>`, checked at send                                          | #1284 and four kinds            | no                            |
| #1335 | one `EMAIL_LINK_LANDINGS` both gates spread, and a test of every emailed link                        | #1287                           | no                            |
| #1336 | comment paths resolve (node test, TS scanner)                                                        | #398, #908, #912, #913          | no                            |
| #1337 | a `for…of` in a cron-reachable file that awaits has a per-row try, or `// loop-aborts -- <reason>`   | #892, #1190                     | eslint, or ast-grep in a test |
| #1338 | explain every statement the worker suite sends; fail on `SCAN` or `AUTOMATIC INDEX`                  | #884, #565                      | no                            |
| #1339 | one `asyncUtilTimeout` from the test deadline (owner's call)                                         | #1011, #1290                    | no                            |
| #1340 | a clock-boundary run (fake `Date`, a second's edge and 23:59:59.999 UTC)                             | #960, #1295, #925 → red main ×3 | workflow                      |
| #1341 | a static-mutant budget per file and shard                                                            | red main ×5, #1048, #905, #587  | no                            |
| #1362 | `batch-primary-reads` follows a same-file helper's own `db()`, and holds reads before a single write | #1324                           | no                            |
| #1363 | weather cache rows in tests come from one builder that keeps the writer's settled-hour rule          | #1354, #1163                    | no                            |
| #1364 | one h1 per component tree, not only per route                                                        | the Call stack (unmerged)       | no                            |

The next tier, filed as bugs with the fix that would also be the check: one
`counted()` and a plural scan (#1348), a base `cursor: pointer` (#1349),
`useIsHydrated` seeded on client navigation (#1350). Worth a design of their
own when picked up:

- **An interleaving harness.** `beforeNextWrite` on single statements, beside
  `beforeNextWriteBatch`. A registry where every queue job type and cron step
  names a test that runs a second copy of the handler at its first write and
  expects one serial run's result (#841, #891, #1089, #1090, #1092, #1220,
  #1327, #1213 D13).
- **A lease type for claims.** `takeLease()` → `Lease` with `mine()` and
  `free()`; concluding writes take the `Lease` (#841, #870, #891, #1165).
  Exports' `claimId` + `claimedAt` is the template. Imports need `claimed_at`.
- **A closed-account state table** in `lib/contracts`: allowed events per
  state, and the emails owed and withdrawn. Tests enumerate it: the panel's
  offers, pairwise races, emails dropped on leaving a state (#1278, #1282,
  #1284, #1285).
- **A `replay` column in `verification-class.test.ts`**: key, claim,
  expected-state or idempotent-because, for each POST (#1280, #1286, #1346,
  #1347).
- **A weekly cold Mutation run**, so a survivor the incremental cache hid
  surfaces on a known day (#934, #974, #1274).
- **One showable-photo rule** in `safety/rules`, with a scan that keeps
  `screenStatus` comparisons there. Thirteen files read it today, and the
  feed, the photo route and entry detail disagree (#1356).
- **A purge column** beside `replay`: every writer to a public page names its
  purge, sweeps and Desk actions included (#1161 D15, #1195 D16).
- **Two writes outside one `db.batch()`**, a known trap with no check: an
  ast-grep rule with a `// separate-writes -- <reason>` escape for claim then
  work (#1191 D4, #1190).
- **A terminal state for every retried row**: a schema scan that finds every
  attempts or tries column and names its give-up status (#1194 D14).
- **A paging contract**: a `Page<T>` whose `nextCursor` a caller must read
  (#1355).

Already covered, so not rebuilt: `strict-r2.ts` + `deleteKeys` (#1245),
`dialed/in-list-bounded` + `readInChunks` (#1584;
`d1-statement-limits` pins only the emulator's cap), the bundle budget (#854),
`harness-timeouts` for hooks (#579), `diagram-sources` for `.c4` paths, and
the Call's cohort floor: a test pins its copy to `MIN_RUNNERS` on the
unmerged Call stack, and #1365 moves the constant to `lib/contracts` for both
to read.

**No general check:** a filter that is too narrow (#1262), a race between two
operators (#1205), unwritten catalogue rules (#380, #881, #1211, #1263),
Unicode folds (#375, #407), browser or password-manager behaviour (#1253,
#1260), wording and a11y judgment (#1113, #1117–#1128, #1315; #1124's measure
rows now have `dialed/measures-door`, design 339), unreproduced
flakes (#552, #597, #826), a time anchored to the wrong event (#1220, #1218
D13), a two-system step with no record that its second half landed (#1359), a
float tolerance on ratios (the Call stack, fixed). Config that lives only in
the dashboard (#996's `exports/` lifecycle rule) is law 10's, and belongs in
the deploy checklist's verification, not CI.

## Contract touches

- Schema changes needed: **none here**. #1338's indexes are additive and
  belong to that PR.
- New route files: none. New bindings/queues/crons: **none**.

## Test plan

Docs only. Each check's PR carries its own test, and a fixture that proves the
check fails on the shape it exists for.

## Issues

- Opens: epic #1330; checks #1332–#1341, #1362–#1364; bugs #1331, #1342–#1352.
- Comments on: #423, #1123, #1165, #1281, #1289, #1290, #1324, #1354.

## Open questions

- #1339: one global async-util timeout, against #1011's per-wait choice.
- Grants: #1332 and #1337 can run as text scans without one; #1340 needs a
  workflow edit.
