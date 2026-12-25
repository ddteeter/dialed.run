# Design: 428 the iOS tabs, the You list and a session that ends

> Lane 33b, wave 34. #1970 (FEAT-02a), stacked on 408's shell (#1953) and
> 415's slice (#1966). Plan: `docs/ios/workplan/08-screens.md`, "Root gates"
> and FEAT-02a. Words: `docs/design-deltas/round-73.md`, items 11 to 14, 26.

## Problem

The slice signs a runner in and shows the closet alone. There is no way to the
rest of the app or, from the closet, to sign out. A session that ends loses
what was typed, and a build too old for the server is not told so.

## Approach

`RootModel` stays the one thing that picks a screen. It gains the parts below,
in four PRs, so there is something to use after the first.

**1. The tabs.** Home becomes `AppShell`. A tab's page comes from one table in
`App/`, which each feature adds its screen to.

- Closet is 415's screen. The app opens on it until the Feed has a screen (#1975).
- You is item 11's list: five rows that open the website, then Sign out, for
  this iPhone or every device. Signing out every device needs
  `/v1/auth/sign-out-everywhere`, and "Signed in as" needs the username; both
  are on 33a's branch. Until they merge, the list has the first Sign out only.
- **Feed, Call and Log a run, until their screens are built,** open the
  website: the tab shows its title and one row with its own name and the
  arrow. That is scaffolding, in words the app already has.

**2. Whose runs, and a build too old.** The root tells `RunOwnership` (416)
what happened, as the table in #1970 says. It is an argument of its own, apart
from the step that removes the photos and the closet's copy.

- Sign-out calls `forgetAll()` first. If a step throws, the runner stays signed
  in and can press again, and `signedIn(as:)` shows what is left of their runs.
- Until #1972 wires the real store, `App/` passes `NoRunsYet`: no build notices
  runs, so there are none to hide.
- `hide()` ends before sign-in can be shown, so no new token can come first.
- A phone not unlocked yet throws, and is asked again at the front.
- Update required is asked of `GET /v1/meta` with the gate, and outranks it.
  With no answer, what the server last said holds, from the start on. If it
  never said, the app goes on, and stops if the answer then says too old. A page
  of the website that is open is not closed for it: it is asked again after.
- No answer from the server holds up a sign-in, a sign-out or a session that
  ends: `run()` acts on each change at once, and asks beside its loop.

**3. A session that ends in a form (S-12).** The root knows whether a form holds
something typed, through a value forms set.

- With something typed, the page stays and item 12's sheet lies over it. The
  email is the account's and can't be changed. After sign-in the form's own
  action runs again with the same key.
- With nothing typed, "What you typed is still here" would be untrue, so it is
  the ordinary Log in.
- The API's refusals each go to one place: `ProblemRoute`, a pure function.

**4. The website, from the ledger.** `WebPage` is checked against
`ios/parity/screens.json`: every screen that opens the web has its page. This is
#1969's step 6.

## The page's edges

A page scrolls under the clock, and under Log a run and the tab bar. Measured on
a test app, iPhone 17, iOS 26.5, default text size, as still pictures: the
label's lowest contrast with the pixels beside it. WCAG asks for 4.5.

| "Log a run", over                      | light: stripes | white | black | dark: stripes | white | black |
| -------------------------------------- | -------------- | ----- | ----- | ------------- | ----- | ----- |
| the system's default edge              | 1.5            | 19.2  | 15.8  | 7.4           | 1.1   | 15.4  |
| the default, the label held to the ink | 8.3            | 19.2  | 1.1   | 7.4           | 1.1   | 15.4  |
| the page's colour behind the label     | 11.8           | 17.6  | 19.7  | 11.9          | 17.9  | 15.9  |
| **the hard edge, which we use**        | 18.3           | 19.3  | 18.3  | 14.6          | 13.7  | 15.2  |

- **The hard edge** is one modifier on `Screen`, and keeps the button the
  system's. Apple's Layout page prefers it: "Instead of applying a solid or
  semi-opaque background color beneath controls, use a scroll edge effect".
- **At the top**, none of the system's edge styles covers the text on a screen
  whose bar is empty. `ScreenBar` puts the page's ground behind the clock there.
- **Under a pushed screen's title**, measured the same way, for the title "Run".
  The hard edge alone reads well over a photo, but at the largest text size a
  faint copy of the page's words shows behind the title. So `ScreenBar` adds the
  same ground there, behind the clock and the bar.

| the bar's title, over                | light: stripes | white | black | dark: stripes | white | black |
| ------------------------------------ | -------------- | ----- | ----- | ------------- | ----- | ----- |
| the system's default edge            | 1.7            | 18.8  | 21.0  | 9.0           | 1.8   | 20.0  |
| the hard edge alone                  | 15.5           | 19.1  | 15.2  | 16.8          | 15.9  | 19.9  |
| the bar filled, `.toolbarBackground` | 1.1            | 18.9  | 1.1   | 19.8          | 19.8  | 19.8  |
| **the hard edge and the ground**     | 18.9           | 18.9  | 18.9  | 19.8          | 19.8  | 19.8  |

## Contract touches

- Schema, bindings, `/v1`: **none**. New package or dependency: **none**.
- `ios/project.yml` (the owner's), if `App/` needs a package it does not list.

## Test plan

- `swift test`, at 100%: a test for each row and point of #1970's table, the
  same runner and then another after an expiry, the order of the calls, each
  gate, each `ProblemRoute`.
- Simulator, against stubs: each tab, You, the sheet with its draft, update
  required; audit, largest text, dark.
- Journey, against the local Worker: extend `SignInJourneyTests` with the tabs
  and Sign out. One account per gate in `FinishFirstScreenTests`.

## Issues

- Closes: #1970, with the fourth PR; and #1969's last step.

## Open questions

- **A web page opened from the app asks for sign-in once**, because the browser
  sheet has cookies of its own. If it asks each time, that is the owner's call.
- **The draft on disk** belongs to each form, and no form has one yet. The sheet
  keeps it in memory; #1974 and #1971 add the file.
- "Open TestFlight" opens the TestFlight app, not our page in it: the join link
  is never published.
