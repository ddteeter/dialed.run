# Design: 321 consent and kit replays (wave 24, lane 24d)

## Problem

A late duplicate of a runner's own press (a retry, a replayed POST, a stale
tab) can undo what they did since: put their runs back in the totals, make
`/@handle` public again, turn an email back on (#1403), re-share a kit made
PRIVATE, revert its verdict, or bring back a retracted kit or a deleted
photo (#1404). And Change pieces draws a retired piece with no mark (#1429).

## Approach

The owner's shape (2026-12-01): an update carries the state the screen saw
and writes `UPDATE … WHERE <field> = <seen>`; a create takes an
`idempotencyKey` whose row outlives the entry as a tombstone.

- **The seen field is a revision, not the value.** A switch is a boolean,
  so "seen on" is just "asked off", and the issue's own case is an ABA:
  off → on (A) → off (B), then A's duplicate (seen off) matches and turns
  totals back on. The same holds for a kit's (verdict, audience). So each
  fact gets an integer revision that every writer of it bumps
  (`SET x = ?, x_revision = x_revision + 1 WHERE x_revision = <seen>`).
  Seconds timestamps (design 307's choice) would let three presses in one
  second through; a counter costs the same column.
  - `user_profiles`: `count_in_totals_revision`, `public_profile_revision`,
    `public_closet_revision`, `default_audience_revision`. One per switch,
    not one per row, so two switches on Privacy never refuse each other.
    Profile-off's move of a PUBLIC default bumps the default's revision too.
  - `notification_preferences.revision`; `outfit_entries.revision`.
  - A missing profile or preference row is revision 0. A press that saw 0
    is an upsert held to 0 (`setWhere`); any other is an `UPDATE` held to
    its revision, which a missing row can't match (`heldProfileWrite`).
- **A miss is refused** with a `ControlRefusal`: "This changed since the
  page loaded." Each control shows it in its own failure band, and the
  page reads itself again (`whileFresh`, then `router.invalidate`) so the
  next press holds the newer revision. A switch whose stored value already
  equals what it asked for answers success (a retry of a press that landed
  is not "changed"). Each write returns the new revision, and the screen
  keeps it as its next seen. A switch's Try again resends the revision its
  press was made at, never one a read brought since.
- **Creates take a key with a tombstone.** New core table `idempotency_keys`
  (`user_id`, `kind` ∈ `entry` | `entry_photo`, `idempotency_key`,
  `target_id`, `created_at`; unique on the first three), written by a
  guarded insert in the same batch as the entry or photo, and never deleted
  by Retract or Delete photo. A repeat answers the first call's target and
  writes nothing. `attachKitAction` (key minted when A2 mounts) and a
  backlog row with no kit use it; `uploadPhoto` moves its key check from
  `entry_photos.idempotency_key` to this table (the column stays; its drop
  is a later contract step, #1433). Deleting a photo writes its key from
  that column if no row has it, for an upload the Worker before 0004 took
  while the deploy was not yet promoted. A photo's insert waits on its
  kit still being there and its key not taken, so a copy racing it is
  answered with the first, and an upload outliving a Retract stores
  nothing (that last predates this design).
- **The verdict** (`submitVerdict`) and **a backlog row over a kit**
  update by `id AND revision = <seen>`, guarded with `runGuarded`, so a miss
  writes no tag, flag or effort either. The backlog's one POST splits in
  two, one class each in the replay column: `saveBacklogRowAction` (no kit
  yet: `{ runId, itemIds, verdict, idempotencyKey }`) and a new
  `judgeBacklogKitAction` (a kit: `{ entryId, seenRevision, verdict }`,
  `judgeKit`). `attachKit` loses its bare-id verdict write. A2 pressed over
  a run that has an entry writes its key naming that entry, so its late
  duplicate after a Retract makes nothing too, and answers whatever its
  key names. A create whose run gained an entry from another tab while its
  batch waited is answered the same way, not failed on the UNIQUE index.
  A backlog create answers revision 0, the one it made, and a repeat by
  its key with another verdict is refused.
- **A retry of a save that landed** (its answer lost) answers success when
  the kit holds what it asked: for `submitVerdict` the verdict, audience,
  tags, the flags it named and its effort; for `judgeKit` the verdict.
- **Change pieces** (`changePieces`, added by the coordinator 2026-12-01:
  #1404's class, and the replay column held it on #1404) sends the
  revision its page opened with. Its batch moves the revision only from
  that one, guarded, so a late duplicate of an older press after the kit
  changed since is refused and writes no row. A press whose list is the
  kit as it stands writes nothing and answers as saved. Like A3 it is a
  form: it holds its opening revision and is not read again.
- **#1429:** `pickerGroups` puts a retired piece on the kit at its group's
  end; `KitPicker` marks it `RETIRED` (MONO.xs); taking it off keeps it
  shown until leave, and the save ask adds "It's retired, so it can't go
  back on." after its flag sentence.

## Contract touches

- Schema (additive, core **0004_add_replay_guards**, coordinator
  2026-12-01): table `idempotency_keys` and six revision columns
  (`integer NOT NULL DEFAULT 0`). `idempotency_keys` is owned by feed.
- `account/purge/purge.ts` deletes `idempotency_keys` rows, since
  purge-coverage reads every `user_id` (granted, coordinator 2026-12-01).
- Bindings/queues/crons: **none**. Routes: wiring only (A2, A3, backlog,
  Settings, Notifications, unsubscribe).
- Screens: Privacy, Notifications, A3's totals sheet, unsubscribe landing,
  A3, backlog (refusal band); A2 Change pieces (#1429).

## Test plan

All vitest `worker` unless named; no new Playwright spec (no new flow).

- Each switch writer: a duplicate holding an older revision after an ABA
  writes nothing and is refused; a retry of a landed press succeeds; a
  missing row inserts only for seen 0; profile-off bumps the default's.
- `submitVerdict`, backlog over a kit, `changePieces`: a stale revision
  writes no verdict,
  audience, tag, flag or effort. Attach, backlog create, photo: a repeat
  key after Retract or Delete photo makes nothing and answers the target.
- `purge`: no `idempotency_keys` row is left. `ui`: each switch sends its
  revision, keeps the returned one, shows the refusal; A3 and backlog
  send theirs; KitPicker's RETIRED mark and order; the save ask's line.
- `verification-class`: the ten rows move off `{ open }` (after #1376's
  column lands from lane 23d), and `judgeBacklogKitAction` gets its own.
  The column's text check follows a named validator passed whole
  (`photoUploadFrom`) only when that validator parses the schema itself.

## Issues

- Closes: #1403, #1404, #1429. Opens: #1433 (the
  `entry_photos.idempotency_key` drop).

## Open questions

- Settled (coordinator, 2026-12-01): the refusal sits in each control's
  existing failure band, and the page is read again. One migration. The
  purge line is granted.
- Settled (owner, 2026-12-01): a retired piece with no flag is named, "…
  comes off. It's retired, so it can't go back on."
- Guesses are listed in `docs/design-deltas/321-consent-and-kit-replays.md`.
