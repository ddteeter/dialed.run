# iOS plan: repo, toolchain and process

This file covers how the iOS app lives beside the web app in this repo: the
`ios/` layout, the pinned toolchain, what context an agent loads, how lanes
share one machine, iOS CI, the tracker, and the release path to TestFlight
(packages REPO-01 to REPO-13). `docs/ios/README.md` is the index, and
`09-order.md` holds the order.

## Status

| id      | title                                    | status | cut     | phase |
| ------- | ---------------------------------------- | ------ | ------- | ----- |
| REPO-01 | Web tools ignore `ios/`                  | done   | –       | –     |
| REPO-02 | Tracker setup                            | partly | friends | P3    |
| REPO-03 | Toolchain pin and preflight              | done   | –       | –     |
| REPO-04 | Agent context for iOS                    | done   | –       | –     |
| REPO-05 | Lane harness and measurements            | partly | friends | P3    |
| REPO-06 | Process skills and lane brief template   | done   | –       | –     |
| REPO-07 | Publishing rule for iOS                  | done   | –       | –     |
| REPO-08 | iOS CI workflow and web job conditionals | open   | friends | P3    |
| REPO-09 | Generated-code conventions               | open   | friends | P3    |
| REPO-10 | Land the plan in public docs             | done   | –       | –     |
| REPO-11 | Release script and runbook               | open   | friends | P6    |
| REPO-12 | CI release workflow                      | open   | later   | P8    |
| REPO-13 | The `check` command                      | partly | friends | P3    |

## Design

### One repo, two stacks

iOS lives in `ios/` in this repo (D-257, E-01): the Swift client is
generated from the web side's API contract, one change often spans both, and
hooks, rules, skills, the tracker and the gate lock are all per repo. The
price is paid once, by REPO-01, REPO-04, REPO-08 and REPO-05.

### Layout

```
openapi/
  v1.json            the API contract, generated from the zod contracts (web side)
ios/
  CLAUDE.md  AGENTS.md
  toolchain.env      pinned Xcode version and build, simulator runtime, tool versions, SIM_SLOTS
  project.yml        XcodeGen spec (committed); the .xcodeproj is generated and gitignored
  Config/            *.xcconfig files, Secrets.xcconfig.example
  App/               thin app target: entry point, composition root, Info.plist, entitlements, assets
  Packages/          local Swift packages (layout: 05-testing.md, TEST-02)
  Tools/OpenAPIGenerator/   SwiftPM tools package that runs the client generator; never an app dependency
  UITests/           XCUITest journeys
  guardrails/        Swift gate inputs (04-swift-gates.md)
  scripts/           preflight, check, lane-up, lane-down, lane-env, regenerate-client, release.sh
    lib/toolchain.sh sourced first by every script
  .derived/          gitignored: DerivedData, the lane's simulator id, lane.env
docs/ios/            README.md (index), plan/, and later testing.md, architecture.md, release.md
```

Other folders under `ios/` (design contract data, the parity ledger) belong
to `07-design.md` and `08-screens.md`. iOS design docs share the
`docs/designs/NNN` sequence with an `-ios-` slug.

Rules that keep the stacks apart:

- No directory under `ios/` is named `e2e`, `src`, `test` or `tests`, so a
  web rule's `paths:` glob never matches Swift work, now or after a glob is
  widened. Package test targets use Swift's `Tests/`.
- No `package.json`, `.ts`, `.js` or `.mjs` under `ios/`. Scripts are `sh`
  or Swift. Web-side TypeScript the iOS work needs (the seed server, the
  design generator) lives in the web tree, and `ios/scripts/` wraps it.
- `package.json` gets no `ios:*` scripts. iOS lanes call `ios/scripts/*`.

### Generated code

