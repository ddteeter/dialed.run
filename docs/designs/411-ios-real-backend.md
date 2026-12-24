# Design: 411 journeys against the real backend (TEST-08, wave 34, lane 32d)

## Problem

An iOS journey needs a Worker, a seed server and an account of its own, and
none of that starts by itself today. The spec is
`docs/ios/workplan/05-testing.md`, section 7 and TEST-08. #1928. It stands on
design 388's lanes, 392's commands and 410's scenarios.

## Approach

- **`lane-env start` starts both servers**, the Worker and then the seed
  server on the Worker's port + 100, and waits for each to answer. Both get
  the same handling: a process group, a start time beside the PID, a kept
  log, and no hold on the caller's locks. A seed server that will not start
  takes down the Worker only if the same call started it.
- **`journeys` starts them before the build and the simulator slot**, so a
  server that will not start fails in seconds. The tests get `SEED_URL` and
  `API_BASE_URL`. The servers stay up afterwards; `lane-down` stops them.
- **`test-api` is `test-logic DialedAPI` with the servers up.** The same
  reader and exit codes, and one target to keep. Its RESULT line says
  `test-logic`.
- **`SeedClient`** is the runner's side of the seed server's three calls. A
  refusal's text reaches the test's failure message.
- **`DIALED_TEST_SESSION`** is read in `DialedDebugHooks`, and is always
  nil in Release.
- **The plans keep the tiers apart.** All UI tests are one target, so
  `Screens` skips each suite in `UITests/Journeys/` and `Journeys` skips the
  rest. `test/architecture/ios-test-plans.node.test.ts` holds both lists to
  the folders.

## Contract touches

Schema, routes, bindings, screens: **none**. The new architecture test is a
protected path.

## What waits

- Signing in with the session: `CompositionRoot` needs #1960's
  `SessionStore`. The store it is given is in memory and lives in
  `DialedDebugHooks`.
- `APIIntegrationTests`: needs `DialedAPI`'s public calls (#1960, after
  #1940's generated client).
- The harness journey reading its seeded piece: needs #1927's `checkScreen`
  and page objects, and a closet screen (TEST-09).

## Only a simulator can show

- That the test runner reaches the Mac's localhost. Its app bundle allows
  plain HTTP, so it should; if it cannot, the issue's fallback goes to the
  owner.
- The harness journey passing three times in a row on a fresh device with
  no retry.
- Two lanes running it at once with no shared data.

## Test plan

`test/scripts/ios-lanes.node.test.ts` and `ios-loop.node.test.ts` run the
scripts on a throwaway machine with stub servers: start, restart of one
alone, a failed start, a taken port, what the tests are told, and the order
of servers, build and slot. The plan test has its own planted cases.
