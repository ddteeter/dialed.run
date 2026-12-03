# Design: 330 The Desk and the shell, heard and drawn (wave 26, lane 26d)

## Problem

The a11y-judgment audit (2026-11-26) and the third styling re-run found
the Desk and the shared shell saying things twice, saying glyphs, staying
silent on a failed load, and drawing edges off their contracts. This lane
fixes its screens' share, and builds the shared half of #1123 that lanes
26a–c reuse on theirs.

## Approach

- **Heard once (#1123, owner's call 2026-12-03).** A sentence the status
  region says is not also read from the screen. New `src/ui/heard-once.tsx`:
  `Drawn`, a span that is `aria-hidden` while `isHeard` is true. `isHeard` is
  `status === sentence`, so a region that clears on the first input
  (R-179) hands the drawn copy back to the reader. `FailureBand` and its
  two cases take `isHeard`, hiding the kicker and message and never Try
  again. `useFormSubmit` returns `isSayingFailure`. Applied to
  `FormFailureBand`, the auth bands (Au4, Au6, F's photo line through
  `authStatus`'s callers) and CopyrightHolds' "Case over".
- **#1463.** A refusal keeps a field error only for a field the form
  draws: one it names in `labels`, or one with a control by that name in
  `formRef` (what `focusField` reaches). An issue naming neither goes to
  the band as a failure ("Nothing saved"), as an issue that names no field
  does now. Not `labels` alone, as the issue proposed: VerdictForm labels
  its tags, which have no control by that name, and HandleForm passes `{}`
  while it draws `username`. A form that passes no `labels` keeps every
  issue, since DeleteAccount draws its reauth group only once the error
  exists. No labelled form draws a field only on its own error (checked
  2026-12-03).
- **X2 (#1121).** On a client-side navigation, `LoaderFailedState` says
  one sentence in the shell's status region (the one `SlowRouteStatus`
  owns, so X3's "Loading Closet." is followed rather than left in
  silence). Its sr-only h1 names the screen ("Closet didn't load") when
  it has a title. The band's kicker is `Drawn` while that h1 says it.
- **Desk words.** #1122: one alt for every Review photo. #1124: `Spoken`
  for the ages and the due clock, from a said form beside `spanLabel` and
  `removalDueLabel` (every `spanLabel` caller on Today too). #1125: Take
  it down, Decline and Block and decline all are `aria-describedby` the
  request's heard head. #1126: the Desk bar's, rail footer's and
  Quarantine heading's dots are `aria-hidden`. #1128: Duplicates' probable
  spelling gets a said marker, and the heard heads part the source tag
  from the sentence.
- **Edges (#1133, #1137, #1139, #1141).** `Page`'s phone gutter becomes
  SPACE[5] (`px-5`) on every width except `page`, the closet's, which
  becomes 16 (R62·360). Signed-out system states drop the column's own
  `wide:px-6` (R57·263). X2's phone row gets its bell back. Runners is
  `table-fixed` with a `<colgroup>` and the handle button's 44 inside the
  cell's padding (`-my-3 py-3`, as Codes). Record cards draw their rules
  edge to edge. Duplicates takes RADIUS.card and a whole count. The Desk's
  Sign out sits on the bar's edge. Drop sits flush. A not-found page lights
  no tab (R62·361.3).

**Shipped as two PRs** (coordinator-26, 2026-12-03), so the shared
#1123 pieces reach main sooner and each gate mutates fewer files:

- PR A: #1123's shared part (`Drawn`, the field message, the bands),
  #1463, #1122, #1124, #1126, #1128, and the transcripts.
- PR B, cut from PR A's head: #1125, X2 (#1121), CopyrightHolds' "Case
  over", and the edges (#1133, #1137, #1139, #1141's 361.1 and 361.3).

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none**
- Screens: X2, X1, Au4, Au6, Desk Review, Runners, Duplicates, Today, the
  Desk bar. Design deltas: Au4/Au6 now hide the band's words while the
  region says them (owner, 2026-12-03, against the board's "same words").

## Test plan

- dom (`test/ui/heard-once.dom.test.tsx`): `Drawn` hides while heard, and
  shows once the region moves on. `FailureBand`'s `isHeard` hides the
  words, not Try again.
- dom (`use-form-submit`): a failure's band is hidden while the region
  says it and readable after one keystroke; #1463's undrawn path lands in
  the band, with no summary row.
- dom: auth page, X2 (sentence, named h1, bell), the Desk components
  (alts, `Spoken` ages, descriptions, hidden dots, the said marker),
  `Page`'s gutter classes, and tabs with a not-found page.
- unit: the said forms beside `spanLabel` and `removalDueLabel`.
- e2e: no new spec. The transcripts under `e2e/transcripts/` are
  regenerated, and their diff is the evidence. The X2 heard sentence is
  asserted in `system-states.conformance.spec.ts`, since only a real client
  navigation fails a loader after X3.

## Issues

- Closes: #1121, #1122, #1133, #1137, #1463, and #1139 and #1141 if 26c's
  bullets land first. Part of: #1123, #1124, #1125, #1126, #1128.
- Opens: none yet.

## Open questions

Answered by the owner, 2026-12-03 (one dialog; each answer is on its issue):
the issues' proposals for #1122, #1124 (with "waiting" on Review), #1121
and #1128 ("From reports.", "probable spelling").
