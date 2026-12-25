# Design: 462 four accessibility bugs

> Wave 34. #1784, #1785, #1786, #1787, from the a11y-judgment audit of 2026-12-11
> (#1783). Each was verified in source by the audit and starts here from a test
> that fails on the code as it was. One branch on top of design 461's, a commit
> per bug.

## Problem

Four places where a listener is told something untrue, or nothing. Two need no new
words. Two need a sentence, and both are built with a guess that waits for the
owner (see "Wording").

## Approach

**#1784, E1's foot button.** "What people wore in your conditions" switches the
feed to Your conditions, which unmounts Following and the pressed button with it,
so focus fell to the page and nothing was said. `Feed`'s `onConditions` now moves
focus to the "Your conditions" toggle in `feed-tabs`. It stays mounted across the
switch and is heard as pressed, which says where the runner now is. What the
Conditions view says while it loads is the audit's other issue on that region, not
this one.

**#1786, the settings back link.** A sub-page's back link points at
`/onboarding/settings`, and the router marks a link current on a prefix match, so
every `/onboarding/settings/$section` page opened with "link, Settings, current
page". `SettingsBack`'s `Link` takes `PAGE_ONLY` (`src/ui/tabs.ts`), as the top
bar and the tabs do. The audit also suggests the transcript gate refuse "current
page" on a link outside a nav; that is a change to the gate and is left for its
owner.

**#1785, the rail card's empty line.** "Already in your closet · Tops" lists a
whole group, and its empty line took its plural from the picked type, so a runner
editing their only half-zip, which the list leaves out, read "No half-zips yet."
The line now names the group, from the source the heading uses
(`uiGroupLabels`). `garmentTypePlurals` and the category plurals had no other
reader and are removed, with the `category` prop that fed them.

**#1787, A2's photo that did not go up.** After Next, the kit attaches and a photo
can still be refused (the day's photos are used up, or the runner's last ones are
still being checked) or lost on the way. The save itself succeeds and says nothing,
focus stays on Next, and the row's message was drawn only. `useHeldPhoto`'s send
now answers the row's sentence, and the screen says it in its one status region;
the region is emptied as a send starts, so a second failure is said again. The
drawn message takes `FieldMessage`'s `isHeard` through `PhotoRow` (`isErrorHeard`),
so it is heard once (D-221). A refusal's sentence gains what it left out: the kit
did attach, and the way on. The not-sent count is taken from the photos that did
not go up, not from the row as it was.

`AttachKit.tsx` also carries design 461's #2274. Its item in #2293 (the pieces can
still be changed once only a photo is stuck, and Next ignored the change) is
#2274's fix and needs nothing more here.

## Wording

Both are guesses, on the owner's wording page as of 2026-12-24 and not approved.
Nothing with them ships before the owner answers.

| Where                                              | Now                                                    | Built as a guess                                                                                                                |
| -------------------------------------------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| The rail card with no piece to list (#1785)        | "No half-zips yet." (the picked type, or the category) | "No other pieces in Tops." (the group's own name, on Add and on Edit)                                                           |
| A2, a photo refused after the kit attached (#1787) | The refusal alone, drawn only                          | The refusal, then "Your kit is attached. To go on, remove any photo still here and press Next." (both refusals; drawn and said) |

A photo the connection lost keeps the owner's sentence of 2026-11-14. It is now
said as well as drawn.

## Contract touches

- `PhotoRow`'s `add` takes `isErrorHeard`.
- `AlreadyInCloset` no longer takes `category`.
- No schema, binding, server function or API change.

## Test plan

Vitest only, in the `ui` project; each test is named with its issue number.
`test/modules/feed.dom.test.tsx` (#1784), `test/onboarding/settings.dom.test.tsx`
(#1786), `test/modules/already-in-closet.dom.test.tsx` and
`test/modules/garment-form-desk.dom.test.tsx` (#1785),
`test/modules/attach-kit.dom.test.tsx`, `test/ui/photo-row.dom.test.tsx` and
`test/feed/attach-rules.test.ts` (#1787).

The transcripts that hold the two reworded lines, and the settings sub-pages' back
link, are regenerated in a browser slot before this ships, not edited by hand.

## Issues

Closes #1784, #1785, #1786, #1787.

## Open questions

- The two sentences under "Wording".
