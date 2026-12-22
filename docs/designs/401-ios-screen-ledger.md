# Design: 401 the iOS screen ledger

> Lane 32d, wave 33. #1969 (FEAT-01). Plan: `docs/ios/workplan/08-screens.md`
> §FEAT-01. Decisions D-250, D-251 and D-279.

## Problem

The plan says in tables which screens the app builds, which open the web, and
which package builds each. Nothing holds those tables to the site's routes, and
the app cannot read them. A new web route would go unnoticed, and each feature
lane would type its own list of what opens the web.

## Approach

`ios/parity/screens.json` is the ledger: one row a screen, generated once from
the plan's tables. `test/architecture/ios-screens.node.test.ts` holds it:

- **Routes, both ways.** Each file under `src/routes/` is a screen's or is left
  out with a reason. A new route fails until someone classes it.
- **Packages.** The package that builds a native screen owns a module in the
  plan's Module ownership table, and a friends screen's package is in the
  friends cut. Both are read from the plan, not copied into the test.
- **The friends screens are pinned**, because the owner sets them.
- **A shipped screen** names a Swift type declared under `ios/`.
- **The plan's tables say the same** as the ledger, so neither drifts.

Where it differs from the plan:

- **`routes` is a list**, because Strava, the legal pages and the takedown
  form have several files each.
- **`packages` is a list**, the builder first: log in is FEAT-02a's, and
  FEAT-02b adds to it.
- **The test is in the `node` project** and reads the disk, as the other
  `ios-*` tests do. The Swift type is found by its declaration, with comments
  and strings removed, so CI needs no ast-grep.
- **`path` is stored and checked** against the file's name, so the app needs no
  copy of the router's naming rules.

## Not here

Step 6, the app's hand-off table generated from the ledger at build time. It
needs a Swift build and the hand-off helper that reads it (FEAT-02a), so #1969
stays open for it.

## Contract touches

Schema, routes, bindings, screens: **none**. Protected path:
`test/architecture/ios-screens.node.test.ts` (new).

## Test plan

`test/architecture/ios-screens.node.test.ts` (vitest, node): each rule on
planted rows, a fake route and a missing Swift type among them, then on the
ledger.

## Issues

- Part of #1969.

## Open questions

None.
