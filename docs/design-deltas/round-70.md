## Answered in round 70 (imported 2026-12-06)

Design answered as `Round 70 Rulings.dc.html`, items 407–411. Every item is
in the board's table, and the board draws Edit's refused-photo band, Closet
C's rail and sort, Find's matches, the Account row and the read tokens'
create sheet, rows and replay. The board's text is the text of record.
Design took the owner's #438 notices as read: tokens may carry an optional
expiry (empty means never, amending Round 30 #6); a token's scope is
Everything or Shared and public only; making one asks for proof as Delete
account does; the recovery screens and the reset email list live tokens
without revoking them; and the API has no landing page, since its links go
to public /kit pages only. Every ruling is also a comment on its issue.

**Owner, 2026-12-06, on the words Design proposed:** 410's line and all of
411's copy are accepted as proposed (#1654, #1655).

**The closet**

- **407 · confirmed, drawn (#1649).** On Edit, an upload that is refused
  while the old photo stays gets a NoticeBand directly under the photo well,
  with the kicker PHOTO NOT CHANGED. Its sentence is the server's reason,
  then "Your old photo stays." It has no retry: picking another file is the
  retry. The fields are untouched. Add keeps Round 26 #4.
- **408 · confirmed (#1650).** SORT offers Group (the default) and Most
  dialed. Most dialed orders by dialed share, high to low, with unjudged
  pieces last and retired pieces after active ones. A tie for the top share
  gives no MOST DIALED badge. RETIRE? needs `[5]` or more judged runs,
  `[25%]` or less dialed, and `[3]` or more runs off in the same direction.
  Without script, SORT is a GET form with Apply, as WORKS AT is. Both badges
  are pills beside the tile's tags.
- **409 · confirmed, drawn (#1651).** TYPE sits directly under GROUP, before
  WORKS AT, and only once a GROUP is set. It lists only the types present,
  with counts, and is absent when nothing in the group is typed. A tile with
  no photo reads its type word in place of the category.

**Places**

- **410 · changed, drawn (#1654).** Find shows up to `[5]` rows in its
  existing band. Cities in the browser's time zone come first, then the
  rest by population. A row reads the name in bold, then "Region ·
  Country", and has its own Use this. A sixth match adds a line under the
  rows: "More places match. Add a state or country, like “Portland,
  Maine”."

**Read tokens (411, #1655)**

1. **Expiry field.** Label EXPIRES · OPTIONAL. Hint "Leave it empty and it
   never expires." Error "Pick a day after today."
2. **Scope.** Label WHAT IT CAN READ. Everything: "All your runs, kit and
   closet, private runs included." Shared and public only: "Only runs
   you’ve shared or made public, and the pieces on them. No run titles."
3. **Proof.** Password, as Delete account: label YOUR PASSWORD, hint "A
   token reads your runs, so we check it’s you." A wrong one: "That password
   isn’t right." Google: "Sign in with Google again to make a token.", with
   the button "Continue with Google".
4. **A row's expiry.** "MADE SEP 12 · USED OCT 2 · EXPIRES MAR 1". An
   expired token reads "… · EXPIRED NOV 1" in the warning ink, and stays
   until Revoke. A token never used reads "USED NEVER". A date in another
   year adds the year: "EXPIRES MAR 1, 2028".
5. **Shown-once line.** "BIGLONGRUN BUILD · SHARED ONLY · EXPIRES MAR 1".
   Everything reads "· EVERYTHING". No expiry adds nothing.
6. **Replay.** Kicker ALREADY MADE. "This token was made, but we can’t show
   it again. We only keep a fingerprint of it. If you didn’t copy it, revoke
   it and make another." Buttons "Revoke and make another" and "Done".
7. **Created email.** Subject "A read token was made on your account".
   Lines: Name, Reads, Made (date and time), Expires ("Never" or the date),
   and the link "This wasn’t me — revoke it".
8. **Recovery lists.** Heading "Tokens that still work", then "These keep
   reading your runs. Revoke any you don’t know." A row reads "BigLongRun
   build · Shared and public only · used Oct 2". The reset email has the
   same heading and rows, plus "Revoke them in Settings › Account › API
   tokens."
9. **Reopen email.** "Your read tokens work again. Revoke any you don’t need
   in Settings › Account › API tokens."
10. **API error titles.** Missing or unknown: "No token, or one we don’t
    know." Expired: "This token expired." Closed or being deleted: "This
    account is closed." Not found: "Nothing here." Method: "This API only
    reads." Rate: "Too many requests. Try again in a minute." Parameter:
    "{name} isn’t a value we can read." Conditions: "Conditions aren’t
    available right now." Unexpected: "Something broke on our side."
    Revoked (Round 30): "This token was revoked."
11. **Export README.** "tokens.csv — your read tokens: name, scope,
    created_at, last_used_at, expires_at, revoked_at. The tokens themselves
    are never kept, so they aren’t here."
12. **The Account row.** "API tokens", after Password and before Sign out
    everywhere. Its value is the live count, "2 LIVE ›", or "None ›" with
    none. Expired and revoked tokens aren't counted. It opens the API tokens
    page (6b).
