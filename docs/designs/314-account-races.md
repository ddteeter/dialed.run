# Design: 314 account and email races (wave 23, lane 23d)

## Problem

An owed email still goes after the state it describes has been reversed:
a reopen email to an account closed again, "delete scheduled" after Keep,
"Strava disconnected" after a reconnect, an invite after Revoke (#1334).
Four races in account deletion and the Desk: the age email names a date
the row no longer holds (#1377), an in-flight Keep deletes an age
closure's deletion (#1378), a deletion link claimed after a Reopen goes to
an open account (#1379), and a second operator's Undo restores a revoke
they did not make (#1380). And no check asks each POST how a late
duplicate is made harmless (#1376).

## Approach

- **StillTrue for each email kind (#1334).** `lib/contracts/email.ts` gets
  `STILL_TRUE_OF: Record<EmailKind, "always" | StillTrue>`, beside
  `PREFERENCE_OF`, so a new kind doesn't compile until its author says
  whether it can go stale. `StillTrue` is a name (`account-closed`,
  `account-open`, `deletion-pending`, `strava-disconnected`,
  `invite-unrevoked`, `reminder-owed`), since contracts are isomorphic. The
  reads live in `ops/owed-email`, in a `Record<StillTrue, …>` (exhaustive
  too), and `emailHandler` asks before it sends. If the state no longer
  holds, the email settles as a skipped send does. The existing reminder
  check becomes the `reminder-owed` row. Each read is one statement on a
  unique key. `ops` can't import `account` (`account` imports
  `ops/owed-email`), so the reads are on the tables.
- **A generation where state alone isn't enough.** A deletion request,
  then Keep, then a new request, leaves two rows on two keys. "A deletion
  is pending" holds for both, so the first would name the wrong day. The
  `email` outbox payload gets an optional `generation` (law 9: a new field
  is optional, and old rows check state alone). Both `deletion_scheduled`
  sites pass `purgeAfter`, and the read becomes `purge_after = generation`.
  The ban and reopen emails need no generation: a second debt on the same
  key takes the row over and its fast path sends the newer payload, so
  only state matters at drain. Their owing sites (`bans.ts`,
  `deauthorize.ts`) are unchanged.
- **The age email's date (#1377).** The issue proposes two conditional
  debts on one key, but that means changing `banUserAction`
  (`safety/functions.ts`, not this lane's). Instead, `ageClosure`'s writes
  hold to what its read saw, as design 307's presses do. If a row was
  pending, an `UPDATE … SET closed_under_18_at` where `purge_after` is the
  date read. If none was, an `INSERT … ON CONFLICT DO NOTHING` of the
  fresh row. Both are `guarded`, and a miss fails the ban's `runGuarded`
  batch, so nothing lands. The Desk reloads (`router.invalidate`) and shows
  the account still open, so the operator presses again. The email's day
  is then always the row's.
- **Keep holds to the runner's own deletion (#1378).** `keepAccount`
  deletes only `cause = 'asked' AND closed_under_18_at IS NULL`, as well as
  unstarted. An age closure's row stays, and the answer is `too-late`.
- **The deletion link holds to the closure (#1379).** `closedAccountOf`
  also returns `bannedAt`. `claimFreshEmailLink` takes an optional `while`
  (SQL): an `INSERT … SELECT … WHERE`, with the same condition on its
  conflict update. `sendDeletionLink` passes `banned_at = <seen>`. A Reopen
  in between (which deletes the links) or a new closure makes the claim
  write nothing (REFUSED). A link only exists while its closure does, so
  the spend needs no change.
- **Undo only for this press's revoke (#1380).** `revokeInviteCode`
  returns `{ revokedAt }` when it wrote, and `{ revokedAt: undefined }`
  when the code was already revoked. `revokeInviteCodeFn` passes that on.
  `DeskCodes.tsx` (lane 23c's) holds the Undo only when the press returned
  a time, and sends that time.
- **A `replay` column (#1376).** `verification-class.test.ts` gets
  `REPLAY: Record<string, Replay>` for every POST:
  `key` (an `idempotencyKey`, law 8b), `claim`, `expected-state` (the
  input carries the state the press saw), or `{ idempotent: "<why>" }`.
  Default-deny both ways, as `CLASSES` is. `key` and `expected-state` are
  checked against the body's text (the key name, or the input's
  seen-state field). `claim` and `idempotent` are reviewed rows.

## Contract touches

- Schema changes: **none**. The `email` outbox payload gets an optional
  `generation` (wire format, law 9, additive).
- New route files: none. New bindings/queues/crons: **none**.
- Screens: D7 (Undo held only after this press's revoke). No copy changes.

## Test plan

All vitest `worker` unless named. No Playwright: no flow changes.

- `owed-email`: for each StillTrue, the email goes while the state holds
  and is dropped once it doesn't: reopen then close, Keep, reconnect,
  revoke. Also a stale `generation`, and a row with no generation
  (state alone). The reminder cases are unchanged.
- `email` contract: every kind has a row (compile-time). A node of the
  table is pinned against the kinds that are ever owed.
- `deletion-link`: an age closure whose read row is withdrawn, or one
  requested in the window (`beforeNextWriteBatch`), closes nothing and
  owes nothing. Otherwise the email's day is the row's.
- `deletion`: an age closure landing before a Keep leaves the deletion,
  and the answer is `too-late`. The runner's own row is still kept.
- `deletion-link`: a Reopen, or a new closure, between the read and the
  claim leaves no link and REFUSED.
- `invites`: a second Revoke returns no time; the first returns its own.
- `ui` (23c's file, if routed): DeskCodes holds Undo only on a returned
  time.
- `verification-class`: the replay column, with a fixture body for each
  text check.

## Issues

- Closes: #1334, #1377, #1378, #1379, #1380, #1376.
- Opens: none yet.

## Open questions

- **#1377: a guarded age closure instead of two debts.** It keeps
  `safety/functions.ts` unchanged. The cost: an age closure that races the
  runner's own Keep or request writes nothing, and the operator presses
  again. Two debts would close it on the first press, but need
  `banUserAction`. (To coordinator.)
- **#1380 needs `DeskCodes.tsx`** (lane 23c's). (To coordinator.)
- `generation` lives on the `email` payload in `lib/sql/outbox.ts`, beside
  `reminder`.
- Guess: content, removal, export and digest emails are `always`: nothing
  reverses what each one reports before it sends.
