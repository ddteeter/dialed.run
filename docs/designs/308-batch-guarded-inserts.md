# Design: 308 batch-guarded reads inserts; three job races

## Problem

`dialed/batch-guarded` (design 277 §4) holds a batched update or delete
that can change no row while the rest of its batch commits. An insert can
do the same: `onConflictDoNothing()` (#1333), `insert … select … where`
and `onConflictDoUpdate({ setWhere })` (#1281). So can a `.where()` put on
a builder made elsewhere, which the rule cannot read (#1281). Two jobs
have the bug the rule exists for: the Strava reminder's email branch
(#1331) and the dead-letter's import failure (#1327). One reminder filter
is too narrow (#1262).

## Approach

**The rule** (`eslint/batch-guarded.ts`). An `.insert(t)` is a write the
rule holds when it can write no row: it inserts from a `.select(…)`, has
`.onConflictDoNothing()`, or its `onConflictDoUpdate` config has a
`setWhere` or `where`, read from the config's type, so a config a
function builds counts. `targetWhere` names an index and does not count.
Placement, helpers and the opt-out work as they do for updates. A
`.where()` on an update or delete whose chain does not start at
`db.update(t)` / `db.delete(t)` is reported outright, opt-out or not:
`server.md` already says not to write it.

**Its hits** (measured on main): 67, all inserts (51 from a select, 16
on a conflict that does nothing); 0 `setWhere`, 0 late `.where()`. About
40 are calls to ~10 helpers built to write only when a condition holds
(`outboxInsertWhere`, `gaveUpUpsert`, `notificationInsert`,
`enqueueForReview`, …). Their opt-out goes in the helper, which settles
every caller. Every other site gets `guarded()` or its own reason (277's
ruling, #1098). Files of 22a and 22d get comment lines only.

**#1331.** The email branch runs `[...guarded(claim), bell, email]`
through `runGuarded`; a miss means another message decided the event,
so it writes nothing and stops. The pairing branch's claim keeps an
opt-out: its pairing is guarded already, and a pairing that lands is
this event's answer even when another message claimed first.

**#1262.** `unpairedUploadFor` pairs `source in ('file', 'garmin')`.

**#1327.** `failImportWrites` guards its status update on the row still
being this message's to fail: `pending`, or `processing` under this
message's claim (the condition the claim already uses, shared). A miss
rolls back the notice, the owed delete and the Gave up row. `giveUpEach`
and `failImport` run their batch through `runGuarded`, and a miss is a
no-op: the row went to the message that changed it.

## Contract touches

- Schema changes: **none**. Bindings, queues, crons, routes: **none**.
- Diagrams: `import.c4`'s give-up guard now holds at write time; the
  story's wording is checked against it.

## Test plan

- node, `test/eslint/batch-guarded.node.test.ts`: each insert shape fails
  in a batch (the reminder claim's shape is the fixture for #1333), and
  passes guarded, alone or opted out; a plain insert, a `targetWhere`
  and a conflict update with no condition pass; a config built by a
  function is read; a late `.where()` fails, held or returned.
- worker, `test/runs/consumer.test.ts`: another message pairs and claims
  in `beforeNextWriteBatch`, and the email branch writes no bell row and
  owes no email (#1331); a dead letter whose row is concluded or claimed
  in `beforeNextWriteBatch` keeps that row as it was, with no notice and
  no Gave up row (#1327); the past-limit failure likewise.
- worker, `test/runs/reminder-match.test.ts`: a reminder landing after a
  Garmin import pairs with it and writes no reminder (#1262).
- worker, `test/ops/gave-up.test.ts`: a guard miss in `giveUpEach` writes
  nothing and does not throw.

## Issues

- Closes: #1333, #1281, #1331, #1262, #1327.
- Opens: whatever the site re-read finds without an honest reason.

## Open questions

None open. Scope (all 67 sites in this PR, helpers first) was ruled by
the wave coordinator, 2026-11-30.
