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

- **#1497** (owner, 2026-12-03)
  - The age closure revokes the Strava grant in the closing batch. It goes through the revocation outbox, `strava_revocations` (law 8c), which the purge and a disconnect use.
  - `disconnect()`'s three batch statements, in `runs/strava/oauth.ts`, become one exported builder in `runs/strava/deauthorize.ts`, beside `revocationOf`:
    1. the revocation row, `INSERT … SELECT` from the connection;
    2. the delete of the connection;
    3. the reminder Gave-up clear.
  - Both `disconnect()` and `ageClosure`'s `writes` call the builder. It carries the held guard that 25c's PR B (#1408) adds to `disconnect()`, so this commit is based on PR B.
  - After the batch, `ageClosure` returns an `afterwards` hook, the queue's fast path. `banUserAction`'s settle callback calls it, and if the send fails the daily digest re-dispatches.
  - No "Strava disconnected" email (owner, 2026-12-03): the age-closure email is the one notice.
  - A Reopen within the week leaves Strava disconnected; the runner reconnects.
- **#1466**
  - `firstReportHidingAtOnce()` counts only reports made since the row's `opened_at`. A row with no `opened_at` counts them all, as now. `opened_at` is already reset on each reopen (`review.ts`, the `onConflictDoUpdate`), so the clock runs from the report that reopened the row.
  - The reminder's key gets the opening: `removal_reminder:<subjectType>:<subjectId>:<openedAt>:<operator>`.
  - The report ref gets an optional `openedAt` (law 9). `isRemovalUndecided` holds to it, so a delayed reminder from an earlier opening goes unsent.
- **#1467**
  - The summary owes an optional list of its requests' refs (law 9).
  - At the send, the summary is still owed while any of those requests is undecided, and its `count` becomes the number still undecided. This uses the same before-send rewrite as `withReceiptConfirmToken`.
  - A summary from before this deploy has no refs: it checks nothing and keeps its count.
- **#1469** (owner, 2026-12-03)
  - A link whose expiry falls within `LINK_SEND_WINDOW_S` of the page load is its own panel state.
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
  - the clock and key of a reopened row;
  - the ref's `openedAt` check;
  - the summary's recount, and the summary unsent at zero;
  - an age closure's batch writes a revocation and deletes the connection;
  - a closure with no connection writes nothing for Strava;
  - the builder's guard.
- ui: the `live` panel state in `closed-panel.test.ts` and the dom test.

## Issues

- Closes: #1497, #1466, #1467, #1469, #1491.

## Open questions

None open.
