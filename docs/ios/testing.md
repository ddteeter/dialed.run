# Testing the iOS app

The commands an agent works with (design 392). Each is a script in
`ios/scripts/`, run from anywhere. The plan behind them is
`workplan/05-testing.md`.

## Before the first run

`ios/scripts/lane-up <lane>` gives the worktree its own simulator and ports
(design 388). `ios/scripts/lane-down` removes them, before the worktree goes.

## The commands

| command                                      | does                                                                                           |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `preflight`                                  | checks Xcode, the runtime and the tools against `toolchain.env`                                |
| `build [--release]`                          | generates the project and builds it; Debug includes the tests                                  |
| `test-logic [<package>… \| --changed]`       | the logic packages' tests, on the Mac: no simulator, no slot                                   |
| `test-hosted`                                | `AppTests/`, inside the app                                                                    |
| `test-screens`                               | the screen tests                                                                               |
| `journeys`                                   | the journeys, one at a time, against the lane's Worker, which it starts                        |
| `test-api`                                   | `DialedAPI`'s tests on the Mac against the lane's Worker, which it starts                      |
| `results <xcresult>… [--coverage] [--json]`  | reads result bundles again                                                                     |
| `regenerate-client [--check]`                | writes the API client from `openapi/v1.json`, or says how the committed one differs            |
| `sim boot\|shutdown\|erase\|status\|reset-privacy` | the lane's simulator                                                                     |
| `shot [--appearance …] [--size …] [<file>]`  | a screenshot of the booted simulator                                                           |
| `shot --set`                                 | three: light, dark, and light at the largest text size                                         |
| `probe <steps.json>`                         | does a few steps in the app and takes a picture at each `check`                                |
| `video start\|stop`, `video -- <command>…`   | a recording of it; seeded data only. Fails on one under a second long                          |
| `lane-env [show\|start\|stop]`               | the lane's values; starts and stops its local Worker and seed server                           |

`test-hosted`, `test-screens` and `journeys` take:

- `--only <Suite>[/<test>]`, which repeats;
- `--screen <Feature>`: `<Feature>ScreenTests`;
- `--changed`: the screen tests of the `FeatureUI` packages changed since
  main, or all of them when the design system, the harness or the app
  changed;
- `--size ax5`, `--appearance light|dark`, `--reduce-motion`, `--record`:
  reach the tests as `DIALED_SIZE`, `DIALED_APPEARANCE`,
  `DIALED_REDUCE_MOTION` and `A11Y_RECORD`. A test that names its own look or
  size keeps it, and a design-system specimen always names its look, so
  `--appearance dark` darkens only the tests that name none;
- `--fresh`: erases the simulator first.

They build first when a source is newer than the last build. A device
`sim boot` left booted stays booted, which saves the boot on every run; one
booted for a run is shut down after it.

Each boot switches the simulator to dark and back once. A new or erased one
ignores a test's own switch to dark until that is done (#2194).

CI's simulators start with 142 of iOS's own services off
(`ios/scripts/quiet-simulator`): the ones that index, sync and draw widgets
and the wallpaper. Measured on 2026-12-29, a part's tests took about 25
minutes so, against about 30. Two such simulators on one of GitHub's Macs took
45 and failed, so each part keeps a Mac of its own.

### A touch the simulator lost

The simulator sometimes loses a touch: XCTest reports it done, and the app gets
a finger that lands and is cancelled (design 522). Before you look for a fault
in the app or the test, read the `touches:` lines, in the job's summary on CI
and above the failures here:

```
touches: Tabs/testOne() failed, and the simulator lost 1 of its touches (12:24:13, 70 events refused)
touches: the simulator lost 1 of 175
```

The first says a touch was lost in that test, not that it is why it failed:
check that the time is the step that went wrong. "The log has none" means the
record did not work, so nothing can be told from it.

