# Design: 461 the December read's bugs

> Wave 34. #2274, #2277, #2278, #2279, #2282, #2285, #2284, #2280, #2283, found by reading
> the code on 2026-12-24 and not reproduced. Each fix starts from a test that fails
> on the code as it was. One branch, a commit or two per bug.

## Problem

Eight issues from one read of the website. None needs a schema change or a binding.
Three needed wording, which the owner gave on 2026-12-24 (see "Wording").

## Approach

**#2274, pieces changed after the kit is attached.** A2 attaches the kit under one
idempotency key (law 8b), and a keyed replay answers the first entry and writes
nothing. A runner who attached, had the photo step fail, changed the pieces and
pressed again was sent on with the first kit. `AttachKit` now keeps every kit sent
since the last save that was answered (`useKitSave`), since any of them may have
landed. A press whose pieces are the only ones sent goes on as before. Any other
press reads the entry's revision (`piecesContextQuery`) and saves them
with `changePiecesAction`, held to that revision (design 321), under its own
"Saving" label and "Not saved" band. A changed kit is checked as a new one is: at
least one piece.

**#2277, an edit after the product was renamed.** A product's name can change
under a piece (the brand's page names it, the Desk corrects it) while the piece
keeps the name its runner typed. An edit then resolved the typed name as a new
product, moved the piece to it, and counted against the runner's shared rows for
the day. An edit whose brand, name and cut are the stored ones now keeps the
product the piece links (`keptProductId`, `keptProduct`): nothing is resolved,
nothing is counted, and the edit's link still joins the product's links. A changed
brand, name or cut resolves as before, and so does a piece whose product is gone.

**#2278, "Reading the page" for ever.** A save whose link is still being read
names the read's product and asks nothing more: the read fills the product when it
lands. A read that failed, was given up by the sweep, or landed past its deadline
(design 318 §5: nothing it finds is applied) left that product never read, and the
piece said it was reading. Each of those ends now hands the product to its own
enrichment (`requestFirstRead`, which claims only a product nothing has read), on
the delivery, on a redelivery, in the dead-letter queue and in the sweep, which
asks before it gives the read up, so one that stops part way is finished by the
next. A late
read still applies nothing of its own. A read no save named asks nothing.

**#2279, one runner's name for a link filled in for everyone.** A read names the
first product a save gave it, and a later paste of the link fills from that
product. When the page was found to be another product's (`applyReadTo`, the
owner's 2026-12-11 rule), the link was set aside for the product but still filled
from it, so a name a runner made up filled the next paster's form and a bulk
paste's draft. A product that set the link aside is no longer a hit for it: the
paste fills from what the read found, as it does for a hidden product
(`productHitsOf` reads such links in the join it already made). `read_ok` is false
for a page that would not come too, and there the product still fills: a link
counts as set aside only if its page was read, by this read or by the product's
own (`isSetAside`). With several links that is an approximation: a product `done`
from one is taken as having read the others. Telling them apart exactly needs a
column. Until a
page has been checked against the product (a read still running, or one that
failed), the product a save named fills as before; #2278's hand-over is what gets
that page checked.

**#2282, a borrowed Call credits runners nobody asked.** The request carries no
cohort yet, so a borrowed Call's kit comes from the closet's estimated ranges. The
header now credits other runners only when a cohort share is behind a pick, and
says the closet's estimates otherwise.

**#2283, five small ones on the Call.**

1. The borrowed header counted "0 runs" in a band where the runner's coverage
   shows runs: the Call counts judged runs at effort, in the same rain. With no
   cohort share the header counts nothing (the owner's sentence).
2. Two why-not answers cited "your runs in this band" with no run there, or with no
   forecast and so no band. Each has a form for that case now.
3. The Call read its hour on the latest run's clock for a runner with no saved
   place, where their other screens read the device's. The website's Call now
   takes the device's zone ahead of the latest run's (`CallTabDeps.deviceZone`).
   The app's `/v1/call` sends none and answers as before.
4. The effort segment was keyed by the answered effort, so the answer to a press
   mounted it again and took the focus off the radio pressed. It follows the
   answer in place.
5. `startAtTimeOfDay` moved along one clock, so on a day the clocks change a
   picked time landed an hour out. It takes two steps (the Call's hour did this by
   hand), and a time the clocks skip is the later of the two.

**#2285, settings show what was saved before.** The router shows a page it kept
from an earlier visit while it reads again, and the settings forms read their
starting values once. `useLoadedState` (`src/ui/loaded-state.ts`) starts a form's
state again when the page loads other values, and leaves it when the same values
arrive in a new object. Units, How you run, Username and Theme use it. How you run
also compared the saved place by object, so a page read again sent the saved place
back as a change, which was refused or rewrote its coordinates; it compares the
place itself. That is #2284 too (with a saved city, a change to the answer alone
could not be saved): each field follows what the page loads, so a save sends
only what the runner changed since, and a change they have made stays when the
page reads another field again.

**#2280, three on the closet forms.**

1. The brand field asked the lookup on each keystroke and four routes dropped the
   answer. `GarmentForm` takes the lookup itself (`searchBrands`, the server
   function's shape) and keeps the answer to what is typed now
   (`useBrandSearch`).
2. After an Add whose answer was lost, the form's key answers every later
   press with the piece that press made and writes nothing (law 8b), so fields
   changed before pressing again were dropped while the form said the piece was
   added. `AddPiece` now follows such an Add with an edit of the piece it
   answered (`useAddSave`, `updateItemFn`): once any press has failed, a save
   whose fields are not the ones every failed press sent is followed by the
   edit. The server's rule for a repeat is unchanged, and so is the app. A
   draft's Add (`addDraftFn`) is keyed by the draft's id and answered a
   second press the same way, so its page takes the same hook
   (`useFollowedAdd`, `closet/components/add-save.ts`).
3. In Edit, a Remove pressed before a pick that was then refused stayed armed: the
   band said the old photo stays over an empty well, and the next Save removed it.
   The Remove goes with the refused file.

**#2292 and #2293, small bugs from the wording read.** Behaviour only; where a
fix wants new words, the words there now are kept and the sentence waits for the
owner.

- _A retired piece's delete sheet (#2292)._ "Retire it" was the main button for a
  piece already retired, and pressing it retired the piece again and left for the
  closet. `DeleteWithRuns` takes no `retire` for a retired piece and offers the
  delete alone, under a heading and first sentence that no longer offer
  retiring (see "Wording").
- _Edit's refused first photo (#2292)._ The band said "Your old photo stays." to
  a piece with no photo. The line is drawn only for a piece that has one
  (`oldPhotoLine`).
- _A draft whose link is not allowed (#2292)._ F opened under "Couldn't read the
  page… The link stays on the piece.", and the save then refused the link. The
  drafts list marks such a draft (`isLinkDenied`), and F opens with the save's
  own refusal on the link's field, as Edit does for a stored link, and without
  the band.
- _A sent correction's date (#2292)._ Dated in UTC; now on the device's day
  (`useRunnerZone`), as the retired tag is.
- _Noted's count (#2293)._ The receipt asked for the count in the band the run
  started in, and the count bands a cold or warm run at its coldest or warmest
  hour, so "is now 8 of 9" could leave out the run just logged, or read "0 of
  0". The receipt asks for the band the run is judged in (`notedBandFloor`), the
  rule the history line already follows.
- _A backlog card's Log it with no outfit (#2293)._ Only the status region said
  why nothing happened. The card draws the same sentence under the button until
  an outfit is taken, in the field message's look.
- _The Strava reminder's clock (#2293)._ A runner with no zone yet is reckoned
  in UTC, and the email's time read as their own. It is marked "UTC" whenever
  UTC is the clock it was read on, as a viewer's clock is marked everywhere
  else (`viewerClockLabel`; owner, 2026-11-05).
- _Find a runner (#2293)._ "@maya" typed was answered "No runner called @@maya."
  The sentence names the handle as the search read it (`normalizeUsername`).
- _A2's changed pieces (#2293)._ #2274's fix.

- _A run file dated more than a day ahead (#2293)._ It was refused as a file
  that could not be read, and it had been. It is refused in its own sentence
  (`STARTS_AHEAD_MESSAGE`, a third `ParseProblem`).
- _The count of runs waiting for a verdict (#2293)._ The feed's link counted
  the table's rows, which stop at 50, and read as exact. It counts every run
  that waits (`countAwaitingVerdict`, one statement); the table still shows 50
  at a time.

These were built as guesses. The owner accepted all five on 2026-12-24, the
delete sheet's first sentence in other words (design 464):

| Where                                         | Now                                                                                        | Accepted                                                                          |
| --------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Delete sheet, a retired piece: heading        | "Delete the {name}? Retire it instead."                                                    | "Delete the {name}?"                                                              |
| Delete sheet, a retired piece: first sentence | "It's on 38 runs. Retiring takes it out of the picker and keeps everything it taught you." | "It's on 38 runs. It's already retired, so it won't show up when you pick a kit." |
| A run file dated more than a day ahead        | "We couldn't read this file. Export it again."                                             | "This run starts in the future. Enter it by hand instead."                        |
| The Strava reminder, no zone known            | "…at 2:00 PM."                                                                             | "…at 2:00 PM UTC."                                                                |
| The feed's count of runs waiting              | the table's rows, at most 50                                                               | every run that waits ("73 runs still need a verdict")                             |

## Wording

The owner's, 2026-12-24, word for word:

| where                                               | sentence                                                                                                                                   |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| the Call, borrowed, no cohort share                 | "No verdicts from you yet for an hour like this. This comes from your closet's estimated ranges, not your runs."                           |
| the Call, why not, left out, no runs or no forecast | "Nothing in your runs calls for the {name} yet."                                                                                           |
| the Call, why not, ranked, no record in the band    | "The {chosen} ranked higher on estimated range. No verdicts here yet."                                                                     |
| the Call, why not, ranked, no forecast              | "The {chosen} ranked higher across all your runs."                                                                                         |
| the audience picker, Public                         | "Anyone with the link, no sign-in. Shows the day you ran, never the time or place."                                                        |
| How it works, "Who sees my runs?"                   | "A kit you make public can be seen by anyone, even people without an account. It shows the day you ran, never the time or the place."      |
| How it works, after the steps                       | "**The Call:** after 15 verdicts, dialed.run tells you what to wear before you head out." The count is read from `CALL_VERDICT_THRESHOLD`. |
| a run waiting for its weather                       | "It can take a couple of hours after a run ends. You can go on without it."                                                                |

The sentences that were there stay where the runner has runs in the band, and the
"other runners" and "runners in your climate" words stay for a Call a cohort share
is behind.

## Contract touches

- No schema change, no binding, no queue message.
- `GarmentForm`'s `brandOptions` and `onBrandInput` props become `searchBrands`.
- `CallTabDeps` takes `deviceZone`, which `callTabNow` reads through
  `viewerZone`, so the server function stays its gate and one call.
- `AttachKit` takes `piecesFor` and `changePieces`; `AddPiece`'s form takes
  `change`.
- `products/links` exports `keptProduct`, so the products parent door does not
  grow (design 240 rule 4). `runs` exports `countAwaitingVerdict` (see "Open
  questions").

## Test plan

Vitest only; nothing here needs a real browser. Each bug has tests named with its
issue number that fail on the code as it was: `test/modules/attach-kit.dom.test.tsx`
(#2274), `test/closet/shared-rows.test.ts` (#2277),
`test/enrichment/link-reads.test.ts` (#2278, #2279), `test/call/evidence/` and
`test/call/screen/`, `test/call/tab/tab.test.ts`, `test/lib/dates.test.ts`
(#2282, #2283), `test/ui/loaded-state.dom.test.tsx` and the four forms' tests
(#2285), `test/modules/garment-form.dom.test.tsx` and
`test/modules/garment-form-photo.dom.test.tsx` (#2280).

The transcripts that quote the four reworded sentences outside the Call are edited
to the new words; CI's e2e run is what confirms them.

## Issues

Closes #2274, #2277, #2278, #2279, #2280, #2282, #2283, #2284, #2285.
Closes #2292, #2293.

## Open questions

- The same "usually under a minute" claim as the weather wait is made by A2's
  suggestion line; the owner has not seen that one, and it is unchanged.
- `countAwaitingVerdict` is a sixteenth name on the `runs` parent door, one past
  its pin, so `test/architecture/module-shape.node.test.ts` fails on this branch
  until it is settled. The fix that keeps the pin is a sub-module,
  `runs/awaiting`, for the waiting set and its count. Moving the file there
  re-keys one sanction in `guardrails.config.json`, which is the owner's to
  grant, so it waits for that.
