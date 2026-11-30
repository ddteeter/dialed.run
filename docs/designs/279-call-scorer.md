# Design: 279 the Call's scorer and shrinkage

> Sprint lane A1 of Epic 200 (#1102), issue #1103. Lanes A2 (evidence,
> design 280) and A3 (replay, design 281) build beside it against the same
> frozen contract, `src/modules/call/contract/`.

## Problem

The Call needs its pure core before any screen, table or cron exists: a
function that takes a runner's verdict history, the cohort's cells and an
hour's conditions and ranks the runner's own pieces, with the counted facts
behind each. Design 194 chose counting and shrinkage over a trained model,
and a pure function so the replay harness runs the code the Worker runs.

## Approach

A new sub-module, `src/modules/call/scorer/`, behind its own door (`score`,
`ENGINE_VERSION`, `COHORT_MIN_RUNNERS`, `workedRange`). No D1, env, fetch,
clock or randomness. One file per concern:

- `effort.ts`: the hour feels warmer by easy 0, steady 2, workout 5, race
  7 °C. The Call's band, and each past run's, is the band of its feel at
  its own effort.
- `personal.ts` counts the runner's runs in the Call's band and class,
  typed weather included: the band's verdicts, each piece's dialed-of-worn
  and flags, each group's runs with and without a piece. With no forecast
  it counts every band.
- `floor.ts` and `ladder.ts` pick the cohort cell for a group: the narrowest
  rung that counts runners like this one and has 5+ runners, in the band
  and among those who wore the group.
- `shrinkage.ts` is the blend. Each layer is pulled toward the one before
  it by `(successes + anchor × strength) / (trials + strength)`:
  1. prior: 0.7 when the estimate range holds the feel, less 0.05 per °C
     outside, floor 0.1; 0.5 with no estimate or no forecast. The feel is
     the hour at effort, less thermal level × 2.2 °C, plus the band's lean:
     (warm − cold) / (runs in band + 3) × 2.2 °C;
  2. cohort: the group's dialed share, weight `min(verdicts, 8)`, against
     the prior at strength 4;
  3. personal: the piece's dialed runs over its runs plus its flags (a flag
     is one more failed wear), against layer 2 at strength 3.
- `kit.ts`: tops, bottoms and shoes always; any other group only when the
  runner's runs settle it (wearing one was dialed more often than not
  wearing one) or, failing that, most of the cohort's runners wear one.
- `confidence.ts`, `facts.ts`, `score.ts`: the confidence ladder, each
  piece's evidence (only numbers the blend read), and the ranking, a total
  order: score descending, then `pieceId` ascending.
- `worked-range.ts`: #386's verdict-derived works-at range, as a pure
  function. Not wired into `closet`.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none**
- Screens implemented: **none**
- Shared with A2 and A3, byte for byte: `call/index.ts`, `call/contract/`,
  one `stryker.conf.json` entry (a protected path), `structure.generated.c4`.

## Test plan

All unit (vitest `worker`), under `test/call/scorer/`; no Playwright: there
is no screen and no server hop.

- `floor.test.ts`: the pin to `MIN_RUNNERS`; the floor at 4, 5 and 6
  runners, in the band and in the group.
- `personal.test.ts`, `ladder.test.ts`, `shrinkage.test.ts`,
  `confidence.test.ts`, `kit.test.ts`, `facts.test.ts`: every branch, each
  boundary exactly.
- `effort.test.ts`: the table, and no effort as easy.
- `score.test.ts`: each reading and each of the owner's answers as a named
  test; determinism (same request twice, shuffled history, closet and
  cohort); an ordering whose expected order is not id order; the
  tie-break; the no-forecast Call.

## Issues

- Closes: #1103. Opens: none. Informs #457, #386, #377, #400.

## Owner decisions

