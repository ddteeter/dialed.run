# Design: 342 Closet: types on the rail, MOST DIALED, Edit's refused photo, photo keys

## Problem

Four closet items from the register. Closet C has no way to sort by what
works and none of the board's computed badges (#376). A garment's type
shows on its detail page (D-75) but not on the closet itself (#372). Edit
turns into Add's saved-photo-refused page when a replacement photo is
refused, where round 28 #13 gave it a different band (#373). And a photo
size's key is spelled by hand in five places (#383).

## Approach

- **#383, photo keys.** `photoSizes` and `PhotoSize` move from
  `closet/photos.ts` to `lib/garment-photo-key.ts`, beside
  `garmentOriginalKey`, with `garmentSizeKey(versionKey, size)` and
  `garmentSizeSuffix(size)` (the `/card.webp` that safety's two SQL reads
  append to the stored prefix). Closet's two sites, `safety/review/review.ts`
  and `safety/review/photo-matches.ts` use them. `account/export-build`'s
  `full.webp` waits for wave 27's tail (its owner) and is done after rebase.
- **#373, Edit's refused photo.** On Edit, a refused replacement no longer
  turns the screen into round 26 #4's saved page. The fields stay, and the
  photo well gets `NoticeBand` (round 27 #20's shape, no retry) with the
  ruling's kicker and the server's reason. Add keeps `RefusedPhotoView`.
  GUESS on the words and placement (open question 1).
- **#376, sort and badges.** `PerformanceSummary` gains `warmCount` and
  `coldCount` (verdicts above and below 0). A pure `closet/badges.ts` reads
  board C's rules: MOST DIALED is the one piece in the visible set with
  the highest dialed share among pieces with at least 5 judged runs (a tie
  gives no badge); RETIRE? is any piece with at least 5 judged runs, dialed
  25% or less, and at least 3 runs off in the same direction. They are pills
  on the tile's photo with the other tags. The sort is `sort=dialed` in the
  closet search, a `Select` labelled SORT over the grid: Group (today's
  order, the default) and Most dialed (dialed share high to low, unjudged
  last, retired still after active). GUESS on the options (question 2).
- **#372, type on the closet.** The model is done: enrichment writes
  `products.type` (`apply-extraction.ts`) and `fill-pieces.ts` caches it on
  the piece, and F sets it (D-75). What is left: a photo-less tile reads the
  type word (`HALF-ZIP`) where it has one, else the category, and the rail
  gets TYPE chips once a GROUP is set, built from the types present in that
  group, with counts; a group with no typed piece shows none. `type` joins
  the closet search. GUESS on the rail placement (question 3).

## Contract touches

- Schema changes needed: **none**
- New route files: none (the closet route's search schema gains `sort` and
  `type`, through `closet/inputs.ts`)
- New bindings/queues/crons: **none**
- Screens: C (closet grid and rail), F (Edit), board C's badges; design
  deltas in `docs/design-deltas/342-closet-types-sort-photo-keys.md`

## Test plan

- `test/lib/garment-photo-key.test.ts` (worker): size key and suffix.
- `closet/badges` unit tests (worker): each threshold at its edge, the tie,
  retired pieces, the visible set.
- `summarizeByItem` warm/cold counts (worker, existing file).
- `ClosetGrid.dom.test.tsx` (ui): the badges, the sort select and its order,
  the TYPE chips and the tile's type word.
- `GarmentForm.dom.test.tsx` (ui): Edit's refusal keeps the fields and shows
  the band; Add's is unchanged.
- No new Playwright spec: no route, gate or server function changes. The
  sort and TYPE are the route's search, which `closetSearch` already
  parses and the dom tests drive through a router.

## Issues

- Closes: #372, #373, #376, #383.
- Opens: none. The three guesses below are Design 407 (#1649), 408
  (#1650) and 409 (#1651), filed by the coordinator.

## Open questions

1. #373: round 28 #13 says a refused photo on Edit gets #20's `PHOTO
REMOVED` band. The old photo stays when a replacement is refused, so
   GUESS: the band's kicker is the ruling's, the sentence is the server's
   reason, the fields stay and the band sits under the well. Answered
   (round 70, Design 407): kicker `PHOTO NOT CHANGED`, the server's
   reason, then "Your old photo stays."; the rest as guessed.
2. #376: the boards draw `SORT: MOST DIALED ▾` but not its other options.
   GUESS: Group (default) and Most dialed.
3. #372: no board draws TYPE chips on C's rail. GUESS: a TYPE group under
   GROUP, shown once a group is set.
