# iOS plan: the Swift gates

This file covers the Swift gates: the Swift pack in guardrails-core, which
holds the iOS code in `ios/` to the same deterministic standard as the web
app, and this repo's adoption of it. Most of the pack shipped in
guardrails-core 0.21.0; what is left is adopting it here, a few gaps in the
pack, and the built-product checks that gate the first TestFlight build.
`docs/ios/README.md` is the index of the iOS plan and `09-order.md` holds
the order.

## Status

| id    | title                                                      | status  | cut     | phase |
| ----- | ---------------------------------------------------------- | ------- | ------- | ----- |
| GR-01 | Verdict-parity goldens                                     | done    | –       | –     |
| GR-02 | Pack seam, TypeScript only                                 | done    | –       | –     |
| GR-03 | Multi-stack scoping, `--stack`, `wholeProjectTrigger`      | done    | –       | –     |
| GR-04 | Swift lexer and auditor rows                               | done    | –       | –     |
| GR-05 | Release of the seam and auditor rows                       | dropped | –       | –     |
| GR-06 | This repo's guardrails-core bump                           | done    | –       | –     |
| GR-07 | Swift build, lint, format and ast-grep; autofix; tool pins | done    | –       | –     |
| GR-08 | Periphery, swift-imports, spm-lock, swift-settings         | done    | –       | –     |
| GR-09 | swift-test with the interim coverage floor                 | done    | –       | –     |
| GR-10 | App-target build at push                                   | done    | –       | –     |
| GR-11 | Swift init detection and seeds                             | partly  | later   | P8    |
| GR-12 | Release of the Swift analyzers                             | done    | –       | –     |
| GR-13 | This repo adopts the Swift stack                           | done    | –       | –     |
| GR-14 | swift-mutate generator and operators                       | done    | –       | –     |
| GR-15 | swift-mutate runner, report, lock, ledger, analyzer        | done    | –       | –     |
| GR-16 | Tripwire command                                           | open    | friends | P2    |
| GR-17 | This repo adopts swift-mutate                              | open    | friends | P2    |
| GR-18 | Swift duplication analyzer                                 | partly  | friends | P2    |
| GR-19 | Mutation incremental verdicts and ci sharding              | open    | later   | P8    |
| GR-20 | Built-product checks                                       | open    | friends | P6    |
| GR-21 | Swift adoption docs and a two-stack CI recipe              | open    | friends | P2    |
| GR-22 | Local path dependents built and tested at Stop and commit  | open    | friends | P2    |
| GR-23 | App resolution drift, app build settings, whole-stack lint | open    | later   | P8    |
| GR-24 | Test and debug targets from the package manifest           | open    | later   | P8    |
| GR-25 | Whole-scope Swift mutation at ci                           | open    | friends | P2    |
| GR-26 | Swift section in the mutant-crushing guidance              | open    | friends | P2    |
| GR-27 | First mutation run on real packages                        | open    | friends | P2    |

Packages marked "guardrails repo" below are built in
`ddteeter/agentic-guardrails-scaffolding` (`guardrails-core/`), tracked as
issues there, and linked from this repo's phase parent issue. None of them
is filed yet. The rest are built here.

## Done

- **GR-01** Guardrails repo: `guardrails-core/test/parity.test.ts`, fixtures
  under `test/fixtures/parity/`, goldens under `test/parity/goldens/`, the
  procedure in `guardrails-core/docs/releasing.md`. The baseline is the
  release the pack's branch started from, not the plan's. The goldens cover `gate --mode=commit`, `push`,
  `ci` and `verify` with the real analyzers. Nothing for an adopter to do.
- **GR-02** Guardrails repo: `src/packs/`. The interface is narrower than the
  plan's (no lexer, signatures, detection or seeds on the pack; the pack id
  is `typescript` or `swift`). A consumer parity run against this repo for
  0.21.0 was empty.
- **GR-03** Guardrails repo: `src/packs/stacks.ts`, `--stack` in
  `src/cli-core.ts`. Differs: the commit and push rungs refuse `--stack`; a
  stack id no stack uses is `guardrails/stack-unmatched`; an unreadable
  entry or key is `guardrails/stack-malformed`. No CI template has the
  `--stack` jobs (GR-21), and dependents through local path edges are not
  built or tested before ci (GR-22).
- **GR-04** Guardrails repo: `src/swift-lexer/`, `src/audit-swift.ts`,
  `src/audit-tool-config.ts`. Differs: `tool-config-escape` is wider than
  planned (see Design, "What an adopter is asked to approve"), and
  `build-setting-escape` also reads `.xcconfig` files.
- **GR-05** Dropped: folded into the single 0.21.0 release.
- **GR-06** Done by ordinary bumps; this repo pins guardrails-core 0.23.0 in
  `package.json`, which carries the pack. GR-13 needs no bump.
- **GR-07** Guardrails repo: `src/packs/swift.ts`, `src/swift-pack/`. The
  macOS `swift-live` job in the guardrails repo's CI is green on hosted
  runners. Differs: ast-grep reads `sgconfig.yml` and runs at Stop; an
  unpinned tool is off, not missing; the file tools stay diff-scoped at ci;
  the loose rules are five SwiftLint rules. Pins in Design.
