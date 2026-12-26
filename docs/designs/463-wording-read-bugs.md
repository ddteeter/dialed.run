# Design: 463 two bugs from the wording read

> Wave 34. #2298 and a garment photo's failed upload, both found by reading on
> 2026-12-24. Each starts from a test that fails on the code as it was. One
> branch on top of design 462's, a commit per bug. Neither needs a new sentence.

## Problem

Two places where the runner is told something the app does not mean.

## Approach

**#2298, a reload of Strava's callback page.** The callback's first load clears
the state cookie, so a reload has no state to compare and `stravaCallbackOutcome`
refuses it as an expired link. The page draws every refusal as "Strava isn't
connected. Nothing changed.", which is false for the runner who connected a
moment ago. `connectFromCallback` now reads `isStravaConnected` when the callback
is refused with no state cookie, and answers a connected runner `{ ok: true }`,
the receipt the first load drew. The read sits ahead of `countExchange`, so a
reload spends none of the hour's exchanges and calls Strava for nothing. A runner
who is not connected gets the refusal as before. So does a connected runner whose
new try was turned down or is not this browser's (onboarding's last page offers
Connect to anyone): the cookie is there, so it is no reload.

**A garment photo's failed upload.** `uploadPhotoFromForm` answers a failed
upload with a sentence for the runner. The sentences this file writes are a
`PhotoValidationError`'s and the not-found one, and those go through as they are.
Every other failure now gets the fallback `reasonFrom` already had, "Photo upload
failed.", and is reported with the runner, the piece and the surface (law 7), as
`importFailureReason` does for a run file. A photo whose pixels will not decode is
the file's fault, not ours: it is refused with the same sentence and not reported.
The form takes its reporter as a
parameter, the way `uploadItemPhoto` and `removeItemPhoto` do.

## Wording

None new. "Strava connected." and "Photo upload failed." are in the code today.

## Contract touches

None.

## Test plan

Vitest, worker project.

- `test/runs/strava-oauth.test.ts`: a callback with no state, after a connect,
  answers connected with one exchange in all; the same callback for a runner who
  is not connected is still refused.
- `test/closet/photos.test.ts`: a batch that fails with its own error answers
  the fallback and is reported once with its context; a refused file and a piece
  that is not the runner's keep their sentences and report nothing;
  `reasonFrom` on each kind.

## Issues

Closes #2298.

## Open questions

Three more from the same read wait for the owner's wording or call and are not
built here: #2299, #2300 and #2301.
