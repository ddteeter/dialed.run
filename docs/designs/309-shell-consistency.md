# Design: 309 shell consistency

## Problem

Design 305's bug audit found five shell defects that come back after each
fix, plus one check that is missing. Counts print "1 pieces" (#1348, #1114).
About 31 buttons keep the arrow cursor (#1349, #1266). Scripted UI arrives
one effect late on a client navigation (#1350). The Desk runner search keeps
its old query after Back (#1351). Two dom tests read a status region before
its effect runs (#1352). Two h1s in one component tree pass until a route
mounts it (#1364). One PR: each fix comes with the check that keeps it fixed.

## Approach

**#1348.** One `counted(n, one, many)` in `src/lib/counted.ts` replaces
the four helpers (`ui/`, `feed/`, `measures.ts`, `email/content.ts`). Every
count says the singular for one, the tap list included (owner, 2026-11-30).
Check: `counted-plurals.node.test.ts` type-checks `src/` and fails a number
followed by a fixed plural, in a template or JSX. Exempt: tagged templates,
all-caps constants, number-literal types without 1 (`WindowDays`, the
correction limits), "N of M", words under three letters, and a count its
function compares with 1 or 2 (a sentence of its own for one).

**#1349 + #1266.** `src/styles.css` gains `@layer base { button:not([aria-disabled="true"]), [role="button"]:not([aria-disabled="true"]) { cursor: pointer } }`.
A utility still wins, so SubmitButton's `cursor-default` while pending
holds. GarminImport's Import is a `<button>`, so the rule covers it (#1266).
The 87 existing `cursor-pointer` classes stay: they are redundant, not
wrong. Check: a CSS test in `test/ui/` reads the rule, and the e2e Tab walk
(`e2e/support/a11y-walk.ts`) reports any enabled button it reaches whose
computed cursor is not `pointer`.

**#1350.** `useIsHydrated` seeds `useState(wasHydrated)`, as
`use-saved-page.ts` does (#837). A client navigation then renders WORKS AT's
bar and the collapsed chips on its first frame.

**#1351.** DeskRunners' Search re-syncs its field when `filter.query`
changes, during render, the way `saved-switch.tsx` does.

**#1352.** The two tests await the status text (`findByRole("status")`).

**#1364.** `one-h1-per-component.node.test.ts` parses `src/` with the
TypeScript compiler and counts, for each top-level component, its `<h1>`
and `<Page title>` plus those of what it renders (same file, relative
imports, barrels). A ternary, an `if`, two `return`s or a table of screens
counts its largest branch, not the sum. Two or more fails. Two routes hand
one component two slots it draws one of (`SignUpClosedHere`,
`AccountUnlessBehindOnTerms`): named exceptions that must still count two.

## Contract touches

- Schema, routes, bindings, queues, crons: **none**.
- Copy: the singular for one at each count (owner, 2026-11-30). Cursor: the
  pointer on every enabled button, which the app already intends.

## Test plan

- node: both scans, each with probes for what it catches and lets through.
- unit and dom: `lib/counted`, `cursor-css.dom`, `use-is-hydrated.dom`, the
  Desk search after a new `filter.query`, and a count of one (and of two)
  at each site the swap gave a new singular or plural.
- e2e: the walk's `button-cursor` finding rides on every spec.

## Issues

- Closes: #1348, #1114, #1349, #1266, #1350, #1351, #1352, #1364.
- Opens: none yet.

## Open questions

- GUESS: the leftover `cursor-pointer` classes stay. Removing them would
  touch about 40 components for no visible change.
- GUESS: the plural scan covers the whole of `src/`, internal error strings
  included ("1 bytes"). That is cheaper than deciding which strings are copy.