- **GR-08** Guardrails repo: `src/swift-pack/` (`periphery-adapter`,
  `swift-imports`, `spm-lock`, `swift-settings`, `import-counts`). Differs:
  no `spm-lock/app-drift` (GR-23); Periphery builds rather than reusing an
  index store; rule ids are `swift-settings/{language-mode,missing,downgrade}`;
  new stack keys `requiredSettings` and a required `importCounts`; the
  allowlist ships empty.
- **GR-09** Guardrails repo: `src/swift-pack/coverage-floor.ts` and the
  `swift-test` adapter. Rule ids are `swift-test/failed`,
  `swift-test/uncovered-region`, `swift-test/uncovered-file` and
  `swift-test/untested-target`. The floor is over the whole package, not the
  diff. Test targets are found by path (`…Tests`), not from the manifest
  (GR-24).
- **GR-10** Guardrails repo: `src/swift-pack/app-build-adapter.ts`. Runs at
  push and ci. Rule ids `swift-app-build/<issue type>` and
  `swift-app-build/project-spec`. It reads the result bundle; xcbeautify is
  unused. It has only run on a one-file fixture app, and it does not hold
  the app's build settings to `requiredSettings` (GR-23).
- **GR-12** Shipped as part of 0.21.0 (`guardrails-core/upgrades/0.21.0.md`).
- **GR-13** This repo: design 375 (wave 32, lane 32b), on guardrails-core
  0.27.1. Differs from the section below:
  - The Swift gate runs in `ios.yml`'s `packages` job, not in
    `guardrails.yml`, which runs the TypeScript stack alone.
  - An iOS-only package is built through xcodebuild (0.27) and left out of
    `swift test`, coverage and Periphery.
  - The local app build covers the app, not its test targets. `ios.yml`'s
    `build-for-testing` step covers those.
  - Every seeded violation in step 8 blocked: the compiler warning, force
    unwrap, format error and ast-grep match at Stop, the app error at ci,
    the rest at commit. The UI import and `@unchecked Sendable` pass Stop.
  - The TypeScript verdicts, with and without `stacks`, were the same at
    commit and ci over seeded violations. The push rung (Stryker) was not
    compared.
- **GR-14** Guardrails repo: `src/swift-mutate/` (generator), with the
  operator table in `src/swift-mutate/operators.ts` and the
  `swift-mutate-is-standalone` dependency-cruiser rule.
- **GR-15** Guardrails repo: `src/swift-mutate/` (runner, report, CLI) and
  `src/swift-pack/swift-mutate-analyzer.ts`. Differs: off by default; at ci
  it mutates changed lines only (GR-25); the ledger is per repository
  (`.guardrails/mutation/ledger.jsonl`) and nothing reads it (GR-16);
  settings live in the stack's `mutation` key; rule ids are
  `swift-mutate/{survived,baseline-failed,build-timeout}`. It has never run
  over a real package (GR-27).

## Design

### What the pack is

The Swift pack is opt-in: a repo with no `stacks` key in
`guardrails.config.json` runs one implicit TypeScript stack, which was this
repo until GR-13. Adding a `swift` stack turns on the analyzers below for files
under that stack's root. A changed file belongs to the stack with the
longest `root` containing it whose `exclude` does not match it, so every
file under `ios/` is the Swift stack's: no TypeScript lives in `ios/` (the
Vitest source checks of `ios/` live in `test/architecture/`).

The stack entry this repo needs (keys from `src/packs/pack.ts`; values set
in GR-13):

```jsonc
"stacks": [
  { "pack": "typescript", "root": ".", "wholeProjectTrigger": "always" },
  {
    "pack": "swift",
    "root": "ios",
    "tools": { "swiftlint": "0.65.1", "swiftformat": "0.64.7",
               "ast-grep": "0.51.3", "periphery": "3.8.0", "xcodegen": "2.49.0" },
    "packages": ["ios/Packages/*", "ios/Packages/Features/*", "ios/Packages/FeatureUI/*"],
    "app": { "xcodegen": "ios/project.yml", "scheme": "<the scheme PLAT-01 names>" },
    "mutate": ["ios/Packages/*/Sources/**", "ios/Packages/Features/*/Sources/**"],
    "mutateExclude": ["<the exempt packages, below>"],
    "dupesExclude": ["ios/Packages/**/Generated/**"],
    "importRules": "ios/guardrails-imports.json",
    "importCounts": { "rules": <counted>, "names": <counted> },
    "debugTargets": ["DialedDebugHooks"],
    "allowlist": [],
    "allowPluginsIn": ["ios/Tools/*"]
  }
]
```

Rules a lane must not undo:

- **`wholeProjectTrigger: "always"` on the TypeScript stack** keeps knip and
  dependency-cruiser running on every commit, as today. The Swift stack's
  default is `stack-changes`: its manifest analyzers run when a Swift file
  changed, and always at ci.
- **`tools` accepts only** `ast-grep`, `periphery`, `swiftformat`,
  `swiftlint`, `xcbeautify` and `xcodegen`, each an exact `x.y.z`. A tool
  runs only if pinned, and only at that version: any other installed version
  is `guardrails/analyzer-failed`. Another key is `stack-malformed`. The pins
  above are the versions the pack was recorded with (Xcode 26.6, Swift
  6.3.3); GR-13 pins what CI installs. The pack does not use
  xcbeautify; this repo's own scripts do (TEST-03), so it is pinned in
  `toolchain.env` (REPO-03), not here. Move a pin in a change of its own.