The tests read the same record while they run, and make a lost touch once more.
`tapAtRest()`, `choose()` and the page's own drags do it. For a tap or a swipe of
your own, wrap it: `touch("what it is") { … }`, or `app.move("what it is") { … }`
for one that moves the page. Leave a long press out: the finger did land, so it
may have worked. A run from Xcode has no record and repeats nothing.

### Waits

`waitForExistence`, `waitForNonExistence` and `wait(for:toEqual:timeout:)` are
our own in these tests, under XCTest's names (design 519): they look at once,
where XCTest's rest for a second first. For anything else to become true, use
`becomesTrue`. Tap with `tapAtRest()`, which waits until its target has stopped
moving. Go to a tab with `choose()`, which also sees that the bar kept the press.

A screen that has come does not mean the one before it has gone: a sheet is
still sliding away. So after a change, never ask `exists` once of what should
have left. Wait with `waitForNonExistence`. Read a place that is compared later,
or dragged from, with `frameAtRest()`.

`UITests/Support/Waits.swift` has the limits, and a test names one:

- `.change`, 15 s, for what should come or go. It ends as soon as that is so.
- `.hold`, 2 s, for what should stay. Use `expectToStay`, which first waits for
  it to be there.
- `.session`, 5 s, for signing in and out, so that a slow one still fails.
- `.homeScreen`, 60 s, for the Home Screen to take over, which is up to iOS.
- `.browser`, 60 s, for Apple's browser to draw its own Close.
- `.system`, 60 s, for a sheet or an alert of iOS's own, such as Apple Health's.
- `.server`, 30 s, and `.serverWork`, 60 s, for what the local server answers in
  a journey: the second is for the Call and for a photo it checks.
- `.offer`, 5 s, for what iOS may offer and often does not. `.look`, 2 s, for
  one look at something that is asked about again.
- `.launch`, 60 s, for the first screen after a launch, and nothing else. Launch
  with `launchStubbed`, `launchSpecimen` or `launch(_:until:_:)`, which use it.
  The test log says how long each launch took. A first screen that takes over
  15 s is a warning there, which CI shows even when the test passes.

A number in place of a name is a lint error (`ui-test-states-its-time`), and so
is a drag that names no speed. Pinch with `pinch(to:lasting:)`: a machine that is
slow does not take one of two frames for a pinch.

### When the screen shows nothing

A stubbed app and its test can tell each other, so that neither guesses
(design 518). Both sides are in `UITests/Support/StubSignals.swift`:

- `StubSignal.feedRead.expectation()`: the feed was read from its top. Make it
  before what sets the read off, and wait for it after.
- `StubOrder.websiteIsLate.give()` and `.websiteIsClear`: the test says when a
  page's wait is over, once it has seen the page wait.

## Against the real Worker

`journeys` and `test-api` start the lane's Worker and seed server when they
are not up (design 411), and leave them up. `lane-env stop` or `lane-down`
stops them. Their logs are `ios/.derived/worker/log` and `seed/log`; one that
would not start leaves `worker-failed.log` or `seed-failed.log`, and the run
ends `RESULT journeys failed at=lane-env`, exit 3.

`journeys` warms a Worker that has just started with one seed, so that no test
spends its two minutes on the first compile. One that fails ends the run
`RESULT journeys failed at=warm-up`, exit 3.

A journey makes its own account through `SeedClient` in
`ios/UITests/Support/`, which reads `SEED_URL`, then launches the app with
`API_BASE_URL` and `DIALED_TEST_SESSION`. The scenarios it can ask for are in
`docs/designs/410-seed-scenarios.md`. A journey goes in
`ios/UITests/Journeys/`, and its class name in `Screens.xctestplan`'s
`skippedTests`; a screen test's class name goes in `Journeys.xctestplan`'s.
A test in `DialedAPI` that needs the
Worker is skipped when `DIALED_API_URL` is unset, as it is under
`test-logic`.

## When `openapi/v1.json` changes

