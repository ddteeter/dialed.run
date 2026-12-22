# Design: 375 the Swift gates, dialed.run side (wave 32, lane 32b)

## Problem

D-258 lets no Swift into `ios/` until the Swift pack's stop and commit gates
run on it. This lane makes the repo ready for Swift and turns the gates on:
web tools ignore `ios/`, a pinned toolchain, a publishing rule for iOS
material, the skeleton the gates are proven on, the iOS CI workflow, and
the `swift` stack (packages REPO-01, -03, -07, PLAT-01, TEST-01, TEST-02,
REPO-08 and GR-13; each issue names its workplan section, which is the spec).

## Approach: two PRs

**PR 1 (no Swift): REPO-01, REPO-03, REPO-07.** The `ios/` entries in each
web tool config (`06-repo.md` table, re-derived on the day), proven with an
uncommitted scratch `ios/`; `ios/toolchain.env`, `ios/scripts/lib/toolchain.sh`
and `ios/scripts/preflight` (sh only, never `xcode-select`);
`test/architecture/ios-layout.test.ts`; the owner's iOS rows in
`publishing.md` with a refusing test per new never-pattern in
`scripts/track/core.ts`. It merges before PR 2 picks a bundle id.

**PR 2: the skeleton, REPO-08 and GR-13 together.** Rule 1 lets the skeleton
merge only under GR-13's gates, and GR-13 needs the skeleton's real package
list (import rules), PLAT-01's scheme (`swift-app-build`) and REPO-08's
workflow (its ci rung). Splitting them would mean a one-package skeleton PR
and a second skeleton PR under the gates: more pushes, no earlier merge.

- PLAT-01: `ios/project.yml`, `Config/Personal.xcconfig`, the two
  entitlement files, the privacy manifest stub, `App/DialedApp.swift`,
  `scripts/check-entitlements` with its negative test. **Personal only**
  (coordinator): `Team.xcconfig` and its build are PLAT-09a.
- TEST-01: preflight's four checks; `test/architecture/ios-project-yml.test.ts`.
- TEST-02: the section 2 tree, a placeholder target per package, both
  templates, `PlaceholderModel` with Swift Testing tests at 100% lines and
  regions, `DialedDebugHooks`, the four test plans, `docs/ios/architecture.md`.
- REPO-08: `.github/workflows/ios.yml` (`changes`, `packages`, `app`, and the
  required `iOS` context; `journeys` waits for REPO-05 and TEST-07); `ci.yml`'s
  classifier counts `ios/**` and `docs/ios/**` as not web; `actions.lock`
  (owner's grant, 2026-12-20, #1939).
  - **An iOS-only merge does not deploy.** On a push to main, `changes` runs
    `scripts/deploy-needed.sh`, and `bundle` (so the deploy) waits on its
    answer. The base is main's newest _successful_ CI run's commit, not
    `HEAD^`: a newer push replaces a pending main run, and the run that
    replaced it carries that merge too. Every doubt deploys: no run found,
    `gh` failing, a base outside the history, a re-run. It needs
    `actions: read` on `changes`. A wrongly skipped deploy is silent, so
    this is PR 2's riskiest line, and `test/scripts/deploy-needed.node.test.ts`
    covers every branch.
  - **`packages` slims down when GR-13's guardrails job lands.** Once
    `guardrails init` writes the Swift CI job, which builds, tests and lints
    every package, `packages` keeps only preflight and the scripts' own
    tests (later also the regenerate-client, token and fixture checks).
  - **Three copies of the tool pins, one test.** guardrails 0.26's seeded
    `.github/guardrails/swift-ci-setup.sh` keeps its own table of versions
    and checksums, and the stack's `tools` names the versions again. CI
    installs from that script, so `ios/scripts/install-tools` is gone, and
    `ios-layout.node.test.ts` fails when `toolchain.env`, the script and
    the config disagree.
- GR-13: the `stacks` block, the Swift lint and format configs, `sgconfig.yml`
  with `adapter-no-logic`, `guardrails-imports.json` and `importCounts`,
  `DialedArchitectureTests`, Dependabot `swift`, `--stack=typescript` on
  `guardrails.yml`'s ci job (32c owns that file: sequenced through the
  coordinator), and the guardrails-core bump to 32-gr's GR-21/GR-22 release.
