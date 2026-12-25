# Design: #2310 Signing out does not wait for the browser sheet

## Problem

After a sign-out the app showed an empty screen until iOS had cleared what the
browser sheet keeps of the website. Apple does not say how long that takes, and
gives no error. On CI two sign-outs of four took longer than five seconds.

## Approach

Only a page of the website depends on the clearing, so only a page waits for it.

- `WebsiteDoor` (`DialedDesignCore`) is open, waiting, or late. The app root
  forgets through it, which returns at once, and Log in shows.
- A page asked for meanwhile opens its sheet at once: `[Getting the website
ready.]`, with Close. The page then opens by itself.
- After ten seconds the sheet says "The website isn't ready yet. Try again in a
  moment.", with Try again and Close. Try again clears again. An answer that
  comes late still opens the page. VoiceOver is told both sentences.
- A clearing counts only for the sign-out it began after, and begins once an
  open page has closed.
- A file beside the gate's own is there from the sign-out until the clearing is
  done. A start that finds it clears again, whoever is signed in.
- `Website` holds the address and the door together in the environment, so a
  page cannot be opened from the address alone.

## Contract touches

- Schema, routes, bindings: **none**
- Screens: the browser sheet, for every screen that opens a page

## Test plan

- `WebsiteDoorTests` (package): shut until cleared; cleared again after a start
  that was cut short; an earlier clearing opens nothing; ten seconds; Try again;
  an open page.
- `CompositionRootTests` (hosted): Log in shows while the clearing has not
  answered; the data goes with the rest of what is kept.
- `SignInScreenTests` (UI): both sentences, Try again and Close, on the stub
  scenario `websiteStaysShut`. It is a UI test because the sheet is the system's.
- `WebsiteJourneyTests`, unchanged: the second runner is asked to log in on the
  website.

## Issues

- Relates to #2310, whose longer waits are a change of their own.

## Open questions

None.
