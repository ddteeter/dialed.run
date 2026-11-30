# Design: 308 batch-guarded reads inserts; three job races

## Problem

`dialed/batch-guarded` (design 277 §4) holds a batched update or delete
that can change no row while its batch commits. An insert can too:
`onConflictDoNothing()` (#1333), `insert … select`, `onConflictDoUpdate({
setWhere })`, and a `.where()` put on a builder made elsewhere goes
unread (#1281). The reminder's email branch (#1331, #1372) and the
dead-letter's import failure (#1327) have the bug; a filter is too
narrow (#1262).

## Approach

**The rule.** An `.insert(t)` can miss when it inserts from a `.select()`,
has `onConflictDoNothing()`, or its conflict config's type has `setWhere`
or `where` (`targetWhere` names an index, and does not count). Placement,
helpers and the opt-out work as for updates; an opt-out may follow a
conditional's `?` or `:`. A late `.where()` is reported outright.

**Its hits on main:** 67 inserts (51 from a select, 16 on a conflict).
About 40 are calls to ~10 helpers written to write only when a condition
holds (`outboxInsertWhere`, `gaveUpUpsert`, `notificationInsert`, …):
their opt-out goes in the helper. Every other site gets `guarded()` or
its own reason (#1098). 22a's and 22d's files get comment lines only.

**#1331, #1372.** The email branch's claim is guarded and held to there
being no unpaired import in the window as it runs. A miss (another
message claimed, or the run's import landed) writes nothing, and the job
is decided again. The pairing branch's claim, last in its batch, opts out.

**#1262.** `unpairedUploadFor` pairs `source in ('file', 'garmin')`.

**#1327.** `failImportWrites` guards its status update on the row still
being the message's to fail (`pending`, or `processing` under its claim).
`giveUpEach` and `failImport` run through `runGuarded`; a miss is a no-op.

## Contract touches

- Schema, bindings, queues, crons, routes: **none**.
- `import.c4`'s give-up guard story now holds at write time.
- `.claude/rules/server.md` §D1 names the insert shapes (coordinator's
  grant, 2026-11-30).

## Test plan

- node, `test/eslint/batch-guarded.node.test.ts`: each insert shape fails
  in a batch (the reminder claim is #1333's fixture) and passes guarded,
  alone or opted out; no-condition and `targetWhere` conflicts pass; a
  built config is read; a late `.where()` fails; a branch opt-out reads.
- worker, `test/runs/reminder-match.test.ts`: in `beforeNextWriteBatch`,
  another message claims (no bell row, no email, #1331), or the import
  lands (it pairs, #1372); a Garmin run pairs (#1262).
- worker, `test/runs/consumer.test.ts`: a dead letter's row concluded or
  claimed in the gap keeps its state, with no notice, owed delete or Gave
  up row; the past-limit failure likewise (#1327).
- worker, `test/lib/gave-up.test.ts`: a guard miss in `giveUpEach` writes
  nothing and acks.

## Issues

- Closes: #1333, #1281, #1331, #1262, #1327, #1372. Opens: #1373.

## Open questions

None. Scope (every site, helpers first) was ruled by the wave
coordinator, 2026-11-30.
