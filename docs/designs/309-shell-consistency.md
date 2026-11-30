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

**#1348.** One `counted(n, one, many)` in `src/lib/counted.ts`. It replaces
`ui/counted.ts`, `modules/feed/counted.ts` and the private ones in
`lib/contracts/measures.ts` (which keeps its "nothing for none") and
`modules/email/content.ts`. `runsLabel` and PhotoMatches' `bits` call it.
Every site says "1 piece", "1 account" and "1 verdict", the tap list's
"Closet: 1 pieces" included (owner, 2026-11-30). CompactConditions'
swap waits for #1370 (coordinator).
Check: `test/architecture/counted-plurals.node.test.ts` parses `src/` with
the TypeScript compiler. It fails a count followed by a fixed plural, which
is a template `${String(x)} <word>s` or JSX `{x} <word>s`. A tagged template
(`sql`), an all-caps constant (`String(PHOTO_UPLOADS_PER_DAY)`) and the
"N of M" form are exempt. It is fed probes, so a check that matches nothing
still fails.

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

**#1364.** `test/architecture/one-h1-per-component.node.test.ts` parses
`src/` with the TypeScript compiler. A component is a top-level function
or arrow with a capital name. Its headings are its own `<h1>` and
`<Page title>`, plus those of every component it renders, resolved within
its file, through relative imports, and through `index.ts` barrels. Where
it draws one thing or another (a ternary, an `if`, two `return`s, a table
of screens), it holds the largest, not the sum. Two or more fails. A
per-file count flags `SystemState.tsx`, whose three components have one h1
each, and a sum flags `LoaderFailed`'s early return, so the check counts
per component and per branch. Two routes pass one component two slots that
it draws one or the other of: signup's `SignUpClosedHere` and account's
`AccountUnlessBehindOnTerms`. They are named exceptions with their reason,
and each must still count two. The `PushPage` exemption moves to a shared
`headings.ts`.

## Contract touches

- Schema, routes, bindings, queues, crons: **none**.
- Copy: the singular for one at each count (owner, 2026-11-30). Cursor: the
  pointer on every enabled button, which the app already intends.

## Test plan

- node: `counted-plurals.node` (no hits, probes for each form and each
  exemption) and `one-h1-per-component.node` (no hits, a two-h1 probe, a
  barrel probe, and SystemState's three passing).
- unit: `test/lib/counted.test.ts` replaces `test/ui/counted.test.ts`. The
  measures and email tests keep their own cases.
- dom: `cursor-css.dom` (the rule, and that the selector excludes
  `aria-disabled`), `use-is-hydrated.dom` (first render `true` once the root
  is stamped), and the Desk runners dom test (the field follows a new
  `filter.query`). The plural sites' dom tests gain a one-count case.
- e2e: the walk's cursor finding rides on every spec. No new spec.

## Issues

- Closes: #1348, #1114, #1349, #1266, #1350, #1351, #1352, #1364.
- Opens: none yet.

## Open questions

- GUESS: the leftover `cursor-pointer` classes stay. Removing them would
  touch about 40 components for no visible change.
- GUESS: the plural scan covers the whole of `src/`, internal error strings
  included ("1 bytes"). That is cheaper than deciding which strings are copy.
