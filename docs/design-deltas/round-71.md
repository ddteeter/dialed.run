## Answered in round 71 (imported 2026-12-09)

Design answered as `Round 71 Rulings.dc.html`, items 412–429: the drawn
copy the screen-reader audit (design 362) could not change on its own, and
the three marked guesses on the Call tab (design 365). Every item is in the
board's table, and the board draws 412's search under a filter, 414's
launcher, 420's receipt, C0b in both of 427's states with 429's credit, and
428's hour sheet. The board's text is the text of record. Every ruling is
also a comment on its issue, and the owner's answers on the edges the
rulings left open are comments there too (recorded under "Where it was built" below).

**Notices**

- **Sign out every device (#1637).** The every-device sign-out row is named
  "Sign out every device": its visible text begins "Sign out", and its lines
  are its description. Overrides Round 52.
- **Heard-only fixes.** Fixes that change only what a reader hears, with
  nothing drawn, are the owner's to rule. Later rounds draw them if the
  owner picks any for that.
- **D-144 on the rungs.** Applied in 429.

**Sign-in and Create account**

- **421 · changed (#1690).** A refusal on Create account opens "Not
  created. One field needs a fix.", matching the page's Google refusals.
  Sign-in keeps "Not signed in".
- **422 · changed (#1691).** The totals line reads "Your runs count,
  without your name, in anonymous totals like the weather guides. You can
  turn that off in Settings." It drops "on dialed.run": the visitor is
  already on it.

**Settings and onboarding**

- **425 · confirmed (#1694).** The unit choices keep their drawn symbols
  and are heard as "Fahrenheit", "Celsius", "miles" and "kilometres". The
  spelling follows the runner's locale: "kilometers" in en-US.
- **426 · changed (#1695).** The Password row's value is a state, like the
  other rows: "Set" when a password exists, "Not set · Google sign-in" when
  the account has only Google. The row still ends in "Change" (or "Set
  one").

**The closet**

- **415 · changed (#1684).** A refused product link reads "That link isn’t
  allowed here. Remove it to save the rest." It drops "use the shop’s own
  page", which implies a reason, and that page may be refused too.
- **416 · changed (#1685).** The correction sheet's legend is "What’s
  wrong?", and its error summary "Choose what’s wrong."
- **423 · changed (#1692).** The retired switch is named "Show retired (N)"
  at every width. The phone keeps drawing "Retired (N)". Amends R54·166.3.
- **424 · changed (#1693).** The delete sheet reads "Its record in N
  temperature bands", and "1 temperature band" for one.

**Logging a run**

- **417 · confirmed (#1686).** Nothing drawn changes. The verdict backlog's
  Use is described by its "Same as …?" line, and Pick is heard "Pick a
  kit".
- **418 · changed (#1687).** While the start-time row is open, ParsedCard's
  note reads "Never typed by hand. Set the start and we’ll get the weather
  for it." It returns to #1128's line when the row closes.
- **420 · changed, drawn (#1689).** The duplicate-file receipt reads "Wrong
  file?", then its own secondary button "Choose another file", which opens
  the same picker as REPLACE. No "tap", no "above".

**The Desk**

- **412 · changed, drawn (#1681).** A runner search under a filter that
  finds no one reads ‘No runner in Flagged matches "q".’, then the link
  "Search all runners", which keeps the query and sets All. The handle and
  email hint shows only under All. "Nobody in {Filter}." stays for an empty
  filter with no query.
- **413 · changed (#1682).** A copyright hold's closing line names its
  subject: "Case over. The photo is back." or "Case over. The photo is
  deleted."
- **419 · changed (#1688).** The quarantine record is drawn "reported to
  NCMEC {date} · report E…". The dot is hidden from screen readers, and the
  number is heard "report number E…".

**The shell**

- **414 · changed, drawn (#1683).** The run launcher has one word, Log. The
  top bar draws "+ Log a run" and the tab bar "+ Log", and both are named
  "Log a run". Amends Round 15.

**The Call**

- **427 · changed (#1696).** The build is right, and Round 69's board drew
  a stray line. C0b always carries 362's count, and its line "Verdicts
  count on runs with conditions. Yours so far have none." only when
  verdicts exist and none count. Otherwise it has no last line.
- **428 · changed, drawn (#1697).** The hour sheet is titled "When", with
  ✕. A TODAY / TOMORROW segment, then the rows USUAL · 6:15 AM, NOW and
  OTHER TIME. The default is the usual start's next occurrence. NOW stays
  drawn on TOMORROW but is disabled ("Today only"), so the rows don't
  jump. OTHER TIME is a native select of quarter hours, 4:00 AM–10:00 PM.
  "Show this hour" applies and closes.
- **429 · drawn (#1698).** "Weather data provided by Visual Crossing",
  linked, in TYPE.small, muted and not mono, directly under the last rung
  and before "Log a run". The same on C0a's YOUR COVERAGE.

**Where it was built**

**412–426: lane 29c, #1715, #1730, #1735 and #1755.** The screen-reader
audit's four PRs; the drawn changes are in #1755, and the every-device
sign-out name in #1715. The owner's calls on the edges, 2026-12-09:

- **413:** an entry hold takes the same line with its own subject, "Case
  over. The entry is back." / "Case over. The entry is deleted." The photo
  forms stay as ruled.
- **414:** A1's h1 is "Log a run" too, one name everywhere. The top bar's
  pill stays pink; the ruling's text does not change it.
- **421:** every refusal band on Create account opens "Not created",
  server and network failures included. The Turnstile band keeps "Not
  sent.", since nothing was sent (Round 27 #12). The signup_disabled and
  Google-not-linked bands follow the page they are on, so on Create account
  they open "Not created".
- **425:** no locale is guessed yet, so the unit words keep "kilometre".
  Following the runner's locale is #1727.
- **426:** "Set" ships for an account with a password. A Google-only
  account keeps no Password row until it can set a first password (#1725).

**427–429: lane 29b, #1742** (design 365). One guess against the board,
from `docs/designs/365-call-rulings.md`: USUAL's time is a mono note inside
its row, since it is a measured value, and "Today only" is NOW's hint under
its word, inside the label so it is heard with it, where the board draws
both values at the row's right in sans. It waits for Design if the owner
wants the board's placement.

**Conformance specs that map pre-Round-71 words.** Two boards were drawn
before Round 71 changed their words, and their specs map the old words to
the ruled ones: `e2e/conformance/system-states.conformance.spec.ts` (X3's
tab "+ ADD" is "+", "LOG") and
`e2e/conformance/closet-round26.conformance.spec.ts` (Y's "4 bands" is "4
temperature bands"). Drop each mapping if Design redraws its board.

**Kept by ruling, an open point.** The unit segments are drawn "°F °C" and
"MI KM" but named "Fahrenheit", "Celsius", "miles" and "kilometres", so a
name does not contain its visible label (WCAG 2.5.3, label in name, which
speech control relies on). 425 ruled the words; whether the names should
also carry the symbols is open.
