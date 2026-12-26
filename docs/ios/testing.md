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
| `share-waits [--check]`                      | gives the screen tests' short waits their shared limit, and lists the ones it leaves           |
| `lane-env [show\|start\|stop]`               | the lane's values; starts and stops its local Worker and seed server                           |

`test-hosted`, `test-screens` and `journeys` take:

- `--only <Suite>[/<test>]`, which repeats;
- `--screen <Feature>`: `<Feature>ScreenTests`;
- `--changed`: the screen tests of the `FeatureUI` packages changed since
  main, or all of them when the design system, the harness or the app
  changed;
- `--size ax5`, `--appearance light|dark`, `--reduce-motion`, `--record`:
  reach the tests as `DIALED_SIZE`, `DIALED_APPEARANCE`,
  `DIALED_REDUCE_MOTION` and `A11Y_RECORD`;
- `--fresh`: erases the simulator first.

They build first when a source is newer than the last build. A device
`sim boot` left booted stays booted, which saves the boot on every run; one
booted for a run is shut down after it.

Each boot switches the simulator to dark and back once. A new or erased one
ignores a test's own switch to dark until that is done (#2194).

### Waits

`UITests/Support/Waits.swift` has the five limits, and a test names one:

- `.change`, 15 s, for what should come or go. It ends as soon as that is so.
- `.hold`, 2 s, for what should stay. Use `expectToStay`, which first waits for
  it to be there.
- `.session`, 5 s, for signing in and out, so that a slow one still fails.
- `.homeScreen`, 60 s, for the Home Screen to take over, which is up to iOS.
- `.launch`, 60 s, for the first screen after a launch, and nothing else. Launch
  with `launchStubbed`, `launchSpecimen` or `launch(_:until:_:)`, which use it.
  The test log says how long each launch took. A first screen that takes over
  15 s is a warning there, which CI shows even when the test passes.

After a merge that brings screen tests in, run `ios/scripts/share-waits` and
read what it lists.

## Against the real Worker

`journeys` and `test-api` start the lane's Worker and seed server when they
are not up (design 411), and leave them up. `lane-env stop` or `lane-down`
stops them. Their logs are `ios/.derived/worker/log` and `seed/log`; one that
would not start leaves `worker-failed.log` or `seed-failed.log`, and the run
ends `RESULT journeys failed at=lane-env`, exit 3.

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
| 3    | the environment failed: no lane, no simulator, a wrong toolchain |

`SLOT waiting …` means `SIM_SLOTS` other lanes are running simulator tests.
It goes on by itself when one ends. Start a long run in the background.

## The check files

`checkScreen` (TEST-05) writes what it finds as `*.jsonl` files in the folder
`DIALED_CHECKS_DIR` names, one JSON object per line with `kind`, `screen` and
`state`. Any of them but a `visit` fails the run.

| `kind`       | other fields                                    |
| ------------ | ----------------------------------------------- |
| `audit`      | `type`, `description`, `label`, `id`, `shot`    |
| `target`     | `type`, `id`, `label`, `width`, `height`        |
| `transcript` | `diff`                                          |
| `ax5`        | `id`, `maxX`, `width`                           |
| `visit`      |                                                 |

`checkScreen` writes a `visit` each time it runs. `results --coverage` reads
them after every screen test and journey has run, and fails on a `ScreenID`
with no visit unless `ios/UITests/a11y-coverage.json` lists it with a reason,
and on a listed one that was visited, so the list only shrinks.

An `audit` line also has `detail`, Apple's longer description. At the largest
text size (`--size ax5`) the audit does not run; `ax5` lines and the
screenshots of every state are written instead, and the transcript is compared
with the default size's.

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
| a symbol with only its own name     | nothing                                |
| text that acts as a button          | nothing                                |
| bold text that is not a heading     | nothing                                |

**Audit with `app.audit(for:)`**, never `performAccessibilityAudit`: it asks
for contrast first. Apple's contrast check loops forever over a text with less
than 5 pixels on screen, and the Dynamic Type check moves a scrolled page a few
points, which left one. On three new simulators, contrast asked for last got
stuck 6 of 6 times on one view of the harness, and asked for first 0 of 6.

**A test that runs out of time in the audit** may have stopped the page with a
sliver of text at the edge: scroll it a little further. The time limit is what
fails it, so an audit with no answer never passes. The loop keeps a core of the
Mac busy until the simulator shuts down.

The audit's "Label not human-readable" is ignored for the label "dialed.run",
the wordmark's name, and for nothing else (owner, 2026-12-23).
`a11y-audit-baseline.json` is a protected path: a change to it needs the
owner's label.

## Measured limits

**Not measured yet** (#1936). `SIM_SLOTS=2` in `toolchain.env` is the plan's
guess. The table of build times, and of one and two simulators with and
without a Stryker gate, goes here. Changing the number is the owner's call.
