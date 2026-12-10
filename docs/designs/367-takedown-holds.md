# Design: 367 take-down holds and Desk reads (lane 30c)

## Problem

Wave 27's second-model reviews found four races in copyright holds,
take-downs and the import dead letter. Each one leaves D1 saying something
that isn't so: a hold over deleted material, a photo deleted under its own
hold, a take-down recorded twice, or a Desk Retry cancelled. Separately,
the Desk's runner filters and counts read every account (#1602).

## Approach

- **#1604, a purge waits on the other hold on its kit** (owner,
  2026-12-10: "wait", and the converse). A kit's purge waits while a
  photo on it has its own `hidden` hold, and a photo's while its kit's
  does (`keptByAnotherHold`, as `failsWhileHeld` in `didPurgeHeld`'s
  batch). It checks `hidden` only, never `purging`, so two purges cannot
  wait on each other. A refused purge stays `purging`. The claim's
  stale take-over skips a purge still waiting, so waiting purges never
  fill the page of 50. `deleteAfterCase` answers `recorded` with
  `isWaiting`. The Desk says "Case over. A photo on it is still held, so
  it is deleted once that hold ends." for a kit, and "Case over. Its kit
  is still held, so it is deleted once that hold ends." for a photo
  (owner, 2026-12-10).
- **#1605, no hold over deleted material.** `copyrightHoldWrites` wraps the
  hide in `guarded()`, so a subject deleted since the read rolls the batch
  back. `landTakeDown` reads `commit`'s `{ ok: false }` and answers
  `already_removed`.
- **#1606, one record per held take-down, without a migration.**
  `takenDownWrite` becomes an `INSERT … SELECT … WHERE NOT EXISTS` on the
  subject (`held_take_downs_subject` serves it), wrapped in `guarded()`.
  SQLite runs a batch as one write transaction, so the second of two
  concurrent decisions inserts nothing. Its whole batch rolls back: no
  audit row, no notices. It answers `already_removed`, as #1605 does. A
  unique index would add nothing beyond this guard, and adding one to a
  deployed table is a constraint change.
- **#1607, a stale dead letter leaves a retried import alone.** The Desk's
  Retry mints its job first and writes the job's `claimId` to `claimed_by`
  as it puts the row back to `pending`. The failure guard's `pending`
  branch then needs `claimed_by` to be NULL or the dead letter's own claim.
  A never-claimed upload (NULL) and a delivery its own message put back
  still fail as before. The retried row carries the new claim, so the old
  dead letter misses.
- **#1602, filters driven by their own index.** A filter becomes the set of
  matching ids (`reports_subject`, `user_profiles_banned_at`), joined out
  to `user` in that order (`CROSS JOIN`). The page sorts only the
  matches, and each count counts only them. The unfiltered page and total
  stay as they are. Flagged reads the removals in `moderation_actions`,
  and no index narrows that read to the intimate ones. So it grows with
  removals, not accounts; a watch issue tracks it.

## Contract touches

- Schema changes needed: **none**
- New route files: none. New bindings/queues/crons: **none**
- Screens: the Desk's Holds (one new outcome sentence, owner-worded)

## Test plan

- `worker`: a kit's purge refused by a photo's hidden hold, then purged the
  sweep after the photo's hold ends. The same through `deleteAfterCase`
  (`waiting`). A photo hold that is already `purging` does not block.
- `worker`: a copyright takedown whose subject is deleted between the read
  and the batch writes nothing and answers `already_removed`.
- `worker`: two take-downs of one held subject planned before either lands.
  One row, one audit row, one notice; the second answers `already_removed`.
- `worker`: a dead letter replayed after a Desk Retry leaves the row
  `pending`, and the retried job then claims it. A never-claimed upload's
  dead letter still fails it.
- `worker`, table-size: Reported, Closed and Flagged, page and count, read
  the same rows beside 500 and 1,000 other accounts, each checked once with
  its index dropped.
- `ui`: the Holds row's `waiting` sentence.

## Issues

- Closes: #1602, #1604, #1605, #1606, #1607.
- Opens: #1753 (watch: the Flagged filter reads every removal on record).

## Open questions

None open. Both #1604 calls were answered by the owner on 2026-12-10, and
the answers are recorded on the issue.
