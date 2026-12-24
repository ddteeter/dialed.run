# iOS

What an agent needs for any change under `ios/`. It loads when you first
touch a file here. The root `CLAUDE.md` still applies: its product rules,
"Stop means ask", the never-suppress rule and `.claude/rules/publishing.md`
are for Swift too. What it says of D1, TypeScript and `src/` is the web app's.

| for                                           | read                           |
| --------------------------------------------- | ------------------------------ |
| what exists, and how a screen is put together | `docs/ios/architecture.md`     |
| the plan, by package                          | `docs/ios/README.md`           |
| style, concurrency, errors                    | `.claude/rules/ios-swift.md`   |
| views, tokens, accessibility                  | `.claude/rules/ios-ui.md`      |
| which test to write                           | `.claude/rules/ios-testing.md` |
| signing, entitlements, versions               | `.claude/rules/ios-release.md` |
| the API contract and the generated client     | `.claude/rules/ios-api.md`     |

The rule files load when you touch the paths they name.

## The platform

- Swift 6 language mode with strict concurrency, warnings as errors.
  iPhone, iOS 26 and later, portrait, English (D-250). Use the iOS 26 API;
  no availability checks for older systems.
- **Apple frameworks first.** A third-party package is on the owner's
  allowlist at an exact version (D-259), and is declared in
  `Packages/Dependencies` only. Adding or raising one is a stop.
- **Logic lives in packages that build on macOS** (D-257), so `swift test`
  runs it with no simulator. Views and Apple-framework adapters are in
  separate iOS-only packages. `docs/ios/architecture.md` has the list and
  the direction they depend in.
- **The app target holds no logic.** `App/` builds the real dependencies
  and hands them in.
- **Native idiom, our brand** (D-261). The brand governs what we draw inside
  a screen; iOS governs the tab bar, navigation, sheets, alerts, keyboard
  and scrolling. Where a screen has no iOS board, the web board is the truth
  for its content.

## Toolchain

- `ios/toolchain.env` pins Xcode, the simulator runtime and every tool.
  `ios/scripts/preflight` says what does not match, with the fix.
- Every script in `ios/scripts/` sources `lib/toolchain.sh` first.
- `project.yml` is the source of `Dialed.xcodeproj` (gitignored),
  `App/Info.plist` and `App/Entitlements/Base.entitlements`. Change it, then
  run `xcodegen generate`.
- **Never hand-edit generated code**: anything in a `Generated/` folder, or
  a file headed "generated". Change its source and regenerate.

## Keep the stacks apart

- No directory here is named `e2e`, `src`, `test` or `tests`; package test
  targets use Swift's `Tests/`. No `package.json`, JavaScript or TypeScript.
  Scripts are `sh` or Swift. `test/architecture/ios-layout.node.test.ts`
  holds these.
- `package.json` gets no `ios:*` scripts: call `ios/scripts/*`.
- Text-scan tests about `ios/` live in `test/architecture/ios-*`, a
  protected path. Tests the compiler has to back live in
  `Packages/DialedArchitectureTests`.
- **An API change that spans both stacks is one lane's**, or two lanes' in a
  stated order with the web or spec PR first.

## On a shared Mac

- `ios/scripts/lane-up <lane>` gives the worktree a simulator and ports of
  its own; `ios/scripts/lane-down` removes them, before the worktree goes.
  Never use a default simulator or another lane's.
- Build and test with the commands in `docs/ios/testing.md`. They keep build
  state in the worktree, never rewrite `Package.resolved`, and wait for a
  free simulator: `SIM_SLOTS` in `ios/toolchain.env` lanes use one at once.
- `swift test` needs no simulator, so prefer it.
- Run a full build or a simulator run in the background.

## Guardrails

The Swift stack in `guardrails.config.json` gates `ios/` (D-258). The hooks
run it for you.

| when   | what runs |
| ------ | --------- |
| Stop   | SwiftLint, SwiftFormat, ast-grep; a build of each package you changed and each one that depends on it |
| commit | those lints; `swift test` with every line and region covered; the import rules, required compiler settings and dependency pins; Periphery (unused code); added escapes such as `@unchecked Sendable` |
| push   | the above over the branch, and the app's build |
| ci     | all of it over every package; `ios.yml` also builds the test targets and runs the `Hosted` and `Screens` plans |

- **By hand**: `node ./node_modules/guardrails-core/dist/cli.mjs verify --stack=swift`
  from the repo root.
- **Xcode.** Commands you run in a terminal need
  `export DEVELOPER_DIR=/Applications/Xcode.app/Contents/Developer`. Never
  run `xcode-select` to change it.
- **A Stop gate that times out checked nothing** (240 s; a busy Mac can do
  it). Run `verify` yourself.
- **An iOS-only package is built, not tested, by the gate.** `swift test`,
  coverage and Periphery skip it, so put logic in a logic package. In
  `DialedAdapters`, arithmetic and ordering comparisons are refused.
- **The local gate builds the app, not its test targets.** After changing
  `project.yml`, `AppTests/` or `UITests/`, run `xcodebuild
  build-for-testing` with the `Dialed` scheme.
- **View packages are named `<Feature>FeatureUI`**: the import rules find
  them by that name.
- **Owner's call**: `guardrails.config.json`, the SwiftLint, SwiftFormat,
  ast-grep and import-rule files, and any third-party package. Fix the code,
  not the rule, and never add a `swiftlint:disable`.

## Before you ship

Run `ios/scripts/check`, or `ios/scripts/check --ui` when a screen changed.
It and every other command: `docs/ios/testing.md`.
