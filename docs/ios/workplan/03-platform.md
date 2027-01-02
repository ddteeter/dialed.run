# iOS plan: platform

This file covers the iOS platform layer: signing and capabilities, Apple Health run intake, notifications, the write path and its offline queue, photos, telemetry, sign-in methods, push, universal links, the API client package, shared formatters, location, and what the app must have for TestFlight and the App Store. `docs/ios/README.md` is the index; `09-order.md` holds the order.

## Status

| id       | title                                                       | status | cut     | phase |
| -------- | ----------------------------------------------------------- | ------ | ------- | ----- |
| PLAT-01  | Signing and capability skeleton                             | done   | –       | –     |
| PLAT-02  | Workout domain package                                      | open   | friends | P5    |
| PLAT-01  | Signing and capability skeleton                             | open   | friends | P3    |
| PLAT-02  | Workout domain package                                      | done   | –       | –     |
| PLAT-03a | Local notifications, permission flow and run-finished route | open   | friends | P5    |
| PLAT-03b | Bell-kind routes, badge and per-kind switches               | open   | ios-v1  | P8    |
| PLAT-04  | HealthKit adapter, run-finished prompt and device proof     | open   | friends | P5    |
| PLAT-05  | Offline outbox and read cache                               | open   | ios-v1  | P8    |
| PLAT-06  | Photo pipeline and on-device blur                           | open   | friends | P5    |
| PLAT-07a | Sentry crash and error reporting                            | partly | friends | P5    |
| PLAT-07b | MetricKit forwarding                                        | open   | ios-v1  | P8    |
| PLAT-08  | Later-wave seams                                            | open   | ios-v1  | P8    |
| PLAT-09a | Organisation bundle id and Team configuration               | open   | friends | P6    |
| PLAT-09b | Sign in with Apple, Google and App Attest                   | open   | ios-v1  | P8    |
| PLAT-10  | APNs push client                                            | open   | ios-v1  | P8    |
| PLAT-11  | Universal links                                             | open   | ios-v1  | P8    |
| PLAT-12a | TestFlight readiness                                        | open   | friends | P6    |
| PLAT-12b | App Store review readiness                                  | open   | ios-v1  | P8    |
| PLAT-13  | API client package and Keychain session store               | open   | friends | P5    |
| PLAT-14  | Units, formatters and golden vectors                        | done   | –       | –     |
| PLAT-15  | Location adapter                                            | open   | ios-v1  | P8    |

## Done

- **PLAT-01**: design 375 (wave 32, lane 32b). Differs from the section
  below: only the `Personal` configuration exists. `Team.xcconfig` and its
  half of "done when" are PLAT-09a's (#1963).
- **PLAT-02** (done, design 381): `ios/Packages/DialedDomain/Sources/DialedDomain/Workout/`,
  `WorkoutSource` in `DialedPlatform`, and `FakeWorkoutSource` in `DialedTestSupport`. Reading the
  `-FakeHealth` argument is left to PLAT-04, which composes the source.
- **PLAT-14** (done, design 381): `ios/Packages/DialedDomain/Sources/DialedDomain/Measures/`, with
  the vectors in the package's `Tests/DialedDomainTests/Golden/`, written by
  `scripts/ios-golden-vectors.ts`. `measuredLine`, `rangeForms` and `worksAtForms` are left to the
  first screen that draws them.

## Design

Decisions this rests on: D-256 (Apple Health is the main run intake), D-257 (code in `ios/`, logic in packages that build on macOS), D-258 (Swift gates first, the mutation bar), D-259 (package allowlist), D-261 (crash and performance telemetry only), and the plan rows X-01 to X-09, S-08, S-09, S-12 to S-17, S-19, Q-04, Q-05 and P-02 in `00-decisions.md`.

### Layering

Logic lives in Swift packages that build for macOS, so `swift test` needs no simulator. Adapters touch Apple frameworks and are iOS-only. Everything sits under `ios/Packages/`; the app target is `ios/App/` (SwiftUI, a composition root, and an app delegate for the HealthKit launch-time observer, push token callbacks and background tasks).

| package          | holds                                                                                                                                                                                              | builds for    | bar                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- | ----------------------------------------------------------------------------------------- |
| `DialedDomain`   | value types (`WorkoutCandidate`, `HealthRunPayload`, `DeepLinkRoute`, `BlurredPhoto`) and pure rules (freshness, dedupe pre-check, `overlay`, routing, blur geometry, photo size policy, measures) | macOS and iOS | 100% mutation (100% line and region coverage until the runner is adopted, D-258)          |
| `DialedPlatform` | protocols: `WorkoutSource`, `Outbox`, `FaceDetector`, `BlurRenderer`, `NotificationScheduler`, `KeychainStore`, `SessionStore`, `LocationSource`, `Clock`, `Telemetry`                             | macOS and iOS | n/a                                                                                       |
| `DialedAPI`      | the generated client and the middleware around it (PLAT-13)                                                                                                                                        | macOS and iOS | the bar, outside `Generated/`                                                             |
| `DialedOutbox`   | the file-based queue, drainer and read cache (PLAT-05)                                                                                                                                             | macOS and iOS | the bar                                                                                   |
| `DialedAdapters` | HealthKit, Vision and Core Image, UserNotifications, Keychain, AuthenticationServices, CoreLocation, Sentry, MetricKit                                                                             | iOS only      | exempt as thin glue under the rule in `04-swift-gates.md`; hosted tests and device checks |

Logic that creeps into `DialedAdapters` fails the exemption's checks; it moves to a logic package.

### Signing and capabilities

Two xcconfig files select two entitlement files.

