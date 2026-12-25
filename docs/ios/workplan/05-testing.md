# iOS plan: testing and the agent loop

This file covers how the iOS app is tested and how a coding agent builds, runs, looks at and records it: the package layout and screen-model pattern, the test tiers, the accessibility tier, the real-backend journeys and the seed server behind them, the `ios/scripts/` commands, CI, and the two phases of #1039's shared acceptance specs that touch iOS. `docs/ios/README.md` is the index, and `09-order.md` holds the order.

## Status

| id       | title                                              | status            | cut     | phase |
| -------- | -------------------------------------------------- | ----------------- | ------- | ----- |
| TEST-01  | Loop prerequisites in preflight                    | done              | –       | –     |
| TEST-02  | Package layout, templates and screen-model pattern | done              | –       | –     |
| TEST-03  | Agent loop scripts and result reader               | partly            | friends | P3    |
| TEST-04  | Testing architecture rules                         | done              | –       | –     |
| TEST-05  | UI harness and accessibility tier                  | open              | friends | P3    |
| TEST-06  | Accessibility rules on design-system primitives    | open              | friends | P4    |
| TEST-07  | Seed server (web side)                             | open              | friends | P1    |
| TEST-08  | Real-backend harness and API integration tier      | open              | friends | P3    |
| TEST-09  | Proof slice: sign in and the closet list           | open              | friends | P6    |
| TEST-10  | Health and system-alert helpers                    | open              | friends | P5    |
| TEST-11  | CI tiers, retries, quarantine and nightly          | open              | friends | P3    |
| TEST-12  | Probe, PR demo and screenshots                     | open              | friends | P3    |
| TEST-13  | Transcript review for iOS                          | open              | friends | P3    |
| TEST-14  | Performance nightly (report-only)                  | open              | ios-v1  | P8    |
| #1039 P1 | The HTTP `/v1` acceptance driver                   | built (first cut) | friends | P1    |
| #1039 P3 | The iOS acceptance driver                          | open              | ios-v1  | P8    |

## Design

Rests on D-257, D-258, D-259 and D-260, and on E-03 to E-06, S-20 to S-23, S-29, S-30, S-33 to S-35 and R-1 to R-3 (`00-decisions.md`).

### 1. Tiers

Rungs follow guardrails-core: stop, commit, push, ci, plus nightly. "Pre-ship" is before `npm run ship`.

