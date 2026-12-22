---
paths:
  - "ios/**/*.swift"
  - "ios/**/Package.swift"
  - "ios/project.yml"
---

# Swift: style, concurrency, errors

Loaded when you touch Swift, a package manifest or the Xcode project's spec.
SwiftFormat and SwiftLint own the style; this file is what they can't say.

## Packages

- Start a package from `ios/Packages/_template-logic` or `_template-ios`:
  copy the folder and rename it. Keep the `strict` settings on every
  target; the gate reads them.
- **A logic package imports no UIKit, SwiftUI or Apple service framework**
  (HealthKit, Vision, UserNotifications). Those go behind a protocol in
  `DialedPlatform`, implemented in `DialedAdapters`.
- **An adapter is glue.** It exports only types that conform to a
  `DialedPlatform` protocol, and computes nothing: rounding, thresholds,
  date maths and mapping decisions go in a logic package, where a test sees
  them.
- One feature's views never import another's.
- Imports are internal by default. Write `public import` only when the type
  is in your public API.

## Concurrency

- UI packages and the app default to the main actor. A logic package does
  not, so mark a screen model `@MainActor` yourself.
- A value that crosses an actor is `Sendable`. Never reach for `@unchecked
Sendable`, `nonisolated(unsafe)` or `@preconcurrency` to quiet the
  compiler: the gate rejects an added escape, and the fix is usually a value
  type or an actor.
- Use `async` functions and structured concurrency. No `DispatchQueue`,
  locks or detached tasks where a structured one works.

## Dependencies are handed in

- A type takes its dependencies through `init`, as protocols. Time comes
  from `Clock`, never `Date()`. `CompositionRoot` in `ios/App/` is the only
  place that builds the real ones.
- A screen model is `@MainActor @Observable final class <Screen>Model`,
  holds no SwiftUI type, and changes state only through its intents.
- `#if DEBUG` appears only in `DialedDebugHooks`.

## Decode at the boundary

- What comes from outside (an API answer, a deep link, a notification, a
  file, Health) becomes a domain type where it enters, or an error. Nothing
  past that point holds raw JSON or a dictionary.
- An enum the server sends may gain a case after this build ships (D-255):
  give it an unknown case and handle it.
- Never add a field to what the app sends from Health. The list is D-256's.

## Errors

- No force unwrap, `try!`, `as!` or implicitly unwrapped optional. Tests
  use `try #require`.
- Throw a typed error the caller can switch on. `try?` drops the reason: use
  it only where a missing value is a correct answer.
- **Degrade, don't fail.** A secondary feature that fails never fails what
  the runner asked for.
- One attempt per tap. A create carries an idempotency key made once for the
  runner's intent and reused on every retry.
- Never log or send to Sentry a token, a request body, a photo or a Health
  value.

## Words

- Every user-facing string is a `CopyKey` case in `DialedDomain`. A view
  holds no literal string. The lexicon is `docs/product.md`'s.