- Stryker's `ignorePatterns` gain `ios/**/.build`, `ios/**/.swiftpm`,
  `ios/**/DerivedData` and `ios/.derived` (REPO-01's entry, moved here).
  **Cost: one cold mutation cache.** `ignorePatterns` is part of
  guardrails' Stryker verdict fingerprint, so the merge turns every
  lane's local cache and main's CI seed cold once (as #2042 did); the
  coordinator times the merge to pay it once. Two verdict-neutral ways
  out, both upstream guardrails questions: leave `ignorePatterns` out of
  the fingerprint (it decides what is copied, not what is run), or let a
  Swift stack build outside the project root (`swift build
--scratch-path`), so no build output sits where a sandbox copies it.

**Runner and pins.** `macos-26` (arm64, the image of 2026-12-07) carries Xcode
26.6 (17F113) as default and the iOS 26.5 runtime, matching this machine,
where Xcode 26.6's SDK is iOS 26.5. The image's SwiftFormat is 0.64.8 against
the pack's 0.64.7, and SwiftLint, XcodeGen, Periphery and ast-grep are not
listed, so CI installs each pinned release binary checked by SHA-256, as
`ci.yml`'s actionlint job does.

## Contract touches

- Schema changes: **none**. Bindings, queues, crons: **none**. Routes: none.
- Forbidden zones, each an owner grant: `guardrails.config.json`, the
  workflows, the ESLint, dependency-cruiser and Vite configs. No screens.

## Test plan

- `test/architecture/ios-layout.node.test.ts`: scripts source the
  toolchain library, nothing runs `xcode-select`, no `e2e|src|test|tests`
  directory, no JS or TS under `ios/`, and `toolchain.env` agrees with
  `ios.yml`, each tool with a checksum.
- `test/architecture/ios-project-yml.node.test.ts`: every `entitlements:`
  has `properties:`, with failing fixtures. Both are `.node.test.ts`, not
  the workplan's `.test.ts`, because they read the disk.
- `test/scripts/deploy-needed.node.test.ts`: the deploy decision's nine
  cases, against a temp repo and a stub `gh`.
- `scripts/track` tests for each new never-pattern.
- Swift: `PlaceholderModel` tests; `DialedArchitectureTests` (adapter
  surface, `.defaultIsolation(MainActor.self)` on UI packages and the app).
- TEST-02's verification "adding `import SwiftUI` to a logic package makes
  its `swift test` fail" does not hold on macOS, where SwiftUI exists:
  measured, the tests still pass. GR-13's `swift-imports` rule
  (`frameworks-only-in-adapters`) is what fails it, proved among the
  seeded violations.
- Proof runs recorded in the PRs: the scratch `ios/` gates and Stryker dry
  run (PR 1); preflight's failing cases; GR-13's seeded violation per
  analyzer; the TypeScript verdict diff before and after the `stacks` block;
  REPO-08's throwaway PRs (iOS-only, web-only, both).

**Measured, 2026-12-21** (guardrails-core 0.27.1, load about 4). The Swift
ci gate: 112 s in a fresh worktree, 46 s warm. The Stop gate on a
one-package change: 84 s cold, 34 s warm, of its 240 s; at a load of 67 it
timed out, and the turn then ends unchecked. The seeded violations and the
TypeScript verdict diff are in `docs/ios/workplan/04-swift-gates.md`, "Done".

## Issues

- Closes: PR 1 #1932, #1934, #1938. PR 2 #1922, #1923, #1924, #1939, #1918.
- Defers: the `Team` configuration's half of PLAT-01's "done when" to
  PLAT-09a (#1963), which already covers it.
- The `journeys` job (REPO-05, TEST-07) needs no issue of its own: TEST-11
  (#1929) puts it in `ios.yml`.

## Open questions (proceeding on the marked guesses)

- Answered by the owner: REPO-07's rows, the bundle and group ids, the
  Health purpose string, `ITSAppUsesNonExemptEncryption`, the runner and
  how CI installs tools (on their issues); and on 2026-12-21 the `stacks`
  block, the lint, format and import rules with their sanctions (#1918),
  and the workflows (#1939).
- Guess: the allowlist stays empty; the skeleton adds no third-party package.
- Settled: GR-22 came with guardrails-core 0.26, so a package's local
  dependents are built at Stop and tested at commit.
- Settled: the iOS-only packages (`DialedAdapters`, `DialedDesignSystem`,
  `FeatureUI/*`, `DialedDebugHooks`, `_template-ios`) declare iOS alone.
  guardrails-core 0.27 builds such a package through xcodebuild, and leaves
  it out of `swift test`, Periphery and mutation testing; 0.27.1 is the
  first that builds one with a local dependency.
- Settled: `#if DEBUG`, which the diff auditor counts as an added
  suppression and every `DialedDebugHooks` file must open with
  (05-testing.md, section 4), is covered by the stack's `debugTargets`.
