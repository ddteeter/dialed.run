# Design: 302 the Call's screen components

> Sprint lane A6 of Epic 200 (#1102), stacked on the integrated engine
> (design 300), the contract fold (design 301) and the request (design 303).

## Problem

The Call's engine answers with a view model (`b2View`) and Round 62 has
ruled its boards, but nothing draws it. This lane builds screen B2 as pure
React components over the view model, in four states: the Call (confident
or probable), a borrowed Call (C1b), no forecast (C0a) and below the
threshold (C0b). No route mounts them yet.

## Approach

A sub-module `src/modules/call/screen/` behind its own `index.ts`. It
imports `call/evidence` and `call/contract` through their doors,
`lib/contracts` and `ui`. No server function, loader, `env` or clock.

Components, in `screen/components/` (so the targets check reads them):

| component        | props                                                                                       | board, ruling                       |
| ---------------- | ------------------------------------------------------------------------------------------- | ----------------------------------- |
| `CallScreen`     | `view: B2View`, `facts: ScreenFacts`, `slots?: { when, sameConditions }`, `verdictsLogged?` | picks the state; one `h1` (A11y 04) |
| `CallHeading`    | `verb`, `chip?: Line`, `when?`                                                              | B2 probable; 363.1                  |
| `BorrowedField`  | `title: Line`, `body: Line`                                                                 | C1b; 363.1, 363.3                   |
| `NoForecastCard` | `when?`                                                                                     | C0a; 366.3                          |
| `KitPieces`      | `pieces: readonly B2Piece[]`                                                                | B2 probable; 364.1, 364.3           |
| `KitParagraph`   | `text?: string`                                                                             | B2; 364.2 (absent, not empty)       |
| `WhyNots`        | `rows: readonly WhyNotRow[]`                                                                | B2 probable; 365                    |
| `CallCount`      | the count `B2Header`, `verdictsLogged?`                                                     | Call Epic C0b; 362                  |

`CallHeading`, `BorrowedField` and `NoForecastCard` live in
`CallScreen.tsx`; `DrawnLine` draws a `Line` and `WhenLine` the hour line.

`sameConditions` is a node the route fills with the feed's block (367);
`feed` is not imported. `when` is the hour line ("TOMORROW · 6:10 AM ·
STEADY"), also a node: it needs a clock and a time zone.

Where a board needs what `B2View` does not hold, a pure function in
`screen/facts.ts` derives it, with Round 62's words in `screen/words.ts`
(each, in the Owner decisions below, as
belonging in `call/evidence` once the contract settles):

- `drawn(line)`: the shown line without its slot brackets, split at
  " · " so it wraps only there (364.1: brackets are not drawn).
- `screenFacts(result, view, names)`: whether there is a forecast
  (`bandFloorC`), C0a's header `PROBABLE · N RUNS` from `verdictsSoFar`
  (366.3), and the why-nots as question and answer in `uiGroups` order (365;
  the view lists ids best first).
- `verdictsCounted(header)`: the threshold less `remaining`, for 362's
  meter line.

Where the boards and the view model disagree, and what is built:

1. Lines carry brackets; 364.1 draws none. Built: stripped, in `Mono` xs.
2. C0a's header: the view says `[0 RUNS] IN BAND`. Built: 366.3's.
3. Why-nots: ids best first; 365 wants group order and answers. Built: 365.
4. C1b's lines read `[0 RUNS] IN […]` today (design 300's Q1, being fixed). Built
   from whatever the view gives; tests assert composition.
5. Below the threshold the view still lists a kit (design 300's Q2). Built: the
   count only, as the owner ruled.
6. 362's line needs the runner's verdicts on runs without conditions,
   which no result carries. Built: `verdictsLogged`, a prop.
7. The verb and `BORROWED CALL` have no sentence-case said form.
8. C1b and C0a draw no why-nots; C0a's note says they still show. Built:
   shown wherever the view offers one.
9. C0a's lines say "ALL YOUR RUNS"; the view names each fact's band.
   Built: the view's lines.
10. The hour line and the effort are not in the view. Built: a slot.

Styling: `@theme` classes and `ui` primitives only. Marks are the board's
text marks (`+`, `−`, `▸`), hidden from screen readers; the state is
`aria-expanded`.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**. New bindings/queues/crons: **none**
- Screens implemented: B2, C1b, C0a (no forecast), C0b, as components only
- One `stryker.conf.json` line (`.tsx` under `call`), its own commit

## Test plan

All vitest `ui` (`*.dom.test.tsx`), plus `worker` for the pure functions.
No Playwright: no route, no server hop.

- `test/call/screen/fixtures.ts`: one `CallResult` per state through the
  real `b2View`.
- `facts.test.ts` (worker): `drawn`, `screenFacts`, `verdictsCounted`,
  the words.
- `call-screen.dom.test.tsx`: each state, present and absent parts, the
  heading and names as said.
- `why-nots.dom.test.tsx`: one open at a time, three then "N more".
- `call-count.dom.test.tsx`: the count, the meter line, 362's line.

## Issues

- Closes: none. Opens: none. Informs #457, #454, #1170, #1176, #1177 and
  #1178.

## Owner decisions

The lane's questions, numbered as it asked them, with the owner's calls of
2026-11-27 (#1102) and the Design rulings since (Rounds 62 and 63). The
component table above is as the lane built it; Round 63 changed three parts
of it, recorded under Q2, Q10 and Q12. Q1 to Q5 are each a pure function in
`screen/facts.ts` or `screen/words.ts` that **belongs in `call/evidence`
once the contract settles**; until then the screen derives it and
`call/evidence` keeps its own shape.

1. **A line carries slot brackets, and Round 62 draws none** (364.1: the
   brackets are the engine's slots and are not drawn, and a line wraps at
   its " · "). `drawn(shown)` strips them and splits at the mark;
   `DrawnLine` holds each part on one line in `Mono`, with the said form
   beside it. Open: the evidence table's shown forms drop their brackets,
   or the view gives a line as its parts.
2. **C0a's header with no forecast.** 366.3 rules `PROBABLE · [N RUNS]`, N
   being all the runner's runs; `screenFacts` builds it from
   `verdictsSoFar` when the result has no band. Its said form, "Probable, N
   runs", is approved as v1 wording (owner); the copy review (#454) may
   revise it with the Call's other said forms. Round 63 (371, #1177): C0a's
   card goes; NO FORECAST is a `MONO.xs` tag inside the `h1`, above the
   verb, and its sentence sits under the heading (`NoForecastNote`). Open:
   `callHeader` answers this header itself.
3. **The why-nots are ids, best first; 365 wants answers in group order.**
   `screenFacts(result, view, names).whyNots` resolves each id with the
   door's `whyNot` and orders by `uiGroups`. Open: the view carries
   `{ pieceId, question, answer }` rows in group order.
4. **362's count and its line need a number no result carries:** how many
   verdicts the runner gave in all. `CallCount` takes `verdictsLogged` as a
   prop and shows the none-counted line when nothing is counted and that is
   above zero; without the prop the line never shows. Open: the route
   passes it until the Call tab (K) becomes this state.
5. **The screen's own words table** (`screen/words.ts`): the strings Rounds
   62 and 63 rule that the evidence table lacks. Mono captions are typed in
   sentence case and drawn in capitals. Open: they move into
   `evidence/words-data.ts`, marked `board`.
6. **C0a's piece lines name a band; the board says "ALL YOUR RUNS".**
   Round 63 (368, #1170) keeps the band's record in the header and
   paragraph only, and a no-forecast piece reads `WORKS AT` or
   `NO VERDICTS YET`; the engine still names a band per piece fact with no
   forecast, so its lines stay band-named, as built, until Design 375
   (#1178) rules.
7. **Below the threshold the screen draws the count alone,** as the owner
   ruled for the engine (design 300's Q2). The count's reading is a line
   and no meter: the meter is the Call tab's.
8. **The hour line has no source in the view.** `slots.when` is a node the
   route fills, drawn in `MONO.xs` where each board has it; it draws
   nothing for any empty node. Open: the route formats it, as the result
   has `hourStart` but not the runner's clock or time zone.
9. **Block order** (owner): as built. The paragraph, then the feed's
   "RUNNERS IN THESE CONDITIONS" slot (`slots.sameConditions`), then the
   why-nots; why-nots are drawn wherever the view offers one, the borrowed
   and no-forecast Calls included.
10. **"N more"** (owner, then Design): the reveal is one way, as built
    (Design 369, #1171), and only its press moves focus. Round 63 (370,
    #1176): no mark; an underlined text button, `TYPE.small` 600, full row
    width, 44 high. It is said with its subject, "2 more why-nots" ("1 more
    why-not"), and draws "2 more" (owner).
11. **Said forms for the verb and the qualifiers.** The verbs and BORROWED
    CALL are typed in sentence case and drawn in capitals (Round 63), so a
    screen reader is given words; the copy review (#454) settles them with
    the Call's other said forms. A piece the lookup has no name for draws
    its line alone.
12. **The screen's `h1`.** One component, `ScreenHeadline`, writes it, so
    `one-h1-per-route` counts one when a route mounts the screen: the verb
    on B2, the count on C0b. Round 63 (371): BORROWED CALL or NO FORECAST is
    a tag inside it, above the verb, said with a comma. Whether the Call
    tab's "The Call" title stands beside it is decided with the tab (#457).
13. **One line in `stryker.conf.json`:** the Call's entry takes `.tsx` as
    well as `.ts`, in a commit of its own, because
    `test/architecture/mutation-config.test.ts` requires every module file
    to match exactly one entry. A protected path, so the PR needs the
    owner's label.

The owner also ruled, after a read-only review of the stack (2026-11-27,
#1102): 8px between the why-not rows and before "N more" (the Accessibility
Contract's rule 03), where Round 62's 365 draws them flush; and three
why-not answers reworded so a plural piece reads right, in the owner's
words (`origin: "owner"` in the evidence table): "You marked the {name} too
much {times} in this band.", "The {chosen}: dialed {dialed} of {of} in this
band. No verdicts here yet for the {name}." and "The {chosen}: dialed
{dialed} of {of} in this band. The {name}: {askedDialed} of {askedOf}."

Open, with no ruling yet: the `borrowedNoBand` wording cannot be reached
from the scorer (with no forecast `confidenceOf` answers `probable`, never
`borrowed`) and is still in the words table. A screen test pins that no
forecast wins if it were ever sent.
