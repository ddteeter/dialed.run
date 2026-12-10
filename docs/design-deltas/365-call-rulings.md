## Built for Round 71's Call rulings (wave 29, design 365)

**427, C0b's last line** (#1696): built as ruled before the ruling. The
card ends on its count, and carries 362's line only when verdicts exist
and none count.

**428, the hour sheet** (#1697), as drawn:

- Titled "When", with the sheet's ✕. TODAY / TOMORROW are a segment in
  MONO.xs, as the effort segment is.
- One radio group of rows in one card: USUAL, NOW, OTHER TIME, their
  words in MONO.sm. NOW stays on TOMORROW, `aria-disabled` and muted,
  and a pick on it is not passed on. OTHER TIME's native select of
  quarter hours from 4:00 AM to 10:00 PM sits at its row's right, and
  reads "Pick" until a time is chosen.
- "Show this hour" asks and closes.

**Built to the contracts where the board was silent, or a guess:**

- USUAL's time is the row's note in MONO.md at its right, inside the
  label, so it is heard with the row. The board draws it in sans, but a
  clock is a measured value.
- "Today only" sits under NOW as its hint, TYPE.small muted, inside the
  label so it is heard with NOW. The board draws it at the row's right.
- Choosing a time checks OTHER TIME. Checking OTHER TIME with no time
  chosen sets the hour on show, held to the list's ends, so "Show this
  hour" always has a time. While another row is checked, the select
  reads "Pick".
- With no usual start, the rows are NOW and OTHER TIME. Above the
  threshold a runner always has one, so this is a guard.

**429, YOUR COVERAGE's credit** (#1698): "Weather data provided by Visual
Crossing", linked, at TYPE.small, muted, not mono, directly under the
last rung and before "Log a run", in C0a and C0b. Every other screen's
sentence credit stays TYPE.micro.
