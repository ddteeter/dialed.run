# Design: 406 the iOS content primitives (wave 33, lane 33-ios)

## Problem

DES-11 (#1951). Feature lanes compose screens only from primitives, tokens and
bracket text. Without the primitives, each screen would write its own heading,
brackets and wait, and forget what VoiceOver should hear.

## Approach

One view per web counterpart, in `DialedDesignSystem/Primitives/`:

| view                               | web                   | what it guarantees                                                        |
| ---------------------------------- | --------------------- | ------------------------------------------------------------------------- |
| `MonoText`, `Bracketed`            | `Mono`, `Bracketed`   | takes `Forms`, so a value is never drawn without its spoken form          |
| `RollingDigits`                    | `Digits`              | the system's numeric transition, instant with Reduce Motion (item 7h)     |
| `Heading`                          | `h1`, `h2`, kickers   | the header trait and its level                                            |
| `IconButton`                       | labelled icon buttons | a label with no default, 44 points                                        |
| `Wordmark`                         | `Wordmark`            | said once, as one word                                                    |
| `VerdictMark`, `CoverageMark`      | `Marks`               | place or ink carries the meaning; never said, since the word is beside it |
| `Skeleton`, `SlowLabel`            | same                  | breathing is the only wait; a slow label holds its width                  |
| `ListSection`                      | `ListSection`         | an empty section is absent, heading and all                               |
| `StatusAnnouncer`, `.takesFocus()` | status regions, focus | one voice per screen; focus moves only on an event, never on arrival      |

- **`Forms` in place of `.spoken(_:)`.** The workplan lists a `.spoken`
  modifier. A view that takes the drawn and said pair as one value cannot
  forget the second, so there is no modifier to forget.
- **Every value sets its spoken label**, even where the two are the same, so
  the capitals of the small mono steps are only drawn (step 5).
- **`Heading` replaces `ScreenTitle`**, or there would be two ways to draw one.
- **The signature** `dr|<step>|<role>` is set by one internal modifier that
  also sets the step and the role, so the two cannot disagree. It is off unless
  the debug screen turns it on in the environment: `#if DEBUG` is allowed only in
  `DialedDebugHooks` (#1926).
- **Decisions are in the pure packages**, at the coverage bar: which side a
  verdict leans (`VerdictSide`), the hatch's lines (`Stripes`) and when a wait
  is slow (`SlowWait`, X3's 300 ms).
- **`CoverageLevel` restates the web's three levels.** The API's generated type
  is its source once #1940 lands; the Call's mapping then switches over that
  type, so a fourth level does not compile.

## Announce, then move focus

The web says the sentence, then moves focus. On iOS a move of focus starts
speech of its own, which may cut an announcement off. `StatusAnnouncer` posts at
high priority: "Announcements will interrupt other speech and cannot be
interrupted once started" (UIKit's `UIAccessibilityConstants.h`, on
`UIAccessibilityPriorityHigh`). The default is interruptible.

**Not measured yet, so the high priority is a guess**, marked in
`StatusAnnouncer.swift`. XCUITest reads the accessibility tree and hears
nothing, so this takes ears and an iPhone. For the owner, about five minutes,
with the proof slice's debug build:

1. In Xcode, open Product > Scheme > Edit Scheme > Run > Arguments. Add the
   environment variable `DIALED_SPECIMEN` with the value `primitives`. Run the
   app on the iPhone.
2. Turn VoiceOver on (Settings > Accessibility > VoiceOver).
3. Touch **Check 1**, near the end of the page, and double-tap. The whole
   sentence is "That didn't save. Check the two fields marked below." Focus
   then moves to the "dialed.run" heading. Note whether you hear all of the
   sentence, and whether you hear the heading after it.
4. Do the same with **Check 2**, which posts at the default priority.
5. Repeat each once.
6. Touch **2h ago**, just above Check 1, and double-tap. It should say "2 hours
   ago, button" both times, never a bracket. XCUITest cannot settle this one:
   it lists the texts inside a button, which VoiceOver should not.
7. Turn VoiceOver off and remove the variable.

| heard                                | what follows                                                     |
| ------------------------------------ | ---------------------------------------------------------------- |
| Check 1 whole, then the heading      | the guess stands; delete its mark                                |
| Check 1 whole, but never the heading | Design ask: the reader is not told where they are                |
| Check 1 cut off                      | Design ask: announce-then-move conflicts with saying it once     |
| Check 2 is whole as well             | drop to the default priority, which leaves the runner in control |

## Contract touches

- Schema, routes, bindings: **none**. Screens: none redrawn.
- 32b's files: `DialedDebugHooks/Package.swift` gains `DialedDomain`.

## Test plan

- `PrimitiveTests`, `MeasuresTests` (macOS, at the bar): roles by name, the
  hatch, the wait, both ways to make a `Forms`, each verdict's side.
- `VerdictHueTests` (hosted): every verdict's colours are roles.
- `PrimitiveSpecimenTests` (simulator): labels, traits, hidden marks, target
  size, a slow label's place. The audit and transcripts follow with #1927's
  harness.

## Issues

- Part of #1951, which stays open for the harness's checks and the measurement.

## Open questions

- The check above, on a real iPhone (the owner).