The owner answered Q1 to Q18 on 2026-11-26 and Q19 on 2026-11-27 (#1103),
and two questions the integration raised on 2026-11-27 (#1102). Numbered as
the lane asked them. "As built" means the stated default stands as
`scorer-1`, one named constant each, for the replay harness to tune. Q3 and
Q14 are rules, so they are D-211.

Changed by the answers, and built:

- **Q3, typed-weather runs:** they count toward the runner's own Call, and
  stay out of the cohort, consensus and published totals. The scorer
  counts every run in the history, whatever its source. It only reads
  cells, and a test pins that nothing of a runner's history reaches a
  cohort figure. This settles **Q11**: the threshold and the evidence read
  the same runs (`history.length`).
- **Q5, effort:** a starting table. The hour feels warmer by easy 0 °C,
  steady +2 °C, workout +5 °C and race +7 °C, and no effort counts as easy.
  The Call's effort shifts the feel used for its band and for estimate
  fit, and each past run's judged feel is shifted by its own effort, so
  runs and the Call are compared on the same footing (`EFFORT_WARMTH_C`,
  `feelAtEffortC`).
- **Q13, a verdict's direction:** the band's lean. The feel used against
  estimates shifts by (warm − cold) / (runs in band + 3) ×
  `THERMAL_LEVEL_C`; positive means the runner ran warm, so the Call
  dresses lighter (`bandLeanC`, `LEAN_PRIOR_STRENGTH`, `LEAN_STEP_C`). A
  piece's own score still reads dialed or not.
- **Q14, the floor on a cell's group runners:** no cohort figure, verdict
  share or `cohort-share` fact comes from fewer than 5 distinct runners who
  wore the group, as well as fewer than 5 in the band and class (D-108).
  The rollup withholds it and the scorer re-checks: `cellsAboveFloor` needs
  both, and a rung thin on either count is backed off like a rung with no
  cell.
- **Q16, result-level evidence** (2026-11-27, #1102): now, not after the
  sprint. The band's fact moves from every piece to `CallResult.evidence`
  (a `ResultFact`, once, zeros included), so a piece's evidence holds only
  `PieceFact`s about the piece or its group.
- **Q19, the band a fact names once effort shifts it** (2026-11-27): carry
  both. Runs are counted, and cohort cells looked up, in the band of the
  feel at effort, and the nightly rollup must shift each run the same way.
  The contract carries `weatherBandFloorC` beside `bandFloorC` on the
  result and on each fact that names a band (`FactBand`). Which of the two
  a line shows is decided with the screens (#457).
- **Below the threshold** (2026-11-27, #1102): the scorer keeps ranking and
  returns `kit: []`, so the scorer, the evidence and replay agree. The
  contract's `hasKit` is false only below the threshold.
- The contract changes the evidence and replay lanes asked for land here
  once: `CONFIDENCES`, the list `Confidence` is derived from (design 281,
  Q7), `CallResult.verdictsSoFar` (design 280, Q8) and
  `CallResult.warmRuns`, what was worn on the band's too-warm runs (design
  280, Q10).

Stand as built, as `scorer-1`:

- **Q1:** the condition class is `PrecipClass` (dry, damp, wet). Wind, UV
  and altitude are not read.
- **Q2:** the feels-like band is the coverage ladder's 5 °C `bandFloorC`
  band, so the Call and the ladder a runner sees agree.
- **Q4:** the thermal offset shifts estimate fit only: `effectiveFeelC` =
  feel − level × `THERMAL_LEVEL_C`, used in the prior and nowhere else.
- **Q6:** confidence is `below-threshold` under `CALL_VERDICT_THRESHOLD`
  verdicts, `borrowed` with no run in this band and class, then `probable`,
  then `confident` from `CONFIDENT_RUNS_IN_BAND = 6`. Since Q3, a runner
  over the threshold always has runs of their own, so `best-guess` is
  never answered.
- **Q7:** one piece a group at most; tops, bottoms and shoes whenever the
  closet has one, any other group only on evidence (`wearsGroup`). No
  kit-wide range is summed (#377).
- **Q10:** the shrinkage formula and its constants (Approach, above).
- **Q12:** with no forecast every counted run is read, whatever its band;
  no cohort cell and no estimate is read; `personalRunsInBand` is 0 and
  confidence is `probable` at best.
- **Q15:** a flag of either kind is one more failed wear in a piece's
  score. In the kit rule a "too much" flag on a group's piece makes that
  run not dialed for wearing one, whatever its verdict.
- **Q17:** the ranking is a total order, score then `pieceId`, with ids in
  English collation so the order does not move with a machine's locale.
- **Q20** (not put to the owner): `workedRange` (#386) counts typed-weather
  runs and uses each run's own judged feel, not shifted for effort.

Parked with the cohort cells table's design (a hard stop under #1102):

- **Q8:** cells per garment group, as design 194 says, or per garment type.
  Meanwhile per group, so two pieces of one group get the same cohort pull.
- **Q9:** how a runner's climate zone is assigned. Meanwhile the scorer
  matches `climateZone` by equality, and nothing assigns one.

Settled: **Q18**, `"call"` in the table-owner map's `AREAS`
(`eslint/table-owners.ts`), part of the shared skeleton, in a commit of its
own.

`ENGINE_VERSION` stays `scorer-1`: no version has served a Call yet.
