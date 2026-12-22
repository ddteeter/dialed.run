# Design: 380 late duplicates and safety emails

> Wave 33, lane 33b. PR 1: #1831, #1832, #1833, #1834. PR 2, stacked:
> #1835, #1836, #1812, #1813.

## Problem

Three presses and one queue job still trust that a request arrives once and
in order. A late copy of an Unfollow deletes a newer follow, a late copy of
a time correction undoes a later one, and a late copy of an export press can
build a second export. A Strava reconnect can be ended by a revoke already
on its way. Four smaller faults sit beside them: operators are emailed about
removals already decided or already alerted, one dead letter that throws
strands the rest of its delivery, and a run with no place loses the band its
runner set.

## Approach (PR 1)

- **#1831, Unfollow.** Held to the follow the page showed, by
  `follows.created_at`, as Unblock is (`heldDelete`). A follow already gone
  is done; one made since is refused with `changedSinceLoaded()`. H and
  runner search read `followedAt` in place of a boolean, and `follow`
  answers the time, so the pill holds it for the next press. A follow that
  is silently ignored (a runner the follower may not see) answers a time
  too, so the answer still says nothing about who is there.
- **#1832, retime.** The press carries `shownStartedAt`, the start the card
  showed. The run moves only from that start, in the UPDATE's own WHERE. A
  run already at the asked start is the first call having landed, as today.
  Anything else is `refused`, which the card already draws.
- **#1833, export.** The key goes in `idempotency_keys` (kind `export`, a
  TS enum value: no migration), written first in the insert's batch. A
  repeat whose export was swept answers what the row shows now and builds
  nothing. A key with no row of its own still answers from `data_exports`.
- **#1834, revoke.** The job marks the revocation row before it calls
  Strava. A reconnect cancels only an unmarked row, or one whose mark is
  past its lease; if a marked row holds the same token, the reconnect's
  batch writes nothing and the runner sees "Strava didn't connect." with
  Try again. The mark is not exclusive: revoking twice is the same as once,
  so a redelivery marks again and calls again. Needs a column (below).

**From the second-model review of PR 1.** Five changes: a reconnect also
connects nothing when the revoke landed while Strava was answering it; an
export press answered by an export already there keeps its key too; the day
a retime must stay on is read from the weather primary; the Follow pill
takes the time a fresh read of the page shows; and `follow` answers every
runner the follower may not see alike.

Left: two different export presses can still both pass the one-a-day check
when the first one's build ends between the second one's read and its
write. That was so before, and it is a second press, not a late copy. An
export made before the deploy has no key row, so a late copy of its press
after the sweep still builds one.

**Left as is.** Both holds are to a time in whole seconds. A follow, an
Unfollow and a second follow inside one second share a value, and so does a
start moved away and back to exactly where it was. Only a counter column
would close those; neither is worth one. The second needs no one second: a
late copy of the first correction, after the runner put the time back by
hand, moves the run again.

## Approach (PR 2)

- **#1835.** The first at-once report in a Review row's opening owes the
  alert. A later one owes none while that removal is queued and undecided,
  and owes it with the first one's deadline when the first one's hide never
  landed. "First" is by report id, a total order, so two filed at once
  never leave the operators untold.
- **#1836.** `removal_requested` carries the `removal` reference
  `removal_reminder` does, and takes its check. `removal_due` names its
  subject in a field of its own (`reported`): its Review row is made in the
  alert's own batch, so the row's id is not known when the payload is
  built, and an older deploy drops an unknown field where it would refuse
  an unknown kind of `removal`. A row owed before the deploy has neither
  and goes as owed (law 9).
- **#1812.** `deadLetterEach` catches per message, reports and retries that
  one, and goes on, as `consumeEach` does.
- **#1813.** `conditionsForRuns` applies a band to every run in the batch,
  then reads the cache for the runs with a place.

## Contract touches

- Schema: **`strava_revocations.claimed_at`, a nullable integer (#1834).
  Approved by the owner, 2026-12-21.** Migration
  `0016_add_strava_revocation_claim`.
- Routes, bindings, queues, crons: **none**. Screens: none redrawn.
- An open tab across the deploy sends no shown state: its Unfollow or
  retime is refused at the parse, and a reload fixes it (as design 325).

## Test plan

All vitest, `worker` unless marked. Each fix starts with its replay failing.

- `test/feed/social.test.ts`: a late Unfollow leaves a follow made since; a
  repeat of one that landed is done; an ignored follow still answers a time.
- `test/modules/feed-profiles.dom.test.tsx` (`ui`): the pill sends the time
  the page read, then the time its own Follow was answered with.
- `test/runs/service.test.ts`: a late retime leaves a later one, with and
  without a place; one that loses a race at the write is refused.
- `test/account/data-exports.test.ts`: a late press after the sweep builds
  nothing; so does one that lost to an export in flight.
- `test/runs/consumer.test.ts`, `strava-oauth.test.ts`: a reconnect during
  the revoke is refused; one after the lease cancels it.
- `verification-class.test.ts`: both `idempotent` rows become `seen`.

## Issues

- Closes: #1831, #1832, #1833, #1834 (PR 1); #1835, #1836, #1812, #1813
  (PR 2).
- Opens: none yet.

## Open questions

- None. The owner approved #1834's column and two duplication grants
  (#1831: `follows.ts`, `OtherProfile`) on 2026-12-21.
