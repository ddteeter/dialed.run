# Design: 326 deletion and email tail, part 2 (wave 25, lane 25b)

Follows design 323 (#1477).

## Problem

Five more loose ends around closing, deleting and reminding.

- **#1497** An age closure leaves the runner's Strava connection live until the purge, a week later.
- **#1466** A Review row that is reopened keeps its first report's removal clock and reminder key.
- **#1467** The removal reminder summary goes out after its requests are decided.
- **#1469** D8's panel reads a deletion link still in its send window as sent a week ago.
- **#1491** `deletionLinkStory` has no failure path for `markLinkSent`.

## Approach

- **#1497** (owner, 2026-12-03). **Its own PR (PR 3), on a branch from main after 25c's PR B (#1408) merges** (coordinator-25, 2026-12-03), so #1466 ships hours sooner. PR 2 carries the other four.
  - The age closure revokes the Strava grant in the closing batch. It goes through the revocation outbox, `strava_revocations` (law 8c), which the purge and a disconnect use.
  - The three batch statements of a disconnect become one builder, `disconnectionWrites` in `runs/strava/deauthorize.ts`, beside `revocationOf`:
    1. the revocation row, `INSERT … SELECT` from the connection;
    2. the delete of the connection;
    3. the reminder Gave-up clear.
  - `disconnect()` calls it held to the connection the page showed (`strava-connection-shown`, from #1408), and `deauthorizeAthlete` held to the event's grant (`deauthorized-grant`, #1094). The age closure calls it unheld: a connection gone since the read revokes nothing and never refuses the closure.
  - `stravaDisconnectionOf(db, userId, at)` in `runs/strava/oauth.ts` reads the connection and returns its `writes`, on the primary it read from, and an `afterwards`, the queue's fast path (`dispatchRevocation`, which `disconnect()` shares). A runner with no connection at the read still gets the revocation and the delete (`revocationAndRemoval`), so a first connection made before the batch is revoked too; the daily digest dispatches it. The reminder clear runs only while the connection is still that athlete's (`gaveUpClearPrefix`'s `onlyIf`), since unheld the athlete may be another runner's by then (second-model review).
  - `ageClosure` takes the primary handle, puts the writes in the closing batch, and returns `afterwards`. `banUserAction`'s settle callback calls it beside `settleOwedEmail`; if the send fails, the daily digest re-dispatches (`redispatchStrandedRevocations`).
  - No "Strava disconnected" email (owner, 2026-12-03): the age-closure email is the one notice.
  - A Reopen within the week leaves Strava disconnected; the runner reconnects.
- **#1466**
  - `firstReportHidingAtOnce()` counts only the reports filed since the row's last Approve (`approved_at`), its own second included, as `fileReport`'s bar already does (`sinceLastApproved`). A row never approved counts them all, as now. Each caller already joins `review_queue`; the reconcile sweep's LEFT join finds no row, so it counts them all too.
  - Not `opened_at`, as first designed: a report that reopens a row is written a second or more before `enqueueForReview` stamps the opening, so it would fall outside its own clock; and `opened_at` moves while the row is still open (`keepsOpening`), which would drop an earlier report still waiting.
  - A burst release approves with no `approved_at`, so a row it released runs its clock from the first report, as now: nobody read those reports.
  - The reminder's key gets the opening: `removal_reminder:<subjectType>:<subjectId>:<approvedAt or 0>:<operator>`.
  - The report ref gets an optional `approvedAt` (a number, or null for none; law 9). `isRemovalUndecided` holds to it (`approved_at is ?`), so a delayed reminder from an earlier opening goes unsent.
- **#1467**
  - The summary owes an optional list of its requests' refs (law 9).
  - At the send, the summary is still owed while any of those requests is undecided, and its `count` becomes the number still undecided. This uses the same before-send rewrite as `withReceiptConfirmToken`, and that one read is the check: a count of none is not sent (second-model review).
  - The summary is keyed by its firing, not its clock hour: two firings in an hour name different requests, and the outbox keeps a key's first payload (second-model review).
  - It names at most `SUMMARY_NAMES_AT_MOST` (1,000) requests, far inside an outbox row's 2 MB; past that it names none and goes as owed, with its count (second-model review).
  - A summary from before this deploy has no refs: it checks nothing and keeps its count.
- **#1469** (owner, 2026-12-03)
  - A link whose expiry falls within `LINK_SEND_WINDOW_S` of when it was read is its own panel state. The time is the link read's own (`deletionLinksOf`'s `readAt`), not the page's: the loader takes its time before its reads (#1286), so a link claimed between the two would read as sent (second-model review).
  - Tag: `[LIVE UNTIL <time>]`, in UTC as every Desk time.
  - Line: "Send again after it runs out."
  - No pill: a press would be refused while the link is live.
  - There is no new column, because this reading is true both for a link still being sent and for a sent link in its last minutes.
- **#1491** `deletionLinkStory` gains the failure path:
  - `markLinkSent` fails after the email has gone;
  - the link keeps only its send window;
  - the Desk sees the error, and the panel reads "[LIVE UNTIL …]" (#1469);
  - the next press after the window sends a fresh link.

## Contract touches

- Schema: **none**. Payloads: optional fields only (law 9).
- Routes, bindings, queues and crons: none.
- Screens: D8's closed panel gains one state, `[LIVE UNTIL <time>]`. It goes in a design delta: `docs/design-deltas/326-deletion-and-email-tail-2.md`.

## Test plan

- worker:
  - the clock and key of a reopened row, at the reminder and on the Desk;
  - the ref's `approvedAt` check;
  - the summary's recount, and the summary unsent at zero;
  - an age closure's batch writes a revocation and deletes the connection;
  - a closure with no connection writes nothing for Strava;
  - the builder's guard.
- ui: the `live` panel state in `closed-panel.test.ts` and the dom test.

## Issues

- PR 2 closes: #1466, #1467, #1469, #1491.
- PR 3 closes: #1497.

## Open questions

None open.
