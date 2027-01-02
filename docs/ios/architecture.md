# iOS architecture

How the app in `ios/` is put together. The plan it was built from is
`workplan/05-testing.md` (sections 2 to 4) and `workplan/03-platform.md`;
this page says what exists. Each package's own `Package.swift` opens with
what it is for.

## Layout

The Xcode project is generated: `ios/project.yml` is the spec, and
`xcodegen generate` writes `Dialed.xcodeproj`, which git ignores (D-257).
XcodeGen also writes `App/Info.plist` and `App/Entitlements/Base.entitlements`
from the `properties:` in `project.yml`, so change those keys there; a
`test/architecture/ios-project-yml.node.test.ts` scan and preflight both
refuse an entitlements file left empty.

```
ios/
  project.yml        the project's spec
  toolchain.env      the pinned Xcode, simulator runtime and tools
  Config/            Personal.xcconfig; Debug-Info.plist (Debug builds only)
  App/               the app target: DialedApp, CompositionRoot, Info.plist,
                     entitlements, PrivacyInfo.xcprivacy. No logic.
  AppTests/          hosted tests, run inside the app on a simulator
  UITests/           XCUITest; TestPlans/ holds the four plans
  Packages/          every line of Swift but App/, in local packages
  Tools/             OpenAPIGenerator, which writes the API client; the app
                     never links it
  scripts/           preflight, the loop (`testing.md`), lane-*,
                     check-entitlements, check-release; lib/
```

### Two kinds of package

- A **logic** package (`DialedDomain`, `DialedPlatform`, `DialedOutbox`,
  `DialedAPI`, `DialedClosetStore`, `DialedMedia`, `DialedRunStore`,
  `DialedTestSupport`, `DialedDesignCore`, `Features/*`)
  imports no UIKit, SwiftUI, HealthKit, Vision or UserNotifications. It is
  tested with `swift test` on macOS and held to the mutation bar (D-258).
- An **iOS-only** package (`DialedDesignSystem`, `FeatureUI/*`,
  `DialedAdapters`, `DialedCrashReporting`, `DialedDebugHooks`) is tested through xcodebuild and is
  exempt from the bar under `workplan/04-swift-gates.md`'s rule.

An iOS-only manifest names iOS and not macOS. The Swift pack reads that and
builds the package for iOS, so it may import UIKit; `swift test`, Periphery
and mutation testing leave it out. A logic package names
both, because its tests run on the Mac.

The two kinds are separate packages, never targets of one, because
`swift test` builds every target in a package.

Two more are not code the app runs. `Dependencies` declares every
third-party package once, so its `Package.resolved` is the pin (D-259).
The API client's runtime is there; its generator is in `ios/Tools/`. Sentry
is the one exception: `DialedCrashReporting` declares it, because every
package that sees its pin unpacks 3.4 GB of frameworks nothing uses (design
419). `_template-logic` and `_template-ios` are where a
new package starts: copy the folder and rename it.

### Direction

`FeatureUI/<Feature>FeatureUI` depends on `Features/<Feature>` and on
`DialedDesignSystem`; `DialedDesignSystem` on `DialedDomain`;
`Features/*` on `DialedDomain` and `DialedPlatform`; `DialedAdapters`
implements `DialedPlatform`'s protocols. Only the app and
`DialedDebugHooks` see everything. `DialedTestSupport` is linked by tests
and `DialedDebugHooks` only.

A package depends on another by `.package(path:)` in its manifest, so the
manifests are the graph. SwiftPM names a local package after its folder,
so two folders may not share a name: a feature's views are
`FeatureUI/<Feature>FeatureUI`, beside the logic in `Features/<Feature>`.

## A screen

A screen is a `@MainActor @Observable final class <Screen>Model` in its
`Features/` package, which takes every dependency as a protocol through
`init` and holds no SwiftUI type, plus a view in `FeatureUI/` that binds
the model, lays out primitives and calls its intents. `PlaceholderModel`
and `PlaceholderView` are the example: the model takes a `Clock`, and its
tests drive it with `TickingClock` from `DialedTestSupport`.

`CompositionRoot` builds the real dependencies (`SystemClock` from
`DialedAdapters`). The models are made in `App/Composition/`, in one
extension file per feature.

### Where a feature's lane adds things

So that lanes building different screens do not edit the same file:

| to add         | edit                                                             |
| -------------- | ---------------------------------------------------------------- |
| a screen model | `Features/<Feature>`                                             |
| a view         | `FeatureUI/<Feature>FeatureUI`                                   |
| its wiring     | `App/Composition/<Feature>.swift`                                |
| its words      | `DialedDomain/Copy/<Feature>.swift`, and a line in `CopyKeyTests` |

`CopyKey.swift` says how to start a file of words. `ScreenID` is still one
shared enum, because the coverage tools read that file: add a case with the
screen that shows it.

A new feature starts with its two packages, copied from the templates, and
their lines in `project.yml`. It comes with its first screen, not before: each
package adds 13 to 20 seconds to a gate that builds everything from nothing,
and every package is built again when `DialedDomain` changes.

## Test-only code stays out of Release

`DialedDebugHooks` is the only place `#if DEBUG` appears, and it wraps every
file in it. `CompositionRoot` calls `DialedDebugHooks.configure(_:)` once,
unconditionally: in a Debug build it reads its keys from the launch
environment, and in Release it reads nothing. Local networking and the reason
for saving runs to Apple Health come from `Config/Debug-Info.plist`, merged
into Debug builds only.

## Test plans

| plan       | runs                                     |
| ---------- | ---------------------------------------- |
| `Hosted`   | `AppTests`, inside the app               |
| `Screens`  | the screen tier of `UITests`             |
| `Journeys` | none yet; journeys come with the loop    |
| `Nightly`  | `AppTests` and `UITests`                 |
