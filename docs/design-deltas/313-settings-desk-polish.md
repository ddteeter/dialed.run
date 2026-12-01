## Built from round 65's 382 and 379 (wave 23, design 313)

**The outcome tag** (`OutcomeTag`, `src/ui/`). A word at MONO.xs, with no
fill, set beside the control that was pressed. It is teal when the press
worked. Teal as text is `--dialed-text` (T1), the colour the board draws.
The tag is hidden from screen readers, because the screen's one status
region already says the same thing, and that region stays. The tag is never
timed out: the next press on the page clears it, and so does leaving the
page.

- **NOT SAVED is ink (guess, Design 385, #1397).** Teal says that something
  worked, so a failure does not use it. 382 names the words but no colour.

**Settings › Privacy** (382, #1316; supersedes R54·166.3)

- **The hint.** Under the rule after WHO SEES NEW RUNS, before PUBLIC
  PROFILE, it reads "These switches save as you flip them." in TYPE.small
  `--quiet` (the board's ink-2, #4E4E44). The form keeps its Save.
- **The switches move as they are pressed**, and flip back if the save
  fails. Until now they were not optimistic (§4a). The line under each
  switch still follows the saved state.
- **SAVED** sits beside the switch, between its label and the switch,
  once its save lands. The page has one tag: flipping another switch moves
  it there. **NOT SAVED** sits in the same place when the save fails.
- **The band stays (guess, Design 385).** On a failure, NOT SAVED and §4a's
  "Not changed" band with Try again both show. Try again clears the tag
  until the retry lands.

**Every other saved switch (guess, Design 386, #1398).** Notifications'
"Email" and A3's totals switch share the component, so they move when
pressed and show the tag too. Each is the only switch on its surface, so
its tag stays until that switch is pressed again.

**Desk › Domains** (379, #1310)

- **Placement.** Its rail entry is after Codes, before Runners.
- **The heading.** "DENIED · N" (an `h2`, MONO.xs `--muted`, as Access's
  "Requests · N") sits over the list and names it.
- **The row's foot.** It reads "DENIED {date} · @operator", or
  "DENIED {date}" for a row with no named adder.
