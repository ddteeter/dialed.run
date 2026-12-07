# Design: 347 the fresh-key tests wait for the failure's focus (`flake-pair`)

## Problem

Two dom tests fail now and then on a loaded machine and have cost several
push preflights: ChangeEmail's "sends a fresh key once the address is edited
after a failure" (#1569) and the Desk's "sends a fresh key once the form is
edited after a failure" (#1623). Both pass when run alone on a quiet machine.

## Cause, measured

After a failed send, `useFormSubmit` moves focus to Try again
`DURATION.instant` (90 ms) after the band shows (`src/ui/use-form-submit.ts`,
the `catch`; `docs/product.md` §Forms & failure: "Announce, then move").
Both tests wait only for the button to appear, then clear a field and type.
On a quiet machine the typing finishes inside the 90 ms. On a loaded one it
does not, and when focus moves every key after it goes to the button:

- ChangeEmail: the address is cut short, the schema refuses it, and the
  second send never happens ("called 2 times, but got 1").
- The Desk: the confirm reads `Deny secon…`, so "Deny second.example" is not
  found.

This is the cause #1375 found for the Desk's Cancel test, which was fixed by
waiting for the focus. The fix was not carried to the tests beside it.

**Proof.** With `userEvent.setup({ delay: 15 })` (each key 15 ms apart, so
typing outlasts the 90 ms on any machine), both tests fail every run with the
logged errors. So does a third with the same shape, the Desk's "sends a fresh
key once the reason is edited after a failure": its typed space presses Try
again. #1375's test, which waits, passes. With the fix, all of them pass at
the same delay.

## Approach

Test-only. Each test waits until Try again has focus, which is what a runner
sees, before it edits. The Desk's test file gets `settledTryAgain()`, used by
its three tests, #1375's included. ChangeEmail's test waits inline. No
timeout changes.

Production is unchanged: the contract moves focus to Try again on a failure,
and the tests now type after that move, as a person would.

A scan of `test/` for a typing step right after a Try again appears found no
other instance.

## Contract touches

None: no schema, routes, bindings or screens.

## Test plan

The two files pass on their own and in `--project ui`. The probe above was
run before and after the fix, and is not committed.

## Issues

- Closes: #1569, #1623.

## Open questions

None.
