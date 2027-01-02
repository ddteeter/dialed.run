# Design: 396 the generated API client's conventions (REPO-09, wave 33, lane 32b)

## Problem

The iOS app calls `/v1` through a client generated from `openapi/v1.json`,
and committed (S-26). Nothing writes it yet, and nothing would notice one
that no longer matches the contract. #1940; #1960 builds on it.

## Approach

- `ios/Tools/OpenAPIGenerator/`: a package that depends on
  swift-openapi-generator and has no code. The app never links it.
- `ios/scripts/regenerate-client` builds that tool from its
  `Package.resolved` and replaces `DialedAPI`'s `Generated/`. With `--check`
  it changes nothing and names each stale, missing or extra file.
- `ios/scripts/check` runs `--check` when the contract, the tool or the
  client changed since main. The iOS workflow always runs it.
- `ios/Packages/Dependencies` declares the runtime and the URLSession
  transport, and `DialedAPI` depends on it.
- `test/architecture/ios-package-pins.node.test.ts` holds `ios/Tools/` to the
  Swift stack's allowlist, because the Swift gate reads only `ios/Packages/`.

The packages, each from its own GitHub repository:

| package                  | owner      | version | needed by                             |
| ------------------------ | ---------- | ------- | ------------------------------------- |
| swift-openapi-runtime    | apple      | 1.13.4  | the client (in the app)               |
| swift-openapi-urlsession | apple      | 1.4.0   | the client (in the app)               |
| swift-http-types         | apple      | 1.8.0   | the runtime (in the app)              |
| swift-collections        | apple      | 1.7.7   | the URLSession transport (in the app) |
| swift-openapi-generator  | apple      | 1.14.4  | `regenerate-client`                   |
| swift-algorithms         | apple      | 1.2.1   | the generator                         |
| swift-argument-parser    | apple      | 1.8.2   | the generator                         |
| swift-numerics           | apple      | 1.1.1   | swift-algorithms                      |
| OpenAPIKit               | mattpolzin | 6.4.0   | the generator                         |
| Yams                     | jpsim      | 6.3.0   | the generator                         |

Choices the plan leaves open, or that differ from it:

- **The check compares files; it is not `git diff --exit-code`**, which misses
  a file git does not track yet.
- **`Dependencies` also declares what its packages bring in**
  (swift-http-types, swift-collections). Each package of the app resolves on
  its own, so an undeclared one could resolve to a newer version there.
- **`allowPluginsIn` is not set.** The gate reads a package's own targets, and
  ours has no plugin.
- **The allowlist leaves out `via`.** With it each entry spans several lines,
  and the exceptions for lines like `{` would excuse more than these packages.
- **The client is `internal`**, so features see only `DialedAPI`'s own types.
  With `public` it does not compile under our settings on Swift 6.3.
- **A property the generator leaves out fails the script.** The generator only
  warns, and the first run lost 14 this way, `verdict` among them: it skips
  `null` as a branch of `anyOf`. The contract writes
  `anyOf: [enum, type: [string, null]]` instead, which it keeps. A property
  whose only type is `null` may be left out: it carries nothing.
- **Eleven `sanctionedFiles` entries cover what the generator writes** (owner,
  2026-12-22): its `@_spi(Generated)` imports, its `preconditionFailure` calls
  and one deprecation. Each names a file and a kind, so a new file needs a new
  grant. `regenerate-client --check` in CI is what keeps hand-written code out.
- **The Swift checks leave out `Generated/`** (owner, 2026-12-22): the
  formatter and linter through `exclude` on the Swift stack, the unused-code
  report through `DialedAPI/.periphery.yml`. Formatting the output was tried:
  SwiftLint then refuses its length, nesting and names. So was a `public`
  client in a package of its own: it does not compile unless a script rewrites
  its imports. A commit that touches only `Generated/` builds nothing locally;
  CI builds it. A setting for generated code is asked for upstream
  (agentic-guardrails-scaffolding#434).
- **`ios/Tools/OpenAPIGenerator/` is excluded for now** (owner, 2026-12-22): it
  has no target, and the unused-code check fails on such a package. Remove the
  entry once agentic-guardrails-scaffolding#433 is released.
- **The mutation runner already left out `Generated/`**, and GitHub shows it as
  generated (designs 375 and GR-13).
- **The built generator is kept** (2026-12-30, #2508), in
  `ios/.derived/generator-kept/`, under a hash of what it was made from: the
  tool's two package files and `ios/toolchain.env`. It is one file of 19 MB;
  its packages' downloads are nine times that. CI keeps the folder in its
  cache, about 5 MB, so a pull request downloads nothing for it (owner,
  2026-12-30). Only main saves it, and it is used only for the same three
  files. When it is not there, CI builds the generator again. When the
  generator does not build, the script prints
  the end of the log: Swift first warns about each package's shared copy, and
  those lines hid the reason.
- **XcodeGen copies `Dependencies/Package.resolved` into the project it
  writes** (`postGenCommand` in `ios/project.yml`; owner, 2026-12-23). A build
  may not choose versions itself, and Xcode reads them from that copy, so a
  fresh checkout, CI's included, did not build without it. Since #1959,
  `ios/scripts/project-pins` writes it from every committed `Package.resolved`
  under `ios/Packages/` (design 419).
- **`Dependencies/Licences/` holds each shipped package's licence** and NOTICE,
  byte for byte, for the open-source list (#2141).

## Contract touches

- Schema, routes, bindings: **none**.
- Owner, 2026-12-22: the ten packages at exact versions (D-259); in
  `guardrails.config.json`, the allowlist, the eleven `sanctionedFiles`
  entries and the two exclusions; `DialedAPI/.periphery.yml`; the step in
  `ios.yml`; the tools package in `dependabot.yml`.
- Owner, 2026-12-23: `postGenCommand` in `ios/project.yml`.

## Test plan

- `test/scripts/ios-regenerate-client.node.test.ts` (node): writes, refuses,
  and `--check` naming each kind of difference, with a stub generator.
- `test/scripts/ios-loop.node.test.ts` (node): `check` stops on a stale client.
- `test/architecture/ios-package-pins.node.test.ts` (node).
- By hand, in the Swift session: the real generator on `openapi/v1.json`; one
  contract changed, to see the drift test and `--check` fail and then pass.

## Issues

- Closes: #1940, once the first client is generated and compiles.

## Open questions

- None.
