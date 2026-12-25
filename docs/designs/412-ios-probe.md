# Design: 412 the probe, the demo and the screenshot set (TEST-12, wave 34, lane 32d)

## Problem

An agent building a screen can build and test it, and `shot` pictures
whatever is showing, but nothing gets the app to a given place without a
test being written. The spec is `docs/ios/workplan/05-testing.md`, TEST-12.
#1930. It stands on design 392's commands and 411's servers.

## Approach

- **`probe <steps.json>`** runs one UI test, `ProbeTests/testProbe`, that
  does the file's steps. The script checks the file first, so a typo costs
  no build. Steps are in `docs/ios/testing.md`.
- **Two steps the plan did not list, `seed` and `stub`**, first only: a probe
  has to start somewhere, and these are the two ways a test launches the app.
- **It has a test plan of its own, `Probe`**, and the other plans leave it
  out: with no steps it has nothing to do there. The plan is one line in
  `ios/project.yml`, approved by the owner on 2026-12-22. `seed` starts the
  servers.
- **`shot --set`** takes light, dark, and light at the largest text size.
- **A demo is `video --` around a scratch test.** `ios/UITests/Scratch/` is
  git-ignored, with no `.gitkeep`: whoever writes a scratch test makes it.

## Contract touches

Schema, routes, bindings, screens: **none**. No third-party driver (D-260).

## What waits

- A `check`'s transcript and audit: `checkScreen` (TEST-05, #1927). Until
  then a check is a picture.
- The probe's turnaround, and a recording of the real app: a simulator run.
  If a probe is too slow to explore with, a third-party driver is the
  owner's decision.

## Test plan

`test/scripts/ios-loop.node.test.ts`: the pictures of a passing and a failing
probe, the servers for `seed`, each way a steps file is wrong, and the set's
three pictures with the simulator put back.