Run `ios/scripts/regenerate-client` and commit `DialedAPI`'s `Generated/` in
the same PR (design 396). Nobody edits that folder by hand. A construct the
generator refuses or skips is fixed in the contract, on the web side. CI fails
on a client that is not what the generator writes.

## Looking at the app without writing a test

`probe <steps.json>` launches the app, does the file's steps in order and
prints `SHOT <file.png>` for each `check`. It takes `--fresh`, `--size ax5`
and `--appearance dark` too.

```json
[
  { "seed": "full-closet" },
  { "wait": "closet" },
  { "tap": "closet.add" },
  { "check": "adding" }
]
```

| step                              | does                                                             |
| --------------------------------- | ---------------------------------------------------------------- |
| `{"seed": "<scenario>"}`          | first only: a new account with that scenario, on the real Worker |
| `{"stub": "<scenario>"}`          | first only: the stubbed API client, with that scenario           |
| `{"wait": "<ScreenID>"}`          | waits for the screen                                             |
| `{"tap": "<id>"}`                 | taps a control, by accessibility identifier                      |
| `{"type": "<id>", "text": "…"}`   | types into a field                                               |
| `{"scroll": "down"}`, or `"up"`   | scrolls the screen's list                                        |
| `{"check": "<state>"}`            | takes a picture, `<state>.png`                                   |

A step that finds nothing to act on fails the probe, and the pictures taken
before it are still printed. With the app already built, a probe took 18
seconds on a booted simulator, 33 from shut down and 50 on an erased one
(2026-12-23), and 37, 49 and 87 with other lanes at work on the same Mac
(2026-12-24).

## A demo for a PR

1. Write a scratch test in `ios/UITests/Scratch/`, which git ignores: make
   the folder if it is not there. It uses `SeedClient` and the page objects.
2. `ios/scripts/build`, `ios/scripts/lane-env start` and
   `ios/scripts/sim boot`, so the recording does not open with those waits.
3. `ios/scripts/video -- ios/scripts/journeys --only <Suite>` prints
   `VIDEO <file.mp4>`.

Seeded data only (`.claude/rules/publishing.md`).

## How CI shares out the screen tests

CI runs them on three Macs, each with an hour. `ios/scripts/screen-part` deals
the suites out by the times in `ios/UITests/suite-seconds.json`. A new suite
needs no entry: it counts as the longest until the times are next refreshed.
Refresh them when one part takes ten minutes more than another, from a green
run whose commit is checked out:

```sh
run=<run id>; mkdir -p ios/.derived/ci
for part in 1 2 3; do
  job=$(gh run view "$run" --json jobs --jq ".jobs[] | select(.name == \"iOS app ($part of 3)\").databaseId")
  gh api --allow-escape-sequences "repos/{owner}/{repo}/actions/jobs/$job/logs" >"ios/.derived/ci/$part.log"
done
ios/scripts/suite-seconds ios/.derived/ci/1.log ios/.derived/ci/2.log ios/.derived/ci/3.log
```

It writes nothing when a log doesn't match the suites of the commit.

## Before you ship

`ios/scripts/check` runs `preflight`, `regenerate-client --check` when the
contract, the generator or the client changed, `test-logic --changed` and
`build`, and with `--ui` also `test-screens --changed`. It prints each command's `RESULT`
line and stops at the first that fails, with its findings and its exit code.
Use `--ui` when a screen changed; it takes a simulator slot. The push gate
does not run the simulator tests, and CI runs all of them.

## What a run prints

At most 20 lines, one per finding, then `RESULT <command> passed|failed …`.
The run's folder is `ios/.derived/results/<command>-<time>/`, which
`latest-<command>` points at: the full log, the result bundle, `result.json`
and, after a failure, the exported attachments.

| exit | means                                                            |
| ---- | ---------------------------------------------------------------- |
| 0    | passed                                                           |
| 1    | a test or check failed                                           |
| 2    | it did not build                                                 |
| 3    | the environment failed: no lane, no simulator, a wrong toolchain, a Debug app that lost its Debug-only keys |

