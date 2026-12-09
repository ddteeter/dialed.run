# Design: 362 Screen-reader audit fixes

> Lane 29c, wave 29. Issues #1633–#1639: the audit at cdbd04f32, 61 items.

## Problem

The 2026-12-06 screen-reader audit found 61 places where what is heard is
wrong (12 `misleads`) or noisy (49 `friction`). A screen-reader user finishes
every task today, but is sometimes told nothing after a delete, hears
"Sign out" for two different scopes, or hears "middle dot" inside a heading.
This lane makes the app say what it draws, once, in reading order.

## Approach

**What is drawn does not change**, except in the 15 items sent to Design. Each fix is
in one of these forms: an `aria-describedby` that points at words already on
screen (#1125's pattern); a hidden name tail rendered with `Spoken` or
`sr-only`; `aria-hidden` on decoration (the "·" and "›" separators, a repeated
title); a heading level on a kicker that keeps its look; or a sentence written
to the screen's one `FormStatus`.

**The owner's calls (2026-12-08)**, all answered with the recommended
option and recorded on each issue: A1, A3, A4, A5, A7, A8 (this device),
A9, A11 (move the region), A12, A14, A17, A18, A19, A20, A21, A23, A31,
A32, A35, A39, A40, A43, A44, A46, A53, A54, A55, A56, A60. Two of them
bend a rule on purpose:
- **A44** adds a second live region inside A2b's sheet, because the
  screen's region is inert behind a modal. This is the owner's exception to
  design 112 rule 7.
- **A11** moves `FormStatus` to where the drawn result sits, at five sites.
  There is still one region per screen; only its place in reading order
  changes. #1123's "drawn copy hidden while the region says it" still holds.

**To Design (Round 71, #1681–#1695)**: A6, A11's wording, A15, A27, A30,
A34, A36, A42, A47, A48, A50, A51, A52, A57, A63. These stay as drawn until
the rulings come back, then land in the last PR.

**The PR split, by area**:
1. **Shell, shared, sign-in, account, onboarding** (#1637, #1638, #1639
   without their Design items). This includes A9's and A10's dots wherever
   they are, since they share one pattern. It ships first, because 29a
   rebases on `SignOutButton` (A8) and on Settings.tsx's Password row.
   Four dots wait for the PR whose area they sit in, because each needs a
   shared label prop to take a drawn and a said form: a correction's note
   label (`TextField`) and the posted line's `SlowLabel` go in PR 2; the
   Desk's reason label and the photo matches heading (`PhotoSection`) go
   in PR 3.
2. **Feed, attach, verdict, runs** (#1633, #1634).
3. **Closet and the Desk** (#1635, #1636). This overlaps 29d's schema-builder
   PR in the six Desk files; whoever lands second rebases.
4. **Design rulings** (Round 71). It closes #1633–#1639 and the design-asks.
   It also adds checks over the e2e transcripts (owner, 2026-12-08), so
   these problems can't come back unnoticed: no glyph heard (·, ›, ▾, ✓,
   a stray +), no unit mark heard as letters ("(mi)", "°"), one current
   item per nav, and exactly one h1 per page. They land last, once the
   fixes have cleared every transcript.

PRs 1–3 tick their items and say "Part of #N". Each issue closes with the
PR that ticks its last item.

## Contract touches

- Schema changes: **none**. Bindings/queues/crons: **none**. Route files:
  `src/routes/feed/entry.$entryId.tsx` (A3's flag) and
  `src/routes/runs/$runId.tsx` (A21's h1).
- Screens: the transcripts each item names. The drawn screens don't change
  outside Round 71.

## Test plan

- **vitest `ui`** (`*.dom.test.tsx`), beside each component, is the default:
  each fix asserts the accessible name, description, heading level,
  `aria-hidden` or status text it adds, by role query (`getByRole(…,
  { name, description })`), so Stryker sees the new attributes observed.
- **`e2e/transcripts/`** are re-recorded on the dev leg (`--update-snapshots`),
  and each PR body carries the transcript diff. There are no new Playwright
  specs: the transcripts already cover every screen the audit names.
- **A65** (legal text heard word by word) gets a VoiceOver check first. If
  VoiceOver reads the text whole, it's a reader artifact, and the issue gets
  that note instead of a change.

## Issues

- Closes: #1633–#1639 (in PR 4), #1681–#1695 as each ruling is built.
- Opens: anything deferred, listed in each PR's Deferred section.

## Open questions

- **A4**: I'm reading the owner's "refresh it" as a route invalidation after the
  save, rather than adding this run to the `counts` prop by hand, because it
  keeps the counts derived. If invalidating re-renders the form away from
  Noted, I'll fall back to adding this run to the counts.
- **A23**: the pager photo's alt "Photo 1 of 2" replaces the alt="" decision
  (owner, 2026-12-08). PhotoSlot's comment is updated to cite it.