- **`developerDir`** is optional. Absent, the environment's `DEVELOPER_DIR`,
  then `xcode-select -p`. If that directory holds no `usr/bin/xcodebuild`,
  the stack reports one `analyzer-failed` and runs nothing. Prefer setting
  the Xcode in CI and leaving the key out.
- **`importCounts`** is required once `guardrails-imports.json` has content.
  `rules` is the entries of `forbidden`; `names` is every layer member, plus
  one per key (`name`, `rule`, `from`, `to`) and one per `modules` entry of
  every rule. A difference either way is `guardrails/import-count-drift` at
  every rung. This is what catches a deleted rule.
- **`sgconfig.yml`** at the stack root (`ios/sgconfig.yml`) is how ast-grep
  finds rules (`ruleDirs`); ast-grep runs from the stack root.
- **`mutation`** holds the runner's settings: `operators` (`"default"` or a
  list), `workers` (default 2), `timeoutFactor` (1.5), `timeoutMs` (5000),
  `buildTimeoutMs` (120000). GR-17 sets it. Turning the runner on is
  `"analyzers": { "swift-mutate": "required" }`, outside `stacks`.
- **`requiredSettings`** is left out: its default is the strict set (Swift 6
  language mode, warnings as errors, strict memory safety, and the upcoming
  features `ExistentialAny`, `InternalImportsByDefault`,
  `MemberImportVisibility`, `NonisolatedNonsendingByDefault`,
  `InferIsolatedConformances`). It applies to every target. The pack has no
  per-target setting, so `.defaultIsolation(MainActor.self)` on the UI
  packages and the app is checked here, by a `DialedArchitectureTests` test
  (GR-13).
- **Generated `.xcodeproj`, `.swiftpm/` and `.build/`** stay out of git
  (D-257). `swift-app-build` regenerates the project in place on every run
  and keeps derived data under `ios/.build/guardrails-app-build/`.
  `.guardrails/mutation/` ignores itself.

### Analyzers and rungs

| rung        | Swift checks                                                                                                                                                                                   |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| PostToolUse | autofix of an edited `.swift` file: `swiftformat`, then `swiftlint lint --fix`                                                                                                                 |
| Stop        | `swift-build` (`swift build --build-tests` of each touched package; warnings block), `swiftlint`, `swiftformat --lint`, `ast-grep scan` on changed files; the diff auditor                     |
| commit      | `swift-test` with the coverage floor (touched packages); `swift-settings`, `spm-lock`, `swift-imports`, `periphery --retain-public` (covered packages); `swift-dupes` when on; import counts   |
| push        | `swift-app-build` (XcodeGen, then `xcodebuild build` for a generic iOS device, unsigned, no simulator) when a stack file changed; `swift-mutate` on changed lines when on                      |
| ci          | every package built and tested; the manifest analyzers and Periphery over every package; the app build; the file tools still on changed files only; `swift-mutate` still on changed lines only |

Rule ids: `swift-build/<group>`, `swiftlint/<rule>`, `swiftformat/<rule>`,
`ast-grep/<rule>`, `swift-test/…` (GR-09 above), `swift-settings/…`,
`spm-lock/…`, `swift-imports/<rule name>`, `periphery/<hint>`,
`swift-app-build/…`, `swift-mutate/{survived,baseline-failed,build-timeout}`,
`jscpd/code-duplication`. `swift-test/`, `spm-lock/`, `swift-imports/`,
`periphery/`, `swift-mutate/`, `jscpd/` and five SwiftLint rules
(`force_unwrapping`, `force_try`, `force_cast`,
`implicitly_unwrapped_optional`, `discouraged_optional_boolean`) go to the
thorough fixer from the first attempt.

**What runs on macOS only.** Every Swift analyzer but `swift-dupes` needs
Xcode. The diff auditor, `sanctions-check`, the import-count check and
`swift-dupes` (jscpd, an npm package) read files and run anywhere. Two
consequences: once the Swift stack exists, the ubuntu `gate --mode=ci` job
must run `--stack=typescript` and a macOS job `--stack=swift` (a job that
matches no stack fails as `stack-unmatched`); and the commit and push rungs
refuse `--stack`, so any machine that commits a change under `ios/` needs
Xcode and the pinned tools.

### The coverage floor, and when it comes off

D-258 holds non-UI Swift logic to a 100% mutation score, and to 100% line
and region coverage until the mutation runner is adopted. Swift coverage has
no branch data; region coverage is the nearest proxy (every `if`, `guard`,
`&&` and `??` arm is a region).

The floor is `swift-test` at commit (touched packages) and ci (all
packages), over every file in `mutate` minus `mutateExclude`. It is over the
whole package, not the diff, so it assumes a baseline at 100%: the first
Swift that lands must already be fully covered. It runs whenever `mutate` is
set and its tests pass; there is no key that turns it off alone, so taking
it off after GR-17 would need a guardrails change. The plan's intent was to
keep it on as a cheap commit precheck. Whether and when it comes off is the
owner's call, with GR-27's timings in hand.

### What the mutation bar exempts (D-258)

Code outside the bar is named by package path in `mutateExclude`, never by
file, line or directive:

