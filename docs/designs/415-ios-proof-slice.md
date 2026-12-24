# Design: 415 the iOS proof slice, signing in and the closet

## Problem

No screen of the app has been built the way the plan says, so nobody knows
whether the way works. This slice builds two, sign-in and the closet's list, all
the way through: logic, views, each kind of test, and the owner's review on an
iPhone (TEST-09, #1966).

## Approach

**What it shows**

| who                                | sees                                                         |
| ---------------------------------- | ------------------------------------------------------------ |
| nobody signed in                   | Log in (iOS-2 item 1), with no Google button                 |
| no username, or one taken away     | "Pick a username" (item 13)                                  |
| new terms, set-up, account leaving | the same layout, with that thing's words and page            |
| an address not confirmed yet       | the app, as on the website: it stops some writes, not a page |
| anyone else                        | the closet                                                   |

The closet is alone on the screen until the tabs and the You list come (#1970).
So the slice can sign out only from the item 13 screens.

**The root** (`RootModel`, in `Gates`) asks whether there is a session, then the
account gate, then whether set-up is finished.

- With no answer, the runner stays where they are. At a start that is the last
  answer, kept in a file, so no signal is not a way past the terms.
- A gate this build does not know counts as open. It could only be shown as a
  page with no words. The server still refuses what the gate forbids, and a gate
  that must stop everything raises the minimum version instead.
- Each change of session removes the photos, the closet's copy and the last
  answer before the next screen shows. A start with nobody signed in does it
  too, which finishes a sign-out the app was closed during.
- A phone not unlocked since it restarted cannot read its session. The app shows
  neither the closet nor sign-in, and asks again when it comes to the front.

**Log in** (`SignInModel`) checks nothing itself. The server refuses a value by
its field and a code, and the app has the website's sentence for each.

**The closet** (`ClosetModel` over `ClosetStore`, a protocol) shows the copy on the phone at
once, then the server's answer. When that fails it says why, how old the copy is,
and offers Try again. Its first screen has no filters, sort or badges, and leaves
retired pieces out; #1971 adds them. "Add a piece" opens the website, with the
arrow, until #1971's screen.

- The copy is one JSON file, left out of backups.
- The runner's units are read with the closet. When only they fail, the last ones
  are used; with none, the read fails, because a range drawn in the wrong degrees
  is worse than none.

**What the models depend on.** `SignInService`, `GateService`, `ClosetSource` and
`PhotoSource` are what the API client becomes. Tests use fakes; the app never
does.

**Shared with the website.** The closet's group order, the words for each kind of
piece, whole distances and the range a piece works at are golden vectors, so a
change on the website fails here.

## Contract touches

- Schema, routes, bindings, queues, crons, `/v1`: **none**. It calls
  `POST /v1/auth/sign-in/email`, `POST /v1/auth/sign-out`,
  `GET /v1/closet/pieces`, a piece's photo, `/v1/account/gate`,
  `/v1/account/onboarding` and `/v1/account/preferences`.
- No third-party package.

## Test plan

- macOS, at 100%: `SignInModelTests`, `RootModelTests`, `PhoneClosetStoreTests`,
  `ClosetModelTests`, `ClosetPieceTests`.
- Simulator, against stubs: each screen in every state above, with the
  accessibility audit, at the largest text size, dark, and with Reduce Motion.
- Journeys, against the local Worker: log in to the closet; a seeded session to a
  closet with one piece.
- The real app's times go in `docs/ios/testing.md`.
- The owner, on an iPhone with VoiceOver.

## Issues

- Part of #1966, the first part of #1970 and #1971.

## Open questions

- None yet. New wording goes to the owner in one batch, with the screens.
