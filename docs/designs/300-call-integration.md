# Design: 300 the Call's engine, integrated

> Sprint lane A4 of Epic 200 (#1102). It stacks lanes A1 (scorer, #1103,
> design 279), A2 (evidence, #1104, design 280) and A3 (replay, #1105,
> design 281) into one linear history, cut into four reviewable chunks.

## Problem

Three lanes built the Call's pure core on separate branches against one
frozen contract. The owner's answers to their questions approved three
changes to that contract, and nothing yet runs the scorer through the
evidence lines or the replay harness. This lane makes the changes once, puts
the three parts on one branch, and wires them together. Nothing ships to a
screen.

## Approach

One branch from `origin/main`, four chunks, each ending at a commit whose
`test/call/` suite passes:

1. **The scorer and the contract.** A1's commits as they are, then the
   contract changes in `call/contract/types.ts`, the only edits the shared
   contract gets (owner, 2026-11-26):
   - `CONFIDENCES`, a const tuple, narrowest knowledge first; `Confidence`
     is derived from it (#1105 Q7).
   - `CallResult.verdictsSoFar`: every verdict the runner has, the count the
     threshold reads (#1104 Q8).
   - `WarmRunsWorn` and `CallResult.warmRuns`: each piece worn on the too-warm
     runs in the Call's band and class, once, with its group and the closet's
     estimate; absent with no forecast (#1104 Q10, as amended). The scorer
     fills it in `scorer/warm-runs.ts` from the runs it already counted.
2. **Evidence.** A2's commits less the shared skeleton and `AREAS` commits,
   then one commit: `b2View` takes `{ unit, names }` and reads
   `verdictsSoFar` and `warmRuns` from the result; its local `WarmRunsWorn`
   goes.
3. **Replay.** A3's commits less the same two, then one commit: `byRank`
   reads `CONFIDENCES`' order in place of its own record.
4. **The wiring.**
   - `scorer/reads.ts`: `SCORER_READS`, the forecast fields `score` reads.
     The scorer takes its forecast through a type picked from that list, so
     an undeclared read does not compile, and a test proves it at runtime.
   - `replay/release.ts`: `releaseCheck`, the steps `eval/call/run.ts` did by
     hand (replay both, measure, probe the candidate's reads, `noWorse`, the
     report), so the guard is tested code.
   - `eval/call/run.ts` runs `score` with `SCORER_READS` as the candidate.
   - Tests under `test/call/wiring/` feed the real scorer into replay and
     into `b2View`.

Sub-modules import only `call/contract`; tests and the eval compose them
through their doors. The parent door stays `export {};`.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**. New bindings/queues/crons: **none**
- Screens implemented: **none**
- `call/contract`: the three changes above. `stryker.conf.json`, `AREAS` and
  A2's `.fallowrc.jsonc` line land once each, as the lanes wrote them.

## Test plan

All vitest `worker`; no Playwright (no screen, no server hop).

- `test/call/contract/confidences.test.ts`: the tuple pinned, and the
  scorer's ladder climbing in its order.
- `test/call/scorer/warm-runs.test.ts`, and `score.test.ts` for
  `verdictsSoFar` and `warmRuns` on the result, with and without a forecast.
- `test/call/scorer/reads.test.ts`: each declared field observed, each
  undeclared one changing no result.
- `test/call/replay/release.test.ts`: `releaseCheck` on fake scorers.
- `test/call/wiring/replay.test.ts`: the real scorer through the release
  check; an undeclared read and a `tempC` declaration both blocked.
- `test/call/wiring/evidence.test.ts`: a persona per confidence the scorer
  answers, and the lines a runner would read.

## Issues

- Closes: none; #1102 stays open for what the Call still needs. Opens:
  none.

## The pull requests

The four chunks are the first four of the Call's stacked pull requests, each
based on the one before, and each passes `tsc` and its Call tests at its
head with the structure diagram current:

| PR  | branch               | what it carries                                                      |
| --- | -------------------- | -------------------------------------------------------------------- |
| 1   | `feat/call-scorer`   | the skeleton, the scorer and the contract changes (design 279)       |
| 2   | `feat/call-evidence` | the evidence lines and B2's view model (design 280)                  |
| 3   | `feat/call-replay`   | the replay harness and its release check's tolerance (design 281)    |
| 4   | `feat/call-wiring`   | the wiring, and the contract fold's design (this doc and design 301) |

The request (design 303), the screens (design 302) and the acceptance suite
(design 282) follow on the same stack. A2's and A3's lane commits do not
typecheck against the new contract until their chunk's adapting commit; the
pull requests' heads do.

## Replay report

`npx tsx eval/call/run.ts`: `scorer-1` held to itself over the six seeded
personas, seed 1. Source: v1 history (rebuilt), 264 cases.

| measure             | scorer-1                    |
| ------------------- | --------------------------- |
| coverage            | 66.3% (175/264)             |
| dialed agreement    | 61.4% (172/280)             |
| direction on misses | 38.5% (42/109), 64 no call  |
| release check       | PASS, every measure `equal` |

By confidence, dialed agreement then direction: borrowed 79.2% (38/48) and
72.7% (8/11); probable 61.5% (118/192) and 35.4% (29/82); confident 40.0%
(16/40) and 31.3% (5/16). Below the threshold: 89 cases, no kit judged.

**These numbers tune nothing.** The personas are synthetic: each dresses
from the estimate tables with random noise. That is the likely reason a
Call that leans on estimates (borrowed) matches them better than one that
leans on the persona's own noisy record (confident); it was not
investigated, because either way it is a property of the fake runners and
not a finding about the scorer. The report shows only that the scorer, the
harness and the release check run end to end and are reproducible. Real
numbers wait for the call log.

## Owner decisions

The owner answered the four on 2026-11-27 (#1102). Numbered as the lane
asked them.

- **Q1, a piece's line never reached the cohort's share or the estimate**
  (the band's fact on every piece outranked both: design 279's Q16 met
  design 280's Q9): fix it now. The band's fact moves from every piece to
  result-level evidence, so a piece's evidence holds only facts about the
  piece or its group and the approved strength order falls through to the
  cohort and the estimate. Built as design 301: a borrowed Call's pieces
  read `CLIMATE COHORT · [90%] AT [77–86°]`, then `WORKS AT […]`, then
  `NO VERDICTS YET`, and `test/call/wiring/evidence.test.ts` pins them.
- **Q2, a result below the threshold:** ranking, no kit. The scorer keeps
  ranking and returns no kit, so the scorer, the view model and replay
  agree. What C0b's teaser shows is decided with the screen (#457).
- **Q3, what the warm-runs fact reads:** stands as built. The runs are the
  Call's own counted runs in its band and class; each piece is named once
  with the group it was worn as; its estimate is the closet's today, and
  absent for a piece the closet no longer holds.
- **Q4, the D-rows for design 279's Q3 and Q14:** written with the
  scorer's PR, as D-211.

Not changed here: `ENGINE_VERSION` stays `scorer-1` (no version has served
a Call, and no score moved). `eval/call/run.ts` now takes
`[seed] [tolerance] [baseline]`; its candidate is always this checkout's
scorer.