The contract `openapi/v1.json` is built, unmerged, on the OpenAPI branch
(`feat/ios-acceptance-http`, #1800): the assembler is
`src/modules/api/openapi.ts`, `npm run openapi` rewrites the file, and
`test/api/openapi-drift.test.ts` holds it byte for byte, which is why that
branch puts `openapi/` in `.prettierignore`. The web side owns it.

The generated Swift client is committed (S-26) in a `Generated/` folder of
the API client package (package name from TEST-02).
`ios/scripts/regenerate-client` runs swift-openapi-generator as a command
(`swift run --package-path ios/Tools/OpenAPIGenerator …`), never as a
build-tool plugin, because the Swift pack's package lock blocks plugins.
CI runs `regenerate-client --check`, which compares every file both ways. A PR that changes
`openapi/**` regenerates the client in the same PR. The generated folder is
excluded from the Swift linters, dead-code check and mutation runner.

### Toolchain

Every script selects Xcode itself and depends on no machine state:

- `ios/toolchain.env` holds the pins: Xcode version and build id, the iOS
  simulator runtime, the Xcode app path, and the approved tool versions
  (SwiftLint, SwiftFormat, Periphery, xcbeautify, XcodeGen). Pins are
  recorded on the day REPO-03 runs, from `xcodebuild -version` and
  `xcrun simctl list runtimes`.
- `ios/scripts/lib/toolchain.sh` reads `toolchain.env` and exports
  `DEVELOPER_DIR="${DEVELOPER_DIR:-$XCODE_APP/Contents/Developer}"`. CI sets
  `DEVELOPER_DIR` to the runner's Xcode before calling. **No script calls
  `xcode-select`, and no step changes it.**
- `ios/scripts/preflight` fails with a one-line fix hint unless Xcode, the
  runtime and every pinned tool report their pinned versions. A runtime that
  does not match the Xcode pin is a failure, not a warning. `lane-up`,
  `check`, `release.sh` and every CI iOS job run it first.
- CI picks its simulator by the pinned runtime, never by device name alone.
  Raising a pin is one PR that edits `toolchain.env` and `ios.yml` together;
  a layout test asserts they agree.

### Agent context

Today the root `CLAUDE.md` holds what every agent needs on every turn, and
its table names the rule files that load when a lane touches matching paths
(`.claude/rules/*.md` with `paths:` frontmatter; `publishing.md` has none and
loads always). The existing globs name `src/`, `test/`, `e2e/` and root
configs, so none load for `ios/**`. iOS adds to that structure:

- `ios/CLAUDE.md`, at most 1,200 words, loaded the first time an agent
  touches a file under `ios/` (https://code.claude.com/docs/en/memory). It
  holds: the layout; the toolchain rule; Swift 6 strict concurrency, the
  iOS 26 floor and the package allowlist (D-259); logic in packages that
  build on macOS (D-257, `05-testing.md`); the Swift pack's gate commands;
  never hand-edit generated code; the lane scripts; the test tiers; a
  pointer to `publishing.md`; brand inside a screen, iOS for system chrome
  (D-261); the cross-stack rule.
- `ios/AGENTS.md`: one line, "Read `ios/CLAUDE.md`." for other agents.
- No `ios/.claude/settings.json`: project settings are not inherited, so it
  would shadow the root hooks rather than extend them.
- Path-scoped rules, globs from the repo root, each a row in `CLAUDE.md`'s
  table:

| file             | `paths:`                                                                                                                                | holds                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `ios-swift.md`   | `ios/**/*.swift`, `ios/**/Package.swift`, `ios/project.yml`                                                                             | style and concurrency, error handling, no force unwrap, `try!` or `as!`, decode at the boundary, strings in one place  |
| `ios-ui.md`      | the views and design-system packages, `ios/**/*.xcassets/**`                                                                            | tokens only, bracket notation, Dynamic Type, VoiceOver, 44 pt targets, Reduce Motion, icons, never measure an artboard |
| `ios-testing.md` | `ios/**/Tests/**`, `ios/UITests/**`                                                                                                     | which tier a test belongs to, mutation expectations, the accessibility audit on every screen, quarantine               |
| `ios-release.md` | `ios/scripts/release*`, `ios/**/ExportOptions*.plist`, `ios/**/*.entitlements`, `ios/**/Info.plist`, `ios/project.yml`, `ios/Config/**` | signing and entitlements are stop-and-ask, versioning, what is never committed                                         |
| `ios-api.md`     | `ios/**/Generated/**`, `ios/scripts/regenerate-client`, `openapi/**`                                                                    | spec and client are generated, the parity and drift gates, the compatibility rules (D-255)                             |

Forbidden zones gain an iOS list: `ios/project.yml`, `ios/Config/`,
entitlements, `Info.plist`, `ExportOptions.plist`, `Package.resolved`,
`toolchain.env`, and `openapi/**` unless it is the lane's job.

### Web tools that need an `ios/` entry

| file                      | entry                                                                                                                                                                                                                                    | protected path |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- |
| `stryker.conf.json`       | `"ios"` in `ignorePatterns` (first: Stryker crawls the directory and copies it into every sandbox)                                                                                                                                       | yes            |
| `.prettierignore`         | `ios/`                                                                                                                                                                                                                                   | no             |
| `eslint.config.js`        | `"ios/"` in its ignores                                                                                                                                                                                                                  | yes            |
| `tsconfig.json`           | `"ios/"` in `exclude`                                                                                                                                                                                                                    | yes            |
| `.dependency-cruiser.cjs` | `\|^ios/` in `options.exclude.path`                                                                                                                                                                                                      | yes            |
| `.fallowrc.jsonc`         | `"ios/**"` in `duplicates.ignore`                                                                                                                                                                                                        | yes            |
| `vite.config.ts`          | `"**/ios/**"` in `server.watch.ignored`                                                                                                                                                                                                  | yes            |
| `.gitignore`              | `ios/**/.build/`, `ios/**/DerivedData/`, `ios/.derived/`, `xcuserdata/`, `*.xcuserstate`, `ios/*.xcodeproj`, `ios/**/Secrets.xcconfig`, `*.xcresult`, `*.ipa`, `*.xcarchive`, `*.p8`, `*.p12`, `*.mobileprovision`, `*.cer`, `.swiftpm/` | no             |
| `.gitattributes` (new)    | `ios/**/Generated/** linguist-generated=true`, `openapi/*.json linguist-generated=true`                                                                                                                                                  | no             |

"Protected path" means `.github/workflows/protected-paths.yml` requires the
`owner-approved` label; `test/architecture/` and `scripts/` are protected
too. Re-derive the list on the day: the repo gains tools (the `acceptance`
Vitest project, the mutation shard scripts in `scripts/mutation-shards/`,
CodeQL) and each one needs a look. Dependabot's `swift` ecosystem with the
cooldown arrives with the Swift gates (GR-13, `04-swift-gates.md`).

### Tracker

iOS work uses the same issues and Project as the web (S-28): label
`platform:ios` beside one `area:*`, `kind:*` and `sev:*` (no platform label
means web); milestones `ios-foundations`, `friends` (the TestFlight pipeline
and the friends screens) and `ios-v1`; epic #765, one parent issue per
phase, one issue per package. The issue is the package's brief; there are no
per-package task packets. An iOS Design item is a `Needs Design` issue
labelled `platform:ios`, and the round runs on the Design artifact as
`coordinating-a-wave` describes.

### Lanes on one machine

The wave process is unchanged (skill `coordinating-a-wave`): coordinator,
worktrees under `.claude/worktrees/`, design doc first, `npm run ship` in the
background, issues as the record. A wave is three build lanes plus a docs
lane. **At most two lanes run simulator tests at once** until REPO-05
measures; the cap moves only on a measured run. What iOS adds:

- **Simulator slots.** `ios/scripts/lib/slots.sh` is a counting lock built on
  `lockf` (design 388), machine-wide, outside every worktree
  (`~/.dialed-ios/slots`). The kernel frees a slot when its script and
  everything it started have exited, so none goes stale. The count is
  `SIM_SLOTS` in `toolchain.env`. `swift test` on the host takes no slot.
- **Gate lock.** The Swift mutation runner takes Stryker's machine-wide gate
  lock (S-25); plain builds and `swift test` do not.
- **One simulator per lane.** `lane-up <lane>` runs preflight, creates
  `dialed-<lane>-<device type>` from the pinned runtime, and writes
  `ios/.derived/lane.env` (`SIM_UDID`, `SIM_NAME`, `DIALED_E2E_PORT`,
  `BETTER_AUTH_URL`, `API_BASE_URL`). Tests address the device by UDID,
  never by name, and never use the default simulators. `lane-down` deletes
  the device, stops the local Worker and removes `ios/.derived`.
- **DerivedData** always under `-derivedDataPath ios/.derived/dd`, with
  `-disableAutomaticPackageResolution`, so state leaves with the worktree
  and a build never rewrites `Package.resolved`.
- **Ports.** `lane-up` sets `DIALED_E2E_PORT` to `3200 + <lane number>`
  (web lanes use 3000 to 3199), the number being the lowest no other
  worktree holds. `lane-env start` starts the local Worker with
  `--strictPort`, in the background, and TEST-08 adds the seed server to
  it. A forgotten Worker leaks memory; `lane-down` stops it.
- **Cross-stack rule.** One lane owns both halves of an API slice, or two
  lanes have a stated order with the web or spec PR first.

### CI

A new `.github/workflows/ios.yml` (S-30). `guardrails.yml` is not edited for
the iOS jobs.

- Triggers: `pull_request` with no `paths:` filter, and `push` to `main`.
  Every job starts with `step-security/harden-runner` and every `uses:` is a
  full tag in `actions.lock` (`test/architecture/workflow-floor.test.ts`).
  Linux jobs run on `ubuntu-24.04` (D-239).
- `changes` (Linux): relevant when the diff touches
  `^(ios/|openapi/|\.github/workflows/ios\.yml)`, always on `main`.
- `packages` (macOS): preflight, `swift test` on logic packages, the Swift
  linters, the regenerate-client diff, the token and fixture checks.
- `app` (macOS): XcodeGen, `build-for-testing` with
  `CODE_SIGNING_ALLOWED=NO`, the screen tiers against the stubbed client.
- `journeys` (macOS): the seeded local Worker and the UI journeys with the
  accessibility audit, one retry for journeys only.
- `mutation-ios` (macOS, sharded) when the mutation runner is adopted
  (GR-17); until then the coverage gate runs in `packages`.
- `iOS` (Linux, `if: always()`): the one required context, passing when
  `changes` says not relevant or every job succeeded (like `Mutation`).
- Tools a runner lacks are pinned binaries checked by SHA-256, as
  `ci.yml`'s actionlint job does, never an unpinned `brew install`.
- **Web jobs on iOS-only PRs.** A path filter on a required workflow leaves
  its checks pending and blocks the merge, so skipping is done inside jobs.
  `ci.yml`'s `changes` job ("Classify the change") already makes `e2e`'s
  steps skip on prose-only PRs while the job reports success under its own
  name; extend that classification so `ios/**` and `docs/ios/**` count as
  not web. `openapi/**` counts as web. `deploy` must stay skipped on an
  iOS-only merge.
- **Limits.** The concurrent macOS job limit is per account, so
  `mutation-ios` has at most three shards; standard runners only. Cache
  only the SwiftPM checkout, keyed on `Package.resolved`, written from
  `main` (the repository cache is shared with Stryker and npm).
- The `iOS` context joins the "main protection" ruleset (required list in
  `docs/deployment.md`) only after it has reported on a real run.

### Release

Phase 1 (S-31, REPO-11): `ios/scripts/release.sh <version>`, run by the
owner. It sources the toolchain library, runs preflight, needs a clean tree
on an up-to-date `main`, runs XcodeGen, archives Release with automatic
signing and `-allowProvisioningUpdates`, then `xcodebuild -exportArchive`
with the committed `ios/ExportOptions.plist` (`method: app-store-connect`,
`destination: upload`, `signingStyle: automatic`). `MARKETING_VERSION` is
edited in `ios/project.yml` in a release PR; the build number is
`git rev-list --count HEAD` (needs a full clone), injected at archive time;
tag `ios-v<version>-<build>` after upload. CI proves the unsigned build on
every PR, so the script fails only on signing or upload.

Phase 2 is REPO-12. No fastlane match (a second secret store and a Ruby
dependency).
Merging deploys the Worker and does nothing to TestFlight. The two are
coupled only by the API wire format (D-255).

### Publishing

`.claude/rules/publishing.md` governs everything iOS adds, unchanged. A new
approved category or a new never-pattern is proposed to the owner by
REPO-07 and lands only with the owner's approval. The tracker's mechanical
check is `NEVER_PATTERNS` (read by `neverListHits`) in
`scripts/track/core.ts`, run by `npm run track -- check`.

## Packages

### REPO-01 Web tools ignore `ios/`

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: no web tool walks, copies, formats or lints `ios/`, proven with
  a populated scratch directory. Lands before anything creates
  `ios/.build/`, so no later package can slow or break the push gate.
- **Paths**: `stryker.conf.json`, `.prettierignore`, `eslint.config.js`,
  `tsconfig.json`, `.dependency-cruiser.cjs`, `.fallowrc.jsonc`,
  `vite.config.ts`, `.gitignore`, `.gitattributes` (new);
  `test/architecture/mutation-config.test.ts` if its expectations change.
- **Depends on**: none.
- **Steps**:
  1. Re-derive the list in Design, "Web tools that need an `ios/` entry":
     check every tool config added since (Vitest projects including
     `acceptance`, `scripts/mutation-shards/`, CodeQL, knip, lockfile-lint).
     Knip, Vitest and lockfile-lint need no entry if they do not walk `ios/`;
     confirm it.
  2. Add the entries, `stryker.conf.json` first. Keep its `//ignorePatterns`
     comment current (it explains why each pattern exists).
  3. Create an uncommitted scratch `ios/.build/x.ts`, `ios/a.json` and
     `ios/b.swift`; run the gates; run a Stryker dry run and confirm no
     `ios` path is in the sandbox; delete the scratch files.
- **Verification**: with the scratch files present, `npm run lint`,
  `npm run typecheck`, `npm run format:check`, depcruise, `npm run verify`
  and `npm test` pass and none mention `ios/`.
- **Done when**: the gates are green with the scratch files present; the
  diff touches only the listed files; the PR carries `owner-approved`.
- **Stop and ask**: every protected path in the table needs the owner's
  `owner-approved` label (ask at dispatch); `vite.config.ts`, the ESLint
  and dependency-cruiser configs are also forbidden zones. Stop if the
  Stryker shape test would have to be loosened rather than updated.

### REPO-02 Tracker setup

- **Status**: partly. **Cut**: friends. **Phase**: P3.
- **Goal**: iOS work is visible and filterable in the Project.
- **Done already**: label `platform:ios`; milestones `ios-foundations` and
  `ios-v1`; epic #765 adopted, with the first iOS issues (#1796 to #1800)
  under it. The PR that adds these files also adds the platform and
  milestone lines to `docs/agents/issue-tracker.md`, an iOS paragraph to
  `docs/post-mvp.md` and a row to `docs/roadmap.md`.
- **Paths**: the Project's views; #765's body.
- **Depends on**: none.
- **Steps**:
  1. The owner creates the saved view "iOS", filtered on
     `label:platform:ios`, beside Board, Waiting on me, Design batch, Friends
     gate and Roadmap. A view cannot be made through the API.
  2. Keep #765's body current with the plan (no pre-deploy wording, the
     friends cut, the `docs/ios/` index).
- **Verification**: an issue filed with `npm run track -- create …
--label platform:ios --milestone ios-foundations` appears in the "iOS"
  view; `npm run plan-survey` runs clean with the new milestones.
- **Done when**: the view exists and shows the iOS issues; #765's body
  matches the plan.
- **Stop and ask**: the view is the owner's step; ask in the turn.

### REPO-03 Toolchain pin and preflight

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: every iOS script gets Xcode, the runtime and its tools from one
  pinned file and fails fast on a mismatch.
- **Paths**: `ios/toolchain.env`, `ios/scripts/lib/toolchain.sh`,
  `ios/scripts/preflight` (all new); `test/architecture/ios-layout.test.ts`
  (new, its first assertions).
- **Depends on**: none; may run beside REPO-01.
- **Steps**:
  1. Record the pins on the day from `xcodebuild -version` and
     `xcrun simctl list runtimes -j`, run with `DEVELOPER_DIR` set. Do not
     copy versions from older notes.
  2. Write `toolchain.sh` per Design, "Toolchain". It never calls
     `xcode-select`.
  3. Write `preflight`: one line per failure with its fix hint.
  4. Start `ios-layout.test.ts`: every file in `ios/scripts/` sources
     `lib/toolchain.sh`; none contains `xcode-select`; no directory under
     `ios/` is named `e2e`, `src`, `test` or `tests`; no `package.json`,
     `.ts`, `.js` or `.mjs` under `ios/`. REPO-04 and REPO-08 add theirs.
- **Verification**: from a shell where `xcode-select -p` points at the
  Command Line Tools, `preflight` passes; with the runtime pin set to an
  absent version it fails with the hint; shellcheck is clean; `npm test`
  passes.
- **Done when**: preflight passes with `xcode-select` untouched, and each
  failure case prints its hint.
- **Stop and ask**: installing Xcode, a simulator runtime or a tool is the
  owner's step; the tool list is the approved one (D-259 covers packages;
  ask for any binary tool not already named). `test/architecture/` needs
  the `owner-approved` label.

