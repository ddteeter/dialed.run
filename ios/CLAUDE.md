# iOS

The app's layout, and how a screen is put together: `docs/ios/architecture.md`.
The rest of this file comes with REPO-04 (`docs/ios/workplan/06-repo.md`).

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