`SLOT waiting …` means `SIM_SLOTS` other lanes are running simulator tests.
It goes on by itself when one ends. Start a long run in the background.

## The check files

`checkScreen` (TEST-05) writes what it finds as `*.jsonl` files in the folder
`DIALED_CHECKS_DIR` names, one JSON object per line with `kind`, `screen` and
`state`. Any of them but a `visit` fails the run.

| `kind`       | other fields                                    |
| ------------ | ----------------------------------------------- |
| `audit`      | `type`, `description`, `label`, `id`, `shot`, `places` |
| `target`     | `type`, `id`, `label`, `width`, `height`        |
| `transcript` | `diff`                                          |
| `ax5`        | `id`, `maxX`, `width`                           |
| `visit`      |                                                 |

`checkScreen` writes a `visit` each time it runs. `results --coverage` reads
them after every screen test and journey has run, and fails on a `ScreenID`
with no visit unless `ios/UITests/a11y-coverage.json` lists it with a reason,
and on a listed one that was visited, so the list only shrinks.

An `audit` line also has `detail`, Apple's longer description. `places` says
where the page was each time the issue was raised: which view, counted from 1,
the text nearest the top edge with how far down the screen it starts, and each
text that the clock, a bar or a button is over. The audit names no element for
some issues, and then this is how to find them. At the largest text size
(`--size ax5`) the audit does not run; `ax5` lines and the
screenshots of every state are written instead, and the transcript is compared
with the default size's.

No pull request runs that size. A nightly run on main does, for every suite
that calls `checkScreen` (design 528), and a red one opens the issue "The
largest text is red on main".

At that size the check first goes up to the top of the page, so a control the
runner can scroll back to counts as reached. At the default size it starts where
the test left the page, and does not look above that.

A row that scrolls sideways is scrolled there too. A part of it past the
screen's side is an `ax5` finding until it has been whole on the screen, and
the run prints a `CLEARED` line for each that was. A row that is cut off and
does not scroll, and a part wider than its row, stay findings. So does a row
that is taller than the part of the screen no bar is over: it is never whole.

## Checking a screen

A test reaches the app through a page object in `ios/UITests/Support/Screens/`,
which waits for its screen, and calls `checkScreen(app, .<screen>, state: "…")`
on arrival and after each action that changes what is shown:

- `RunOptions.current.app(scenario:)` gives the app at the size and appearance
  the run asked for, and `launch(_:until:_:)` launches it.
- A new state needs its transcript: run it once with `--record`, read the file
  under `ios/UITests/Transcripts/`, and commit it.
- A new test class outside `UITests/Journeys/` goes in `Journeys.xctestplan`'s
  `skippedTests`.
- A view's root is `Screen(.<screen>) { … }`, once per screen.

## Apple Health and system alerts

For a journey that needs a finished run or a permission (design 424):

- `HealthSeeder.prepare(app, seed: "recent-run")` before the launch forgets
  the Health answer and has the app save that made-up run when it opens. The
  runs are `HealthSeed`'s cases, in `DialedDebugHooks`.
- `allowAll()` answers Apple's Health sheet. There is one sheet to save and
  one to read. Answer each before causing the next: a sheet asked for while
  another is closing never appears.
- `Springboard().allow()` answers an alert that iOS shows over the app. iOS
  asks about notifications once and keeps the answer, so a journey that must
  see that alert needs `journeys --fresh`.
- The app reads only runs saved after it first looked. Let it look once, then
  launch it again with the seed.

## What the checks can see

`HarnessScreenTests` plants one defect per launch and holds this table (iPhone
17, iOS 26.5). The last three are held elsewhere: an icon button takes its
label as an argument, and the design system's rules hold the traits.