1. **Views**: `ios/Packages/FeatureUI/**`, `ios/Packages/DialedDesignSystem/**`.
   Covered by the hosted, screen, transcript and accessibility tiers
   (`05-testing.md`).
2. **Thin Apple-framework adapters**: `ios/Packages/DialedAdapters/**`, which
   implements `DialedPlatform` protocols over HealthKit, UserNotifications,
   Keychain, AuthenticationServices, CoreLocation, Vision and Core Image
   (face blur), Sentry and MetricKit
   (`03-platform.md`). Covered by hosted tests and the device checklist.
3. **Debug and test support**: `DialedDebugHooks`, `DialedTestSupport`,
   `DialedArchitectureTests` and the `_template-*` packages.
4. **Generated code**: every `Generated/` folder (the API client, design
   tokens).

The adapter exemption could become a loophole: logic moved into an adapter
escapes the bar. Four checks, written in GR-13 and run at commit, keep it to
glue:

- **Public surface.** A test in `DialedArchitectureTests` fails when
  `DialedAdapters` exports a public symbol other than a type conforming to a
  `DialedPlatform` protocol.
- **No computed logic.** An ast-grep rule (`adapter-no-logic`) scoped to
  `ios/Packages/DialedAdapters/**` fails any binary arithmetic (`+ - * / %`)
  or relational (`< > <= >=`) operator. Rounding, thresholds, size policies,
  date maths and mapping decisions live in a logic package (for example the
  start-point rounding in `DialedDomain`). Equality and nil checks, a
  `switch` over an Apple error code and field-by-field copies stay allowed.
- **Complexity caps.** SwiftLint scoped to the adapters package:
  `cyclomatic_complexity` error at 3, `function_body_length` error at 25.
- **No growth by agents.** `mutateExclude`, the scoped SwiftLint config and
  the ast-grep rule are all `tool-config-escape` lines and on the fixer
  denylist, and `sanctions-check` prints any change to `mutate` or
  `mutateExclude`. A new exempt path, or an adapter that cannot meet the
  three checks, is the owner's call.

### The dependency allowlist (D-259)

Third-party Swift packages are an owner-approved allowlist with exact pins;
adding one is a stop. The first list: Apple's OpenAPI generator, its runtime
and its URLSession transport; Sentry; Google Sign-In.

`spm-lock` enforces it: every remote package is required with `exact:` and
is on `allowlist` (`[{ "identity", "version", "via"? }]`, `via` naming the
allowlisted parent of a transitive pin) at that version, in `Package.swift`
and `Package.resolved`; no branch or revision pins, no binary targets, no
`unsafeFlags`, plugins only under `allowPluginsIn`. The pack ships no
default list: with none configured, every remote package is a finding.

All third-party packages are declared in the one local
`ios/Packages/Dependencies` package so there is one committed resolution
(TEST-02). The OpenAPI generator is a build-tool plugin; it runs as a command (C-5)
from the separate tools package `ios/Tools/OpenAPIGenerator/` (REPO-09),
which `allowPluginsIn` scopes, and the generated client is committed (S-26).
The exact version of each package and its transitive pins are recorded by
the lane that first adds it (PLAT-13 the runtime and transport, REPO-09 the
generator, PLAT-07a Sentry, PLAT-09b Google Sign-In) and confirmed by the
owner. The generator's supporting packages are an open owner question.

### What an adopter is asked to approve

The pack treats these as `tool-config-escape` findings in the diff auditor,
each needing an owner sanction, because one line does not say whether it
loosens:

- every added line inside `stacks` in `guardrails.config.json`, except a
  `tools` pin moved to an exact version;
- every added line of `.swiftlint.yml` except rule names under
  `opt_in_rules` or `analyzer_rules` and `strict: true`;
- `--disable`, `--exclude` and `--rules` in `.swiftformat`;
- every added line of `.periphery.yml`, `sgconfig.yml`, an ast-grep rule
  file and the import rules file.

`.swiftlint.yml`, `.swiftformat`, `.periphery.yml`, `sgconfig.yml` and
`guardrails-imports.json` are on the fixer's scope-lock denylist. In this
repo `guardrails.config.json`, `.github/workflows/` and lint configs are also
forbidden zones, so GR-13, GR-17, GR-18 and GR-20 each carry an owner grant.

### What the pack still lacks

Before adoption: docs and a two-stack CI recipe (GR-21), and building and
testing dependents before ci (GR-22). Before mutation gates: a whole-scope
ci run (GR-25), the Swift guidance (GR-26), a reader of the ledger (GR-16)
and timings from real code (GR-27, here). Before TestFlight: built-product
checks (GR-20). Later: app resolution drift, app settings and whole-stack
lint (GR-23), manifest-derived test targets (GR-24), incremental and
sharded mutation (GR-19).

## Packages

### GR-11 Swift init detection and seeds

- **Status**: partly. **Cut**: later. **Phase**: P8. **Repo**: guardrails repo.
- **Goal**: `guardrails init` finds every kind of Swift root and seeds the
  rest of a Swift stack's configs.
- **Today**: `init` detects tracked `Package.swift` files only (root is the
  top-level directory), seeds `.swiftlint.yml`, and writes a `stacks` block
  into a fresh config. No `.swiftformat`, `.periphery.yml` or
  `guardrails-imports.json` seed, by design (the guardrails design's GR-11
  section). The adoption text moves to GR-21.