### REPO-04 Agent context for iOS

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: a Swift lane loads iOS context and no TypeScript law; a web lane
  loads nothing from `ios/`.
- **Paths**: `CLAUDE.md` (its rules table and forbidden zones), `ios/CLAUDE.md`,
  `ios/AGENTS.md`, `.claude/rules/ios-swift.md`, `ios-ui.md`,
  `ios-testing.md`, `ios-release.md`, `ios-api.md` (all new).
- **Depends on**: REPO-03. The Swift pack's gate command names come from
  guardrails-core (the pack shipped in 0.21.0; this repo pins 0.23.0) and
  GR's adoption (`04-swift-gates.md`).
- **Steps**:
  1. Write `ios/CLAUDE.md` to the outline in Design, at most 1,200 words.
  2. Write the five rules with the `paths:` shown; every glob starts with
     `ios/` or `openapi/`.
  3. Add their rows and `ios/CLAUDE.md`'s row to the table in `CLAUDE.md`,
     and the iOS forbidden-zone entries.
  4. Add the one-line `ios/AGENTS.md`. Do not hand-edit the root
     `AGENTS.md` (guardrails generates it).
  5. Extend `ios-layout.test.ts`: the word cap, and the rule globs.
  6. The root file still carries Stack and Architecture text that only web
     lanes need. Moving it to a path-scoped web rule is the owner's call:
     propose it with this package and do it only if approved.
