# Design: 311 auth landings

## Problem

Three places where the app decides what a runner sees by the wrong thing.
Log-in and sign-up show their forms to a runner who is already signed in
(#1386). "Email confirmed" offers the feed to a reader with no session
(#1259, Design 381, words approved by the owner 2026-11-30). And the pages
an emailed link opens are kept clear of the handle and terms gates by two
hand-written sets that nothing ties to the links we send (#1335).

## Approach

**Signed in, log-in and sign-up go on (#1386).** A plain decision in
`modules/auth/signed-in-landing.ts`: signed in, redirect to the carried
`redirect` (parsed again at the point of use, `returnPathSchema`) or
`/feed`; signed out, nothing. Both routes call it from `beforeLoad` with
`signedInQuery()`'s answer. It fires on arrival only (`cause !== "stay"`):
the log-in form's own success runs `router.invalidate()`, which re-runs
`beforeLoad` on the same route, and where a fresh sign-in lands stays the
form's decision (`landingAfterSignIn`, home when nothing was carried, the
door into onboarding). No `/login` route (owner, on #1386).

**"Email confirmed" chooses by the session (#1259).** `landingCopy` takes
`isSignedIn`. Signed in: as built. Signed out: body "Your address is
confirmed. Log in and your runs can go on the feed.", button "Log in" to
`/auth/login?redirect=/feed&prefill=true`. The address is kept beside the
URL, in session storage (`lib/browser/carried-email`, Au7's carry), when the
button is pressed; log-in reads it when `prefill` is set, as it does for
`carried`. The verify route reads the root loader's `signedIn` (the
session, never the link).

**One list of email-link landings (#1335).** `EMAIL_LINK_LANDINGS` in
`account/route-decisions.ts`, spread by `OPEN_WITHOUT_HANDLE` and
`OPEN_WHILE_BEHIND`. It adds the two that were missing,
`/account/deletion` and `/takedown/confirm`, and `/account/confirm-access`
as well. `OPEN_WHILE_BEHIND`'s comment is right: Settings › Account is
`/account/sign-in` (`$section`), and the comment now names that path.

```mermaid
flowchart LR
  A[/auth/login or /auth/signup/] -->|signed in, arriving| B{redirect ok?}
  B -->|yes| C[redirect]
  B -->|no| D[/feed]
  A -->|signed out| E[the form]
```

## Contract touches

- Schema changes needed: **none**
- New route files: none (`auth/login.tsx`, `auth/signup.tsx`,
  `account/verify.tsx` gain a line each)
- New bindings/queues/crons: **none**
- Screens: Au1/Au2 (signed-in branch), the confirm link's landing (381)

## Test plan

- `test/auth/signed-in-landing.test.ts` (unit): signed out no redirect;
  signed in to `redirect`, to `/feed` without one, to `/feed` for a hostile
  or auth-page one; `stay` never redirects.
- `test/auth/sign-in-search.test.ts` (unit, extend): `prefill` kept only as
  `true`.
- `test/modules/auth-page.dom.test.tsx` (dom, extend): `useCarriedEmail`
  reads the kept address with `prefill`, never on a plain visit.
- `test/account/account-pages.dom.test.tsx` (dom, extend): Email confirmed
  signed in vs signed out, its words, its link, the address kept on press.
- `test/account/route-decisions.test.ts` (unit, extend): every
  `EMAIL_LINK_LANDINGS` path passes both gates.
- `test/architecture/email-link-landings.test.ts` (source scan): every
  `${…origin}/<path>` built in `src/` is on `EMAIL_LINK_LANDINGS` or on an
  exempt list with its reason; every `${…origin}${…}` site is a known one.
- `e2e/auth/auth.journey.spec.ts` (journey, extend: a new auth gate): the
  landing's "Log in" arrives prefilled; a signed-in runner opening log-in
  lands on the feed.

## Issues

- Closes: #1386, #1259, #1335
- Opens: none yet

## Open questions

- **`/join?code=` (#1335's ruling): exempt, behind both gates, no owner
  ruling needed.** The gates act only on a signed-in runner, and a signed-in
  runner sent to sign-up now goes on to the feed (#1386), where the gates
  meet them anyway. Open or gated ends in the same place; gated is one
  hop shorter.
- `/feed`, not home, when log-in has no `redirect`: #1386 asks for it
  (coordinator, 2026-11-30). Home is where onboarding's door is, so an
  unfinished runner meets O1 the next time they open home, not here.
- The leaving gate keeps its own set (#1335 names the two others;
  coordinator, 2026-11-30).
- The landing's "Log in" sits under the signed-out frame's own "Log in"
  in the bar, as Design 381 draws it; the landing's alone fills the
  address and goes on to the feed.
