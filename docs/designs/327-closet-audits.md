# Design: 327 closet and onboarding audits

> Wave 26, lane 26a. The a11y-judgment audit (2026-11-26) and the third
> styling re-run, on the closet's screens (C, F, Edit, Y, W3, the
> correction sheet) and onboarding's (O1, O3, P2.5, P3). One PR.

## Problem

A listener on the closet hears a blur instruction after the photo is held
(#1117), cannot tell which composition words came from the shop's page
(#1118), and hears glyphs and bare controls where a sighted runner reads a
value or an object (#1124–#1128). Four styling slips remain (#1136): F's
"See all N" counts pieces C hides, and three edges run past their column.

## Approach

| item            | fix                                                                                                                                                                                                                                                                                                                                                                                                       | file                                                                                                  |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| #1117           | W3's close clears the screen's status: `step(announce)` calls `announce("")` when an open step closes, once (not again on the sheet's own close report), so a sentence `onReady` says after it stands. Covers F, Edit, Y and A2 with no edit to AttachKit.                                                                                                                                                | `ui/use-photo-pick.tsx`                                                                               |
| #1118           | Each lent word carries a said-only ", from the page" after it, and the explaining line, drawn "Grey values are from the page", is said "Some values are from the page" (owner, 2026-12-03). A drawn marker is Design 400 (#1505); the grey stays meanwhile.                                                                                                                                               | `GarmentDetail.tsx` `CompositionSection`, `outcomeParts`                                              |
| CLOSET-01       | The link counts what C shows with retired off: the group's pieces in use, plus the piece being edited when it is in use and stored in that group (the pool leaves it out). The edit route hands the stored piece in as the rail's `edited`. No change to C's link.                                                                                                                                        | `AlreadyInCloset.tsx`, `GarmentForm.tsx` (rail), `routes/closet/edit.$itemId.tsx`                     |
| CLOSET-03/04/05 | Delete `shrink-0`; the tile's tags `right-2`; Clear `justify-end`                                                                                                                                                                                                                                                                                                                                         | `GarmentDetail.tsx`, `ClosetGrid.tsx`, `WorksAt.tsx`                                                  |
| #1124           | Works at: the two thumbs in a `role="group"` named by "Works at", each with `aria-valuetext` in degrees (#613's said form). L/S and `5"`: a said form beside the drawn one. O1's offsets: `optionNotes` takes a said form, drawn as now. Words (owner, 2026-12-03, literal): "34 degrees", "long-sleeve crew", "5-inch shorts", "plus 8 degrees" / "minus 8 degrees" / "no offset"; drawn text unchanged. | `WorksAt.tsx`, `type-labels.ts`, `tap-list-data.ts`, `CalibrateForm.tsx`, `ui/form.tsx` `optionNotes` |
| #1125           | Wrong? gets `aria-describedby={labelId}`. Replace and Remove are described by the photo (its `<img>` id), and F's alt falls back to "Your photo" while no name is typed (owner, 2026-12-03).                                                                                                                                                                                                              | `GarmentDetail.tsx`, `ui/FileWell.tsx`, `GarmentForm.tsx` `PhotoField`                                |
| #1126           | The correction sheet's kicker hides its dot. P3's numbers are `aria-hidden`. Its `<ol>` keeps no `role="list"`: `jsx-a11y-x/no-redundant-roles` refuses it, and the Safari list-role question is the owner's (an ESLint grant and an app-wide sweep, or leave it).                                                                                                                                        | `CorrectionSheet.tsx`, `NowGoRun.tsx`                                                                 |
| #1127           | The closet at the desk: the h1 comes first in the DOM, placed by the grid beside the rail, which spans both rows, so the outline is h1 → filter h2s → tiles and nothing moves on screen (owner, 2026-12-03).                                                                                                                                                                                              | `ClosetGrid.tsx`, `ClosetFilters.tsx`                                                                 |
| #1128           | F's "Estimated" is said "Estimated works at, 34 to 58 degrees", drawn unchanged; the sent line describes the value field (no words change; `alsoDescribedBy` is exported from `ui`); `ChoiceList`'s group hint describes the fieldset once, not each radio, while a message still describes each radio; P2.5's chips are groups named "Suggested brands" / "Suggested models". All owner, 2026-12-03.     | `GarmentForm.tsx`, `CorrectionSheet.tsx`, `ui/form.tsx` `ChoiceList`, `NameRowForm.tsx`               |
| #1123           | The owner's rule (2026-12-03): where the status region is the announcement, the drawn copy is `aria-hidden` only while the region is saying it (26d's `Drawn isHeard`). F's photo-refused band is `isHeard={status === PHOTO_NOT_SAVED}`; `FileWell` takes `isErrorHeard` for its message; A1's UploadForm passes it once 26b's PR is in.                                                                 | `PhotoRefused.tsx`, `GarmentForm.tsx`, `ui/FileWell.tsx`, A1's `UploadForm`                           |
| #1509           | Added by coordinator-26: a brand-only row offered on P2.5's list says its brand, as `namedResult` does for its answer (`toNameable` reads `namedResult`).                                                                                                                                                                                                                                                 | `onboarding/naming.ts`                                                                                |

Shared files: in `ui/form.tsx` only `ChoiceList`, `optionNotes` and the
`alsoDescribedBy` export (26d edits `FormStatus`, `FieldMessage` and
`FieldShell`). `FileWell.tsx` and `use-photo-pick.tsx` are this
lane's for the wave; 26b's `FileStrip` may reuse the Replace/Remove change.

## Contract touches

- Schema changes: **none**. Routes: none. Bindings: none.
- Screens: C, F, Edit, Y, W3, O1, O3, P2.5, P3, the correction sheet.
- Design delta `docs/design-deltas/327-closet-audits.md` if a ruled layout
  moves (#1127's DOM order, #1118's marker once Design answers).

## Test plan

- dom (`ui`): each fix first as a failing test of what a reader gets —
  name, description, `aria-hidden`, `aria-valuetext`, role, the status
  after W3 closes (including a sentence `onReady` says surviving the
  sheet's close report), the link's count with a retired piece and on
  edit, and the classes the styling fixes rely on.
- e2e: no new spec. The transcripts under `e2e/transcripts/closet/`,
  `conformance/closet-*`, `conformance/onboarding-desk*` and
  `conformance/a2-attach*` are regenerated and reviewed with
  `a11y-judgment`; the PR names the changed ones.
- Re-capture C, F and the closet filters (skill `styling-audit`) for
  CLOSET-01, 03, 04 and 05.

## Issues

- Closes: #1117, #1118 (the marker is Design 400, #1505), #1136, #1509.
- Part of: #1123, #1124, #1125, #1126, #1127, #1128 (a comment on each
  saying which bullets).

## Open questions

- Answered (owner, 2026-12-03): every wording and structure call above.
- #1118's drawn marker: Design 400 (#1505).
- Open, for the owner at ready: Safari drops the list role from a
  `list-none` list; the lint rule refuses `role="list"` back on
  `<ol>`/`<ul>`.
