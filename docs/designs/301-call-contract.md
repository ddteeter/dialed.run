# Design: 301 the Call's contract, three owner calls

> Sprint lane A5 of Epic 200 (#1102). It sits on lane A4's stack (design
> 300, `docs/designs/300-call-integration.md`) and changes the contract once
> more, so each of A4's four chunks goes up in its final shape.

## Problem

Stacking the three lanes showed two places where the Call's parts disagree,
and the owner's answer to the scorer's Q19 added a third change (owner,
2026-11-27, #1102 and #1103). A piece's line never reached the cohort's
share or the estimate, because the band's fact sat on every piece and
outranked both. Below the verdict threshold the scorer filled a kit that
the replay harness counted as none. And a fact names only the band at
effort, where a runner may need the band of the weather they saw. Nothing
ships to a screen.

## Approach

Three changes, each in `call/contract` first and then in the parts that
read it.

1. **Result-level evidence.** `EvidenceFact` splits in two: `ResultFact`
   (`personal-band`) and `PieceFact` (the other four kinds).
   `CallResult.evidence` holds the first, `ScoredPiece.evidence` only the
   second, so the compiler keeps a band's fact off a piece. The scorer puts
   the band's record on the result once, zeros included, and nothing with
   no forecast. In `evidence/`, the paragraph reads the band's record from
   the result, and a piece's line keeps the approved strength order (design 280's Q9)
   over the facts a piece now has: its own record, its flags, the cohort's
   share, the estimate. `factLine` still renders the band's fact; no piece
   shows it. The result's fact reaches a runner in two places: the header's
   count of runs in band (`personalRunsInBand`, which a scorer test pins to
   the fact's three counts) and the paragraph's cold or warm sentence.
2. **Both bands.** A fact that names a band, and the result, carry
   `weatherBandFloorC` beside `bandFloorC`: the band of the hour's feel as
   forecast, before effort. With a forecast every fact is counted in the
   Call's band, so each carries the Call's weather band. With no forecast
   there is no hour's weather, so the field is absent, on the result and on
   each fact. The engine counts and looks up exactly as before, and no line
   changes the band it shows.
3. **Below the threshold: ranking, no kit.** The contract gains `hasKit`,
   false only for `below-threshold`, and the three parts ask it. `score`
   returns `kit: []` there and still ranks. In `evidence/`, such a result
   has no paragraph and no why-not, so `b2View` is the count header alone.
   Replay's coverage and kit measures read `hasKit` in place of their own
   comparison; a wiring test pins that all three agree on every seeded
   case.

`ENGINE_VERSION` stays `scorer-1`: no score moves, and no version has
served a Call.

## What the nightly rollup must do (no code here)

This binds the cells table's design, as A3's requirements do.

- **Band at effort.** A run is counted in the band of its judged feel at
  its own effort, with no effort as easy, by calling the scorer's
  `runBandFloorC` rather than restating the table. A cell's `bandFloorC`
  is that band and its class is the run's stored `precip`.
- **No weather band on a cell.** The weather's band belongs to a Call's
  hour. The scorer adds it to the `cohort-share` fact.
- **A generation is banded by one effort table.** The table is a constant
  replay may tune. Cells banded by one table are the wrong cells for a
  scorer with another, so a generation records the engine version that
  banded it, and a scorer reads only its own.
- Unchanged: typed-weather runs stay out (design 279's Q3), the 5-runner floor holds
  on both counts (design 279's Q14), each generation is kept (design 281's Q8).

## Contract touches

- Schema changes needed: **none**
- New route files: **none**. New bindings/queues/crons: **none**
- Screens implemented: **none**
- `call/contract`: `ResultFact`, `PieceFact`, `FactBand`,
  `CallResult.evidence`, `CallResult.weatherBandFloorC`, `hasKit`, and
  `kit` documented as empty when `hasKit` is false.

## Test plan

All vitest `worker`; no Playwright (no screen, no server hop).

- `test/call/scorer/facts.test.ts`, `score.test.ts`: the band's record on
  the result and on no piece; both bands on the result and on each fact,
  on a Call whose effort moves the band; absent with no forecast; no kit
  one verdict short of the threshold and a kit at it, the ranking the same.
- `test/call/evidence/lines.test.ts`, `paragraph.test.ts`,
  `why-not.test.ts`, `view-model.test.ts`: a piece with no record of its
  own reads the cohort's share, then the estimate; the paragraph from the
  result's record; nothing below the threshold but the count.
- `test/call/wiring/evidence.test.ts`: the borrowed Call's lines are the
  cohort's and the estimate's; below the threshold the view has no pieces.
- `test/call/wiring/replay.test.ts`: the scorer, the view and replay's
  coverage agree on every below-threshold case.

## Issues

- Closes: none. Opens: none. Informs #457 and the Call's Ready issues
  #1150 to #1154 and #1109.

## Round 62 against this branch (a list; nothing here is built)

Items 362 to 367, read against the engine, the view model and the words
table as this lane leaves them.

1. **362.** The count header carries only what remains ("UNTIL YOUR FIRST
   CALL", 7, "more verdicts"); the ruling's meter counts up, "0 of 15
   verdicts counted", and those words are not in the table.
2. **362.** No "Verdicts count on runs with conditions. Yours so far have
   none." in the words table, and the contract cannot tell that state: a
   run with no conditions is never in `history`, so `verdictsSoFar` is 0
   for it.
3. **363.1.** `probable` and `probableSaid` are marked `guess`; the board
   now draws "PROBABLE · 4 RUNS IN BAND". `header.ts`'s comment still says
   `PROBABLY WEAR` is for a Call that leans on others.
4. **363.2.** `best-guess` is still in `CONFIDENCES`, with its header case
   and the words `bestGuess` and `bestGuessBody`; comments in the contract
   and the words table still cite O5.
5. **363.3.** `borrowedInBand` and `sourceOthers` are marked `guess`; the
   board draws both. `borrowedNoBand` cannot be reached: with no forecast
   a Call is `probable`, never `borrowed`.
6. **363.3.** A borrowed Call with no cohort cell for any kit group says
   "This comes from other runners", when its lines are estimates.
7. **363.4.** Agrees: the words table has no "Log a verdict after…" line.
8. **364.1.** Every `shown` form carries the brackets
   (`DIALED [8 OF 9] · [32–41°]`); the ruling says they are not drawn.
   `words.test.ts` requires one in every measured shown form.
9. **364.1.** The forms it confirms are still marked `guess`:
   `flagTooMuch`, `flagNotEnough`, `bandRuns`, `cohortClimate`,
   `cohortEveryone`, `worksAt`.
10. **364.1, board against the owner's call.** The third form,
    `[11 RUNS] IN [32–41°]`, is no longer any piece's line (change 1). It
    is rendered and placed nowhere. A Design follow-up, not a build.
11. **364.2.** `warmRuns` and `skipPiece` are marked `guess`; the ruling
    confirms the engine's sentences. The absent field agrees.
12. **365.** `B2View.whyNot` is in ranking order, best first; the ruling
    wants group order.
13. **365.** It lists every one, up to six; the ruling shows three and
    folds the rest. No "WHY NOT" or "N more" in the words table.
14. **366.2.** The effort sentence is not in the words table.
    `EFFORT_WARMTH_C` is not exported from the scorer's door, and nothing
    formats a difference in degrees in the reader's unit (5 °C is 9 °F).
15. **366.3.** With no forecast the header reads
    `PROBABLE · [0 RUNS] IN BAND`: `personalRunsInBand` is 0 and the
    template says "IN BAND". The ruling wants `PROBABLE · [N RUNS]` over
    all the runner's runs, which is `verdictsSoFar`.
16. **366.3.** No words for the card ("NO FORECAST FOR THIS HOUR" and its
    sentence).
17. **366.3.** With no forecast a piece's line is its record in its
    coldest band, named as a band. The board draws one record over every
    run, "DIALED 14 OF 17 · ALL YOUR RUNS": no fact carries that total and
    no template says it.
18. **366.3, board against the owner's call.** The board draws "23 RUNS"
    as a piece's line. No piece carries the band's fact now, and with no
    forecast the result has none either. A Design follow-up, not a build.
19. **366.3.** Agrees: no paragraph, and the two why-not answers left are
    the ones that read no band.
20. **367.1, 367.2.** Nothing built, as ruled: the block is the feed's.
    Design 280 (Q5) still calls it the followed-runners block; its title
    is not in the words table.
21. **367.3.** The words table's comment on `sourceClimate` cites the
    board sentence "mostly go long-sleeve…", which has no source.

## The commits, by chunk

Each commit is green, so a contract change and the readers it breaks land
together; its body names the paths per chunk. A4's chunks: 1 the contract
and the scorer, 2 evidence, 3 replay, 4 the wiring.

| commit                      | 1   | 2   | 3   | 4   |
| --------------------------- | --- | --- | --- | --- |
| the band's fact on a result | yes | yes | yes | yes |
| both bands                  | yes |     |     | yes |
| no kit below the threshold  | yes | yes | yes | yes |
| this doc                    |     |     |     | yes |

By path: chunk 1 is `call/contract`, `call/scorer`, `test/call/scorer`
and `test/call/contract`; chunk 2 is `call/evidence` and
`test/call/evidence`; chunk 3 is `call/replay` and `test/call/replay`;
chunk 4 is `test/call/wiring` and this doc. No file is split between two
chunks. The owner's calls on the scorer's Q16 and Q19 are design 279's
Owner decisions.

## Replay report

`npx tsx eval/call/run.ts`: `scorer-1` held to itself over the six seeded
personas, seed 1. Source: v1 history (rebuilt), 264 cases.

| measure             | scorer-1                    |
| ------------------- | --------------------------- |
| coverage            | 66.3% (175/264)             |
| dialed agreement    | 61.4% (172/280)             |
| direction on misses | 38.5% (42/109), 64 no call  |
| release check       | PASS, every measure `equal` |

Every figure is the one in A4's report: no score moved, and replay
already judged no kit below the threshold (89 cases). As there, the
personas are synthetic and **these numbers tune nothing**.

## Owner decisions

The three changes this lane built are the owner's calls of 2026-11-27
(#1102, #1103): result-level evidence (design 279's Q16, design 300's Q1),
no kit below the threshold (design 300's Q2), and both bands (design 279's
Q19). Building them raised four more; the lane proceeded on each as built,
and none was put to the owner as a question of its own:

1. **A fact carries no weather band when there is no forecast.** With a
   forecast every fact is counted in the Call's band and carries its
   weather band; with no forecast the facts are band by band, from runs at
   different efforts, and there is no hour to take a weather band from.
   `weatherBandFloorC` is absent on the result and on every fact of a Call
   with no forecast (366.3 draws those lines with no band).
2. **The band's line is on no piece now, and one board drew it there.**
   Design 368 (#1170) took it: Round 63 confirmed the band's record is
   shown in the header and paragraph only, and 364.1's third form leaves
   the set. A no-forecast piece's line still names its band (Design 375,
   #1178).
3. **A cohort generation is banded by one effort table.** A requirement on
   the cohort cells table's design, recorded on #1102: a generation records
   the engine version that banded it, and a scorer reads only its own (the
   nightly rollup section above).
4. **`WarmRunsWorn` and `CohortCell` keep one band.** Neither is read by a
   runner: `WarmRunsWorn.bandFloorC` only matches the fact to the Call's
   band, and a cell's band is the rollup's key.

Not changed here: `ENGINE_VERSION`. The kit below the threshold is now
empty, which is not a score.
