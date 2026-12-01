## Built for safety and auth replays (wave 22, design 307)

Two states no board draws, each from parts already built.

**Desk › Codes** (`/desk/codes`, #1347)

- **Undo is busy until the revoke is back.** A row is held with REVOKED
  and Undo from the press of Revoke. Until the reload brings the revoke's
  time, which the restore is held to, Undo wears `inFlight`
  (`aria-disabled`, `aria-busy`), and a press does nothing. Then it is
  the Undo round 29 #5 draws. The coordinator took the guess (2026-11-30);
  it goes to the next Design round if Design needs to rule on it.

**Desk › Domains** (`/desk/domains`, #1312)

- **A public suffix is refused on the Domain field** after its confirm,
  in the field's own error band: "co.uk is an ending many sites share.
  Enter the site's own domain." The words are the owner's (2026-11-30,
  on #1312). The confirm still names the site, as for any other, because
  the check is the server's: the list it reads stays out of the browser.
