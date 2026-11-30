# Design: 280 the Call's evidence lines and B2's view model

> Sprint lane A2 of Epic 200 (#1102), issue #1104. Sibling lanes A1 (scorer,
> design 279) and A3 (replay, design 281) build on their own branches
> against the same frozen contract, `call/contract`.

## Problem

B2 shows a kit where every piece carries its evidence, a hi-viz paragraph,
a confidence header and "Why not the X?". Design 194 rules that all of it
is templates over counted facts, never generated text. This lane turns a
`CallResult` into that plain view model; no screen renders it yet (#457).

## Approach

A sub-module `src/modules/call/evidence/`, behind its own `index.ts`,
importing only `call/contract` and `lib/contracts`:

- `words.ts`: every user-facing string once, typed, each marked `board`
  (drawn copy), `said` (the spoken form of a drawn line, D-150) or `guess`.
  `fill(key, slots)` types its slots from the template text.
- `lines.ts`: one function per `EvidenceFact` kind → `{ shown, said }`, in
  the reader's unit (`bandForms`, `worksAtForms`; never its own °). A
  piece's line is its strongest fact: personal-piece, personal-flag,
  personal-band, cohort-share, estimate; first fact of the strongest kind
  that renders. No fact → `NO VERDICTS YET`. A cohort share under 5 band
  runners renders nothing (pinned to `feed`'s `MIN_RUNNERS` in a test).
- `paragraph.ts`: ≤2 sentences, only from facts in the result's own band:
  "too cold N times" from `personal-band`, or "too warm N times" when the
  kit is lighter than the warm runs' (`warm-runs.ts`, Q10), "skip the X" from the strongest
  `too_much` flag on a ranked piece the kit left out.
- `header.ts`: one header per `Confidence`; the kit verb (`WEAR THIS` /
  `PROBABLY WEAR`); below threshold, `CALL_VERDICT_THRESHOLD` − verdicts.
- `why-not.ts`: `whyNot(result, pieceId, names)` → question and answer, or
  `undefined` for a chosen piece, an id the ranking lacks, or no name.
- `view-model.ts`: `b2View(result, { unit, names, verdictsSoFar })`.

Shown forms bracket measured values (`DIALED [8 OF 9] · [38–46°]`); said
forms carry no brackets. Prose (paragraph, answers, header bodies) is
never bracketed (`docs/product.md` §Bracket notation).

## Contract touches

- Schema changes needed: **none**
- New route files: none. New bindings/queues/crons: **none**
- Screens implemented: none (view model for B2, C0a, C0b, C1b, O5)
- Shared skeleton (`call/index.ts`, `call/contract/*`), one
  `stryker.conf.json` line, `structure.generated.c4`, byte-identical
  across the A lanes.

## Test plan

All vitest `worker`, under `test/call/evidence/`:

- `lines.test.ts`: each fact kind × °F/°C; strength order; foreign-piece
  facts ignored; cohort floor at 4/5; rounding half up; plurals.
- `paragraph.test.ts`, `header.test.ts` (each `Confidence`; 0, 14, 15),
  `why-not.test.ts` (chosen, runner-up, optional group, unknown id).
- `view-model.test.ts`; `words.test.ts` (the guess list pinned; no said
  form has a bracket; every measured shown form has one).

## Issues

- Closes: #1104. Opens: none.

## Owner decisions

The owner answered Q1 to Q10 on 2026-11-26 (#1104), and amended Q10 the
same day. Numbered as the lane asked them.

- **Q0, the table-owner map:** the shared skeleton failed
  `test/eslint/table-owners.node.test.ts` until `"call"` was in `AREAS`
  (`eslint/table-owners.ts`). The owner approved the one line, which the
  scorer's PR carries (design 279, Q18).
- **Q0b, the words table's `dupes` entry:** `evidence/words-data.ts` is the
  strings table alone (`{ origin, text }` rows), split from `fill` as
  `closet/tap-list-data.ts` is, and in semantic mode a run of rows reads as
  a clone. The owner approved one entry in `.fallowrc.jsonc`'s
  `duplicates.ignore`, in a commit of its own.
- **Q1, the guessed wording:** approved as v1. Every `guess` and `said`
  entry stays marked in `words-data.ts`, and `test/call/evidence/words.test.ts`
  lists them, so the copy review (#454) can revisit them before a screen
  ships.
- **Q2, "Why not the X?" answers:** the answers and their order stand: the
  runner's own "too much" on the asked piece; for a left-out group,
  nothing in their verdicts says they need it; else the chosen piece's
  record against the asked one's; else "ranked higher". The owner reworded
  three of them on 2026-11-27 so a plural piece reads right; that lands
  with the screens (design 302).
- **Q3, which pieces get a "why not":** one in every group, the best-ranked
  piece the kit did not choose: the runner-up of each chosen group and the
  best piece of each group the kit left out. A piece with no name or no
  answer is not offered.
- **Q4, a cohort line's source:** `CLIMATE COHORT` on a zone rung and
  `ALL RUNNERS` on the `everyone` rung, with the band where the board
  draws a temperature. A place name waits for trips (C1) and the
  climate-zone design.
- **Q5, B2's "RUNNERS YOU FOLLOW · SAME CONDITIONS" block:** it is the
  feed's consensus, not the Call's cohort, so it is wired from `feed`
  beside the view model when B2 is built (#457). Not in the view model.
- **Q6, #401's receipt sentence** ("We'll stop suggesting gloves above
  40°"): dropped. The Call never says what it will stop suggesting.
- **Q7, kicker words** ("EASY TO SHED", "UV, NOT WARMTH"): none in v1.
  Every line is a counted fact; such a piece shows its strongest counted
  fact, else `NO VERDICTS YET`.
- **Q8, the below-threshold count:** `verdictsSoFar` is on `CallResult`
  (landed once in the scorer's PR), and the header reads it.
- **Q9, a piece line's strength order:** stands: the piece's own record,
  its flag, the band's record, the cohort share, the estimate; the first
  of a kind in the scorer's order on a tie.
- **Q10, the paragraph's reach** (amended 2026-11-26): a warm line, "You've
  been too warm {times} in this band." (a guess), shows only when warm
  runs outnumber cold ones in the band and the kit is lighter than what
  was worn on them: a group worn then is absent now, or a piece then is
  replaced in its group by one whose estimate starts warmer (its `lowC` is
  higher; an unknown low end is not lighter). Too warm in a kit with
  nothing to shed says nothing of warmth. Otherwise the cold line shows as
  built, when any run was cold, and a tie stays cold. What was worn on the
  band's too-warm runs is `CallResult.warmRuns`, landed once in the
  scorer's PR. The paragraph holds no measure, so its said form is its
  shown form.

The scorer no longer returns `best-guess` (design 279, Q3), so that header
cannot show; its template stays while the contract lists the level.
