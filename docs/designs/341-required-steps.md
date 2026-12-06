# Design: 341 a step every caller hands in is required (`required-steps`)

## Problem

A module cannot import another module's blur, purge or server function, so
a route or a queue entry hands it in. Where that parameter is optional, a
caller that leaves it out compiles and the step is skipped without a word:
#100 (garment photos uploaded without the face blur, because one route never
handed the step in) and #288 (an imported run waited an hour for its weather,
because the attach was an optional dependency no entry wired). Routes are
outside the mutation ratchet, and a consumer's tests hand in their own
dependencies, so the type is the only thing that can hold this wiring.
Nothing reads the types for it (#1589, under #1565; #1579 is one instance).

## Approach

**Two PRs, the fix first** (owner, 2026-12-05).

- **PR 1 (#1579):** the photo step becomes required. `GarmentForm`'s
  `photo.renderStep`, and `GarmentDetail`'s and `AttachKit`'s
  `renderPhotoStep`, lose their `?`, and `usePhotoPick` takes `PhotoStep`:
  its "absent, upload as it is" branch goes. Dom tests that rendered these
  without a step pass one.
- **PR 2 (#1589):** the scan below, with a list of the steps it reports
  that are not yet required. The list can only shrink. The three
  dependencies #1589 names become required with it:
  `ConsumerDeps.runnerTimeZone`, `FetchOptions.claimProxy` and
  `AuthConfig.background`. (`ConsumerDeps.attachObservation`, #288's
  step, is already required. The scan keeps it that way.)

**Two findings, counted over the whole program.** A _step_ is an optional
property or parameter (`name?:`, or a default) whose type is callable, a
render slot (`ReactNode`), or an object declared in `src/` with a callable
member (`CorrectionActions`, `EmailDeps`).

1. **Every production site supplies it.** One site or more in `src/` builds a
   value for the step's holder, and each hands the step in with a type that
   cannot be `undefined`. Optional then buys production nothing: it is there
   for tests, and it is what lets the next caller forget. Make it required.
2. **No production site supplies it, and nothing stands in.** Tests hand it
   in, production never does, and its absence is not a default (a default
   parameter, or every read is the left of `??`). It is dead or unwired:
   wire it, delete it, or write the real default. This is #288 as it was
   born.

A step some production sites supply and others leave out is optional in
earnest, and is not reported. The count proves that, so no comment has to
claim it.

**How a site is read.** By type, at every call argument, JSX element, typed
initializer and return whose target has the step: _supplied_; _omitted_;
_maybe_ (the value's type admits `undefined`: `stravaApiFromEnv()`, a
ternary); or _the same member, handed along_ (`{...options}`, a spread of
`Omit<Props, …>`), which is no site of its own. A site that forwards another
optional step (`onStale={onStale}`) counts as supplied only when that step
is supplied, so a chain is reported whole.

**Opt-out**, on the line before the declaration, for a step that stays
optional though the count says otherwise (a shared primitive with one caller
so far):

    // optional-step -- <why leaving it out is a caller's choice, 20+ characters>

A marker on a step the scan would not report is itself reported, as
`batch-unguarded`'s is.

**The list** is a constant in the test file, one entry per step
(`file#Holder.member`). A report not on the list fails, and so does a listed
step the scan no longer reports, as `module-shape.json`'s pins only fall.
#1613 burns it down.

**Where it runs:** `test/architecture/required-steps.node.test.ts`, building
the TypeScript program as `counted-plurals.node.test.ts` does. Not a
`dialed/*` lint rule: the finding is a count over every caller, reported at
the declaration, and lint reads one file at a time, on a diff that need not
hold the declaration.

**Why not the ast-grep scan #1589 names.** Each was prototyped read-only on
main at `30c5ac6c3`, over about 190 optional steps:

| mechanism                                                   | reported | real |
| ----------------------------------------------------------- | -------- | ---- |
| ast-grep: an optional field written `?: (…) =>`             | 59       | 19   |
| a count by syntax (no types), each report then read by hand | 82       | 59   |
| this scan: the same count, sites read by type (expected)    | 59       | 59   |

The pattern cannot see a type behind a name, so it misses 38 of the real
ones: all three photo-step props (`PhotoStep`), eleven more callables
(`LoadBell`, `DecideMatch`), three parameters, every slot and every bundle.
And 28 of its 59 are supplied by some production callers and not others, so
each would need a comment saying what the count already proves. The count by syntax
over-reports where a spread or a maybe-`undefined` value hides an omission:
23 of its 82, each read as optional in earnest. The prototypes read syntax
only; the typed test may report a few more or fewer, and PR 2 says which.

**The 59.** All are supplied today; none is a live bug. Three are the photo
step (PR 1) and three the named dependencies (PR 2). The rest go on the
list: closet 10, safety and the Desk 13, account, onboarding and auth 17,
runs, feed, email, weather and the cron 11, and two slots only tests fill
(`Page`'s `headingAction`, `FailureBand`'s `children`).

Quiet, and correctly: `ConsumerDeps.stravaApi` (absent without credentials),
`ConsumeHandlers.context` (the imports consumer has none), the entry
sheet's `blockRunner`, and the test seams whose default is the live thing
(`uploadPhoto`'s `classify` and `publish`, `moderateContent`'s `purge`).

Not covered: an optional _value_ (a cursor, a flag). #1395's dropped
`nextCursor` stays with the paging contract (#1601) and with the toolkit's
diff check (#1565). Nor a required key typed `T | undefined`, which a caller
cannot leave out by forgetting.

## Contract touches

- Schema changes, route files, bindings, queues, crons: **none**.
- **Human-managed:** `test/architecture/required-steps.node.test.ts`, under
  the `owner-approved` label (owner, 2026-12-05). The list lives in it, so
  no second protected file.
- `.claude/rules/routes.md` and `server.md` gain the rule and the marker.

## Test plan

- PR 1: no new test; the type is the check. The dom tests of `GarmentForm`,
  `GarmentDetail` and `AttachKit` pass a step; the hook's absent-step test
  goes.
- PR 2: `required-steps.node.test.ts` (vitest, `node`), with probes typed
  in memory as `counted-plurals` does, a production file and a test file
  each: a report for a callable, a slot and a bundle every site supplies,
  through JSX, a spread of `Omit<>` and an unannotated factory; a report for
  a step only a test supplies; quiet for a mixed step, a maybe-`undefined`
  value, a `??` default and a default parameter; a marker with a short
  reason; a marker on nothing; a listed step no longer reported.
- **Replay.** Re-introduce #100 (the route stops passing `photoBlurStep`):
  after PR 1, `tsc` fails at `src/routes/closet/$itemId.tsx`. Re-introduce
  #288 (`attachObservation` optional again and unwired): the scan fails at
  `runs/consumer.ts`. Each PR states its result.

## Issues

- Closes: #1579 (PR 1), #1589 (PR 2).
- Deferred: #1613 burns the list down, deletes or wires the two dead slots,
  and gives the cron's two speed jobs a required argument of their own
  (`handleScheduled`'s `upkeep` is a `Partial<Upkeep>`).

## Decisions (owner, 2026-12-05)

1. The `owner-approved` label for the new test.
2. Land green with a list that only shrinks, not by fixing all 59 first.
3. The marker is `// optional-step`, since it covers props and slots, not
   only dependencies.
4. The cron's speed jobs are deferred to #1613.

Slots stay in the scan, as #1613's list assumes: two of them,
`reportAffordance` and `photoChecking`, are wiring.