| file                                     | contents                                                                                                                                                                       |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ios/Config/Personal.xcconfig`           | development signing; selects `Base.entitlements` only                                                                                                                          |
| `ios/Config/Team.xcconfig`               | the organisation's Team ID and bundle id (PLAT-09a); selects `Base.entitlements` plus `Paid.entitlements`                                                                      |
| `ios/App/Entitlements/Base.entitlements` | HealthKit (`com.apple.developer.healthkit`, `com.apple.developer.healthkit.background-delivery`), App Groups, Keychain access group, Background Modes `fetch` and `processing` |
| `ios/App/Entitlements/Paid.entitlements` | `aps-environment`, Sign in with Apple, Associated Domains (`applinks:dialed.run`), App Attest environment, Background Mode `remote-notification`                               |

Not enabled: Time Sensitive notifications, iCloud, Siri. `ios/scripts/check-entitlements` reads a built app's entitlements (`codesign -d --entitlements :-`) and fails if a paid-only entitlement is in a `Personal` build or a required one is missing from a `Team` build. Which capabilities need the paid program is in Apple's [supported capabilities table](https://developer.apple.com/help/account/reference/supported-capabilities-ios/).

The App Group id and Keychain access group are reserved in PLAT-01, and the cache, the queue and the token live in the App Group container from the first build. A widget, intent or Watch extension can then read them with no migration.

### Apple Health run intake

The app requests read access only, to `HKObjectType.workoutType()`, `HKSeriesType.workoutRoute()` and `HKQuantityType(.workoutEffortScore)`. It requests nothing to share. See [HealthKit](https://developer.apple.com/documentation/healthkit) and [Authorizing access to health data](https://developer.apple.com/documentation/healthkit/authorizing-access-to-health-data).

1. At launch the app delegate calls `enableBackgroundDelivery(for: workoutType, frequency: .immediate)` and starts an `HKObserverQuery` with `HKQuery.predicateForWorkouts(with: .running)`. Observer queries are created in `application(_:didFinishLaunchingWithOptions:)`.
2. The handler runs an anchored query (`HKAnchoredObjectQueryDescriptor`). The anchor is persisted (`HKQueryAnchor` is `NSSecureCoding`). First authorisation sets the anchor to now, so history is never replayed into prompts.
3. A workout becomes a `WorkoutCandidate` only if it is a whole running workout (multisport ignored, S-16), ended within 12 hours (S-16, D-256), and is not already known (dedupe pre-check against cached recent runs). A candidate stays on the phone: nothing about it is sent until the runner opens it to log, as the page before Health's sheet says (owner, 2026-12-21, round iOS-1).
4. The app posts a local notification whose identifier is the workout's UUID, so a repeat replaces and never doubles. Its text is generic with no distance (X-08). The observer's completion handler is always called. If the store cannot be read, post nothing and set the check-on-unlock flag.
5. Tapping the notification opens the attach-kit screen with the run filled in if no kit is attached, otherwise the verdict screen (S-15). No action buttons in v1.
6. The start point is the first route point, rounded to two decimals on the device. Fallback chain: route point, then the runner's saved city, then the existing "No conditions" row. No route and no indoor key means "unknown location", not indoor. Indoor skips conditions. The prompt never waits for the route: it may not exist yet when the workout first appears ([Reading route data](https://developer.apple.com/documentation/healthkit/reading-route-data)).
7. The server dedupes (S-08) by the rule in `02-api.md`: the same user and `(source, externalId)` is idempotent; across sources two runs overlap when their intervals intersect for at least half of the shorter run. A match answers with the canonical run id and the app says the run is already logged. The server rule is the truth; the client pre-check uses the same rule only to avoid prompting for a run it already knows. Deleting a workout in Health does not delete the run.

**Health data rule (D-256, X-07).** A Health-sourced run is posted to the Health intake operation (API-15a, `02-api.md`), which records `source = health`. The app sends exactly these fields:

| field          | from HealthKit                                           | notes                                                                                     |
| -------------- | -------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `startedAt`    | `HKWorkout.startDate`                                    |                                                                                           |
| `durationS` | `endDate` less `startDate` | elapsed, pauses included, in whole seconds; `HKWorkout.duration` leaves pauses out (design 381) |
| `distanceM`    | workout distance                                         | PLAT-02 confirms the statistics API name in Xcode 26                                      |
| `indoor`       | `HKMetadataKeyIndoorWorkout`                             | an absent key is unknown, not indoor                                                      |
| `rpe` (effort) | `workoutEffortScore`                                     | prefills `effort` as a watch rating does (`effortFromWatch`, `src/lib/contracts/runs.ts`) |
| `lat`, `lng`   | first route point, rounded to two decimals on the device | the precise start never leaves the phone                                                  |
| `externalId`   | `HKWorkout.uuid`                                         | the workout's identifier, for de-duplication                                              |

Only the fields D-256 lists are sent. Never sent: the route, heart rate, energy, cadence, power, the writing app's name. Health-sourced runs are not counted in published anonymous totals. The Swift type `HealthRunPayload` has exactly the fields above, and a test asserts its encoded JSON keys equal the list, so any change is a visible test change. Changing the list is an owner decision.

**Authorisation flow.** Ask in context, never on first launch and never before sign-in. Call `HKHealthStore.isHealthDataAvailable()` first. A pre-prompt screen precedes the system sheet; the notification permission is the second step of the same flow. Read denial is not observable (the app sees no data, not "denied"), so the app never claims to be connected. The sheet shows once per type; `getRequestStatusForAuthorization` says whether it would show. Every Health-dependent screen degrades to manual entry. Screen content is a Design matter.

**The fallback is always built.** Every candidate lands in an in-app "Runs ready to log" list, which is the guaranteed path. A run that could not be read while locked sets a check-on-unlock flag; the check also runs on `protectedDataDidBecomeAvailable`, on foreground and on a `BGAppRefreshTask`, and posts the notification then if the run is still within 12 hours. Copy never promises an instant prompt.

**The Health authorisation state** (Q-04) is false until the app has read at least one running workout from Apple Health on this device for this account, then true. It is stored per account on the device and cleared on sign-out. A later revocation is not observable, so it stays true. PLAT-10 reports it to the server as `healthAuthorized`, which suppresses the Strava reminder push (S-13).

### The write path

The friends build has no offline queue (D-251). Writes go straight to the API, but every write goes through one `Outbox` protocol in `DialedPlatform`. PLAT-04 defines the protocol and a pass-through implementation that calls `DialedAPI` at once and surfaces its error. Runs still get phone-made ids (ULIDs) and an `Idempotency-Key` minted once and reused on a retry. PLAT-05 later puts the file-based queue behind the same protocol, so the queue is an addition and not a refactor.

The `ios-v1` queue (S-19, X-09) covers the logging loop only: a run from Health or manual entry, kit from the cached closet, verdict, tags, flags and queued photos. Closet edits and social actions need a connection.

```
<App Group>/<user>/outbox/<seq>-<opId>.json      one operation each
<App Group>/<user>/outbox/photos/<opId>-<n>.jpg  BlurredPhoto JPEGs only
<App Group>/<user>/cache/<endpoint-key>.json     body, ETag, fetchedAt, format version
```

Operation shape: `{ opId, idempotencyKey (= opId), kind, payload, dependsOn: [opId], clientIds, attempts, nextAttemptAt, state: pending | inflight | draft }`. `opId` is a ULID minted at enqueue and reused on every retry, so a crash between send and acknowledgement is safe: the server replays the stored result. Writes are atomic (temp file, then rename). File protection is `completeUntilFirstUserAuthentication`, so a wake while locked can drain; PLAT-05 asserts the attribute in a test.

Behaviour rules:

1. The loop runs offline against a Health or manual run and the cached closet. Conditions show as pending; the server attaches weather when the run arrives. The kit prefills from the last kit worn.
2. The UI shows the queued state from the pure `overlay(cache, outbox)` function, and says "queued", never "sent".
3. A write the server refuses on replay is kept as a draft and the runner is told once. It is never dropped and never retried automatically.
4. The change that reaches the server later wins (`02-api.md`); the phone's tap time plays no part.
5. A 401 pauses the drain without discarding anything; a sign-in sheet appears over the current form (S-12).
6. 5xx, 429 (honouring `Retry-After`) and network errors back off with jitter. Operations form a per-run chain; independent chains drain in parallel.
7. Drain triggers: app became active, `NWPathMonitor` reports a satisfied path, `BGAppRefreshTask` and `BGProcessingTask` as extras, `beginBackgroundTask` grace on entering the background.
8. Photos upload through the same drainer with the normal session. No background `URLSession`: a force-quit cancels its transfers, and a request built earlier can carry an expired token ([background configuration](<https://developer.apple.com/documentation/foundation/urlsessionconfiguration/background(withidentifier:)>)).

### Notifications

- Local: the run-finished prompt. Permission is requested in context ([Asking permission](https://developer.apple.com/documentation/usernotifications/asking-permission-to-use-notifications)), with `.providesAppNotificationSettings` so system Settings links to the app's switches. No time-sensitive or provisional notifications (S-15).
- Push (`ios-v1`): every bell kind in `NotificationKind` (`src/modules/notifications/service.ts`). Per-kind switches sit beside the email switches, all on by default except `content_kept` and `report_kept`. `content_removed` and `content_hidden` cannot be switched off (X-08). Lock-screen text is generic; detail shows after unlock.
- Routing: one pure `DeepLinkRoute` in `DialedDomain` maps a push payload, a local notification and a universal link to a destination. Unit tests feed it a payload fixture per bell kind.
- Badge (S-14): the server puts the unread bell count in `aps.badge`; the app calls `UNUserNotificationCenter.setBadgeCount(_:)` when the bell is read. The local prompt sets no badge.
- One category registry exists with no categories, so quick actions are a later addition.
- `xcrun simctl push` delivers a payload to the simulator without APNs. Tokens and the sandbox and production split need a device.

### Photos and on-device blur

Photos on entries and closet pieces, from the friends build on. There an upload needs a connection and goes through the `Outbox` pass-through; `ios-v1` puts the queue behind it. Pipeline: pick (`PhotosPicker`) or capture; decode with ImageIO thumbnail-at-size and bake in EXIF orientation; detect faces with Vision's [`DetectFaceRectanglesRequest`](https://developer.apple.com/documentation/vision/detectfacerectanglesrequest) behind `FaceDetector`; pad each box by `DETECTION_PADDING` and clamp, ported from `src/modules/safety/blur/regions.ts`; tap-to-blur regions; blur behind `BlurRenderer`; cap the long edge at `photoLongEdge` (`src/lib/photo-pipeline.ts`); encode JPEG and step quality down until under `maxPhotoBytes` (`src/lib/photo-constraints.ts`). Limits come from the generated API contract (API-12c), never copied. The picker and camera may return HEIC and the server accepts only the types in `allowedPhotoTypes`, so the pipeline always emits JPEG. "Unavailable" and "no face found" stay distinct, as on the web.

The unblurred image never leaves the device:

- Upload and outbox accept only `BlurredPhoto`, which carries its provenance (blur on, off by choice, unavailable).
- The original is held in memory or re-fetched from the library. It is never written to the container, the outbox, a cache, a log or a Sentry attachment.
- The re-encode writes a pixel buffer with no source properties, so EXIF, GPS and TIFF data are dropped by construction.

Capture is Apple's own camera screen. The camera permission is asked for when the runner first picks Take Photo; when it is off, the screen says so and offers Settings or the library (round 73, item 10c). `PhotosPicker` needs no library permission, so the app never asks for one. The simulator has no camera, so capture sits behind a protocol with a fake, and the real one is checked on a device.

### Universal links (`ios-v1`)

The Worker serves `/.well-known/apple-app-site-association` (API-20) with `application/json`, status 200 and no redirect; `applinks` components cover `/kit/*` and `/@*` with app id `<TeamID>.<bundle id>`. Everything the web keeps (D-250: legal pages, the takedown form, the export download, Strava connect, Garmin import, unsubscribe, password reset) opens in Safari. A link opens the native screen when signed in and the web page otherwise (S-11). A blocked or removed kit routes to a native "not available" state. See [Supporting associated domains](https://developer.apple.com/documentation/xcode/supporting-associated-domains).

### Telemetry

Sentry Cocoa at an exact pin (D-259), with its privacy manifest in the built app (PLAT-07a checks which product carries it). `sendDefaultPii` false; screenshots, view-hierarchy attachments and session replay off; request bodies stripped; a `beforeSend` drops events from photo and Health code paths; no Sentry user set; Sentry's own MetricKit integration off. MetricKit (`ios-v1`): subscribe early with `MXMetricManager.shared.add`, forward each payload's JSON to `POST /v1/metrics` (API-11b) through a retry file, never blocking the UI. No product analytics (X-06). The DSN stays out of git.

### What the app must have

These are product requirements, each with Apple's page. The owner holds the readiness checklist; PLAT-12a and PLAT-12b turn its mechanical items into a gate.

- A purpose string for each permission the app asks for, each describing a feature that exists: Health share, Camera (friends, with PLAT-06), Location When In Use (only with PLAT-15). See [Requesting access to protected resources](https://developer.apple.com/documentation/uikit/requesting-access-to-protected-resources).
- A privacy manifest (`PrivacyInfo.xcprivacy`) with `NSPrivacyTracking` false, the collected data types and the reasons for required-reason APIs; Sentry's manifest merged. See [Privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files).
- A privacy policy reachable from the app, covering Health data. See [Protecting user privacy](https://developer.apple.com/documentation/healthkit/protecting-user-privacy) and [App privacy details](https://developer.apple.com/app-store/app-privacy-details/).
- A demo account and a working backend for review, and a way to log a run with no workouts in Health. See [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) and [TestFlight](https://developer.apple.com/testflight/).
- In-app account deletion (`ios-v1`). When Sign in with Apple is offered, deletion revokes the Apple token. See [Offering account deletion in your app](https://developer.apple.com/support/offering-account-deletion-in-your-app).
- Report and block for user-generated content, and published contact information (`ios-v1`; the friends build's Report row opens the web's report form). See [App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/).
- Sign in with Apple beside Google sign-in (`ios-v1`, B-05).
- Built with the Xcode and SDK versions Apple requires at upload. See [Upcoming requirements](https://developer.apple.com/support/upcoming-requirements/).

### Engineering facts to design for

- HealthKit encrypts its store when the phone is locked, so a background wake may read nothing ([Protecting user privacy](https://developer.apple.com/documentation/healthkit/protecting-user-privacy)). The fallback list and the unlock check exist for this.
- HealthKit wakes the app at most once per frequency period, and stops background updates after the observer's completion handler goes uncalled three times ([`enableBackgroundDelivery`](<https://developer.apple.com/documentation/healthkit/hkhealthstore/enablebackgrounddelivery(for:frequency:withcompletion:)>), [`HKObserverQuery`](https://developer.apple.com/documentation/healthkit/hkobserverquery)).
- Background delivery does not run in the simulator. Journeys use `FakeWorkoutSource`; the wake is proven on a device.
- The Health sheet cannot be pre-granted in the simulator.
- `BGAppRefreshTask` and `BGProcessingTask` are best effort and never guaranteed ([BGTaskScheduler](https://developer.apple.com/documentation/backgroundtasks/bgtaskscheduler)).
- A third-party app writing to Health may give no route and no indoor flag. Treat "workout present, route absent" as normal and never guess indoor.
- Cross-source dedupe thresholds live on the server, not in the client.

### Gates and tests

| check                                                                | asserts                                                                                                                                                                                                         | rung               |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ |
| unit tests at the bar on `DialedDomain`, `DialedOutbox`, `DialedAPI` | freshness, dedupe pre-check, payload mapping, `overlay`, `DeepLinkRoute`, blur geometry, size policy, measures                                                                                                  | commit             |
| `HealthRunPayload` key test                                          | encoded keys equal the Health data rule's list                                                                                                                                                                  | commit             |
| overlap-rule property tests                                          | symmetry, boundary at the threshold                                                                                                                                                                             | commit             |
| outbox fault injection (macOS, temp directory)                       | kill between send and ack, 4xx, 5xx, 429, 401; no duplicate after replay                                                                                                                                        | commit             |
| `BlurredPhoto` gate and JPEG metadata test                           | upload and outbox take only that type; no field holds original bytes; output has no GPS, EXIF or TIFF data                                                                                                      | commit             |
| push payload fixtures                                                | one per bell kind routes correctly; also fed through `simctl push` in a journey                                                                                                                                 | commit, CI         |
| `check-entitlements`                                                 | the `Personal` and `Team` split                                                                                                                                                                                 | push               |
| Info.plist and manifest gate                                         | purpose strings present and non-empty; `PrivacyInfo.xcprivacy` keys; no App Transport Security exceptions; no unused background modes; the archive privacy report names no required-reason API without a reason | push               |
| journeys with `FakeWorkoutSource` (`-FakeHealth <fixture>`)          | Health intake, attach, verdict against the local Worker                                                                                                                                                         | CI                 |
| device checklist                                                     | wake behaviour and latency                                                                                                                                                                                      | recorded in the PR |

## Packages

### PLAT-01 Signing and capability skeleton

**Status:** done.

**Goal:** the generated Xcode project builds with `Personal` and `Team` configurations; the entitlement files, reserved group ids, Info.plist keys and privacy manifest stub exist; the entitlement script enforces the split.

**Paths (all new):** `ios/project.yml`, `ios/Config/Personal.xcconfig`, `ios/Config/Team.xcconfig`, `ios/App/Entitlements/Base.entitlements`, `ios/App/Entitlements/Paid.entitlements`, `ios/App/Resources/PrivacyInfo.xcprivacy`, `ios/App/DialedApp.swift`, `ios/scripts/check-entitlements`.

**Depends on:** REPO-01 (web tools ignore `ios/`), REPO-03 (toolchain pin), REPO-07 (the bundle id and group ids are identifiers it names). This package creates `ios/project.yml` and the thin app target that TEST-02 and REPO-05 build on. With TEST-01 and TEST-02 it is the skeleton, the only Swift written before the Swift gates run; it does not merge to main until GR-13's stop and commit gates run on it, in one PR with GR-13 or after GR-13 lands on a one-package skeleton (`04-swift-gates.md`).

**Steps:**

1. Add the xcconfigs and entitlement files per "Signing and capabilities". `Team.xcconfig` holds placeholders until PLAT-09a.
2. Info.plist keys: `NSHealthShareUsageDescription` (wording from the owner), `NSCameraUsageDescription` (PLAT-06 has the approved text) and `NSLocationWhenInUseUsageDescription` only when PLAT-06 and PLAT-15 land, and `ITSAppUsesNonExemptEncryption` with the value the owner gives.
3. iPhone only, iOS 26 minimum, portrait only (S-17), set in one place.
4. Reserve the App Group and Keychain access group ids.
5. Write `check-entitlements` with a negative test.

**Verification:** a simulator build with `Personal` succeeds; `check-entitlements` passes on a device-signed `Personal` build and fails when a test adds `aps-environment` to `Personal`.

**Done when:** both configurations generate; `Personal` signs for a device; no paid-only entitlement appears in `Personal`.

**Stop and ask:** if a `Personal` build cannot be provisioned with the HealthKit background-delivery entitlement (the fix moves it to `Paid.entitlements`, which moves PLAT-04's device proof to the first `Team` build); any purpose-string wording; the bundle id and group ids if REPO-07 has not named them.

### PLAT-02 Workout domain package

**Status:** open. **Cut:** friends. **Phase:** P5.

**Goal:** the rules that turn a workout record into a candidate and suppress duplicates are executable and tested with no HealthKit import.

**Paths (new):** `ios/Packages/DialedDomain/` (Workout, Dedupe, Payload), `ios/Packages/DialedPlatform/` (`WorkoutSource`, `Clock`).

**Depends on:** PLAT-01, TEST-02. It builds to the Health data rule in this file, which API-15a also builds to; PLAT-04 checks the two against each other (Q-05).

**Steps:**

1. Map a plain workout record to `WorkoutCandidate`: whole running workouts only.
2. The 12-hour freshness window (S-16).
3. Indoor and route-absent handling (absent key is unknown, not indoor); two-decimal rounding of the start point.
4. The client dedupe pre-check against cached recent runs, using the overlap rule from `02-api.md` (half of the shorter run) as one named constant.
5. Anchor handling as a pure value.
6. `HealthRunPayload` with exactly the fields of the Health data rule, and the key-equality test.
7. `FakeWorkoutSource` and fixtures for the `-FakeHealth` launch argument.

**Verification:** `swift test` on macOS; the mutation bar (or 100% line and region coverage until the runner is adopted); property tests for the overlap rule.

**Done when:** the package is at the bar; the key-equality test fails when a field is added; the package imports nothing beyond Foundation.

**Stop and ask:** any change to the Health data rule's field lists.

### PLAT-03a Local notifications, permission flow and run-finished route

**Status:** open. **Cut:** friends. **Phase:** P5.

**Goal:** the app can post and route the local run-finished prompt, with the permission flow and the empty category registry, without push.

**Paths (new):** `ios/Packages/DialedDomain/DeepLink/`, `ios/Packages/DialedPlatform/` (`NotificationScheduler`), `ios/Packages/DialedAdapters/Notifications/`, the app delegate.

**Depends on:** PLAT-01, TEST-02.

**Steps:**

1. `DeepLinkRoute` with the run-finished destination: attach-kit when no kit is attached, otherwise verdict (S-15). Shape it so bell kinds and kit and profile links are additions.
2. `NotificationScheduler` protocol and the `UNUserNotificationCenter` adapter. Notification identifier is the workout UUID.
3. `willPresent` and `didReceive` routing.
4. The permission request as the second step of the Health flow, with `.providesAppNotificationSettings`; asked again in context from Settings if declined.
5. One category registry with no categories.

**Verification:** unit tests for routing; a journey that schedules the prompt from a fake candidate and asserts the destination from foreground, background and cold start.

**Done when:** the run-finished prompt routes correctly in each launch state in the simulator; a repeat post for the same workout replaces, never doubles.

**Stop and ask:** the notification's wording.

### PLAT-03b Bell-kind routes, badge and per-kind switches

**Status:** open. **Cut:** ios-v1. **Phase:** P8.

**Goal:** every bell kind has a route and a fixture, the badge follows the unread count, and the per-kind switches are bound to the settings operations. It goes with PLAT-10.

**Paths (new):** `ios/Packages/DialedDomain/DeepLink/`, `ios/Packages/DialedAdapters/Notifications/`, fixtures beside the tests.

**Depends on:** PLAT-03a; the API's notification settings operations in API-11b (mirrors of `notificationSettingsQuery` and `saveNotificationSettingsFn` in `src/modules/email/functions.ts`, with push switches added by API-19; `02-api.md`).

**Steps:** a route and a payload fixture per kind in `NotificationKind`; badge sync with `setBadgeCount`; switch state bound to the settings operations, with `content_removed` and `content_hidden` not switchable (X-08).

**Done when:** each fixture fed through `simctl push` opens the right screen from foreground, background and cold start; the badge matches the fixture's count.

**Stop and ask:** if the settings design conflicts with the non-switchable kinds.

### PLAT-04 HealthKit adapter, run-finished prompt and device proof

**Status:** open. **Cut:** friends. **Phase:** P5. The first platform package after PLAT-13.

**Goal:** a phone notices a finished run in Apple Health and posts the prompt; the fallback list works; the run is created through the `Outbox` pass-through; and the wake behaviour is measured on a device.

**Paths (new):** `ios/Packages/DialedAdapters/Health/`, the app delegate registration, `ios/Packages/DialedPlatform/` (`Outbox`), the pass-through implementation, the "Runs ready to log" list model and the Health authorisation state in `DialedDomain`, `docs/ios/health-device-checklist.md`. Screens are in `08-screens.md`; this package uses a debug screen for the proof.

**Depends on:** PLAT-02, PLAT-03a, PLAT-13; API-15a (the Health intake operation).

**Steps:**

1. A minimal device build (observer, anchored query, local notification) for the device checklist.
2. The checklist records elapsed seconds from workout end to notification, and whether the app woke, per scenario: phone unlocked; phone locked; app suspended; app force-quit; a run written to Health by a third-party app; an indoor run; a manually added Health workout; Health access denied then a manual log; a non-running workout (the observer must not prompt).
3. `HealthKitWorkoutSource`: read types, observer, anchored query, route fetch with a short retry.
4. Launch-time registration; the completion handler is always called.
5. The check-on-unlock flag and its triggers (`protectedDataDidBecomeAvailable`, foreground, `BGAppRefreshTask`).
6. The "Runs ready to log" list model, the pre-prompt and waiting state models, and the Health authorisation state (Q-04).
7. The saved-city fallback when the route is absent.
8. Define `Outbox` in `DialedPlatform` and its pass-through: create-run goes straight to the Health intake operation with a phone-made run id and an `Idempotency-Key` reused on retry.
9. Run `HealthRunPayload`'s key-equality test against the generated request type of the Health intake operation (the one remaining Q-05 check).
10. Confirm `NSHealthUpdateUsageDescription` can be omitted for a read-only request (no crash on authorisation).

**Verification:** `FakeWorkoutSource` journeys in the simulator (candidate, notification, attach screen, run created on the local Worker); the device checklist results recorded in the PR.

**Done when:** the PR holds measured latency per scenario and says which scenarios woke the app; the notification fires within the threshold the owner set, or the PR states that the fallback list is the delivered experience and the owner accepted it.

**Stop and ask:** needs an on-device check on an iPhone with a paired Apple Watch; the acceptable latency is the owner's number; a poor locked-phone result (the owner decides on S-13 and the fallback); background delivery not provisionable on a `Personal` build; a third-party writer that yields duplicates.

### PLAT-05 Offline outbox and read cache

**Status:** open. **Cut:** ios-v1. **Phase:** P8.

**Goal:** the logging loop works with the network off and syncs without duplicates after reconnect, behind the `Outbox` protocol PLAT-04 defined.

**Paths (new):** `ios/Packages/DialedOutbox/`.

**Depends on:** PLAT-04 (the protocol and pass-through it replaces), PLAT-13 (whose Keychain items use `AfterFirstUnlock`); the API's client-generated identifiers and `POST /v1/log` (`02-api.md`).

**Steps:**

1. `OutboxStore` actor with the file layout, atomic writes and an in-memory fake.
2. Operation type, dependency chains, per-run ordering.
3. `OutboxDrainer` actor (injectable `APIClient` and `Clock`): backoff with jitter, `Retry-After`, the 401 pause, the draft state for refused replays.
4. The pure `overlay(cache, outbox)`; the read cache with ETag and format version.
5. Drain triggers; the "needs your attention" row model and its told-once state; last-kit prefill and pending conditions.

**Verification:** macOS tests in a temp directory with fault injection; a journey that goes offline, logs a run, kit and verdict, goes online and finds one run and one verdict on the local Worker; a test reads the files' protection class.

**Done when:** each behaviour rule in "The write path" has a named test; replay never duplicates; no network-off path loses a form; no call site changed outside the composition root.

**Stop and ask:** the API cannot take client-generated ids or `Idempotency-Key` on a logging operation.

### PLAT-06 Photo pipeline and on-device blur

**Status:** open. **Cut:** friends. **Phase:** P5.

**Goal:** a photo picked or captured for an entry or a closet piece becomes a `BlurredPhoto` within the server's limits, with no unblurred copy kept.

**Paths (new):** `ios/Packages/DialedDomain/Photo/` (geometry port of `src/modules/safety/blur/regions.ts`), `ios/Packages/DialedAdapters/Photo/`, `ios/Fixtures/Faces/` with `SOURCES.md`.

**Depends on:** PLAT-01, TEST-02; the photo limits in the generated contract (API-12c, `02-api.md`).

**Steps:** port the blur geometry (padding, clamping, ordering, tap-to-blur regions); `FaceDetector` and `BlurRenderer` with Vision and Core Image adapters; decode, orient, cap, encode, size-step; `BlurredPhoto` and its type gate; camera capture behind a protocol, with a fake for the simulator and the picker when the camera is off or missing; `NSCameraUsageDescription`, whose approved text is "Take photos of your kit and your closet pieces." (round 73, item 10c); the "unavailable" and "no face found" states.

**Verification:** geometry tests at the bar; the metadata test; HEIC and very large fixtures come out under the limits; a recall run over a face corpus that is synthetic or openly licensed, each file's source and licence in `SOURCES.md` (Q-07: no photo of an identifiable private person enters the repo); an on-device spot check, camera capture included, with photos that are never committed.

**Done when:** a gate test shows no code path writes an unblurred image to disk or sends it.

**Stop and ask:** Vision detection clearly worse than the web's detector; any change to the approved camera purpose string.

### PLAT-07a Sentry crash and error reporting

**Status:** partly (design 419, which lists where it differs from the text
below): not yet seen in Sentry. **Cut:** friends. **Phase:** P5.

**Goal:** crashes, hangs and errors from friends' TestFlight builds reach Sentry, and nothing from photo or Health paths is attached.

**Paths (new):** `ios/Packages/DialedAdapters/Telemetry/`, the package manifest (Sentry exact pin), the privacy manifest from PLAT-01.

**Depends on:** PLAT-01; Sentry on the D-259 allowlist with its exact version and transitive pins recorded for GR-13.

**Steps:** the Sentry wrapper with the options in "Telemetry"; the `beforeSend` scrub; the DSN read from a build setting that is not in git; check the archive's privacy report names Sentry's manifest.

**Verification:** unit tests for the scrub; a forced test event received in Sentry.

**Done when:** a forced crash shows in Sentry with no screenshot or view hierarchy; the privacy report names the Sentry manifest.

**Stop and ask:** the DSN (the owner supplies it); any package beyond the allowlist.

### PLAT-07b MetricKit forwarding

**Status:** open. **Cut:** ios-v1. **Phase:** P8.

**Goal:** MetricKit payloads reach the backend and only the backend.

**Depends on:** PLAT-07a, PLAT-13; `POST /v1/metrics` (API-11b).

**Steps:** subscribe early (`MXMetricManager.shared.add`); forward each payload's JSON through a fire-and-forget retry file; confirm the payload JSON accessor name in Xcode 26; keep Sentry's MetricKit integration off.

**Done when:** a sample payload reaches the endpoint and the UI never waits on it.

**Stop and ask:** none expected.

### PLAT-08 Later-wave seams

**Status:** open. **Cut:** ios-v1. **Phase:** P8.

**Goal:** a widget, an App Intent or a Watch app could read the cache and log a verdict with no refactor.

**Paths:** `ios/Packages/DialedDomain/UseCases/` (new), `ios/Packages/DialedOutbox/`, `ios/project.yml`.

**Depends on:** PLAT-03b, PLAT-05.

**Steps:** log run, attach kit and `LogVerdict` as plain async commands on value types with no view dependency, writing only through `Outbox`; confirm the cache, outbox and token access group are in the App Group; register `.fit`, `.gpx` and `.tcx` imported types for open-in, routed to the existing import function; record the adaptive-layout rule (no hard-coded sizes, the portrait lock in one place) in `ios/CLAUDE.md`.

**Done when:** each command runs in a test with no UI and the in-memory outbox, without importing SwiftUI; the file types resolve.

**Stop and ask:** none.

### PLAT-09a Organisation bundle id and Team configuration

**Status:** open. **Cut:** friends. **Phase:** P6.

**Goal:** a `Team` build with the real Team ID, bundle id and HealthKit entitlements signs and passes `check-entitlements`, ready for TestFlight.

**Paths:** `ios/Config/Team.xcconfig`, `ios/App/Entitlements/Paid.entitlements`, `ios/scripts/check-entitlements`.

**Depends on:** PLAT-01; needs the paid Apple Developer account (organisation enrolment), with the App ID, App Group and capabilities registered.

**Steps:** set the Team ID and the organisation bundle id in `Team.xcconfig`; register the App Group and Keychain access group under the Team; run `check-entitlements` on a `Team` build with HealthKit and background delivery.

**Done when:** a `Team` build signs, installs on a device and passes `check-entitlements`; if PLAT-04's proof moved here, it runs on this build.

**Stop and ask:** needs the paid Apple Developer account (organisation enrolment); the App ID and capability registration are owner steps.

### PLAT-09b Sign in with Apple, Google and App Attest

**Status:** open. **Cut:** ios-v1. **Phase:** P8. With native sign-up.

**Goal:** sign-up and sign-in work on a device with each method, and account deletion revokes the Apple token.

**Paths (new):** `ios/Packages/DialedAdapters/Auth/` (AuthenticationServices and GoogleSignIn-iOS).

**Depends on:** PLAT-09a, PLAT-13; API-16 (Google ID-token sign-in), API-17 (Sign in with Apple and revocation), API-18 (attestation verification).

**Steps:**

1. Sign in with Apple with a nonce and code exchange.
2. Google sign-in through GoogleSignIn-iOS (D-259) with a custom nonce, sending the ID token to `POST /v1/auth/sign-in/social`; record its exact version and transitive pins for GR-13. The app stores no Google token.
3. App Attest key generation, attestation and assertions; both attestation environments accepted.
4. When attestation is unsupported, fail closed with a link to sign up on the web (S-09).
5. Run `check-entitlements` against `Team`.

**Done when:** each method signs up on a device; deletion revokes the Apple token (checked against the API).

**Stop and ask:** the Sign in with Apple keys, Services ID and email-relay sender registration (owner steps); any package beyond the allowlist.

### PLAT-10 APNs push client

**Status:** open. **Cut:** ios-v1. **Phase:** P8.

**Goal:** every bell kind arrives as a push on a device, opens the right screen and keeps the badge right.

**Paths (new):** `ios/Packages/DialedAdapters/Notifications/Push/`, the app delegate token callbacks.

**Depends on:** PLAT-03b, PLAT-09a; API-19 (device registration and sending).

**Steps:** `registerForRemoteNotifications`; upload the token through `PUT /v1/push/devices/{token}` with environment (sandbox or production), app version and `healthAuthorized`, on launch, on token change and when the Health authorisation state changes; delete it on sign-out and account deletion; update the badge from `aps.badge`. The server suppresses `strava_reminder` from `healthAuthorized` (S-13); the client shows what arrives.

**Done when:** each bell kind sent from the sandbox opens the right screen from foreground, background and cold start on a device; the badge matches the server's unread count; sign-out removes the token.

**Stop and ask:** the APNs key (an owner step); APNs sending from the Worker not workable (an API matter, not worked around in the client).

### PLAT-11 Universal links

**Status:** open. **Cut:** ios-v1. **Phase:** P8.

**Goal:** `/kit/<id>` and `/@handle` open the app; everything else opens Safari.

**Paths:** `ios/App/Entitlements/Paid.entitlements`, the router in `DialedDomain`.

**Depends on:** PLAT-03a, PLAT-09a; API-20 (the AASA file served).

**Steps:** confirm API-20's file lists the organisation app id; add `applinks:dialed.run` (developer mode first, then the CDN); handle `onOpenURL` and `NSUserActivity` for cold start; not-available states; signed-in versus signed-out behaviour (S-11). Add a custom URL scheme only if a web flow needs a callback.

**Done when:** `simctl openurl` journeys pass; a link from Messages opens the native screen on a device; a legal-page link opens Safari.

**Stop and ask:** any change to the AASA path list.

### PLAT-12a TestFlight readiness

**Status:** open. **Cut:** friends. **Phase:** P6.

**Goal:** the first TestFlight build is uploaded and can pass Apple's beta review for external testers.

**Paths (new):** the demo-account seed, `ios/Config/ReviewNotes.md` (a template; credentials are never committed), the Info.plist and manifest gate script under `ios/scripts/`.

**Depends on:** PLAT-01, PLAT-04, PLAT-06, PLAT-07a, PLAT-09a; REPO-11 (the release script); the friends screens; needs the paid Apple Developer account (organisation enrolment) and the App Store Connect record.

**Steps:**

1. Seed a demo account: email and password, email confirmed, terms accepted, with a closet, a few runs, a followed runner and a feed, and a way to log a run with no Health workouts.
2. Write the review notes so a fresh agent can follow them alone; dry-run them.
3. The Info.plist and manifest gate (purpose strings for Health and the camera, `PrivacyInfo.xcprivacy` with photos among the collected data types, no App Transport Security exceptions, no unused background modes, the archive privacy report).
4. Re-read [Upcoming requirements](https://developer.apple.com/support/upcoming-requirements/) before the upload.
5. Upload the first build with REPO-11's release script.

**Done when:** the gate passes; the review-notes dry run succeeds end to end; a build is in TestFlight.

**Stop and ask:** needs the paid Apple Developer account (organisation enrolment); the demo account's credentials stay out of the repo; App Store Connect answers are the owner's; any reviewer feedback.

### PLAT-12b App Store review readiness

**Status:** open. **Cut:** ios-v1. **Phase:** P8.

**Goal:** the app meets every requirement in "What the app must have" for first App Store submission, with the mechanical ones gated.

**Depends on:** PLAT-12a; PLAT-05 to PLAT-11 and PLAT-15 as built; the `ios-v1` screens for report and block, contact, account deletion and native sign-up (`08-screens.md`).

**Steps:** extend the gate with the `ios-v1` purpose strings and manifest entries; check in-app account deletion, report and block, Sign in with Apple beside Google, and the contact row against the requirements list; update the demo account and review notes.

**Done when:** every mechanical item passes the gate and the owner has signed off the rest of the readiness checklist.

**Stop and ask:** every App Store Connect answer; any reviewer feedback.

### PLAT-13 API client package and Keychain session store

**Status:** open. **Cut:** friends. **Phase:** P5.

**Goal:** the `DialedAPI` package wraps the committed generated client with what every call needs: bearer auth from the Keychain, the token round trip, problems mapped to typed errors, open-enum tolerance and the version check. Every later iOS package calls the API through it.

**Paths (new):** `ios/Packages/DialedAPI/Sources/DialedAPI/` (`Generated/` is written by REPO-09's regenerate script and only committed here), `ios/Packages/DialedAPI/Tests/DialedAPITests/`, `ios/Packages/DialedPlatform/` (`KeychainStore`, `SessionStore`), `ios/Packages/DialedAdapters/Keychain/`. Server sources: `src/lib/contracts/api-v1/`, `openapi/v1.json`.

**Depends on:** TEST-02, REPO-09; the sessions branch (`feat/ios-api-sessions`, #1799: bearer sign-in, sign-out, `GET /v1/session`, the problem table) and the OpenAPI branch (`feat/ios-acceptance-http`, #1800), both built, unmerged; API-10.

**Steps:**

1. Add swift-openapi-runtime and the URLSession transport at exact versions (D-259); record their pins for GR-13.
2. A `ClientMiddleware` that sends `Authorization: Bearer` and stores a rotated token from the `set-auth-token` response header. No D1 bookmark header: the API runs each request in its own D1 scope.
3. The `KeychainStore` adapter (`AfterFirstUnlock`, the App Group access group) and an in-memory fake in `DialedTestSupport`.
4. Map `application/problem+json` to one typed error, switching on `code` as listed in `src/lib/contracts/api-v1/problem-table.ts`. Unknown codes decode to an "other" case, since later operations add codes.
5. Sessions last 30 days renewed in use, with a one-year cap (D-254). A session that ends at the cap is a normal sign-out: show sign-in, keep any typed draft (S-12).
6. Read `GET /v1/meta`. `minimumAppVersion` is not served yet (D-255); treat it as optional and expose "update required" only when it is present and higher than the app.
7. Contract tests with a `URLProtocol` stub (`05-testing.md`). Replay the validation corpus (S-26) once the API side creates it; it does not exist yet.

**Verification:** the package's logic tests on macOS; an unknown enum value and an unknown problem code in a stubbed response decode; the bar outside `Generated/`.

**Done when:** TEST-08 and TEST-09 call the API only through this package; a token rotated by the server replaces the Keychain item; a cap expiry signs out cleanly.

**Stop and ask:** any package beyond the allowlist; generator output that needs a hand edit.

### PLAT-14 Units, formatters and golden vectors

**Status:** open. **Cut:** friends. **Phase:** P5.

**Goal:** the web's measure, temperature, band, audience and verdict-hue rules exist once in Swift, pinned to vectors generated from the TypeScript, so feature lanes never reimplement them.

**Paths:** `ios/Packages/DialedDomain/Sources/DialedDomain/Measures/` (new), `ios/Packages/DialedDomain/Tests/DialedDomainTests/Golden/*.json` (new), `scripts/ios-golden-vectors.ts` (new), `test/architecture/ios-golden-vectors.test.ts` (new). Sources: `src/lib/contracts/measures.ts`, `temperature.ts`, `audience.ts`, `verdicts.ts`, `src/ui/verdict-hue.ts`.

**Depends on:** TEST-02. `bandFloorOf` (today in `src/modules/runs/run-conditions.ts`) is the web's source for the band floor; port from wherever it lives when this package starts.

**Steps:**

1. A vector script over the formatters a screen draws: `formatTemp`, `bandLabel`, `tempInUnit`, `unitToC`, `formatDistance`, `formatWind`, `formatDuration`, `formatPace`, `paceUnit`, `spokenDuration`, `thermalOffsetLabel`, the audience fallback, the verdict hue and the band constants, with dates in the run's observed zone (`08-screens.md`).
2. Swift implementations without `Measurement` or `DateComponentsFormatter`.
3. A Vitest drift test that regenerates the vectors and diffs them.

**Verification:** `swift test` replays every vector; changing a rounding rule in a scratch copy of `measures.ts` fails the drift test.

**Done when:** every function in step 1 has vectors and passes at the bar.

**Stop and ask:** `scripts/` and `test/architecture/` are protected paths and need the owner's label; a web function whose output depends on the device zone or locale in a way the vectors cannot pin.

### PLAT-15 Location adapter

**Status:** open. **Cut:** ios-v1. **Phase:** P8. The friends build uses the city saved on the web.

**Goal:** onboarding and Your conditions can ask for the current location once, when in use, and fall back to a manual city when denied, through one protocol.

**Paths (new):** `ios/Packages/DialedPlatform/` (`LocationSource`), `ios/Packages/DialedAdapters/Location/`, the fake in `DialedTestSupport`, `NSLocationWhenInUseUsageDescription` in the app's Info.plist.

**Depends on:** PLAT-01, TEST-02.

**Steps:** `LocationSource` returning a coordinate, "denied" or "unavailable"; a one-shot when-in-use CoreLocation adapter; a `simctl location set` journey hook (`05-testing.md`).

**Done when:** feature screens use location through the protocol alone; the denied path returns "denied" without a prompt loop.

**Stop and ask:** the purpose-string wording.
