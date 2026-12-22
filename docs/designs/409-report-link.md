# Design: 409 a web address for Report

> Wave 33, lane 33c. #2164. Owner, 2026-12-22: Report gets its own web address,
> for the iPhone app's Report row (#1975).

## Problem

The report sheet opens only from a link at the foot of a run's page. The iPhone app
has no report form, so its Report row can open the page but not the sheet.

## Approach

`/feed/entry/$entryId?report=true` is the run's page with the sheet already open. It
is a search param on the page there is, as `?saved=true` is, so who may see the run is
decided exactly where it is now.

- **`entrySearch`** (`modules/feed/kit-push.ts`) gains `report`. Anything but `true`
  reads as the plain page.
- **`ReportAffordance`** takes `isAsked` and `onAnswered`, both optional. Asked, its
  sheet is open from the first render. Closing it unfiled calls `onAnswered`, once.
- **The route** answers it by replacing the address with the same one without
  `report`. A replace, not a push: the entry in the history becomes the plain page, so
  Back goes to where the reader came from, and a reload shows the page.
- Filing leaves the address. A new one would load the page again, and the run, hidden
  from its reporter by then, would send them to the feed as they pressed Send. A later
  reload or Back does lead to the feed, as after any report today, so never the sheet.
- Pressing the link on the page works as it does today and leaves the address alone.

| Who follows it                     | What they get                                                                  |
| ---------------------------------- | ------------------------------------------------------------------------------ |
| Signed in, may see the run         | the page, with the sheet open and focus in it                                  |
| Signed out                         | log-in, then the same address: the way back already keeps a search             |
| A new runner with no handle yet    | choosing one, then onboarding, as from any link today. The address is not kept |
| May not see the run, or it is gone | the feed, as now: the loader answers before anything reads `report`            |
| Its own author                     | their page. It has no Report link, so no sheet                                 |

**Focus on closing.** Opened from the link, the browser gives focus back to the link.
Opened by the address there is nothing to give it back to, so it goes to the link.

**A person or a comment, later.** A person is cheap: the profile page hands the same
component its subject, so it is the same param and two props. It is not built here.
There are no comments in the app to report.

## Contract touches

- Schema, bindings, queues, crons, new routes: **none**
- Words: none new
- Screens: D (a run), W1 (report)

## Test plan

- `test/modules/kit-push.dom.test.tsx` (`ui`): `report` parses only `true`.
- `test/safety/report-affordance.dom.test.tsx` (`ui`): asked opens it; closing answers once and filing not at all, and each leaves it shut; focus lands on the
  link; signed out and the author's own draw nothing; not asked is as today.
- `e2e/safety/safety.journey.spec.ts`, extended: signed out, the address goes to
  log-in and comes back to the open sheet; focus is in it; closing leaves the plain address; a reload
  stays shut. Only a real browser and server show the address and the way back.
- Demo: the same steps, recorded.

## Issues

- Closes: #2164

## Open questions

None.