| Web tier today                               | iOS counterpart                                                                                                        | Gates at                                        |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- |
| vitest `worker`                              | none: the backend stays tested on the web                                                                              | web CI                                          |
| pure logic, vitest `ui`                      | logic and screen-model tests, Swift Testing on macOS, stubs from `DialedTestSupport`                                   | commit                                          |
| idempotency, contracts                       | outbox tests (temp-dir store, fake clock and transport); API client tests behind a `URLProtocol` stub                  | commit                                          |
| vitest `acceptance` (#1039)                  | the HTTP driver now, the iOS driver in `ios-v1` (section 10)                                                           | `npm test`                                      |
| (none)                                       | API integration tests on macOS against the lane's local Worker                                                         | ci; push when `DialedAPI` or `openapi/` changes |
| `test/architecture/`                         | `test/architecture/ios-*.test.ts` text scans (S-23), compiler-backed Swift tests, ast-grep rules run by the Swift pack | commit                                          |
| vitest `browser`                             | hosted tests: `xcodebuild test` on `AppTests` (adapters, one hosting smoke test per screen)                            | push                                            |
| (none; E-05's fast tier)                     | screen tests: XCUITest on a stubbed API client, every screen in every presentation state                               | push (touched), ci (all)                        |
| Playwright journeys and edge specs           | XCUITest journeys against the local Worker, one fresh account each; `*EdgeTests.swift` beside them                     | pre-ship (own feature), ci (all)                |
| a11y fixture, transcripts, coverage teardown | `checkScreen` on every state (section 5)                                                                               | with the tier that visits the screen            |
| Tab walk                                     | none; the owner checks order with VoiceOver on device (E-03)                                                           | owner review                                    |
| `pr-demo-video`, styling shots               | `ios/scripts/video` over a gitignored scratch test; `ios/scripts/shot`                                                 | pre-ship, when a screen changes                 |
| Stryker at 100%                              | `swift-mutate` on logic packages once adopted (`04-swift-gates.md`); until then 100% line and region coverage          | push, ci                                        |
| query baseline                               | requests per screen, launch and scroll metrics, report-only (TEST-14)                                                  | nightly                                         |

Conformance and walkthroughs have no iOS counterpart in v1.

The simulator is driven only with `xcodebuild`, `simctl`, `xcresulttool` and XCUITest (D-260, S-35). Third-party drivers (AXe, idb, Maestro, XcodeBuildMCP) are not used, and Xcode's MCP bridge is no gate since it needs a running Xcode window.

### 2. Package layout

The Xcode project is generated from `ios/project.yml` by XcodeGen and not committed (D-257). All Swift but the shell lives in local packages. A **logic** package declares `.iOS(.v26), .macOS(.v26)`, imports no UIKit, SwiftUI, HealthKit, Vision or UserNotifications, is tested with `swift test` on macOS and is under the mutation bar. An **iOS-only** package declares `.iOS(.v26)`, is tested through xcodebuild, and is exempt from the bar under `04-swift-gates.md`'s rule, held instead by the scans below. They are separate packages, never targets of one: `swift test` builds every target, so one iOS-only API breaks the package's logic tests.

```
ios/
  project.yml   App/ (no logic, no #if DEBUG)   Config/Debug-Info.plist (Debug only)
  AppTests/
  UITests/  Support/ (Screens/ page objects, CheckScreen, TargetWalk, Transcript, Normalise,
            Settle, SeedClient, HealthSeeder, Springboard)  Screens/  Journeys/  Performance/
            Probe/  Scratch/ (gitignored)  Transcripts/  TestPlans/
            a11y-coverage.json  a11y-audit-baseline.json  quarantine.json
  Packages/
    DialedDomain  DialedPlatform  DialedOutbox     logic (03-platform.md); ScreenID and CopyKey in DialedDomain
    DialedAPI                                     logic; Sources/DialedAPI/Generated/
    DialedTestSupport                             logic; stubs and fakes, linked by tests and DialedDebugHooks only
    Features/<Feature>  Features/Shell            logic; screen models, AppRouter
    DialedDesignCore                              logic; tokens, icon parser, form state (07-design.md)
    DialedDesignSystem  FeatureUI/<Feature>       iOS-only; primitives; views only
    DialedAdapters                                iOS-only; Apple frameworks (03-platform.md)
    DialedDebugHooks                              iOS-only; the one debug target, every file #if DEBUG
    DialedArchitectureTests                       logic, test-only
    Dependencies                                  every third-party package once; Package.resolved is the pin
```

- Direction: `FeatureUI/*` → `Features/*` and `DialedDesignSystem` → `DialedDomain`, `DialedPlatform`, `DialedAPI`, `DialedOutbox`; `DialedAdapters` implements `DialedPlatform`; only the app and `DialedDebugHooks` see everything. Manifests enforce it and `ios-package-graph.test.ts` checks them.
- A feature lane owns `Features/<Feature>/` and `FeatureUI/<Feature>/`. A store `08-screens.md` names is a `Dialed<Name>` logic package if it calls no Apple framework, else a folder in `DialedAdapters`. New packages start from `ios/Packages/_template-logic/` or `_template-ios/`.
- Generated code is excluded from mutation, lint and coverage by path. Primitive names are `07-design.md`'s.

### 3. Screen-model pattern (S-21)

A screen is a `@MainActor @Observable final class <Screen>Model` in its logic package, taking every dependency as a protocol through `init` and holding no SwiftUI type, plus a view in its FeatureUI package that binds the model, lays out primitives and calls intents, with no networking, persistence, date maths, formatting, validation or literal string. `CompositionRoot` builds the real clients; navigation lives in `AppRouter`, so deep links are tested on macOS; copy comes from `CopyKey`.

### 4. Test-only surface stays out of production

The rule: **test-only code is never compiled into a Release app and never bundled into the deployed Worker.**

- iOS: `#if DEBUG` appears only in `DialedDebugHooks`, which wraps every file in it; `CompositionRoot` calls `DialedDebugHooks.configure(_:)` once, unconditionally, so the Release body is empty. `NSAllowsLocalNetworking` is only in the Debug plist. A scan checks the Release plist has no `NSAppTransportSecurity` key, and a ci step fails if `strings` on the Release binary finds a hook key.
- Web: the seed server lives in `e2e/support/`, runs in Node, and reaches the Worker only through the routes every client uses. The Worker gains no route, flag or branch for it, and nothing under `src/` imports it (an architecture test).

| Hook key                       | Kind | Effect                                                       |
| ------------------------------ | ---- | ------------------------------------------------------------ |
| `API_BASE_URL`                 | env  | the lane Worker's origin (section 7)                         |
| `DIALED_TEST_SESSION`          | env  | a bearer token held in memory, skipping the Keychain         |
| `DIALED_STUB_SCENARIO`         | env  | the stub API client with a named `StubScenario`              |
| `-reduceMotion`                | arg  | motion as if Reduce Motion is on (`simctl ui` cannot set it) |
| `-forceAppearance light\|dark` | arg  | colour-scheme override                                       |
| `-seedHealth <scenario>`       | arg  | writes the named workouts after authorisation                |
| `-fakeCamera <fixture>`        | arg  | a fixture photo in place of the camera, or `denied`          |
| `-disableAnimations`           | arg  | no transaction animations, to shorten settle                 |

Keys go through `launchEnvironment` and `launchArguments`, or `SIMCTL_CHILD_<KEY>` on `simctl launch`; the test runner gets `TEST_RUNNER_<NAME>` from the xcodebuild line.

### 5. The accessibility tier

Accessibility is readable only through XCUITest. Xcode's audit is one layer, not trusted alone:

| Planted defect                   | Audit, default size    | Audit, largest size | Carried by                            |
| -------------------------------- | ---------------------- | ------------------- | ------------------------------------- |
| low-contrast text                | caught                 | caught              | audit; token contrast tests           |
| icon-only custom shape, no label | caught                 | caught              | audit                                 |
| icon-only SF Symbol, no label    | missed (auto-labelled) | missed              | required label, ast-grep (C)          |
| 14 x 14 pt button                | missed                 | missed              | target walk (B)                       |
| clipping text (`lineLimit(1)`)   | caught                 | missed              | audit at default; `lineLimit` ban (E) |
| fixed font size                  | caught                 | caught              | audit; font ban                       |
| tappable `Text`, no button trait | missed                 | missed              | tap rules (D)                         |
| visual heading, no header trait  | missed                 | missed              | heading rules (D)                     |

The audit finds less at the largest size, so it runs at the default size only. Taken mid-transition, it answers differently on different devices.

**Riding on every state.** Each screen root carries a `ScreenID` (a `CaseIterable` `String` enum, the one list of screens) through the `Screen` scaffold, which sets the identifier `screen.<rawValue>`. Tests touch the app only through page objects in `UITests/Support/Screens/`, which wait for their screen and call `checkScreen(app, .<id>, state:)` on arrival and after each action that changes the view. `checkScreen` settles (no keyboard, no activity, short idle), then scrolls the screen's collection or scroll view one viewport at a time (never `app.swipeUp()`), because lazy rows exist only on screen. Each distinct state is checked once per test; `tearDown` checks the last.

**Layers**, all required:

- **A. Audit** after settle; the handler writes each issue to the results directory (the result bundle keeps only the description), and every issue the baseline does not match fails.
- **B. 44 pt target walk** over `app.snapshot()` for every interactive element type; system chrome in navigation and tab bars exempt by type and position only. No baseline.
- **C. Icon labels**: `IconButton` takes a required `CopyKey` label, and an ast-grep rule fails an icon-only `Button` or `Menu` without `.accessibilityLabel(`.
- **D. Traits**: `Heading` is the only heading and adds the header trait; `.onTapGesture` in the design system needs the button trait; page objects tap only button, link, switch, cell, text-field and tab-bar queries, so tappable text without the trait is not found.
- **E. Largest size**: no element past the window edge, the same transcript as at default size, every control reachable and hittable, the target walk, a screenshot per state; plus static bans on line limits and fixed sizes.
- **F. Transcripts**: one line per element, `<type>, <label>[, value: …][, placeholder: …][, id: …]`, compared with `UITests/Transcripts/<Suite>/<test>/<state>.txt`.
- **G. Coverage**: visits are written per state; `results --coverage` fails on a `ScreenID` neither visited nor in `a11y-coverage.json`'s `unvisited` with a reason, and on an entry for a visited screen, so the list only shrinks.

Token contrast is the contract, tested on macOS from the web's token source (`07-design.md`).

**The baseline.** A clean stock `Form` raises `Contrast nearly passed` and `Dynamic Type font sizes are partially unsupported`, often with no element. Fix at the source first; gate runs use a freshly erased device. What remains goes in `a11y-audit-baseline.json`, keyed on screen, state, audit type, description and label (or `null`), with an exact `count` (one more fails, one fewer fails until lowered), a `component`, a `reason` and an `issue`. Only those two descriptions are eligible. The file is on the list in `protected-paths.yml`, so any change to it needs the owner's label (owner, 2026-12-23; a `sanctionedFiles` entry would not have stopped an edit). The wordmark's label, "dialed.run", which the audit calls not human-readable, is allowed in `checkScreen` itself, for that finding and that exact label only (owner, 2026-12-23). Quarantine never covers an audit, target, transcript or coverage failure.

### 6. The agent loop

Every command is a script in `ios/scripts/` that sources `ios/scripts/lib/toolchain.sh` (REPO-03) for `DEVELOPER_DIR` and never calls `xcode-select`. Each reads the lane's `ios/.derived/lane.env` (REPO-05), uses `-derivedDataPath ios/.derived/dd` and `-disableAutomaticPackageResolution`, and takes a simulator slot through `ios/scripts/lib/slots.sh` (`SIM_SLOTS=2`) if it needs one, printing `SLOT waiting` while blocked. Results go to `ios/.derived/results/<command>-<timestamp>/` (`latest-<command>` points at it). Exit codes: 0 pass, 1 test or check failure, 2 build failure, 3 environment failure. Stdout is at most 20 lines ending in one `RESULT` line.

The commands are listed in TEST-03; `ios/scripts/check` (REPO-13) calls them in rung order, and multi-journey or full screen runs start with `run_in_background`.

`results` reads `xcresulttool get test-results summary` for counts and `get test-results tests` for every failure with file and line (the summary keeps only the first failure per test, without a line), and drops the stray `unable to find utility "simctl"` line xcodebuild's diagnostics print. It prints, in order:

```
FAIL <Suite>/<test> <File>.swift:<line> <message>
AUDIT <screen>/<state> <type> "<description>" label="…" id=… shot=<path>
TARGET <screen>/<state> <type> id=… label="…" <w>x<h>
TRANSCRIPT <screen>/<state> mismatch diff=<path>
AX5 <screen>/<state> overflow id=… maxX=… width=…
COVERAGE unvisited <ScreenID> (no entry in a11y-coverage.json)
FLAKY <Suite>/<test> passed on retry 2
… <n> more in <dir>/result.json
RESULT <command> passed|failed tests=… passed=… failed=… skipped=… expected=… flaky=… audit=… targets=… transcripts=… coverage=… <seconds>s dir=<dir>
```

`result.json` holds the same under `command`, `status`, `durationS`, `device`, `counts`, `failures`, `audit`, `targets`, `transcripts`, `ax5`, `coverage` and `artifacts`.

### 7. Real-backend journeys

The simulator shares the Mac's network, and on a local origin the Worker answers `/v1/…` as the API (`src/server.ts`, design 346), so `API_BASE_URL` is `http://localhost:$DIALED_E2E_PORT`. iOS lanes take ports 3200+N (REPO-05), clear of web lanes at 3000+N and the Garmin stub at the app port + 900.

The seed server (S-33, TEST-07) listens on `127.0.0.1` at the lane port + 100:

| Endpoint                | Body                | Returns                                                                                                              |
| ----------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `GET /health`           | –                   | `{ok: true, worker: "<url>"}` once the Worker answers                                                                |
| `POST /accounts`        | `{journey}`         | `{email, password, userId, handle, token}`: a real account and a real bearer, never a session minted in the database |
| `POST /seed/<scenario>` | `{userId, …params}` | `{ids: {…}}`, rows owned by that user                                                                                |

The scenarios are listed in `docs/designs/410-seed-scenarios.md`, one file per feature in `e2e/support/seed-scenarios/`. `POST /accounts` also takes `stopAt`, `unconfirmed` or `no-handle`, for a journey about that gate.

Every sign-up is placed: the Worker's access gate takes the placement from the request it answers, and only a test's in-process gate may place sign-ups nowhere (`signUpPlacement`, held by `test/architecture/sign-up-placement.test.ts`; both built, unmerged, on the sessions branch, `feat/ios-api-sessions`, #1799). The seed server signs up through the Worker, so it needs no exception.

A journey launches the app with `DIALED_TEST_SESSION` and `API_BASE_URL`, so it starts signed in; only the sign-in journey signs in through the UI, and the app does not sign up in the friends build (D-251). One fresh account per journey (reasons in `e2e/support/accounts.ts`). Journeys in a lane run serially, since one Worker writes one local D1 file. Each lane has its own Worker, port, seed server, D1 state and simulator. None of this needs the paid Apple Developer account.

### 8. Lane capacity

At most two lanes run simulator tests at once (S-29, R-2), through the two-slot lock; logic tiers take no slot. A second simulator lane buys concurrency, not throughput, and raising the number needs a real-app measurement (REPO-05).

### 9. CI policy

Jobs in `.github/workflows/ios.yml` (REPO-08): `packages` (logic tests and the coverage or mutation gate), `app` (build, hosted, all screens, largest size on changed screens, the Release `strings` check), `journeys` (Worker and seed server, `test-api`, all journeys, `results --coverage`). Rules:

- Every test plan sets `-test-timeouts-enabled YES`, a default allowance of 120 s and a maximum of 300 s; every job sets `timeout-minutes`, uploads results on failure and collects diagnostics on failure. A `journeys` job past 30 minutes splits by feature.
- Only journeys retry (`-retry-tests-on-failure -test-iterations 2`); a pass on retry is `FLAKY` and filed with `npm run track`.
- Quarantine (S-30) names one test, an issue and an expiry within 14 days; a quarantined test still runs `checkScreen`.
- Nightly: journeys at the largest size, in dark and with `-reduceMotion`; performance; the full mutation run.
- Push also builds the app under Swift 6 with zero warnings.

### 10. Shared acceptance specs (#1039)

On main, the vitest `acceptance` project runs `acceptance/hosts/**/*.host.ts` in the workers pool, shuffled and outside Stryker; specs in `acceptance/specs/<feature>/` speak only `acceptance/dsl`, and `acceptance/drivers/api/` is the in-process driver. The HTTP driver (P1) is built, unmerged, on the OpenAPI branch (`feat/ios-acceptance-http`, #1800, design 371). The friends journeys are XCUITest journeys; the iOS driver (P3) is `ios-v1`.

## Packages

### TEST-01 Loop prerequisites in preflight

- **Status**: done.
- **Goal**: `ios/scripts/preflight` refuses to start the loop on a known environment fault, each with a one-line fix hint.
- **Paths**: `ios/scripts/preflight` (REPO-03's script), `test/architecture/ios-project-yml.test.ts` (new).
- **Depends on**: REPO-03. Part of the skeleton with PLAT-01 and TEST-02: it does not merge to main until GR-13's stop and commit gates run on it (see TEST-02).
- **Steps**:
  1. Destinations check: `xcodebuild -showdestinations` lists the lane UDID at `IOS_RUNTIME`. Do not compare `simctl runtime match` build numbers; they can name a build other than the one that works. Skip with a note when no `lane.env` exists yet.
  2. Warn in one line when `xcode-select -p` points at the Command Line Tools (scripts still set `DEVELOPER_DIR` themselves).
  3. After `xcodegen generate`, fail if any `.entitlements` file the project references has no keys.
  4. Vitest scan: every `entitlements:` block in `ios/project.yml` has a `properties:` map. With `path:` alone, XcodeGen rewrites the file to an empty `<dict/>` on every generate.
- **Verification**: with `IOS_RUNTIME` set to an absent version, preflight exits non-zero naming it; a `project.yml` fixture with `entitlements: path:` and no `properties:` fails the scan; with the pinned toolchain, preflight passes.
- **Done when**: all four checks are live, each with a failing fixture or a recorded failing run in the PR.
- **Stop and ask**: any fix that needs a machine change (`xcode-select`, `simctl runtime match set`): neither is allowed. The scan is under `test/architecture/`, so the PR needs the `owner-approved` label.

### TEST-02 Package layout, templates and screen-model pattern

- **Status**: done.
- **Goal**: the tree in Design section 2 exists with a placeholder target per package, two templates, and one example screen model with tests that prove section 3's pattern.
- **Paths** (all new): `ios/Packages/{DialedDomain,DialedPlatform,DialedOutbox,DialedAPI,DialedTestSupport,DialedDesignCore,DialedDesignSystem,DialedAdapters,DialedDebugHooks,Dependencies}/Package.swift`, `ios/Packages/Features/Shell/`, `ios/Packages/_template-logic/`, `ios/Packages/_template-ios/`, the `AppTests` and `UITests` targets and `TestPlans/` in `ios/project.yml`, `ios/App/CompositionRoot.swift`, `ios/Config/Debug-Info.plist`, `docs/ios/architecture.md` (layout section).
- **Depends on**: TEST-01; PLAT-01 (creates `ios/project.yml` and the app target). Sequenced with GR-13 (`04-swift-gates.md`): this skeleton, with PLAT-01 and TEST-01, is the only Swift written before the Swift gates run, and it does not merge to main until GR-13's stop and commit gates run on it, in one PR with GR-13 or after GR-13 lands on a one-package skeleton.
- **Steps**:
  1. Write each manifest with the platforms for its kind.
  2. Add `ScreenID` (one case, `placeholder`) and `CopyKey` to `DialedDomain`.
  3. Add a `PlaceholderModel` in `Features/Shell` with Swift Testing tests through a `DialedTestSupport` stub.
  4. Add `DialedDebugHooks` reading `API_BASE_URL` and `DIALED_STUB_SCENARIO`, every file wrapped in `#if DEBUG`, called once from `CompositionRoot`.
  5. Add the targets and the four test plans (`Hosted`, `Screens`, `Journeys`, `Nightly`), and wire `Debug-Info.plist` to Debug only.
  6. Write the two templates.
- **Verification**: `swift test --package-path` passes for each logic package on macOS; adding `import SwiftUI` to a logic package makes its `swift test` fail; `xcodegen generate` then `build-for-testing` succeeds with zero warnings under Swift 6.
- **Done when**: the tree matches section 2; the example model's tests pass in under a second warm; the Release configuration has no local-networking exception.
- **Stop and ask**: any package outside D-259's allowlist; any entitlement beyond what `properties:` already declares.

### TEST-03 Agent loop scripts and result reader

- **Status**: partly. **Cut**: friends. **Phase**: P3. The scripts are built
  (design 392, which lists where they differ from the steps below); they have
  not run against the real app, and the planted failing tests are not written.
- **Goal**: the commands below exist, follow Design section 6's conventions, print its output format and write `result.json`.
- **Paths** (all new): `ios/scripts/{build,test-logic,test-hosted,test-screens,journeys,results,shot,video,sim,probe,test-api}`, `ios/scripts/lib/results.swift` (a Swift script, since no `.ts` file lives under `ios/`), `docs/ios/testing.md` (command reference).
- **Depends on**: TEST-02; REPO-05 (lane scripts and simulator slots).
- **Steps**:
  1. `sim boot|shutdown|erase|status|reset-privacy`, on the lane device by UDID only. `boot` waits for `bootstatus`; a device booted this way stays booted, while one xcodebuild boots itself is shut down after the run. `erase` shuts down, erases and boots.
  2. `build [--release]`: `xcodegen generate`, then `build-for-testing` (Debug) or an unsigned `build` (Release), through `xcbeautify` with its banner stripped, at most 15 `[x] <path>:<line>:<col>: <message>` lines.
  3. `test-logic [<package>…|--changed]`: `swift test` with xunit output and coverage, no simulator, no slot.
  4. `results <xcresult>… [--coverage] [--json]`: counts from `summary`, every failure with file and line from `tests`, `withKnownIssue` counted as expected, the `checkScreen` files and exported attachments joined in, the stray `simctl` line filtered.
  5. `test-hosted`, `test-screens` and `journeys` on the `Hosted`, `Screens` and `Journeys` plans (`test-without-building` after `build` if stale). Flags `--only`, `--screen`, `--changed`, `--size ax5`, `--appearance dark`, `--reduce-motion`, `--record` and `--fresh` become `TEST_RUNNER_*` variables; `--changed` maps changed `FeatureUI/<Feature>` files to their screen tests; `journeys` runs with `-parallel-testing-enabled NO` (the Worker start comes in TEST-08). `test-api` runs the integration target.
  6. `shot` (`simctl ui` for appearance and size, then `simctl io … screenshot`) and `video start|stop` / `video -- <command>` (`simctl io … recordVideo --codec=h264`, stopped with `SIGINT`).
  7. A planted failing test in each tier, enabled by `TEST_RUNNER_PLANT_FAIL=1`.
- **Verification**: with `TEST_RUNNER_PLANT_FAIL=1`, `test-logic`, `test-hosted` and `test-screens` each print a `FAIL` line with file and line and exit 1; a planted compile error prints an `[x]` line and exits 2; a wrong `IOS_RUNTIME` exits 3; after `sim boot`, a second `test-hosted` run does not boot again.
- **Done when**: every command prints at most 20 lines ending in `RESULT`; `result.json` matches section 6; every script sources `toolchain.sh` (REPO's scan passes).
- **Stop and ask**: none expected.

### TEST-04 Testing architecture rules

- **Status**: done (design 394, which lists where it differs from the steps
  below).
- **Goal**: the rules in Design sections 2 to 5 that need no design-system primitive are enforced, each with a planted violation.
- **Paths** (all new): `test/architecture/ios-package-graph.test.ts`, `ios-feature-ui.test.ts`, `ios-uitests.test.ts`, `ios-baselines.test.ts`, `ios-release.test.ts`, `ios-lexicon.test.ts`; fixtures under `test/architecture/fixtures/ios/`.
- **Depends on**: TEST-02. (The ast-grep rules that need the Swift pack are TEST-06's.)
- **Steps**:
  1. Package graph against section 2's table.
  2. `FeatureUI/` bans: `URLSession`, `Date()`, formatters, `#if DEBUG`, literal strings in `Text("…")`, raw `Button(`, `Menu(`, `.onTapGesture`, `.font(`, `.lineLimit(`, `.minimumScaleFactor(`, `.fixedSize(`. In `DialedDesignSystem`, a `lineLimit` needs a `// a11y: <reason>` comment on its line. Each `ScreenID` case is used exactly once under `FeatureUI/`.
  3. UITests: element queries only in `Support/Screens/`; no `sleep(` or `usleep(`; every test plan sets a time allowance; `staticTexts` and `otherElements` never tapped.
  4. Baseline and quarantine schemas, including the two eligible descriptions, the exact count and the 14-day expiry.
  5. Release Info.plist has no `NSAppTransportSecurity` key; `#if DEBUG` appears only in `DialedDebugHooks`.
  6. A transcript file exists for every state key a test records.
  7. Lexicon: every user-facing string lives in the one string catalogue beside `CopyKey`, and `ios-lexicon.test.ts` applies the word list and rules of `test/lib/copy.test.ts`, importing them rather than copying them.
- **Verification**: each rule fails on its fixture and passes on the skeleton; `npm test` passes.
- **Done when**: every rule has a fixture; rules that wait on later code (`ScreenID` uniqueness with no screens yet) are live and pass vacuously.
- **Stop and ask**: `test/architecture/` is a protected path, so the PR needs the `owner-approved` label.

### TEST-05 UI harness and accessibility tier

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: `checkScreen` with layers A, B, E, F and G, page objects, settle and scroll-through, the counted baseline and the stubbed screen tier, proven against a planted-defect screen.
- **Paths** (all new): `ios/UITests/Support/*`, `ios/UITests/Screens/HarnessScreenTests.swift`, `ios/UITests/a11y-coverage.json`, `ios/UITests/a11y-audit-baseline.json` (empty), `ios/UITests/Transcripts/`, the `--coverage` step of `results`, a Debug-only defect screen in `DialedDebugHooks` (`DIALED_STUB_SCENARIO=a11y-defects`, one defect per launch).
- **Depends on**: TEST-03, TEST-04.
- **Steps**:
  1. Settle (no keyboard, no activity, short idle) and scroll-through on the screen's collection or scroll view.
  2. The audit handler: one line per issue in `<results>/audit/<test>.txt`, `[<type>] <compact> | <detail> | id=… label=… type=… screen=… state=…`; it returns `false` for every issue so an unmatched one fails.
  3. The target walk over buttons, links, switches, toggles, text and secure fields, sliders, steppers, segmented controls, hittable cells and tabs, with system chrome in `app.navigationBars` and `app.tabBars` exempt by type and position.
  4. The transcript writer in hierarchy order, dropping scroll bars and the `app` root line, with `Support/Normalise.swift` replacing dynamic values by `:id`, `:when`, `:n`. `TEST_RUNNER_A11Y_RECORD=1` writes files instead of comparing; a mismatch writes a diff.
  5. The largest-size checks.
  6. The visit record and the coverage teardown.
  7. The baseline matcher with exact counts.
  8. The eight planted defects of the table in Design section 5.
- **Verification**:
  - Low contrast, the unlabelled shape and the fixed font each give an `AUDIT` line; the 14 x 14 button gives `TARGET`; clipping gives `AUDIT` at the default size.
  - Record what the largest-size checks report for the planted `lineLimit(1)`. A truncated label keeps its full text in the snapshot, so they may report nothing; if so, write that into `docs/ios/testing.md`, and the `lineLimit` ban carries the defect.
  - The SF Symbol button, the tappable text and the fake heading are recorded as caught by TEST-04 and TEST-06 rules.
  - A clean harness screen passes twice on a fresh device with byte-identical transcripts, and on two separate fresh devices with the same audit file.
  - Time settle with and without `-disableAnimations`, and confirm the flag hides no planted defect.
  - An unvisited `ScreenID` fails the teardown; a baseline count one too high fails.
- **Done when**: the defect table is reproduced in `docs/ios/testing.md` with this harness's verdict per row, and the checks above pass.
- **Stop and ask**: `a11y-audit-baseline.json` goes on the list in `protected-paths.yml` (granted by the owner, 2026-12-23). Stop if a clean stock screen cannot pass without a baseline entry outside the two eligible descriptions.

### TEST-06 Accessibility rules on design-system primitives

- **Status**: open. **Cut**: friends. **Phase**: P4.
- **Goal**: layers C and D and the design-system companions are live: required icon labels, heading and tap traits, 44 pt primitive frames, scaling text styles and token contrast.
- **Paths** (all new): `ios/guardrails/ast-grep/icon-button-label.yml`, `tap-gesture-trait.yml` and their fixtures; `test/architecture/ios-headings.test.ts`; `ios/AppTests/DesignSystemA11yTests.swift`; the `ScreenID` wiring in the `Screen` scaffold.
- **Depends on**: TEST-05; the Swift pack's ast-grep analyzer adopted (`04-swift-gates.md`, GR-13); DES-07 (token contrast tests) and DES-11 (heading and icon-button primitives).
- **Steps**:
  1. The two ast-grep rules with fixtures, including an SF Symbol `star` button with no label.
  2. Heading scans: ban `.font(`, `.bold(`, `.fontWeight(` and the heading text styles (`.largeTitle`, `.title`, `.title2`, `.title3`, `.headline`) in `FeatureUI/`, and the header trait outside `DialedDesignSystem`; require one screen-level `Heading` or one `.navigationTitle` per screen file.
  3. Hosted tests that each tappable primitive's frame is at least 44 x 44 pt and each text style scales.
  4. Confirm DES-07's contrast test covers every text and background pair in light and dark; add only the pairs it lacks.
  5. Look for a supported runtime read of the header trait from XCUITest, and for any API that gives VoiceOver or keyboard focus order. Record both results in `docs/ios/testing.md`.
- **Verification**: each rule fails on its planted violation; the hosted tests fail when a primitive's minimum frame is removed.
- **Done when**: every "missed" row of the defect table is caught by a named rule here or in TEST-04.
- **Stop and ask**: if the header trait cannot be read at runtime and the owner wants it checked, adding a third-party snapshot library is a new dependency (D-259).

### TEST-07 Seed server (web side)

- **Status**: open. **Cut**: friends. **Phase**: P1.
- **Goal**: `e2e/support/seed-server.ts` serves `/health`, `/accounts` and `/seed/<scenario>` on a lane's port and hands back a real bearer token, as Design section 7 describes.
- **Paths**: `e2e/support/seed-server.ts`, `e2e/support/seed-scenarios.ts`, `e2e/support/seed-server.spec.ts` (all new); a web architecture test that nothing under `src/` imports them; existing helpers it reuses: `e2e/support/invites.ts`, `e2e/support/local-db.ts`, `e2e/support/email-links.ts`, `e2e/conformance/logging-fixtures.ts`, `e2e/conformance/closet-seed.ts`.
- **Depends on**: the sessions branch merged: it brings `POST /v1/auth/sign-in/email`, the bearer in `set-auth-token`, and the placement scope with `AccessGate.signUpPlacement`. The local `/v1` origin is on main.
- **Steps**:
  1. Listen on `127.0.0.1` at the lane port + 100. Refuse to start unless `withLocalDb` resolves to the lane's local D1 state.
  2. `/accounts`: an address `<journey>-<runId>-<seq>@example.com` and a unique handle; sign up through the Worker's real sign-up endpoint with `admissionHeaders()`, so the Worker's gate places the sign-up from the request; confirm through the confirm email's link; claim the handle; sign in over `/v1` and return the token. Follow `acceptance/drivers/api/account.ts` for the order of steps, but do not build an in-process gate: the test placement is for tests and the acceptance driver only.
  3. Two scenarios: an empty closet, and one closet piece.
  4. The spec.
- **Verification**: the spec makes an account, calls an authenticated `/v1` read with the token and gets 200, seeds a piece and reads it back over `/v1`; pointing the server at a non-local database stops it at start; two servers on two lane ports run at once.
- **Done when**: the spec passes in web CI, so a web change that breaks seeding fails on the web PR.
- **Stop and ask**: if sign-up from Node cannot go through the Worker's real endpoint and needs a test-only route, flag or branch in the Worker, stop: test-only code never ships in the Worker. Any change to `test/architecture/` needs the `owner-approved` label.

### TEST-08 Real-backend harness and API integration tier

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: `journeys` starts the lane's Worker and seed server, `SeedClient` works from the UI-test runner, and the `DialedAPI` integration tests run on macOS against the Worker.
- **Paths** (all new): `ios/UITests/Support/SeedClient.swift`, the server start in `ios/scripts/journeys`, `ios/scripts/test-api`, `ios/Packages/DialedAPI/Tests/APIIntegrationTests/`, `DIALED_TEST_SESSION` in `DialedDebugHooks`.
- **Depends on**: TEST-05, TEST-07, PLAT-13 (the `DialedAPI` client).
- **Steps**:
  1. Start both servers in `journeys` through REPO's `lane-env` helper and wait on `/health`.
  2. Pass `TEST_RUNNER_SEED_URL`.
  3. Write `SeedClient`.
  4. Add the token hook: install `DIALED_TEST_SESSION` in memory, skipping the Keychain.
  5. The integration target, skipped when `DIALED_API_URL` is unset.
- **Verification**: a harness journey makes an account from the runner, launches signed in and reads a seeded piece. This is the check that the UI-test runner process, not only the app, can reach the Mac's localhost; if it cannot, the run ends in a clear environment `RESULT` line. `test-api` skips cleanly without the URL.
- **Done when**: the harness journey passes three runs in a row on a fresh device with no retry, and two lanes run it at once without sharing data.
- **Stop and ask**: if the runner cannot reach localhost, bring the fallback to the owner: `journeys` seeds before the test and writes the parameters to a file the runner reads.

### TEST-09 Proof slice: sign in and the closet list

- **Status**: open. **Cut**: friends. **Phase**: P6.
- **Goal**: the first PR of the friends features (FEAT-02a sign-in, FEAT-03a the closet; `08-screens.md`). Email-and-password sign-in plus the closet list in its empty and one-piece states, built to the full pattern and passing every tier once on real code, so the feature lanes inherit working gates. It is kept, not thrown away.
- **Paths** (new): `ios/Packages/Features/Auth/`, `ios/Packages/FeatureUI/Auth/`, the closet list's model and view in the closet feature packages, `ios/UITests/Screens/AuthScreenTests.swift`, `ios/UITests/Journeys/AuthJourneyTests.swift`, the closet's screen tests and journey, their transcripts, `docs/ios/testing.md` (real-app times).
- **Depends on**: TEST-01 to TEST-08; sign-in over `/v1` (API-08a, built, unmerged); the closet read (API-10, `02-api.md`; `GET /v1/pieces` is on main for personal tokens); PLAT-13 (API client and Keychain); the Swift gates' lint, audit and coverage gate (`04-swift-gates.md`); REPO-08 (iOS CI workflow).
- **Steps**:
  1. Sign-in and closet models with logic tests, held to the mutation bar, or to 100% line and region coverage if `swift-mutate` is not adopted yet.
  2. API contract tests and integration tests for sign-in and the closet read.
  3. Views through the design-system primitives.
  4. Hosted smoke tests.
  5. Screen tests in every state against stubs.
  6. The sign-in journey (UI sign-in against the Worker) and a seeded-session journey that lands on the closet with one piece.
  7. Largest-size, dark and Reduce Motion passes.
  8. A demo video with `video` and screenshots with `shot`.
  9. Record which audit issues remain on real design-system screens, and real-app times for every command.
- **Verification**: one PR whose CI shows `packages`, `app` and `journeys` green; `results --coverage` passes with every other `ScreenID` listed as unvisited with a reason; the coverage or mutation gate at 100%.
- **Done when**: every tier in Design section 1 with an iOS counterpart has run at least once on this code (logic, screen model, outbox through its pass-through, API contract, API integration, architecture, hosted, screens, journeys, audit, targets, transcripts, largest size, coverage, demo, shots), and the owner has reviewed the slice on an iPhone with VoiceOver for reading order and headings (E-03).
- **Stop and ask**: the owner's on-device review gates the feature lanes. If real-app times show two simulator slots halving throughput, bring the lane cap back to the owner (S-29).

### TEST-10 Health and system-alert helpers

- **Status**: open. **Cut**: friends. **Phase**: P5.
- **Goal**: journeys can seed Health workouts and answer system alerts deterministically.
- **Paths** (all new): `ios/UITests/Support/HealthSeeder.swift`, `ios/UITests/Support/Springboard.swift`, `-seedHealth` in `DialedDebugHooks`, a Health scenario catalogue.
- **Depends on**: TEST-05; PLAT-04 (HealthKit adapter).
- **Steps**:
  1. `HealthSeeder`: reset Health authorisation, launch with `-seedHealth <scenario>`, tap the Health sheet's buttons by identifier (`UIA.Health.AuthSheet.AllCategoryButton`, then `UIA.Health.Allow.Button`; system identifiers, so confirm them on the pinned runtime); the hook writes workouts with `HKWorkoutBuilder`. Declare HealthKit under `properties:` in `project.yml` so the simulator entitlements are written.
  2. Scenarios: a 5 km run ended an hour ago, and a run ended 13 hours ago (outside D-256's 12-hour window).
  3. `Springboard.swift` answers the notification alert by its button identifier. The alert's answer may survive relaunch and uninstall (confirm on the pinned runtime), and `simctl privacy` cannot grant notifications or Health, so the taps are the only way.
  4. Location setup in `journeys` (`simctl privacy grant location`, `simctl location set`) for a journey that declares it.
- **Verification**: a harness journey seeds a workout and the app reads it back; a fresh device's notification alert is answered with no alert left on the next launch. Needs an on-device check on an iPhone with a paired Apple Watch: a run recorded on the Watch reaches the app the way a seeded one does.
- **Done when**: both harness journeys pass three runs in a row on a fresh device.
- **Stop and ask**: none expected.

### TEST-11 CI tiers, retries, quarantine and nightly

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: Design section 9 runs in `ios.yml`'s jobs, with the retry and quarantine policy (S-30) and a nightly schedule.
- **Paths**: `.github/workflows/ios.yml` (job steps; REPO-08 creates the file), `ios/UITests/quarantine.json`, flaky and quarantine handling in `ios/scripts/results`, `ios/UITests/TestPlans/Nightly.xctestplan` (all new).
- **Depends on**: TEST-08; REPO-08.
- **Steps**:
  1. Wire the commands into `packages`, `app` and `journeys`.
  2. Retries for journeys only.
  3. `FLAKY` detection from repetitions in the `tests` JSON, and filing through `npm run track`.
  4. Quarantine: a quarantined test runs and reports but cannot fail the job, except on the accessibility layers.
  5. The nightly job: largest size, dark, `-reduceMotion`.
- **Verification**: on a throwaway PR, a failing journey shows its `FAIL` line in the job summary and uploads the results directory; a test made to fail once passes on retry and is reported `FLAKY`; a quarantined test with an audit failure still fails the job; an expired quarantine entry fails the scan.
- **Done when**: all four behaviours seen on CI, and the nightly job has run once.
- **Stop and ask**: `.github/workflows/` is a forbidden zone: the job steps need the owner's grant and the `owner-approved` label. If the standard macOS runner makes journeys flaky beyond one retry, the runner choice is the owner's.

### TEST-12 Probe, PR demo and screenshots

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: an agent can look at and record the app with Apple's tools only.
- **Paths** (all new): `ios/UITests/Probe/ProbeTests.swift`, `ios/scripts/probe`, `ios/UITests/Scratch/.gitkeep` and its `.gitignore` entry, the command section the iOS PR-demo skill (REPO) calls.
- **Depends on**: TEST-05.
- **Steps**:
  1. The probe test: `probe <steps.json>` runs `UITests/Probe/ProbeTests/testProbe` with the file's path in `TEST_RUNNER_PROBE_STEPS`; steps are `{"wait":"<ScreenID>"}`, `{"tap":"<id>"}`, `{"type":"<id>","text":"…"}`, `{"scroll":"down"}` and `{"check":"<state>"}`, each `check` printing `SHOT` and `TRANSCRIPT` paths.
  2. `video --` wrapping a scratch test on seeded data.
  3. A `shot` set for light, dark and the largest text size.
- **Verification**: a three-step probe file returns a screenshot, a transcript and an audit result; `video -- journeys --only …` writes an mp4 on seeded data.
- **Done when**: the commands are documented in `docs/ios/testing.md`, with the probe's turnaround recorded.
- **Stop and ask**: if the probe is too slow for exploratory work, any third-party driver is the owner's decision (D-260, D-259).

### TEST-13 Transcript review for iOS

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: iOS transcript diffs get the same advisory review as web ones.
- **Paths**: `.github/workflows/a11y-review.yml` (`paths:`, today `e2e/transcripts/**`), `.claude/skills/a11y-judgment/SKILL.md` (an iOS paragraph).
- **Depends on**: TEST-05.
- **Steps**:
  1. Add `ios/UITests/Transcripts/**` to the workflow's paths.
  2. Point the skill at `ios/UITests/Transcripts/` and at how the accessibility contract maps to iOS (Dynamic Type, VoiceOver, 44 pt targets, Reduce Motion).
- **Verification**: a PR changing one iOS transcript gets the advisory comment.
- **Done when**: the comment is seen, and the workflow still cannot fail a PR.
- **Stop and ask**: the workflow edit is in a forbidden zone and needs the owner's grant and the `owner-approved` label.

### TEST-14 Performance nightly (report-only)

- **Status**: open. **Cut**: ios-v1. **Phase**: P8.
- **Goal**: launch time, scroll hitches on the feed and the closet, and requests per screen, reported nightly against a stored baseline.
- **Paths** (all new): `ios/UITests/Performance/`, `ios/UITests/performance-baseline.json`, the nightly job step.
- **Depends on**: TEST-11; the closet and feed screens (FEAT-03a, FEAT-07a).
- **Steps**:
  1. `XCTApplicationLaunchMetric` and `XCTOSSignpostMetric` tests.
  2. A per-screen request counter: a Debug `URLProtocol` in `DialedDebugHooks` that writes to the results directory.
  3. Record the baseline.
- **Done when**: the report appears in the nightly summary, two runs agree within the noise band, and nothing fails on it.
- **Stop and ask**: turning any metric into a failing gate is the owner's call.

### #1039 P1 The HTTP `/v1` acceptance driver

- **Status**: built, unmerged (first cut), on the OpenAPI branch (#1800, design 371 slices B3 and B4). **Cut**: friends. **Phase**: P1.
- **Goal**: every API feature's shared specs also run over `/v1`, through the same transport shape a deployed API would use, so a spec that passes in process and fails over HTTP is a bug in the API.
- **Paths**: `acceptance/drivers/http/` (`index.ts`, `closet.ts`, `token.ts`, `transport.ts`), `acceptance/hosts/http/closet.host.ts`, `notYetOnHttp` in `acceptance/behaviours.ts`, `test/acceptance/http-driver.test.ts`, `test/architecture/acceptance-catalog.test.ts`.
- **Depends on**: the OpenAPI branch merged; the read API's run reads (design 346, PR 5); the sessions branch merged (for B4).
- **Steps**:
  1. First cut (built): a runner made as the API driver makes one, holding a read token made the way Settings makes one; the closet's specs read pieces over `/v1/pieces`, and what `/v1` cannot answer yet comes from the in-process port, listed in `notYetOnHttp`.
  2. When the run reads land, move those steps off `notYetOnHttp` and add an HTTP host for every API feature; the catalogue test then requires every `api` spec to run on both drivers.
  3. B4: `newRunner` signs in over `/v1` and holds the bearer instead of a read token, and the first behaviours that claim a gate become specs (a signed-out caller and a revoked token are refused).
  4. As each write operation reaches `/v1`, remove its `notYetOnHttp` entry in the same PR.
- **Verification**: `npm test` runs the HTTP hosts in the `acceptance` project; the sabotage drivers still make every spec fail; `notYetOnHttp`'s keys are held to the port methods by the compiler.
- **Done when**: every API feature has an HTTP host, the driver signs in over `/v1`, and `notYetOnHttp` holds only operations `/v1` does not yet serve.
- **Stop and ask**: `test/architecture/` changes need the `owner-approved` label; a new dependency or `package.json` script change needs the owner.

### #1039 P3 The iOS acceptance driver

- **Status**: open. **Cut**: ios-v1. **Phase**: P8.
- **Goal**: the shared specs tagged `ios` run through the iOS app in the simulator, so a behaviour is stated once and a spec that passes on the API and fails on iOS is a bug in the app or its driver.
- **Paths** (new): `acceptance/drivers/mobile/`, with the step schema in `acceptance/drivers/mobile/steps.ts`; an iOS host under `acceptance/hosts/`.
- **Depends on**: TEST-07 and TEST-08 (the seed server, and the runner reaching the local Worker); #1039 P1 complete.
- **Steps**:
  1. A step schema (`tap`, `type`, `scroll`, `expectLabel`, `acceptAlert` and so on) addressed only by accessibility identifier or label, never coordinates. Specs never see the executor.
  2. `newRunner` gets a fresh account from the seed server and launches the app with its token (S-33). Reads and assertions go through the API driver, so the `then` half is the same code on every surface.
  3. Pin the number of `ios`-tagged specs in an architecture test, so widening the iOS slice is a visible change.
  4. Run in the `journeys` job and nightly, within the two simulator slots, the one retry and the quarantine rule (S-30).
- **Done when**: the core loop's `ios`-tagged specs pass on the iOS driver in CI.
- **Stop and ask**: the executor is Appium through WebdriverIO, the one exception D-260 names (#1039; owner, 2026-11-25); the step schema keeps a native XCUITest executor possible if that setup proves flaky. Appium and WebdriverIO are new dev dependencies, so adding them is the owner's. Moving this ahead of TestFlight, so the shared specs gate the friends build, is also the owner's call; the friends journeys are XCUITest journeys.

## Done

- **TEST-01 and TEST-02**: design 375 (wave 32, lane 32b). Differs from the
  sections below:
  - A feature's view package is `FeatureUI/<Feature>FeatureUI`, because
    SwiftPM names a local package after its folder and two may not share a
    name.
  - `import SwiftUI` in a logic package does not fail its `swift test`:
    SwiftUI exists on macOS. GR-13's import rule `domain-has-no-ui` refuses
    it at commit instead.
  - The UI test target's default isolation is `nonisolated`, because
    XCTestCase's initialisers are.
  - The Debug-only Info.plist step runs with script sandboxing off for the
    app target: it edits the built file in place.
  - The scan is `test/architecture/ios-project-yml.node.test.ts` (the
    `node` project reads the disk).
