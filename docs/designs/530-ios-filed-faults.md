# Design: 530 the iPhone app's filed faults outside logging

## Problem

Four issues hold small faults found by reading the iPhone app: the Call's kit
lines break inside a part, the closet's Try again looks dead, and Add a piece
and the photo viewer say or show something stale. They are fixed before the
first friends build.

## Checked against main (fdfcea255)

| Issue  | Fault                                                     | On main           |
| ------ | --------------------------------------------------------- | ----------------- |
| #2263  | a kit line wraps at any space                             | still there       |
| #2268a | Try again on an empty closet shows nothing                | still there       |
| #2268b | VoiceOver may not say "Signed in."                        | needs a phone     |
| #2268c | a rebuilt window ends the loop that follows sign-in       | still there       |
| #2268d | a photo removed under the viewer turns it to the first    | still there       |
| #2270a | a run logged on the website is not on the feed            | fixed (9aafa5b81) |
| #2270b | the journey passes if the pull reads nothing              | still there       |
| #2256  | stale notice, one-type question, unsaid photo, late photo | all still there   |

## Approach

- **#2263.** `KitLines` draws its line as the parts between its " · ", in
  `WrappingRows`, as the website's `DrawnLine` does. The mark stays at the end
  of the part before it. A part wider than the row wraps its own words. The row
  is still one stop that says the whole line. `Forms.drawnParts` does the split.
  `MonoText` does not change.
- **#2268a.** With no copy, `ClosetModel.content` is `.loading` while a read is
  on its way, so the skeleton tiles show. `StaleNotice` takes `isLoading` and
  gives it to `RetryButton`, whose words get the breathing brackets every slow
  control has (X3, `SlowLabel`). No new words. The closet, the feed, a run, a
  piece, the Call and the conditions pass it. A `RetryButton` used on its own
  is as before. `SlowLabel` now hides its idle brackets, as #2582 does for a
  form's button: at no opacity the audit can still find them (#2547).
- **#2594.** At an accessibility text size the margin is narrower than a
  bracket, so a `SlowLabel` that hangs puts its brackets beside the words there,
  as one that does not hang always does. The words start a bracket further in,
  slow or not, so nothing moves. The hour line and Try again both change.
- **A kit line's parts on one row** (found in review). A part that wraps
  measures as its longest line, so the next part was drawn beside its first:
  "NOT ENOUGH [2–8°]" over "[TWICE] ·". `WrappingRows` now counts an item at its
  width on one line, so nothing follows one that wraps.
- **#2268c.** `RootModel.startLoop()` runs the loop in a task the model holds, once.
  The view only calls it, so a window that goes ends nothing.
- **#2268d.** `PhotoTurn` (DialedDesignCore) says which photo to show when the
  list changes: the same one, or the one now in its place, or the new last.
  `PhotoViewer` ends the zoom when it turns, and closes when none is left.
- **#2256.** `miss` is nothing once the link is changed. The type chips are
  drawn only where there are two or more. A photo sent by Try again says the
  same "added" sentence. When an upload ends after the screen has closed, the
  closet is read again.
- **#2270b.** The journey shares one more runner's run between the first read
  and the pull, and expects it at the top.

## Contract touches

Schema, routes, bindings, queues, crons: **none**. No new copy. No protected
path.

## Test plan

- Swift Testing, on the Mac: `Forms.drawnParts`; the closet with no copy while it
  reads again; `RootModel.startLoop` twice, and after its caller is cancelled;
  `PhotoTurn` for each place; `miss` after a relink; the sentence after Try
  again, and none after Done; the closet asked again only once the screen is
  gone.
- Screen tests, on the stubbed app: a kit line is one stop at the largest text
  size (where it breaks is looked at in the screenshot), Try again on an offline closet, Gloves with no Type, a photo removed under the
  viewer. How it is drawn is the subject, so a logic test cannot see it.
- Journey: `FeedJourneyTests`, extended, not new.

## Issues

- Closes #2263, #2270, #2256. Part of #2268: "Signed in." waits for the
  owner's VoiceOver check, which that issue asks for first.

## Open questions

- A photo that fails after Add a piece has closed is still not mentioned. That
  needs new words, so it is not here.
