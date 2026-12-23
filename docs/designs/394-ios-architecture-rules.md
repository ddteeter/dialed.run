# Design: 394 the iOS testing-architecture rules (TEST-04, wave 32, lane 32b)

## Problem

`docs/ios/workplan/05-testing.md`, sections 2 to 5, says how the iOS app is
put together: which package may depend on which, what a view may hold, where
test code lives. Nothing checks it, and the feature lanes start soon. #1926.

## Approach

Six vitest files in `test/architecture/`, which read `ios/` as text and share
`ios-source.ts`. Each starts with planted violations, then reads the real
tree. A rule whose subject does not exist yet is live and passes on nothing.

| file                | holds                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `ios-package-graph` | what each `Package.swift` may depend on; logic packages build for macOS; test support is linked by tests only                         |
| `ios-feature-ui`    | what a view may not call; a line limit in the design system says why; each `ScreenID` is used once                                    |
| `ios-uitests`       | queries only in `UITests/Support/`; no sleeping; no tapping text; a time allowance in each plan; a transcript for each recorded state |
| `ios-baselines`     | the shapes of `a11y-audit-baseline.json`, `a11y-coverage.json` and `quarantine.json`                                                  |
| `ios-release`       | `DEBUG` only in `DialedDebugHooks`; no transport exception in the Release plist                                                       |
| `ios-lexicon`       | no literal string on screen; one place for copy; the web's word rules, now in `test/lib/copy-rules.ts`, applied to it                 |

Choices the workplan leaves open, or that differ from it:

- **The files are `*.node.test.ts`**, because they read the disk, and the
  planted violations are strings in the test, as `ios-layout` does it, not
  files in a fixtures folder.
- **Queries may live anywhere in `Support/`**, not only in `Support/Screens/`:
  the harness itself (scrolling, the target walk, Springboard) needs them.
- **The graph has a row for `Dialed<Name>` stores**, so a feature lane that
  adds one, as section 2 allows, needs no change to a protected file.
- **"Each `ScreenID` is used exactly once"** cannot hold before the `Screen`
  scaffold (TEST-05) gives a view a way to name its screen. Until a `Screen`
  type exists, only a second use fails.
- **The quarantine check reads today's date.** An expired entry turns
  `npm test` red on every branch, which is what the workplan asks for.
- **The web's "one short sentence" copy rule is not applied**, because
  `CopyKey` also holds titles and labels. The word rules are, and to the
  permission prompts in Info.plist as well.
- **`PlaceholderScreenTests` is the one exception**: it queries the app
  directly. TEST-05 replaces it, and a test fails if the exception outlives
  it.

The four test plans gained the time allowance section 9 asks for (120 s, at
most 300 s).

## Limits

These are text scans. A query held in a variable and tapped later, or a
literal passed through a helper, is not seen. The compiler-backed rules are
the Swift gate's and TEST-06's.

## Contract touches

Schema, routes, bindings, screens: **none**. `test/architecture/` is a
protected path, so the PR needs `owner-approved`.

## Test plan

The files are tests, and each rule has its planted violations beside it.

## Issues

- Closes: #1926.

## Open questions

None.
