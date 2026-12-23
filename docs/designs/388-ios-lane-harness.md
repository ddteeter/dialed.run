# Design: 388 the iOS lane harness (REPO-05, wave 32, lane 32b)

## Problem

Several lanes build the iOS app on one Mac. Each needs its own simulator,
DerivedData, ports and local Worker, and no more than `SIM_SLOTS` of them may
run simulator tests at once. The spec is `docs/ios/workplan/06-repo.md`,
"Lanes on one machine" and REPO-05. #1936.

## Approach

`sh` scripts in `ios/scripts/`, each sourcing `lib/toolchain.sh`. What the
whole machine shares sits in `~/.dialed-ios/`, outside every worktree.

- **`lane-up <lane>`** runs preflight, makes the simulator
  `dialed-<lane>-<device type>` on the pinned runtime, and writes
  `ios/.derived/lane.env`. Run again, it reports the lane that is up; if its
  simulator is gone, it makes a new one on the same port.
- **The lane number** (its port is 3200 + the number) is chosen, not typed:
  the lowest no other worktree's `lane.env` holds. Lane names here are
  `32b` or `33-ios`, so none could be read from them. 1 to 99, which leaves
  3300 to 3399 for the seed servers at + 100.
- **`lane-env [show|start|stop]`** prints the values, or starts and stops the
  Worker with `--strictPort`. `start` migrates the local D1, runs
  `vite dev` in the background and waits for `/v1/meta`. The Worker's vars go
  in `.dev.vars.ios`, picked by `CLOUDFLARE_ENV=ios` (as e2e does with
  `.dev.vars.e2e`): the worktree's `.dev.vars`, or `.dev.vars.example`'s
  placeholders, with the lane's `BETTER_AUTH_URL`.
- **`lane-down`** stops the Worker, deletes the simulator, removes
  `ios/.derived`. **`lane-prune [--yes]`** deletes `dialed-*` simulators that
  no worktree's `lane.env` names; `npm run worktrees:prune` calls it, after
  running `lane-down` in each worktree it removes.
- **`lib/slots.sh`**: `slot_acquire <lane>` holds one of `SIM_SLOTS` slots
  until the script and everything it started has exited.

**A slot is a kernel lock, not a `mkdir`.** The workplan asked for `mkdir`
plus a PID and stale reclaim, because macOS has no `flock`. It has `lockf`,
which locks an open file descriptor. The kernel frees it when the last
process holding it dies, so there is no stale slot to detect, and no race
between two waiters reclaiming one. A killed script whose `xcodebuild` lives
on still holds its slot, which a PID check would have given away. The file
also names its holder, for the `SLOT waiting` line only.

`lane-up` and `lane-prune` share one more such lock, so two lanes never pick
one number, and a prune never sees a simulator whose `lane.env` is not
written yet.

## Contract touches

Schema, routes, bindings, screens: **none**. `toolchain.env` gains
`SIM_DEVICE_TYPE` (the iPhone 17 `ios.yml` uses). Protected, so
`owner-approved`: `scripts/worktrees-prune.sh`.

## Test plan

All vitest `node` (they run a shell), against a temp repo with stubs for
`xcrun` and preflight, so they run on Linux CI too:

- `test/scripts/ios-slots.node.test.ts`: a third holder waits until one
  frees; a killed holder's slot is free; a slot outlives its script while a
  child runs; the wait gives up with exit 3.
- `test/scripts/ios-lanes.node.test.ts`: up, up again, a second lane's port,
  a lost simulator, a bad name, a failed preflight; down; prune's dry run and
  `--yes`; the Worker's start, vars and stop, with a stub `npx`.
- `test/scripts/ios-lanes.node.test.ts`: a merged worktree's lane is
  taken down first; a failing `lane-down` keeps the worktree.

## Not measured yet

**The simulator cap is still the plan's guess of two.** The measurements
(cold build; one and two simulators, each with and without a Stryker gate;
the shared SwiftPM cache) wait for the machine, on the coordinator's word.
#1936 stays open until `docs/ios/testing.md` holds the table. A cap other
than two is the owner's call.

## Issues

- Closes: #1936, once measured.
- TEST-08 (#1928) starts the seed server through `lane-env`, once TEST-07 has
  written it.

## Open questions

None.
