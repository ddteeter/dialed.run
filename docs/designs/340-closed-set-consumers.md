# Design: 340 every table can leave, and every dark ground is in `dark:`

## Problem

A set grows (a table, a ground) and a list written by hand elsewhere keeps
the old members. Nothing fails. #1224: the 3-year sweep's deletes had no
`review_audit`. #768: the `dark` variant's selectors had no night ground.
This is #1583, under #1565, slimmed by the owner (2026-12-05) to the two
checks that catch those two bugs. The lists half (a typed rule against
hand-listed members of a union or an enum column, and
`switch-exhaustiveness-check`) is deferred to #1612.

## Approach

**1. The schema's tables: `test/architecture/tables-leave.node.test.ts`**
(`node` project). Every table in `src/db/schema-*.ts` is named by a delete
in `src/`, or is on `KEPT` with a reason; a `KEPT` table that gains a
delete fails too, and so does a `KEPT` row for no table. The tables come
from the schema modules, never a list in the test, as
`test/account/purge-coverage.test.ts` reads them. The deletes are read with
TypeScript's parser, inside one top-level declaration:

- `<db>.delete(<table>)`;
- a helper that deletes its own parameter (`deletedBefore`, `heldDelete`),
  called with a table;
- a list of tables in a declaration that deletes by variable (the purge's);
- `sql` text `DELETE FROM ${<table>}`.

On main 56 of 64 tables are named by a delete. The other 8 get a `KEPT`
row: `brands`, `products`, `invite_codes`, `cron_checkpoints`,
`weather_observations` with a reason each, and `link_reads`,
`product_snapshots`, `link_landings` with "retention owed: #1611" (owner,
2026-12-05).

It asks whether a table's rows can leave, not when: a table only the purge
deletes from passes. A row for every table saying when (64 rows) would
restate what 56 deletes already say.

**2. The grounds: one more test in `test/ui/contrast.dom.test.tsx`.** Every
selector in `src/ui/tokens.css` that applies `ground-ink` at every width is
in the `dark` variant's `:where(…)` list in `src/styles.css`, with its
`@media` if it has one, or is on `NOT_THE_PAGE` with a reason; and the
variant names no selector that does not. Two rows on main: the ink block
(`dark:` asks about the page, design 185, and nothing drawn inside one has
a dark half) and a row press. A ground dark only below a breakpoint
(`max-wide:ground-ink`) is not read; it is listed in the test's comment.

**Why not a pin on each set's members.** The same file already pins the
number of `@apply`s in `tokens.css`. It was written in the PR that added
the night ground (#509), where the variant missed night, and re-pinned for
the paper ground. A re-pin asks nothing of the variant.

## Contract touches

- Schema, routes, bindings, queues, crons: **none**. No `src/` change.
- **Needs the `owner-approved` label:** the new file in `test/architecture/`
  (owner, 2026-12-05). `test/ui/contrast.dom.test.tsx` is not protected.
- `.claude/rules/schema.md` says a new table needs a delete or a `KEPT`
  row; `.claude/rules/ui.md` says a new dark ground meets the variant's test.

## Test plan

- `tables-leave.node.test.ts` checks itself: it found more than 50 tables,
  and a fixture for each of the four ways a delete is read passes, while a
  table no fixture deletes fails.
- The ground test checks its reader: it found the dark page, night and the
  ink block, and a fixture variant with night left out fails naming it.
- **Replay.** #768 re-introduced (night out of the variant) fails the
  ground test naming `[data-ground="night"]`; #1224's `review_audit` half
  re-introduced (its sweep delete removed) fails `tables-leave` naming
  `review_audit`. Both reverted; the PR states the result.

## Issues

- Closes: #1583.
- Deferred: #1611 (retention for the three tables), #1612 (the lists rule
  and switch exhaustiveness).
- Opens: #1617 (watch), the hi-viz card's own ground (`data-ground="paper"`)
  still reads as dark to `dark:` on a dark page; nothing drawn inside it
  has a dark half today.

## Open questions

- None open. The leaving gate keeps its own set (design 311's recorded
  call), so `account/route-decisions.ts` is not read here.
