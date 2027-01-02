# Design: 419 iOS crash and error reporting (PLAT-07a, #1959)

## Problem

Friends' TestFlight builds will crash, hang and fail where nobody sees it.
Those reports go to Sentry, and nothing from the photo or Health paths goes
with them (D-256, D-261; `03-platform.md`, "Telemetry").

## Approach

- **`DialedPlatform/Telemetry/`** (logic): the `Telemetry` protocol,
  `PrivateMarks`, and `CrashRules`, which decides what is dropped or kept.
- **`DialedCrashReporting`** (new, iOS-only): Sentry behind `Telemetry`.
- **The app** starts it first. The DSN comes from the gitignored
  `Secrets.xcconfig`; in Debug, or with none, nothing starts.

**Dropped whole:** (1) an event raised while a private path ran. A crash
report names each frame's binary and never our function, so
`privately(.health) { … }` sets a tag while the work runs, which Sentry saves
with a crash. `RunIntake` marks every step with a run from Health, and
`PhotoTools` every step with a photo in hand. Both take a `Telemetry` with no
default, so neither can be made unmarked; (2) one whose failing stack passes through HealthKit, Vision,
Core Image, Photos or AVFoundation (other threads do not count: those
frameworks keep idle ones); (3) an error from one of their domains.

**Kept, by list:** exception type, error domain and code, stacks, binary
images, release, OS and device model. All else is cleared, error text
included, since a Swift error's text holds its values. Binary paths lose
their folder, which names the install.

**Off:** PII, screenshots, view hierarchy, replay, swizzling, network
capture, breadcrumbs, tracing, logs, metrics, memory introspection,
MetricKit, and sessions, which send a lasting install id.

**Pin:** `sentry-cocoa` 9.37.1, product `SentrySPM`, built from source, the
first whose source build carries the privacy manifest. It brings no package.

**Not in `Dependencies`.** SwiftPM unpacks all seven of Sentry's prebuilt
frameworks, used or not, for any package that sees the pin: 1 GB down and
3.4 GB for each build folder (measured). `ios/scripts/build` starts each
worktree from a copy-on-write clone of one copy in `~/.dialed-ios/packages`:
2.5 s, no room. The guardrails' builds need their own fix, which ships first.

## Contract touches

- Schema, routes, bindings, screens: none.
- **Owner, 2026-12-23:** the allowlist entry; the package outside
  `Dependencies`; the adapters' two lint rules covering it; the folder in
  the stack's `mutateExclude`. **Owner,
  2026-12-31:** these again, and the lines in `project.yml` and `Info.plist`.
  **Still the owner's:** the DSN.

## Test plan

- `swift test`: each drop rule, each kept key, marks that nest and overlap.
- `Hosted` plan, on a simulator: the options; a full event by its serialised
  keys, so a field a new Sentry adds fails; no DSN, nothing started.
- By hand: a forced crash and error in Sentry; an archive's privacy report.

## Issues

- #1959 stays open until a forced crash is read in Sentry.
- `/open-source`'s list (#2141) reads this package's pin and `Licences/` too.

## Open questions

- Crashes inside Health and photo code are never seen here. That is the
  plan's rule; Apple's own crash reports still have them.