- **Verification**: in a scratch session, read an `ios/` Swift file and
  run `/context`: `ios/CLAUDE.md` and `ios-swift.md` are loaded, and
  `server.md`, `ui.md` and `testing.md` are not. Read a `src/` file: no
  `ios-*` rule loads. Paste both in the PR. Also check whether a lane
  worktree under `.claude/worktrees/` loads the main checkout's
  `CLAUDE.md` as an ancestor, and record what it does.
- **Done when**: both context checks are in the PR; `npm test` passes.
- **Stop and ask**: `CLAUDE.md` is the owner's file: the owner approves the
  change before merge. Any move of root text into a web rule. Any change of
  a rule's meaning.

### REPO-05 Lane harness and measurements

- **Status**: partly. **Cut**: friends. **Phase**: P3. The scripts are built
  (design 388); step 4's measurements are not run, so `SIM_SLOTS` is still a
  guess of two.
- **Goal**: iOS and web lanes share the machine without sharing a
  simulator, DerivedData, port or Worker, and the simulator cap rests on a
  measurement.
- **Paths**: `ios/scripts/lane-up`, `lane-down`, `lane-env`,
  `ios/scripts/lib/slots.sh` (all new); `scripts/worktrees-prune.sh`;
  `docs/workflow.md` (an iOS paragraph under Worktrees); the measured
  limits go in `docs/ios/testing.md` once TEST-03 creates it.