- **Paths**: `guardrails-core/src/scaffold/{detect,plan,templates}.ts`.
- **Depends on**: GR-21.
- **Steps**: detection of `project.yml` and `*.xcodeproj` roots; any seeds
  the guardrails owner still wants after the design's reasons against them.
- **Done when**: released, or closed as not needed. This repo adopts by hand
  in GR-13 and does not need it.
- **Stop and ask**: none here.

### GR-13 This repo adopts the Swift stack

- **Status**: done. **Repo**: this repo.
- **Goal**: every Swift analyzer in the pack gates `ios/`, coverage floor
  included, in the hooks and in a macOS CI job, with web verdicts unchanged.
- **Paths**: `guardrails.config.json` (`stacks`, analyzer modes, sanctions);
  `ios/.swiftlint.yml`, a scoped SwiftLint config in
  `ios/Packages/DialedAdapters/`, `ios/.swiftformat`, `ios/.periphery.yml`
  (only if needed), `ios/sgconfig.yml` and its rule directory (new, including
  `adapter-no-logic`), `ios/guardrails-imports.json` (new);
  `ios/Packages/DialedArchitectureTests/` (new); `.gitignore`;
  `.github/dependabot.yml` (`swift` ecosystem, 7-day cooldown);
  `.github/workflows/guardrails.yml` (`--stack=typescript`) and the iOS
  workflow from REPO-08 (`gate --mode=ci --stack=swift`); the guardrails
  section of `ios/CLAUDE.md`.
- **Depends on**: TEST-02 (package skeleton, whose manifests carry the strict
  settings, `05-testing.md`); REPO-08 (the iOS workflow, `06-repo.md`);
  PLAT-01 (the app target and scheme, `03-platform.md`); GR-21 (the CI
  recipe). GR-22 should land first; see Stop and ask.
- **Steps**:
  1. Sequence with TEST-02. D-258 allows no Swift in `ios/` until its Stop
     and commit gates run, so the skeleton's first Swift and the `stacks`
     block land in one PR, or this package lands first on a one-package
     skeleton. The first covered files must already be at 100% lines and
     regions.
  2. Add the `stacks` block (Design). Before and after, run `verify` at the
     commit, push and ci rungs on the same commit and diff the TypeScript
     verdicts: the diff must be empty.
  3. Write `ios/.swiftlint.yml` with `strict: true` and the opt-in set
     (at least `force_unwrapping`, `force_try`, `force_cast`,
     `implicitly_unwrapped_optional`, `fatal_error_message`,
     `discouraged_optional_boolean`, `unowned_variable_capture`,
     `blanket_disable_command`, `superfluous_disable_command`,
     `duplicate_conditions`), with each opt-in rule left off named and given
     a one-line reason in the PR. `ios/.swiftformat`, `ios/sgconfig.yml`.
  4. Write `ios/guardrails-imports.json` from TEST-02's real package list:
     `no-undeclared-import` (`undeclared`); `domain-has-no-ui` (domain layer,
     modules `SwiftUI`, `UIKit`); `frameworks-only-in-adapters` (`!adapters`,
     modules `HealthKit`, `UserNotifications`, `AuthenticationServices`,
     `Vision`, `CoreImage`);
     `no-feature-to-feature` between feature UI packages;
     `only-debug-imports-debug`; `testable-own`. Set `importCounts` from it.
  5. The four adapter checks (Design) and a `DialedArchitectureTests` test
     that every UI package target and the app carry
     `.defaultIsolation(MainActor.self)`.
  6. Pin the tools to what CI installs. Leave `allowlist` empty unless a
     package has landed; set `mutate` and `mutateExclude` to the exempt
     kinds in Design.
  7. Change the ubuntu job to `gate --mode=ci --stack=typescript`; add the
     macOS step `gate --mode=ci --stack=swift` and `sanctions-check`; add
     the Dependabot `swift` entry; ignore `.swiftpm/`, the generated
     `.xcodeproj` and `.build/`.
  8. On a throwaway branch, seed one violation per analyzer (a compiler
     warning, a `force_unwrapping`, a format error, an ast-grep match, a
     failing test, an uncovered region, an untested target, a missing
     setting, a non-`exact:` dependency, a UI import in a domain target, an
     unused declaration, an app-target error, an `@unchecked Sendable`, a
     lowered import count) and confirm each blocks at its rung.
- **Verification**: `verify --stack=swift` clean on the skeleton; each
  seeded violation blocks; the TypeScript verdict diff is empty; the macOS
  job is green.
- **Done when**: merged, and the next Swift lane ships under these gates.
- **Stop and ask**:
  - The `guardrails.config.json` edit, and the sanction for every
    `tool-config-escape` line it and the Swift configs add (one list for the
    owner to review).
  - `.github/workflows/` edits (both jobs) and the Swift lint configs: owner
    grants.
  - Every `allowlist` entry and its exact pins (D-259), and the generator's
    supporting packages.
  - If GR-22 has not landed: the owner accepts that a change to a shared
    package does not rebuild or retest its dependents until ci. Likewise the
    GR-23 gaps.
  - How CI installs the pinned tools, if that adds an installer.

### GR-16 Tripwire command

