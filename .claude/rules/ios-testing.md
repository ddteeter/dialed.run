---
paths:
  - "ios/**/Tests/**"
  - "ios/AppTests/**"
  - "ios/UITests/**"
---

# iOS tests

Loaded when you touch a Swift test. The tiers, the accessibility checks and
the harness are in `docs/ios/workplan/05-testing.md`.

## Which test

Take the first row that can see the behaviour.

| what you changed                         | test                                                     | simulator |
| ---------------------------------------- | -------------------------------------------------------- | --------- |
| a rule, a mapping, a screen model        | Swift Testing in the package's `Tests/`, on macOS        | no        |
| an API call                              | a `DialedAPI` test behind a `URLProtocol` stub           | no        |
| an adapter over an Apple framework       | `AppTests`, inside the app                               | yes       |
| how a screen looks or reads in one state | a screen test in `UITests`, on the stubbed API client    | yes       |
| a journey across screens                 | `UITests`, against the local Worker with a fresh account | yes       |

A journey runs against the real local Worker, never a stub (D-260). If a
logic test could have caught it, it belongs there.

## The bar

- Logic packages are held to 100% line and region coverage now, and to a
  100% mutation score once the runner is adopted (D-258). So write tests
  that observe the result, not tests that only run the line: a changed
  constant, a flipped comparison and a removed call should each fail one.
- Code outside the bar is named by path in `guardrails.config.json`. Don't
  move logic there to avoid a test.
- Fakes and stubs live in `DialedTestSupport`. Take the time from
  `FixedClock` or `TickingClock`; never sleep.

## Screens

- Every state of every screen passes the accessibility checks, and every
  screen has a `ScreenID`. Xcode's audit alone is not enough: it misses
  small targets, unlabelled SF Symbols, tappable text and fake headings.
- Fix a finding at its source. The audit baseline may shrink; only the owner
  grows it.
- The committed snapshots are accessibility-tree transcripts. No pixel
  baselines.
- Find elements through page objects, by button, link, switch, cell or
  field, so an action without its trait is not found.
- Drive the simulator with `xcodebuild`, `simctl`, `xcresulttool` and
  XCUITest only.
- Seeded data only, in tests, transcripts and recordings.

## Flakes

Only journeys retry, once, and a pass on the retry is filed as an issue.
Quarantine names one test, an issue and an expiry within 14 days, and never
covers an accessibility finding. Never disable or skip a test to pass a
gate.