- **Depends on**: REPO-01, REPO-03, PLAT-01 (`project.yml` and the app
  target), TEST-02 (a UI test target; one trivial UI test is enough).
- **Steps**:
  1. Write `lane-up`, `lane-down` and `lane-env` per Design, "Lanes on one
     machine".
  2. Write the slot lock, freed however its holder dies; the count from `SIM_SLOTS`
     (start at 2).
  3. Extend `worktrees-prune.sh` (`npm run worktrees:prune`): remove
     `ios/.derived` and delete `dialed-<lane>-*` simulators whose worktree
     is gone.
  4. Measure and record: cold build time in a fresh worktree; one and two
     lane simulators running a UI test at once, each with and without a
     Stryker push gate running; for each run, wall time and memory
     pressure (the free figure `memory_pressure` reports, sampled during the
     run, not swap); whether two lanes resolving packages at once race on
     the shared SwiftPM cache.
- **Verification**: after `lane-down` and `git worktree remove`,
  `xcrun simctl list devices` shows no lane device and the default
  DerivedData folder has no new entry; a third process waiting for a slot
  blocks until one frees; two lanes run at once on different ports.
- **Done when**: a measured limits table is recorded; `SIM_SLOTS` and the
  skill's cap match the measurement (two, or three only if measured); no
  device leaks after the run.