- **Status**: open. **Cut**: friends. **Phase**: P2. **Repo**: guardrails repo.
- **Goal**: `guardrails mutation-tripwires` reads the mutation ledger and the
  defect record, prints each tripwire's value, ceiling and state, and exits 1
  when one trips, so the decision returns to the owner if Swift mutation
  proves costly.
- **Paths**: `guardrails-core/src/mutation-tripwires.ts` (new),
  `guardrails-core/docs/swift-mutate/defects.md` (new), the
  `swift-mutate:lexer-defect` label, `src/swift-mutate/report.ts` (ledger
  row), the session-start hook.
- **Depends on**: GR-25 (for the ci rows); GR-27 (real timings for the
  ceilings).
- **The tripwires** (the ceilings are proposals the owner sets from real
  timings; Q-09 set the push numbers):

  | concern              | measured                                                                                                                                                                                                   | proposed ceiling                                                      |
  | -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
  | push-gate time       | wall time of `swift-mutate` at push, lock wait excluded, over the last 20 push runs with a mutant                                                                                                          | median 8 min, p90 15 min; trips once 10 or more runs are recorded     |
  | harder than it looks | share of mutants that are `CompileError` in a whole-scope ci run on `main` (`buildTimeout` excluded)                                                                                                       | 20%; trips on two consecutive `main` runs over it                     |
  | maintenance cost     | counted lexer defects: a false kill (a mutant not applied, or applied outside code, read as killed) or a false survivor (a mutant that changed only a comment, a string outside interpolation, or nothing) | 2; trips on the third, or on any false kill in a merged `main` report |