| planted defect                      | found by                               |
| ----------------------------------- | -------------------------------------- |
| low contrast                        | the audit, `contrast`                  |
| a shape with no label               | the audit, `sufficientElementDescription` |
| text cut off by its frame           | the audit, `textClipped`               |
| a font that ignores the text size   | the audit, `dynamicType`               |
| a button under 44 points            | the target walk                        |
| a row cut off at the screen's side  | the largest-size check, `ax5`          |
| a symbol with only its own name     | nothing                                |
| text that acts as a button          | nothing                                |
| bold text that is not a heading     | nothing                                |

**Audit with `app.audit(for:)`**, never `performAccessibilityAudit`: it asks
for contrast first. Apple's contrast check loops forever over a text with less
than 5 pixels on screen, and the Dynamic Type check moves a scrolled page a few
points, which left one. On three new simulators, contrast asked for last got
stuck 6 of 6 times on one view of the harness, and asked for first 0 of 6.

It asks for Dynamic Type and clipped text last, since those two may move or
resize the page. With them in one step with the rest, runs sometimes reported
"Potentially inaccessible text" with no element, on the add-by-link form. The
cause is not known. On a simulator where the two-step audit failed the same three
tests 3 of 3, before and after, the three-step audit passed them 3 of 3, twice.

**A test that runs out of time in the audit** may have stopped the page with a
sliver of text at the edge: scroll it a little further. The time limit is what
fails it, so an audit with no answer never passes. The loop keeps a core of the
Mac busy until the simulator shuts down.

**What `checkScreen` clears.** Apple's audit is sometimes wrong, and the same run
can show it. These findings do not count, and each one is printed as `CLEARED`
with its reason. A finding that a rule can't settle still fails.

- **Low contrast on a text a bar partly hides**, when the same control passes
  in the same run where nothing hides it.
- **Low contrast on a text that is drawn at 7 to 1 or more.** `DrawnText` reads
  the text's own pixels from a picture taken before the audit. It answers only
  for a plain ground, so a pattern, a shade or a photo is never cleared, and
  every stroke has to pass, so a dark icon does not stand in for a pale text.
- **A text that keeps its size**, when the same run saw it at a large text size
  (`textAtALargeSize`), wholly in view, with letters a fifth taller or more and
  no such finding there. For a text that moves when the size changes, as a
  closet tile does when two columns become one.
- **Text out of reach under a sheet at half height**, when the sheet passes at
  full height and the page passes with no sheet over it (`pageBehind`).

`DrawnTextTests`, `HarnessRuleTests` and `HarnessScreenTests` plant what these
rules must not clear.

**`NEVER WHOLE` is not a failure.** It names a text or a control that a bar or an
edge cut at every stop, and the most of its height that was in the open. It was
read in pieces, so what the audit says of it may be about one half. `NEVER SEEN`
counts what was not in the open at all: at the usual text size a page is read from
where the test left it, not from its top.

The audit's "Label not human-readable" is ignored for the label "dialed.run",
the wordmark's name, and for nothing else (owner, 2026-12-23).
`a11y-audit-baseline.json` is a protected path: a change to it needs the
owner's label.
Its entries are the "Text clipped" of fields that stay on one line: the product
link's (owner, 2026-12-28, #2463), and Log in's email and password (owner,
2026-12-31). `ios-baselines.node.test.ts` allows it nowhere else.

## Measured limits

**Two simulators at once** (2026-12-28, one Mac, no Stryker gate running). A
light run of 41 screen tests and a dark one of 24 took 12 min 17 s and 11 min
26 s side by side, and 12 min 11 s and 11 min 38 s one after the other. The
least free memory was 26%, so nothing else heavy fits beside them.

That light run had "Potentially inaccessible text" on form, closet, piece and
photo screens. None of it came back when those tests ran alone, on a later
build. The cause is not known. So **repeat a new finding alone, on the same
build, before you act on it.**

With the app built and the simulator booted, a rebuild after one change took 10
to 15 seconds, the tests started 2 to 10 seconds later, and most screen tests
took 12 to 35.

**Not measured yet** (#1936): a simulator beside a Stryker gate. `SIM_SLOTS=2` in
`toolchain.env` is the owner's to change.
