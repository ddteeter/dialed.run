# Design: 338 a run's zone comes through one door (`dialed/run-zone`)

## Problem

A run is dated where it was run: in its observation's zone, else its runner's
saved zone, else UTC (R-96; owner, 2026-11-20, #925). `runZoneOf` and
`runDayOf` in `src/lib/dates.ts` hold that rule, and nothing holds a screen to
them. A screen can read `conditions.timeZone` itself and hand it to a label
with its own fallback, or none, and then one run shows on two days: #681 (the
parsed card fell back to the device, the duplicate receipt to nothing), #770
(the verdict form; and the band card, which called the door with `undefined`
for the runner), #929 (the feed card, entry detail and the report label).
#1578 is the same shape, live. Re-introduced on main with its tests taken
out, #929 passed every local check (#1580, under #1565).

## Approach

A typed lint rule, `eslint/run-zone.ts`, registered beside
`dialed/r2-delete-keys` (#1525), which is the same kind of rule: one door,
known by declaration. It holds the two places a screen can take a zone of its
own from, and the door's own second argument.

1. **The observed zone is read only at the door.** A read of the `timeZone`
   that `Conditions` (`lib/contracts/conditions.ts`) or the weather reading
   (`lib/contracts/weather.ts`) declares, through any type that takes the
   field from them, is reported unless it is
   - the observed-zone argument of `runZoneOf` or `runDayOf`;
   - copied into another such `timeZone`, as one reading is shaped into
     another (the `x.timeZone !== undefined && { timeZone: x.timeZone }`
     spread included);
   - in `src/modules/weather/` or `src/lib/dates.ts`, which store it and
     resolve it.

   A destructured `timeZone` and `["timeZone"]` are reads.

2. **The device's zone is asked only in `lib/dates`.** Outside it the rule
   reports an `Intl.DateTimeFormat` built with no `timeZone` option (it
   formats in the runtime's zone, and is how the device's zone is read), a
   `Date`'s `toLocaleDateString`, `toLocaleTimeString` or `toLocaleString`
   without one, and a call of `deviceTimeZone()`. A formatter that names its
   zone is left alone: `feed/posted.ts`, `runs/run-months.ts` and
   `ReminderDayLine.tsx` each take the zone their caller resolved.
3. **The door's runner zone is never written as nothing.** `undefined` or
   `null` there is reported. #770's band card was that call.

The opt-out is for a time that is not a run's, on the line before the
statement:

    // run-zone -- <whose time this is, in 20 characters or more>

A marker before nothing the rule holds is reported, as `batch-unguarded`'s is.

**Why not the scan #1580 names.** Each was prototyped read-only on main at
`30c5ac6c3`, and on #929 re-introduced there (three sites):

| mechanism                                                                               | reported | against the rule | not against it | #929's sites |
| --------------------------------------------------------------------------------------- | -------- | ---------------- | -------------- | ------------ |
| ast-grep: `.timeZone` or `deviceTimeZone()` as an argument of a `lib/dates` label       | 4        | 2                | 2              | 0 of 3       |
| the same, with the wrappers outside `lib/dates` added by name                           | 4        | 2                | 2              | 3 of 3       |
| text scan: `.timeZone` anywhere but a door's arguments, the profile's column, the homes | 20       | 8                | 12             | 3 of 3       |
| this rule                                                                               | 10       | 8                | 2              | 3 of 3       |

#929's sites called `postedLabel`, `runWhenLabel` and `entryReportLabel`,
wrappers in `feed/posted.ts`, so a list of helper names is one more list to
keep, and it still misses five reads on main that put the zone in a variable
or return it from a function before any label sees it. The profile's home
zone is also a `timeZone`, which text cannot tell from the observation's: the
text scan's extra ten are five home-zone reads, three copies between readings
and two reads of a zone the door already answered. Which `timeZone` it is,
is a fact of the declaration. The repo's door scans in `test/architecture/`
(`one-link-rule`, `weather-tables`) work because their names are unique.

Run on the tree before each of #681, #770 and #929, clause 1 reports the
screens that PR fixed (the parsed card, the duplicate receipt, the runs list
and run detail; the verdict form; the feed card, entry detail and the report
label), and after it they are gone. #681's and #770's fixes each show as a
new hand copy of the door, and both copies are still on main.

**The ten sites** (under `src/modules/`):

| site                                                                                                          | what happens                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `runs/components/VerdictBacklog.tsx:92`, `feed/attach/components/AttachKit.tsx:799`                           | **#1578.** Dated through `runDayOf`, with the runner's zone its loader hands in                                                                                                                                   |
| `feed/moderation/run-day.ts:50`                                                                               | **New.** The removal email's run day reads the observation's zone alone, so a run with none is dated in UTC. Through `runZoneOf`, with the runner's zone read beside the run                                      |
| `runs/service.ts:424`, `:624`; `feed/entries/components/VerdictForm.tsx:322`; `safety/review/desk-kit.ts:219` | Hand copies of the door (`conditions?.timeZone ?? homeZone`) that agree with it today. Each becomes a call of `runZoneOf`. `RunConditions` takes `timeZone` from the reading's type, so the copy at `:359` passes |
| `runs/garmin/components/GarminImport.tsx:71`                                                                  | The picker dates a run not imported yet on the device's zone; once imported, the list dates it in the run's zone, else the runner's. Through the door with the runner's saved zone (owner, 2026-12-05)            |
| `onboarding/time-zone.ts:260`                                                                                 | Opt-out: the runner's own zone, worked out from their latest located run. Not a date                                                                                                                              |
| `closet/components/use-runner-zone.ts:23`                                                                     | Not a run: a garment's retired date. It calls `deviceTimeZone()` under the opt-out; whether it should read the viewer's home zone (R-96 (3)) is its own issue                                                     |

**Not covered.**

- A run's start handed to a label with no zone at all. Of 69 calls of the
  `lib/dates` label helpers outside it, 37 name no zone, and nothing in an
  epoch's type says it is a run's. Three are: `VerdictBacklog.tsx:234` ("Same
  as Sat, Aug 29?" is the suggested kit's run, always in UTC: a bug, filed
  apart) and `ops/desk/gave-up.ts:118` twice (documented as the Desk's
  clock). The other 34 are the Desk's times, and two runner-facing days that
  are not a run's. See Open questions.
- The viewer's zone handed to the door for another runner's run.
- A zone carried out under another property name by a spread of the whole
  conditions.

## Two PRs (owner, 2026-12-05)

- **PR 1, the wrong days, on their own tests.** Closes #1578.
  - The verdict backlog: `Backlog` (`lib/contracts/backlog.ts`) gains the
    runner's saved zone, which `verdictBacklog` reads beside its rows
    (`viewerZone`, as `band-runs.ts` does), and `runDay` dates each row
    through `runDayOf`.
  - Attach's Most likely line: `PrefillCandidate` gains the runner's zone
    and the kit's run start, and the line dates the run through `runDayOf`.
    It dated the entry's `createdAt`, which is when the kit was saved, not
    the day it was worn; the backlog's suggestion already dates its run
    (`wornAt`).
  - The removal email (`feed/moderation/run-day.ts`): `runZoneOf` with the
    runner's zone read beside the run. Only the weather read degrades.
  - The Garmin picker: `GarminPicker` gains the runner's saved zone, and
    each row dates through `runZoneOf`; the device's zone is no longer read.
- **PR 2, the rule.** `eslint/run-zone.ts` and its registration, the four
  hand copies converted to `runZoneOf`, the opt-outs, and `.claude/rules/ui.md`
  and `runZoneOf`'s comment name the rule. Closes #1580.

## Contract touches

- Schema changes, route files, bindings, queues, crons: **none**.
- **Human-managed, granted (owner, 2026-12-05):** `eslint.config.js` (the
  import, the registration and `"dialed/run-zone": "error"`, as #1525 added
  its rule), and the new `eslint/run-zone.ts` beside the other rules. Nothing
  in `guardrails.config.json`, `stryker.conf.json` or `test/architecture/`.
- `lib/contracts/backlog.ts`, `PrefillCandidate` and `GarminPicker` gain the
  runner's zone (PR 1).
- Design 305 lists no check for this shape; nothing there changes.
- About 12 files under `src/` change across the two PRs. The push gate
  mutates each changed file whole.

## Test plan

- `test/eslint/run-zone.node.test.ts` (vitest, `node` project), probes typed
  in the real program as `r2-delete-keys.node.test.ts` does. Passes: the
  door's argument; a copy into `Conditions`; a read in the weather module; a
  formatter that names its zone; the profile's `timeZone`; a marker. Fails:
  `dayLabel(at, conditions?.timeZone)`; the same through a wrapper;
  `conditions?.timeZone ?? homeZone`; one returned from a function; one
  destructured; one read off the zod-inferred reading and off a `Pick` of
  `Conditions` (the declaration is followed through both);
  `new Intl.DateTimeFormat()`; `toLocaleDateString()`; `deviceTimeZone()`; the
  door with `undefined` for the runner; a marker with a short reason; a marker
  on nothing.
- Fixes, vitest (`ui` and `worker`): a run with no observed zone, two hours
  before midnight UTC, for a runner whose saved zone is west of UTC, reads
  the runner's day in the backlog row, in Attach's Most likely line, in the
  removal email and in the Garmin picker; a run with an observed zone still
  reads its own.
- **Replay.** Re-introduce #929: `npm run lint` fails at `PostCard.tsx`,
  `EntryDetail.tsx` and `routes/feed/entry.$entryId.tsx`. The prototype
  reported all three, and #770's band card with `undefined` put back. On main
  with both PRs' fixes and opt-outs it reports nothing.

## Issues

- Closes: #1578 (PR 1), #1580 (PR 2).
- Filed: #1609, the backlog's "Same as" date in UTC (`VerdictBacklog.tsx:234`).
- Opens (PR 2): the closet's retired date on the device's clock.

## Decisions and what stays open

- **The grant**: given (owner, 2026-12-05).
- **The Garmin picker's clock**: the runner's saved zone through the door
  (owner, 2026-12-05). After #1110's ruling that is the device's zone anyway
  for a runner with no place saved.
- **One PR or two**: two, fixes first (owner, 2026-12-05).
- **#1110's cookie.** Its head script will read the device's zone outside
  `lib/dates`; it takes the opt-out once it and the rule are both on main.
- **Should the zone stop being optional in `lib/dates`?** `tsc` would then
  report the 37 calls (19 files), each would say `UTC` or take a zone, and the
  next run dated with none would not compile unnoticed. It does not say which
  zone is right, and 34 of the 37 are one-word edits. Not taken up here;
  recommended as its own PR after this one, if at all.