- **Steps**:
  1. Extend the ledger row: it holds the package, counts by status, workers,
     baseline times and total time, but no rung and no id tying a gate
     run's packages together. Add both, so push runs and whole-scope ci
     runs can be told apart and summed per gate run.
  2. Decide where rows accumulate. The ledger is per repository, and a lane
     worktree is removed after merge with its ledger. Either the analyzer
     also appends to a machine-wide ledger beside the mutation lock (the
     plan's design) or the command reads only CI artifacts and a kept
     copy. Record the choice in the guardrails design.
  3. The command, reading the ledger, the latest two `main` ci rows
     (`gh run download` of GR-25's artifacts) and `defects.md`.
  4. `defects.md` (issue, kind, how found, regression fixture) and the
     label; every counted defect adds a lexer regression case.
  5. One session-start line when a tripwire is tripped.
- **Verification**: on seeded ledgers and defect files the command reports
  each state and exits 1 when one trips.
- **Done when**: released, with the owner's ceilings as its defaults.
- **When one trips**: whoever coordinates the iOS work stops starting work
  that depends on `swift-mutate`, opens an issue named for the tripwire with
  its numbers, and returns the decision to the owner. The gate stays as
  configured until the owner rules.
- **Stop and ask**: the three ceilings, shown with GR-27's timings, before
  release.

### GR-17 This repo adopts swift-mutate

- **Status**: open. **Cut**: friends. **Phase**: P2. **Repo**: this repo.
- **Goal**: D-258's 100% mutation score enforced by `swift-mutate` at push
  and ci, before the friends feature lanes start, so no backlog of survivors
  builds up under the coverage floor.
- **Paths**: `guardrails.config.json` (`"swift-mutate": "required"`, the
  stack's `mutation` settings), the iOS workflow (whole-scope job, artifact,
  job summary), the guardrails section of `ios/CLAUDE.md`.
- **Depends on**: GR-13, GR-25, GR-27. GR-26 (the guidance the lane crushes
  survivors with) and GR-16 (so the first gated pushes are measured) should
  land first.
- **Steps**:
  1. Set the `mutation` settings from GR-27's timings; turn the analyzer on.
  2. Run the whole scope on the branch (GR-25's path); crush every survivor
     with a test that observes the behaviour (GR-26).
  3. Add the whole-scope job to the iOS workflow, uploading the report and
     ledger row.
  4. Record the owner's ruling on the coverage floor (Design).
- **Verification**: the whole-scope report on the branch is at 100%; a
  seeded boundary bug with no boundary test blocks a push.
- **Done when**: merged. From this merge `swift-mutate` is the D-258 bar.
- **Stop and ask**:
  - `guardrails.config.json` and `.github/workflows/` edits: owner grants.
  - If 100% needs more than a handful of
    `// guardrails-mutate:disable-next-line` sanctions, show the owner the
    list.
  - Whether the coverage floor stays as a commit precheck (taking it off
    needs a guardrails change).

### GR-18 Swift duplication analyzer

- **Status**: partly. **Cut**: friends. **Phase**: P2. **Repo**: this repo
  (the enable step; the guardrails side is done).
- **Goal**: `swift-dupes` gates `ios/` as `dupes` gates the web.
- **Today**: built in 0.21.0 (`src/swift-pack/{jscpd-adapter,swift-dupes-analyzer}.ts`).
  It runs jscpd 5.4.3 and only that version, at commit, reporting each clone
  group a change touches as `jscpd/code-duplication`; thresholds are fixed.
  The owner approved jscpd for the pack.
- **Paths**: `package.json` (devDependency), `guardrails.config.json`
  (`"swift-dupes": "required"`, the stack's `dupesExclude`).
- **Depends on**: GR-13.
- **Steps**: `npm install --save-dev --save-exact jscpd@5.4.3`; turn the
  analyzer on; set `dupesExclude` to the checked-in generated folders.
- **Verification**: a seeded duplicate block in a touched file is reported;
  an untouched duplicate is not.
- **Done when**: merged and on.
- **Stop and ask**: the `guardrails.config.json` edit (grant and sanction);
  confirm the pack's jscpd approval covers this repo's devDependency. The
  guardrails repo's open issue #384 (`sanction` deriving the grant for a
  jscpd finding) helps but does not block.

### GR-19 Mutation incremental verdicts and ci sharding

- **Status**: open. **Cut**: later. **Phase**: P8. **Repo**: guardrails repo,
  then this repo's iOS workflow.
- **Goal**: unchanged files reuse earlier verdicts, and the whole-scope ci
  run is sharded by package across macOS runners.
- **Paths**: `guardrails-core/src/swift-mutate/` (a verdict cache, new), the
  Stryker equivalents `src/verify/incremental-cache.ts` and
  `src/verify/merge-reports.ts` to follow or reuse; the iOS workflow matrix.
- **Depends on**: GR-25, GR-17.
- **Steps that carry decisions**: key the cache on file content and the
  content of its test targets; plan shards per package; merge shard reports
  through `merge-reports.ts`.
- **Done when**: a second run with no change runs no mutant, and sharded and
  unsharded reports are identical.
- **Build only if** the push-time tripwire trips or the whole-scope ci run
  is too slow.
- **Stop and ask**: the workflow matrix edit here (owner grant).

### GR-20 Built-product checks

- **Status**: open. **Cut**: friends. **Phase**: P6. **Repo**: guardrails
  repo (the analyzer), then this repo (expected lists, enable).
- **Goal**: a `swift-bundle` analyzer at ci checks the archived `.app`:
  linked frameworks and dylibs against an expected list, no test or debug
  modules in Release (`debugTargets`), a privacy manifest present
  ([privacy manifest files](https://developer.apple.com/documentation/bundleresources/privacy-manifest-files)),
  entitlements equal to an expected list, and binary size under a budget. It
  gates the first TestFlight build.
- **Paths**: guardrails `src/swift-pack/` (new adapter, recordings, a
  `swift-live` case); here the expected lists (new; where they live is the
  guardrails lane's design), the size budget, the iOS workflow step.
- **Depends on**: GR-13; PLAT-01 (an archivable app target, `03-platform.md`).
  The entitlements check may need the paid Apple Developer account
  (organisation enrolment) for a signed archive.
- **Steps**:
  1. `xcodebuild archive` without signing; then `otool -L`, `plutil` and
     `codesign -d --entitlements` on the `.app`.
  2. One check at a time, each with a seeded failure.
  3. Protect the expected lists the way the pack protects other configs:
     on the fixer denylist and under `tool-config-escape`, or held in the
     stack entry (where every added line is already one).
  4. Enable here: write the expected lists from the first archive, set the
     budget, add the step.
- **Verification**: an extra framework, a debug module in Release and a
  missing privacy manifest each fail the job.
- **Done when**: on in this repo's ci, before the first TestFlight upload.
- **Stop and ask**: if an unsigned archive cannot be produced, stop. The
  size budget and each expected-list entry are the owner's. The workflow and
  `guardrails.config.json` edits are owner grants.

### GR-21 Swift adoption docs and a two-stack CI recipe

- **Status**: open. **Cut**: friends. **Phase**: P2. **Repo**: guardrails repo.
- **Goal**: an adopter can set up a Swift stack from the guardrails docs
  alone.
- **Paths**: `guardrails-core/docs/releasing.md`, the Swift pack design under
  `docs/superpowers/specs/`, `guardrails-core/guidance/` (new Swift adoption
  text), `guardrails-core/templates/workflows/guardrails.yml` and
  `guardrails-plugin/templates/workflows/guardrails.yml`.
- **Depends on**: none.
- **Steps**:
  1. Correct the docs that say the macOS job never ran; it is green.
  2. Adoption text: the stack block, pins, `importCounts`, `sgconfig.yml`,
     the `.gitignore` of `.swiftpm/` and the generated project, what needs
     an owner sanction, and that the floor assumes a 100% baseline.
  3. A template, or at least a documented recipe, for an ubuntu job with
     `--stack=typescript` and a macOS job with `--stack=swift`.
- **Verification**: the recipe, applied to the guardrails repo's Swift
  fixture, runs green on a hosted macOS runner.
- **Done when**: released.
- **Stop and ask**: none in this repo.

### GR-22 Local path dependents built and tested at Stop and commit

- **Status**: open. **Cut**: friends. **Phase**: P2. **Repo**: guardrails repo.
  Needs Xcode.
- **Goal**: a change to a package also builds (Stop) and tests (commit) the
  packages that depend on it through local `.package(path:)` edges. Today
  only ci does, so a change to `DialedDomain` does not rebuild or retest the
  feature packages until ci, which matters for this repo's many-package
  layout.
- **Paths**: `guardrails-core/src/swift-pack/` (`packages`, `manifest`, the
  `swift-build` and `swift-test` analyzers), recordings, a `swift-live` case.
- **Depends on**: none. The manifest reader already has the edges.
- **Steps**: add dependents to the touched-package set for `swift-build` and
  `swift-test` (and the floor); keep one SwiftPM build at a time; measure the
  added Stop time on a fixture with two layers.
- **Verification**: in a fixture where B depends on A, a change to A that
  breaks B's build blocks at Stop, and one that breaks B's test blocks at
  commit.
- **Done when**: released; ideally before GR-13 merges.
- **Stop and ask**: none in this repo.

### GR-23 App resolution drift, app build settings, whole-stack lint

- **Status**: open. **Cut**: later. **Phase**: P8. **Repo**: guardrails repo.
  Optional.
- **Goal**: close three gaps the pack left: `spm-lock/app-drift` (the app's
  resolution, from `xcodebuild -resolvePackageDependencies` on the generated
  project, compared with the committed `ios/Packages/Dependencies/Package.resolved`);
  the app target's build settings held to `requiredSettings` (through
  `-showBuildSettings`); and a whole-stack lint, format and ast-grep run at
  ci.
- **Depends on**: GR-13.
- **Done when**: released and on here, or the owner keeps the gaps.
- **Stop and ask**: turning each on here edits `guardrails.config.json`
  (owner grant).

### GR-24 Test and debug targets from the package manifest

- **Status**: open. **Cut**: later. **Phase**: P8. **Repo**: guardrails repo.
- **Goal**: test and debug targets, and the tests that cover a file, come
  from `swift package dump-package` rather than the `…Tests` path rule, with
  covering tests narrowed to suites that `@testable import` the target.
- **Depends on**: GR-13, so the real layout informs it (the guardrails
  design defers it until a consumer's layout exists).
- **Done when**: released, and the floor and mutation test filters agree with
  the manifest on this repo's layout.
- **Stop and ask**: none in this repo.

### GR-25 Whole-scope Swift mutation at ci

- **Status**: open. **Cut**: friends. **Phase**: P2. **Repo**: guardrails repo.
  Needs Xcode.
- **Goal**: a ci run that mutates every file in `mutate` minus
  `mutateExclude` across `packages`, with no line ranges, and publishes its
  report and ledger rows. GR-17's 100% proof and GR-16's compile-error
  tripwire both need it.
- **Paths**: `guardrails-core/src/swift-pack/swift-mutate-analyzer.ts`,
  `src/swift-mutate/request.ts`, the CLI, the workflow recipe (GR-21).
- **Depends on**: none on the guardrails side.
- **Steps**:
  1. Choose how a job asks for the whole scope (a flag on
     `gate --mode=ci --stack=swift`, or a subcommand). A PR's ci must not
     turn into an hours-long run; the recipe runs it on `main` and on demand
     (the GR-17 branch).
  2. Run each package with no ranges, one after another, under the lock.
  3. Write the report and ledger rows (with GR-16's rung and run id) where
     a workflow can upload them, and print the rows as a job summary.
- **Verification**: on the fixture package, a whole-scope run reports every
  mutant of every in-scope file, including files the diff did not touch; the
  parity goldens are unchanged.
- **Done when**: released, with the recipe in GR-21's docs.
- **Stop and ask**: none in this repo.

### GR-26 Swift section in the mutant-crushing guidance

- **Status**: open. **Cut**: friends. **Phase**: P2. **Repo**: guardrails repo.
- **Goal**: an agent crushing Swift survivors has the same guidance as for
  Stryker.
- **Paths**: `guardrails-core/guidance/crushing-mutants.md`,
  `guardrails-plugin/skills/crushing-mutants/SKILL.md` (this repo's
  `docs/guardrails/crushing-mutants.md` is generated from it and arrives
  with a bump).
- **Depends on**: none.
- **Steps**: the three `swift-mutate/` rule ids and what each asks for; the
  operator names; that there is no `NoCoverage` (an unrun line is a
  survivor); the disable directive is a sanction, not a fix; Swift Testing
  idioms for boundary and constant mutants. Optionally, a holder file and
  run-log row while `swift-mutate` holds the lock.
- **Done when**: released.
- **Stop and ask**: none in this repo.

### GR-27 First mutation run on real packages

- **Status**: open. **Cut**: friends. **Phase**: P2. **Repo**: this repo, with
  findings filed in the guardrails repo. Needs Xcode.
- **Goal**: per-mutant timings and a compile-error share from real code, so
  the owner can set GR-16's ceilings and decide when mutation gates and
  whether the floor comes off.
- **Paths**: none committed; results go in the P2 phase parent issue.
- **Depends on**: GR-13, and PLAT-14's or PLAT-02's package
  (`03-platform.md`) at 100% coverage.
- **Steps**:
  1. Write a request for the whole package (no ranges, its local
     dependencies, its test filter, a ledger path) and run it under the
     machine's gate lock:
     `npx guardrails-core lock -- npx guardrails-core swift-mutate --request <file>`.
     The standalone runner does not take the lock itself.
  2. Run at the default workers and at one more setting.
  3. Record per-mutant time (the report's `duration`), the total, the
     baseline times, counts by status and the compile-error share by
     operator.
  4. Read every `Killed` and `Survived` mutant for a lexer defect; file any
     in the guardrails repo.
- **Verification**: the run's report and ledger row are attached to the
  issue.
- **Done when**: the owner has the numbers and has ruled on the ceilings,
  the turn-on, and the floor.
- **Stop and ask**: the owner's rulings are the output; nothing is turned on
  in this package.