- **Stop and ask**: if two simulator lanes plus a Stryker gate saturate the
  machine, report to the owner before setting a lower cap. Raising the cap
  above two is the owner's call. `scripts/` needs `owner-approved`.

### REPO-06 Process skills and lane brief template

- **Status**: done (the skills name `SIM_SLOTS`, not a number). **Cut**: friends. **Phase**: P3.
- **Goal**: the coordinator can dispatch an iOS lane from an issue, and a
  lane's brief names everything it needs.
- **Paths**: `.claude/skills/coordinating-a-wave/SKILL.md`,
  `.claude/skills/pr-ready/SKILL.md`, the descriptions of `pr-demo-video`,
  `a11y-judgment` and `styling-audit`; `.claude/skills/pr-demo-video-ios/`
  (new).
- **Depends on**: REPO-04, REPO-05, REPO-13.
- **Steps**:
  1. `coordinating-a-wave`, on today's text: the lane count (three build
     lanes plus a docs lane) and the measured simulator cap from REPO-05;
     an iOS lane runs `ios/scripts/lane-up` after its worktree is made, and
     `npm ci` only if it also touches web or runs journeys; design numbers
     stay shared; the cross-stack rule; closing runs `lane-down` before
     `git worktree remove` and checks no lane simulator is booted; new
     traps (a shared default simulator, DerivedData outside the worktree,
     a missing `DEVELOPER_DIR`, UI tests during a Stryker run, a rewritten
     `Package.resolved`, a runtime that does not match the Xcode pin, a
     video with real data).
  2. The lane brief template gains: the platform; the `ios/` packages and
     targets the lane owns (never `project.yml`, `Config/`, entitlements,
     `Package.resolved`, `toolchain.env` or `openapi/` unless that is its
     job); the lane's `lane.env` values; `ios/scripts/check` before
     shipping; the API change line "additive | breaking (min version → N)"
     (D-255); no feature lane before the Swift stop and commit gates run
     (D-258).
  3. `pr-ready` gains an iOS paragraph; the web demo, accessibility and
     styling skills say "web" in their descriptions.
  4. New `pr-demo-video-ios`: a simulator recording of a UI-test run
     against the seeded local Worker, seeded data only.
- **Verification**: a dry run: given one iOS issue, the coordinator writes
  a brief with no unfilled placeholders; `npm run track -- check` over the
  changed skills.
- **Done when**: the dry-run brief is in the PR; `pr-demo-video` no longer
  triggers for iOS work.
- **Stop and ask**: skills are shared process; the owner approves the cap
  wording.

### REPO-07 Publishing rule for iOS

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: iOS material has a clear place under the publishing rule
  before any app identifier is committed.
- **Paths**: `.claude/rules/publishing.md`; `scripts/track/core.ts` and its
  test; the secrets table in `docs/deployment.md` for any new Worker secret.
