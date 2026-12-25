# Design: 404 a finished run in Apple Health is noticed

> Lane 33b, wave 33. #1958 (PLAT-04), stacked on 33-ios's design 381.
> Spec: `docs/ios/workplan/03-platform.md`, "Apple Health run intake" and
> PLAT-04. Words: `docs/design-deltas/round-72.md`, items 9, 10f, 10g.

## Problem

The app has the rules that say whether one workout is worth asking about. It
has nothing that reads Apple Health, remembers which runs are waiting, or
notices a new one while the app is closed.

## Approach

Everything that decides is in a logic package; the adapters only call Apple.

| piece                                                                                             | package          | what it does                                                                                                                                      |
| ------------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `HealthIntake`                                                                                    | `DialedDomain`   | a value: the anchor, the runs waiting, the runs just logged, whether a run was ever read (Q-04). Takes a batch, answers the new runs to ask about |
| `RunID`                                                                                           | `DialedDomain`   | a ULID, minted when a run is noticed, so every retry sends the same key                                                                           |
| `RunIntake`                                                                                       | `DialedPlatform` | an actor: reads, saves, then asks for the notification                                                                                            |
| `HealthAccess`, `WorkoutAlerts`, `RunIntakeStore`, `NotificationScheduler`, `KnownRuns`, `Outbox` | `DialedPlatform` | the protocols at the edges                                                                                                                        |
| `HealthKit…`                                                                                      | `DialedAdapters` | `WorkoutSource`, `HealthAccess` and `WorkoutAlerts` over HealthKit                                                                                |

- **One check at a time.** Launch, the observer, unlocking and coming to the
  front all call `check()`, and two at once would read from the same anchor.
- **The alerts start once the runner has been asked, not at a launch before
  it.** Apple refuses an observer until then, and "from now on" is set by the
  first look. So `RunWatch.look()` does both: at launch, at the front, on
  unlock, and as soon as `ask()` returns. The app wiring calls it at each.
- **Saved, then asked.** A crash between the two loses a notification, never
  the run: the list is the guaranteed path.
- **One run, one prompt, though two apps wrote it.** A watch and Garmin
  Connect can both save the same run, minutes apart. A run that matches one
  waiting, or one logged in the last 12 hours, is not asked about.
- **A run is done when its verdict is saved** (owner, 2026-12-22, #1972).
  "It stays in 'ready to log' until it has a verdict", so `attachedKit(to:)`
  lifts the 12 hours (`WaitingRun.isReady(at:)`), and `logged(_:)` ends the
  wait. The Feed's line keeps its 12 hours:
  `WaitingRun.isRecent(at:)`.
- **A runner's runs go when they do.** `forgetAll()` waits its turn, so a look
  already under way can't save them back. It is not for a launch that finds
  the same runner signed in, and nothing may call `check()` while nobody is:
  it would keep a run for whoever signs in next. The app wiring owes both.
- **Nothing is sent for a run only noticed** (owner, 2026-12-21). `Outbox` is
  not a dependency of `RunIntake`.
- **Details are read again when the runner opens the run.** The route and the
  effort can reach Health after the workout does. This replaces the plan's
  "short retry": a timer in a background wake is time iOS may not give.
- **Distance is asked for by itself** (owner, 2026-12-22): workouts, routes,
  effort, and Walking + Running Distance. Apple does not say that a workout's
  distance can be read without the last.
- **No stored "check on unlock" flag.** Every trigger checks. `check()`
  answers `tryAgain` when Health could not be read, and the app then asks for
  a background refresh.

## Not in this change, and why

- The store's file: #1972. The rules hold no `Codable`, so its format is
  its own. It writes a `KeptIntake`, which `HealthIntake` gives and takes back.
- `Outbox`'s pass-through and the payload check against the generated type:
  the operation (API-15a) and the client (PLAT-13) don't exist yet.
- Starting it at launch. It needs the store and a line in `project.yml`, so it
  comes with whichever of #1972 and the Health screens is second.
- The device results. `docs/ios/health-device-checklist.md` is the list.

## Contract touches

Schema, bindings, routes, web: **none**. `project.yml`, entitlements,
`Info.plist`: **none**. New package or dependency: **none**.

## Test plan

`swift test`: the intake's rules, the actor over fakes (a locked phone, a
failed save, two checks at once), `RunID` against a known ULID. The adapters
are proven on a device.

## Open questions

None. The observer's completion handler isn't marked `Sendable` in the SDK, so
it crosses into a task by one `nonisolated(unsafe)` (owner, 2026-12-22).
