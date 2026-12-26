## Built for the accepted wording (wave 34, design 464)

Words and numbers the owner chose on 2026-12-24 where a board draws something
else. Each names the board, what it draws and what is built.

- **A2's and A3's band history card, the heading (round 25).** The board draws
  the run's sky after the range, `LAST 3 IN 38–46° DAMP` on A2 and
  `BEFORE, IN 38–46° DAMP` on A3. The card's rows match the temperature only,
  so dry and wet runs sat under one sky word; the owner ruled to drop it. The
  heading is the range alone, "Last 3 in 38–46°" and "Before, in 38–46°", and
  each row keeps its own sky.
- **C1b, the borrowed Call's field (Round 62).** The board's "You've logged 0
  runs above 72°. This comes from Denver runners at 84°, not from you." is no
  longer kept for a Call a cohort share is behind (design 461 kept it). With a
  forecast every borrowed Call says "No verdicts from you yet for an hour like
  this." and then where the kit came from: "This comes from runners in your
  climate, not from you.", other runners, or the closet's estimated ranges. It
  names no band, so it has one form, drawn and said.
- **E1v1 Following empty (round 22).** The board's two lines, "Nobody you
  follow has posted yet." and "Follow runners you already know by their
  username.", are "You don’t follow anyone yet." and "Know a runner’s
  username? Find them and follow." With follows, the lead goes and only "The
  runners you follow haven’t shared a run yet." stays, the line the board's
  note gives for that case.
- **A1 Parse failed (Round 22).** The board's "MORNING_RUN.GPX has no track in
  it. Export the run again." is "We couldn't find a run in this file. Export
  it again, or enter the run by hand." The sentence names no file: the drop
  zone above it shows the name.
- **O3, the tap list (design round 6).** "Enough to start" appears at three
  pieces, not six, as How it works and the empty closet say. It is still
  advice, not a gate.
- **C, the generic nudge.** The board gives only the plural. One generic piece
  reads "1 of 15 pieces is still generic. Name it if you reach for it."
- **S2a, the bell's name (round 26 #9).** With a number the bell is heard
  "Notifications, 3 runs need a verdict", and "Notifications, 1 run needs a
  verdict" for one, since the number counts runs waiting however old. The dot
  keeps "Notifications, 3 new".
- **R1, manual entry's button.** The board's "Next · pick the outfit" is "Next
  · pick your kit".
- **C0a, the Call with no forecast (Round 63 · 371).** The board has one
  sentence for every Call with no forecast. A runner with no place never gets
  one, so theirs reads "We don't know where you run, so there's no forecast.
  This Call comes from all your runs.", with an "Add where you run" link under
  it, to How you run: the link a run with no place already offers (Round 62 ·
  354). No board draws the link here. A forecast that failed keeps the
  board's sentence.
- **Add a piece, "Paste several links" (Round 66 · 390.1).** With drafts
  waiting the link names them, "Paste several links · 3 drafts", in the
  drafts list's own words. The board draws the link alone.
- **Delete account, Google's confirmation (ACC-9).** No board draws Google
  failing here. The band opens "Not confirmed" and says "Google didn't answer.
  Try again.", with no offer of an email form the sheet does not have.
- **Sentences reworded where nothing else changed.** The conformance specs hold
  each to the board's old sentence and to the built one
  (`e2e/support/reworded.ts`), so a board that is redrawn is noticed.

  | board                              | draws                                                                   | built                                                                   |
  | ---------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------- |
  | A2 No suggestion (round 22)        | After a few runs here, we'll suggest it.                                | We'll suggest a kit next time the weather is like this.                 |
  | A3 Noted, nothing moved (round 21) | No weather came with this run, so no band record moved.                 | The Call can't use this run without weather.                            |
  | Au4, Au6 (rounds 22 and 33)        | Not signed in                                                           | Not logged in                                                           |
  | Au7 (round 22)                     | You were signed out                                                     | You were logged out                                                     |
  | Au4, X2 (round 22)                 | Our end failed.                                                         | We had a problem on our end.                                            |
  | X1 Not found (round 22)            | or it's an entry its runner has made private.                           | or its runner made it private.                                          |
  | D, the retire sheet (round 22)     | It leaves the closet and the picker.                                    | It leaves your closet and won't show when you pick a kit.               |
  | Y Delete with runs (round 26)      | Retiring takes it out of the picker and keeps everything it taught you. | Retire it and it won't show when you pick a kit, but its history stays. |
  | Y Delete with runs (round 26)      | Every entry and verdict                                                 | Every run and verdict                                                   |
  | F Photo failed (round 26)          | Garment saved, photo didn't. Try again?                                 | Your piece is saved, but the photo didn't upload.                       |
  | E2-lite No matches (round 22)      | Your own record in this band                                            | Your own record in these temps                                          |
  | E2-lite Location denied (round 22) | Location is off.                                                        | We couldn't get your location.                                          |
  | R, a run before its kit (round 22) | this run can't teach your closet anything.                              | the Call can't use this run.                                            |