- **Depends on**: REPO-01. Needed before PLAT-01 picks a bundle identifier.
- **Steps**:
  1. Draft the iOS rows for the owner: which new kinds of material are
     approved categories (the app's public identifiers among them), and
     which never are. Write the proposed wording and stop.
  2. For each new shape the owner puts on the never-list, add a pattern to
     `NEVER_PATTERNS` with a test that `npm run track -- check` refuses it.
  3. Record the owner's answer in the rule's table with its date, in the
     same PR.
- **Verification**: the new pattern tests pass; existing `track` tests pass.
- **Done when**: the rule's table carries the owner's dated rows; each new
  pattern has a refusing test.
- **Stop and ask**: every new category or never-pattern is the owner's
  approval. `scripts/` needs `owner-approved`.

### REPO-08 iOS CI workflow and web job conditionals

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: an iOS-only PR runs the iOS workflow, skips web work and is
  mergeable; a web-only PR skips iOS work.
- **Paths**: `.github/workflows/ios.yml` (new), `.github/workflows/ci.yml`,
  `.github/workflows/actions.lock`, `test/architecture/workflow-floor.test.ts`
  if the floor scan needs it, `ios-layout.test.ts` (the pin agreement).
- **Depends on**: REPO-01, REPO-03, PLAT-01; REPO-05 and TEST-07 (the seed
  server) for the `journeys` job only, so `packages`, `app` and the `iOS`
  gate can land first and `journeys` joins later. GR-13 then adds the
  guardrails Swift job; until it does, `packages` runs the tools directly.
- **Steps**:
  1. Write `ios.yml` per Design, "CI". Check the macOS runner label and the
     Xcode versions on its image on the day, and pin to them.
  2. Regenerate `actions.lock`.
  3. Extend `ci.yml`'s change classification so iOS-only PRs skip web
     steps; `guardrails.yml` only if a measured iOS-only run shows it needs
     the same.
  4. Prove it on throwaway PRs: iOS-only, web-only and both. Each reports
     every required context and is mergeable; an iOS-only merge leaves
     `deploy` skipped.
  5. Record whether harden-runner runs on macOS and the floor test accepts
     it, and the cold and warm times of each macOS job.
- **Verification**: the throwaway PRs; `workflow-floor.test.ts` and
  actionlint pass; the pin-agreement test fails when `toolchain.env` and
  `ios.yml` differ.
- **Done when**: a required-context table proven on those PRs is in the PR;
  `iOS` has reported on a real run, so the owner can add it to the ruleset.
- **Stop and ask**: workflow files are a forbidden zone and need the
  owner's grant and `owner-approved`. Stop if harden-runner fails on macOS
  and the floor test would have to be loosened. Making `iOS` required is the
  owner's step in the ruleset.

### REPO-09 Generated-code conventions

- **Status**: open. **Cut**: friends. **Phase**: P3.
- **Goal**: the spec and the Swift client are marked as generated,
  excluded from linters and the mutation runner, and guarded by a
  regenerate-and-diff check; the generator is proven against the real spec.
- **Paths**: `.gitattributes`; `ios/Tools/OpenAPIGenerator/Package.swift`
  and its `Package.resolved`, `ios/scripts/regenerate-client`, the
  generator config, the client package's `Generated/` folder (all new);
  `guardrails.config.json` (`sanctionedFiles`).
- **Depends on**: REPO-01, REPO-13, API-07a–c (built, unmerged on
  `feat/ios-acceptance-http`), TEST-02 (the client package). If REPO-08 has
  merged, this package wires the diff check into `packages`; otherwise
  REPO-08 includes it.
- **Steps**:
  1. Create the tools package, depending on swift-openapi-generator at an
     exact version (D-259) and using its executable only.
  2. Run it against `openapi/v1.json`. This is the first proof that the
     generator accepts the spec; record any construct it rejects and fix
     the spec on the web side (API-07a–c's tests), not the generated code.
  3. Write `regenerate-client`; add the exclusions to the Swift tools'
     configs; wire the diff check into `ios/scripts/check` and CI.
- **Verification**: change one zod contract: the web drift test fails;
  `npm run openapi` and `regenerate-client` make both green; a stale client
  fails `check` and CI.
- **Done when**: both checks shown failing and then passing; the PR shows
  the generated diffs collapsed.
- **Stop and ask**: before committing the tools package's
  `Package.resolved`, ask the owner to approve the generator's supporting
  packages at exact versions (GR-08). Only the owner adds the
  `sanctionedFiles` entry.

### REPO-11 Release script and runbook

- **Status**: open. **Cut**: friends. **Phase**: P6.
- **Goal**: one command archives, signs and uploads a build to TestFlight,
  the path by which friends get the app (D-251).
- **Paths**: `ios/scripts/release.sh`, `ios/ExportOptions.plist`,
  `ios/Config/*.xcconfig` (release settings), `docs/ios/release.md` (new; no
  credentials).
- **Depends on**: REPO-03, REPO-07, PLAT-09a (the paid-account
  configuration); needs the paid Apple Developer account (organisation
  enrolment) and an App Store Connect app record.
- **Steps**:
  1. Write the script per Design, "Release".
  2. Write the runbook: prerequisites, the command, the version and build
     number rules, the tag, and what to do on a signing or upload failure.
  3. The owner runs it end to end; the lane fixes what fails and updates
     the runbook to match.
- **Verification**: the build reaches TestFlight processing; a second run
  gets a higher build number.
- **Done when**: a TestFlight build installs on an iPhone; the runbook
  matches what was run.
- **Stop and ask**: any signing or entitlement change; any request to put a
  credential in a file; account and App Store Connect steps are the owner's.

### REPO-12 CI release workflow

- **Status**: open. **Cut**: later. **Phase**: P8.
- **Goal**: a manually triggered workflow produces a TestFlight build in CI.
- **Paths**: `.github/workflows/release-ios.yml` (new), `docs/ios/release.md`.
- **Depends on**: REPO-11, REPO-08.
- **Steps**: write the workflow (`workflow_dispatch` only, environment
  `ios-release` limited to `main`, never on `pull_request`); the owner
  creates the environment and its secrets; dispatch from another branch
  (it must fail at the environment gate) and from `main`.
- **Done when**: CI produces a TestFlight build and no secret appears in
  the logs.
- **Stop and ask**: forbidden zone (workflow and secrets). If signing with
  the API key alone fails in CI, stop and return to the owner with the
  options rather than adding a signing tool.

### REPO-13 The `check` command

- **Status**: partly. **Cut**: friends. **Phase**: P3. Built, and tested
  against stub tools; not yet run against the real app. The brief template
  names it when REPO-06 writes that template.
- **Goal**: one pre-ship command for iOS lanes.
- **Paths**: `ios/scripts/check` (new); one paragraph in
  `docs/ios/testing.md`; its line in `ios-layout.test.ts`.
- **Depends on**: REPO-03, TEST-03 (the commands it calls).
- **Steps**: run `preflight`; the logic tests for changed packages; the
  build; with `--ui`, the screen tests for changed packages; print each
  command's result line and exit non-zero on the first failure, using the
  exit codes TEST-03 defines (`05-testing.md`).
- **Verification**: a planted failing logic test makes `check` exit 1 with
  its failure line; a clean tree exits 0; shellcheck is clean.
- **Done when**: `ios/CLAUDE.md` and the lane brief template (REPO-06) name
  `ios/scripts/check` as the pre-ship command.
- **Stop and ask**: none expected.

## Done

- **REPO-01, REPO-03 and REPO-07**: design 375 (wave 32, lane 32b). Differs
  from the sections below:
  - Stryker's entry is not in this change. Its `ignorePatterns` are part of
    guardrails' Stryker verdict fingerprint, so any change to them turns
    every lane's mutation cache and main's seed cold, and with no Swift
    built there is no output to skip. It lands with the first package
    build (GR-13), and names the build output (`ios/**/.build`,
    `ios/**/.swiftpm`, `ios/**/DerivedData`, `ios/.derived`) rather than
    `ios` itself, because the `test/architecture/ios-*` scans read `ios/`
    inside Stryker's sandbox.
  - Knip, Vitest, lockfile-lint and CodeQL need no entry: knip's and
    Vitest's globs name `src/`, `test/` and `acceptance/`, lockfile-lint
    reads only `package-lock.json`, and CodeQL's default setup has a fixed
    language list (`actions`, `javascript-typescript`) that does not
    include Swift.
  - The scan is `test/architecture/ios-layout.node.test.ts` (the `node`
    project reads the disk). It allows reading the selected Xcode
    (`xcode-select -p`), which TEST-01's preflight warning needs, and
    refuses any other use of `xcode-select`.
  - `toolchain.env` also pins ast-grep, the pack's sixth tool, and preflight
    checks the simulator SDK of the pinned Xcode against the runtime pin.
  - `.gitignore` also holds the never-list's file shapes (`*.p8`, `*.p12`,
    `*.cer`, `*.mobileprovision`, `*.provisionprofile`,
    `*.certSigningRequest`, and the crash reports `*.ips` and `*.crash`),
    by the owner's REPO-07 answer.
  - REPO-07's rows are the owner's of 2026-12-20 (#1938).
- **REPO-04** (#1935, wave 33). `ios/CLAUDE.md`, `ios/AGENTS.md` and the
  five `ios-*` rules hold what an iOS lane needs; the root `CLAUDE.md` has
  their rows and the iOS forbidden zones. Differs from the sections below:
  - The root file's Stack and Architecture sections moved, word for word, to
    `.claude/rules/web.md` (owner, 2026-12-22), which loads for `src/**`,
    `test/**` and `e2e/**`.
  - `ios-ui.md` also loads for `_template-ios`, `ios-testing.md` for
    `ios/AppTests/**`, and `ios-release.md` for `PrivacyInfo.xcprivacy`.
  - `test/architecture/ios-layout.node.test.ts` also fails a web rule whose
    glob matches a file under `ios/`.
  - A lane that edits a `test/architecture/ios-*` scan loads `web.md` and
    `testing.md`, because those scans are Vitest files.
  - `/context` lists only what loads at startup, so the load check reads the
    session's transcript, which records each file loaded on a read. A
    session in a worktree under `.claude/worktrees/` loads the worktree's
    `CLAUDE.md` and not the main checkout's.
- REPO-10 Land the plan in public docs: the PR that adds this file. It
  lands as `docs/ios/` (an index and `plan/`) instead of dated proposals,
  the decisions are D-250 to D-261, and there is no task packet per
  package: the issue is the packet, and coordinators write lane briefs.
  The same PR adds the platform and milestone lines to
  `docs/agents/issue-tracker.md`, an iOS paragraph to `docs/post-mvp.md`
  and a row to `docs/roadmap.md`.
