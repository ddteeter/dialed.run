# Design: 390 the app's session and the API's refusals (wave 33, lane 33-ios)

## Problem

PLAT-13 (#1960). Every screen calls the API with the runner's session, and has
to tell a refusal, a lost signal and an ended session apart. This is written
once, in packages every later one uses.

## Approach: two steps

The generated client does not exist yet: REPO-09 (#1940) brings the generator,
its runtime and `Generated/`. What the client is wrapped with does not need it,
so that is built first.

**Now, with no third-party package:**

| type                                           | package           | does                                                          |
| ---------------------------------------------- | ----------------- | ------------------------------------------------------------- |
| `KeychainStore`, `KeychainItem`                | DialedPlatform    | the protocol; reading nothing and failing to read differ      |
| `SessionStore`, `SessionToken`, `SessionState` | DialedPlatform    | holds the one session; says when it starts, ends or expires   |
| `SystemKeychain`                               | DialedAdapters    | the device's Keychain                                         |
| `MemoryKeychain`                               | DialedTestSupport | the fake, which can be locked                                 |
| `Problem`, `ProblemCode`, `APIFailure`         | DialedAPI         | a refusal, typed; a code from a later server reads as `other` |
| `AppVersion`                                   | DialedAPI         | whether the server asks for an update (D-255)                 |

**With REPO-09:** a `ClientMiddleware` that sends the token, passes a rotated
one to `replace(_:with:)` and a refusal to `refused(_:)`; the calls
(`signIn`, `signOut`, `session`, `meta`); `Retry-After` on a 429; the stubbed
contract tests, with an unknown enum value in an answer; and the scan that no
other package imports the generated client.

- **Each answer is matched to the token its request carried.** A slow refusal
  of an old session must not end a new one, and a slow rotation must not sign
  back in someone who signed out.
- **Only `AUTH_REQUIRED` ends a session.** A wrong password is a 401 as well.
  The server gives one answer for an ended, expired or capped session (design
  370), so all three are `expired`: show sign-in, keep the draft (S-12).
- **A locked phone is not a signed-out one.** Before the first unlock after a
  restart the Keychain cannot be read. `token()` throws then, and the caller
  tries again later.
- **A token cannot be printed.** Its description and its mirror hide it, so a
  log line or a crash report has nothing to leak (law 7).
- **The access group is not named in code.** The app has one, whose prefix is
  the signing team's, so an item lands in it by default.
- **`ProblemCode` is written by hand, and a test holds it to `openapi/v1.json`:**
  each name must be listed there. A new code on the server fails nothing here,
  because it reads as `other`.

## Contract touches

- Schema, routes, bindings, third-party packages: **none**. Screens: none.

- **`guardrails.config.json`** gains one entry, for the word `unsafe` on the one
  line of `SystemKeychain` that reads. The Keychain's only read call writes
  through a pointer. The owner approved it on 2026-12-22.
- 32b's files: `ios/project.yml` (the hosted tests see `DialedAdapters` and
  `DialedPlatform`) and `DialedTestSupport/Package.swift` (its tests see
  `DialedPlatform`).

## Test plan

Swift Testing on macOS, at the coverage floor:

- `SessionStoreTests`: relaunch, rotation, a late rotation and a late refusal,
  sign-out, a locked phone, no token in any print.
- `ProblemTests`: a whole refusal, a later server's code and member, a gateway's
  page, which refusals end a session, the codes against the contract.
- `AppVersionTests`: number by number; a minimum that cannot be read asks for
  nothing.
- `MemoryKeychainTests`. `SystemKeychain` is glue: it is proven in `Hosted`, on
  a simulator.

## Issues

- Part of #1960. It closes with the second step, after #1940.

## Open questions

- **Deleting the app leaves its Keychain item**, as iOS always does, so a
  reinstall finds the runner still signed in. Proceeding with that; the
  sign-in screen (FEAT-02) could clear it on a first launch instead.
