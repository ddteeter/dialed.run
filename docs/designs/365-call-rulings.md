# Design: 365 the Call's Round 71 rulings (427–429)

## Problem

Design 361 mounted the Call tab with three marked guesses, and Round 71
ruled on each (comments on #1696, #1697, #1698). 427 confirms the build.
428 draws the hour sheet differently from the guess. 429 places the
weather credit under YOUR COVERAGE and sets its type.

## Approach

- **427, C0b's last line** (#1696). No change: `CallCount` already
  carries 362's count always, and the line "Verdicts count on runs with
  conditions. Yours so far have none." only when verdicts exist and none
  count. A dom test pins both cases, including no line at 8 counted.
- **428, the hour sheet** (#1697), in `call/screen/components/CallHeader.tsx`:
  - Title "When" (was "When?"); `Sheet` already draws the ✕.
  - TODAY / TOMORROW as a segment (`ChoiceList` `segmented`), not chips.
  - One radio group of rows, in order: USUAL · 6:15 AM, NOW, OTHER TIME.
    USUAL's time is the row's mono note, inside its label, so it is heard
    with the row. With no usual start there is no USUAL row (above the
    threshold a runner always has one).
  - NOW stays drawn on TOMORROW and is `aria-disabled`, with "Today only"
    under its word. It is still focusable and a pick is not passed on.
    Never the `disabled` attribute.
  - OTHER TIME holds the native select at its row's right, outside the
    label: quarter hours from 4:00 AM to 10:00 PM, and "Pick" when none is
    chosen. Choosing a time checks OTHER TIME. Checking OTHER TIME presets
    the select to the hour on show, held to 4:00 AM–10:00 PM, so "Show
    this hour" always has a time to ask.
  - "Show this hour" (was "Make the call") asks and closes, as before.
  - The default is unchanged: the usual start's next occurrence
    (`tab/hour.ts`'s `callHour`), and the sheet opens on the hour shown.
  - `ui/form.tsx`'s `ChoiceList` gains two props, each for one option:
    `optionUnavailable` (`aria-disabled`, change not passed on) and
    `optionAside` (a control beside the row, outside its label, in stacked
    rows only). `optionNotes` and `optionHints` become partial, so a
    group can give them for some options only.
- **429, the credit** (#1698): `WeatherAttribution` gains `isSmall`
  (TYPE.small, still muted and not mono). `CoverageRungs` uses it, and
  it already sits under the last rung and before "Log a run", in both C0a
  and C0b. Other screens keep TYPE.micro.

## Contract touches

- Schema changes: **none**. New routes: **none**. New bindings: **none**.
- The `/call` search schema is unchanged: a typed `at` outside 4:00 AM to
  10:00 PM still answers, and the sheet then shows OTHER TIME on "Pick".
- Screens: C0 (the hour sheet), C0a and C0b (YOUR COVERAGE).

## Test plan

- `test/call/screen/call-tab.dom.test.tsx` (vitest ui): the sheet's title,
  the segment, the rows' order, NOW unavailable on TOMORROW with "Today
  only" and a pick not passed on, the select's 73 times, the preset,
  "Show this hour"'s ask; C0b's line in its one case; the credit at
  TYPE.small under the rungs in both states.
- `test/ui/form.dom.test.tsx` (vitest ui): `optionUnavailable`,
  `optionAside`, partial notes and hints.
- `test/ui/weather-attribution.dom.test.tsx`: `isSmall`.
- `e2e/call/call.journey.spec.ts`: the existing journey's sheet steps
  follow the new words. Its transcripts are re-recorded.

## Issues

- Closes: #1696, #1697, #1698.
- Opens: none expected.

## Open questions

- Marked guess: the board draws the rows' values on the right in sans
  type. USUAL's time is a measured value, so it is mono (the lexicon's
  rule). "Today only" sits under NOW as its hint, inside the label so it
  is heard with it, rather than on the right outside the label.
  Recorded in this PR's design deltas.
