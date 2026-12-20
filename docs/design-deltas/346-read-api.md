## Built for the read API's host (wave 29, design 346)

**Round 70's API error titles are built word for word** (#1655, Design
411), in `src/lib/contracts/api-v1/problems.ts`, with one change:

- **The 400 (`INVALID_REQUEST`).** Round 70 #10 words it "{name} isn’t a
  value we can read." An RFC 9457 title is the same for every
  occurrence of its type, so the title is fixed, "That isn’t a value we
  can read.", and the name goes in the problem's `detail`, only for a
  parameter the operation declares. An unknown parameter gets the title
  alone, so the API never echoes a name the caller made up (owner,
  2026-12-07, on #1655).

## Built for Settings › Account › API tokens (wave 29, design 346, PR 3)

Round 30 #6 draws the screen, and Round 70 #411 (owner, 2026-12-06)
gives the words the boards lacked. Built to both, with these
differences and placeholders:

- **The email (411.7) is sent in Round 30 #6f's frame.** Its body is
  the subject's sentence, then 6f's "If that was you, there's nothing to
  do." Then come 411.7's Name, Reads, Made and Expires lines, one to a
  line. The button reads "This wasn’t me — revoke it", and the foot
  reads "It asks before it revokes the token. Then change your
  password." 6f's foot, "That revokes the token straight away", would
  be untrue, because the link opens a confirm (the round 27 emails rule,
  which 6f itself cites). That also narrows D-104's "a link that revokes
  it".
- **"This wasn't me" lands on API tokens, not Account.** 6f says it
  shows Account after the revoke, with "Revoked. Change your password
  next." It shows the tokens page, where the revoke happened, and the
  status says "Revoked {name}. Change your password next." An id that
  is not one of the runner's own live tokens opens nothing and names
  nothing.
- **What a row says a token reads.** 6b drew `[INCLUDES PRIVATE]` in ink
  and `SHARED ONLY` in `--muted`. With 411.2's scopes, Everything is
  bracketed in ink, `[EVERYTHING]`, because it is the one to notice, and
  Shared and public only is `SHARED ONLY`, muted (411.5's short word).
- **An expired row's "warning ink" is `--cold-text`.** No token is
  named for warning, and `--cold-text` is the ink a stop already uses
  (Revoke, Delete).
- **A failed revoke bands inside the confirm, not the row.** 6b puts
  NOT REVOKED in the row, but 6e opens a confirm first. The confirm stays
  open with the band and Try again (`ConfirmSheet`), as every other
  destructive confirm does.
- **The replay sheet's heading is the token's name**, under 411.6's
  ALREADY MADE kicker, since the board names no heading.
- **The Account row's value (411.12)** is the count in mono, `2 LIVE`, or
  "None", with the chevron (a row that goes somewhere, R55·182.1).
- **Behind on the terms**, Account's read-only page gains an "API
  tokens" link (D-103: the list shows and Revoke works). It sits after
  the read-only rows and before Sign out everywhere.
- **Placeholders (design 346):** the name's too-long error, "Keep the
  name to 40 characters."; the day limit, "You’ve made 10 tokens today.
  Make another tomorrow."; Copy's announcements, "Token copied." and
  "Not copied. The token is selected: copy it yourself."; the export
  sheet's column notes in `tokens.csv` (411.11 gives only the README
  line).

## Built for the gate, the closet and the recovery screens (wave 29, design 346, PR 4)

Round 70 #411.8 words the recovery lists; these are built to it. The
rest is placeholders, listed on #1655 for Design:

- **An account with no password makes no token for now** (owner,
  2026-12-11). API tokens shows the owner's line, "Accounts that sign in
  with Google can’t make a token yet. We’re working on it.", in place of
  Create, and before the terms hint or the cap's. Its tokens still list
  and still revoke. The Create sheet always asks for the password, so
  Round 70 #411's "Continue with Google" step is not built.
- **The reset done screen's line** (owner, 2026-12-11: a placeholder):
  "Any read tokens you made still work. Revoke ones you don’t know in
  Settings › Account › API tokens", the last words a link that signs in
  first.
- **A revoke the signed-in account holds no such token for** bands NOT
  REVOKED with "That token isn’t on the account you’re signed in to.",
  in the confirm and on ALREADY MADE.
- **ALREADY MADE for a token revoked since** adds "Revoked {day}" to its
  facts line, as an expired row says "Expired {day}".
- **Create can't be closed while it is out**: the ✕ is held, as a
  locked sheet's is, until Create answers.

## The emailed link for an account with no password (design 346, the token-link PR)

The owner worded every line (2026-12-13). The composition is built from
the page's existing pieces and waits on Design under #1740:

- **The ask** replaces the line above, in Create's place: "Accounts that
  sign in with Google confirm by email. We’ll send a link to {address}.
  It works once, within the hour." in `text-small text-muted`, and an
  outline pill, "Email me a link". Sent, the pill gives way to "Check
  your email. The link works once, within the hour." in `text-small
text-ink`. Past the hour's sends, the control-failure band reads NOT
  SENT with "That's 5 links this hour. You can send another at {time}.",
  as a confirm link's resend does. The terms hint and the cap's line
  still come first.
- **A spent or run-out link** says "That link has been used or has run
  out. Send another from API tokens." above the ask, in `text-small
text-cold-text`; Create's sheet bands it the same if the link runs out
  while it is open.
- **A live link** opens Create on arrival, with no password field.
- **The emails:** "Your link to make a read token", with a "Make a read
  token" button; the made-token email's foot, for an account with no
  password, ends "Then sign out everywhere."

## Built for the run endpoints (wave 31, design 346, PR 5)

No screen changes. These are what the API answers that designs 130 and
346 left open, as built:

- **A "Shared and public only" token reads what another runner sees**
  (owner, 2026-12-18; revises design 346's scope table, which held back
  the title alone). Under `shared_and_public` a run has no `title`, no
  `effort` and no `flag` on a kit's piece: on a shared kit the app shows
  those to its own runner and no one else. An `everything` token reads
  all three. A page that wants flags or effort uses an `everything`
  token.
- **The same token reads no moving time, no climb and no band the runner
  set** (owner, 2026-12-19). Under `shared_and_public` a run's `movingS`
  and `elevation` are always `null`, and its `band` is the weather's at
  the run or `null`: the app shows another runner those two measures
  only on the open web's kit page, and never a band a runner set. An
  `everything` token reads all of them.
- **The band list is wider than the Set conditions sheet's twelve**
  (owner, 2026-12-15, on #438): `/v1/bands` lists every 5 °C band from
  −60 °C to 60 °C, because an observed feels-like is not held to the
  sheet's range. A band's id is its range in Celsius, `0-5c`,
  `-20--15c`. A reading outside the list has no band.
- **No band has a guide yet**, so every band answers `guidePublished:
false` and `guideUrl: null` until the guides exist.
- **A verdict's wire words** are design 130's: `way_cold`, `a_bit_cold`,
  `dialed`, `a_bit_warm`, `way_warm`. They are the API's own, not the
  stored tokens and not the screens' words.
- **A distance is answered in both units, to two places**
  (`{ mi: 6.21, km: 10 }`), and an elevation in whole metres and whole
  feet. The API does not know the caller's units, so it answers both.
- **`startedAt` carries the run's own offset** when its zone is known
  (`2026-03-03T06:42:00-05:00`), and is UTC (`…Z`) when it is not.
- **Placeholders:** none. The problem titles are Round 70's, built in
  PR 2.
