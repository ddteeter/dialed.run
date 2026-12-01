# Design: 313 settings and desk polish

## Problem

Sighted people can't see that some actions worked. On Settings › Privacy, the
switches save as they are flipped, but the only "Saved." goes to a status
region that only screen readers hear (#1316, Design 382). On Desk › Codes,
Copy link shows nothing at all, and the "made · link copied" line never
clears (#1315). Desk › Domains still sits at its old marked-guess place and
wording (#1310, Design 379).

## Approach

**A shared outcome tag (`src/ui/OutcomeTag.tsx`).** `OutcomeTag` is a
MONO.xs word set beside a control: SAVED, NOT SAVED, COPIED. It has
`aria-hidden` (`Mono`'s new `isUnheard`), because the screen's single
status region already says the same thing (Accessibility Contract rule 08),
and that region stays. The round 65 board draws it with no fill, in the
accent teal. As text, teal is `--dialed-text` (T1). NOT SAVED is ink, a
guess (Design 385).

**Saved switches (`onboarding/components/saved-switch.tsx`).**

- 382 says "the switch flips back" on a failure, so the switch now moves
  when it is pressed and returns on a failure. This replaces §4a's "not
  optimistic" for these switches only. The line under each switch still
  follows the saved state.
- A switch that saved shows SAVED beside it, and one that failed shows
  NOT SAVED. There is one tag per page: flipping another switch clears it,
  and leaving the page unmounts it. A small `SwitchTags` context in
  `saved-switch.tsx` records which switch flipped last. A page with no
  provider (Notifications, A3's sheet) gets one switch, so each switch
  keeps its own tag.
- `ToggleField` (`src/ui/form.tsx`) takes an optional `tag` and draws it
  between the label and the switch.
- Privacy: the switches open with "These switches save as you flip them."
  (TYPE.small, `--quiet`, which is 382's ink-2 #4E4E44). It sits under the
  first rule, above PUBLIC PROFILE. The form keeps its Save.

**Codes (`DeskCodes.tsx`, after #1390 merges).**

- After a successful Copy link, the row shows COPIED beside it. A failed
  copy keeps its NOT COPIED band.
- The tag and the "made · link copied" line both clear on the next action
  on Codes (another copy, a revoke, an Undo, a new code), or when the
  operator leaves the page. Nothing is on a timer, so either stays as long
  as it takes to read (owner, 2026-11-29: it should be temporary).
- The "Link copied." announcement stays.
- Revoke already holds its row (struck through, REVOKED, Undo) the moment
  it is pressed, and a dom test pins that. I'll confirm in the running app
  whether production differs, and record the result in the PR.

**Domains (`safety/components/DeskDomains.tsx`, `ops/desk/components/DeskShell.tsx`).**

- The rail lists `codes, domains, runners`.
- An `h2` "DENIED · N" (MONO.xs, muted, as in Access's "Requests · N")
  sits over the list.
- `addedLine` becomes "Denied {date} · {who}". When there is no adder, it
  is "Denied {date}".

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- Screens: U1 Privacy and Notifications, A3 sheet's switch, Desk D7 Codes,
  Desk Domains. The design-deltas go in `docs/design-deltas/313-settings-desk-polish.md`.

## Test plan

All of these are vitest `ui` (`*.dom.test.tsx`). Each is a visible-text or
attribute check that a dom test can see, so none needs a Playwright spec.

- outcome-tag: draws its word in MONO.xs and is `aria-hidden`.
- saved switches: SAVED appears after a save, flipping another switch
  clears it, a failure shows NOT SAVED with the switch back where it was,
  the status region still says "Saved." / "Not changed…", and the Privacy
  hint is present.
- Codes: COPIED appears on the copied row and clears on the next action,
  and the made line clears on the next action.
- Domains: the "Denied · N" heading, the row line with and without an
  adder, and the rail order in `desk-shell.dom.test.tsx`.
- The Privacy and Codes journeys get their transcripts regenerated, and
  the demo video records Privacy, Codes and Domains.

## Issues

- Closes: #1316, #1315, #1310
- Opens: none yet

## Open questions (building on the marked guesses above)

1. On a failure, NOT SAVED beside the switch and §4a's "Not changed" band
   (with Try again) both show: Design 385 (#1397), a guess.
2. The tag, and the switch moving when pressed, reach every saved switch
   (Notifications, A3's sheet), not only Privacy's: Design 386 (#1398), a
   guess.
3. Answered by the round 65 board: SAVED and COPIED have no fill and are
   teal (`--dialed-text`).
