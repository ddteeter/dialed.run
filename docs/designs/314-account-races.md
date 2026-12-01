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

- **StillTrue for each email kind (#1334).** `ops/owed-email/still-true.ts`
  holds `STILL_TRUE: { [K in EmailKind]: "always" | StillTrue<K> }`, a
  table over every kind like `PREFERENCE_OF`. A new kind doesn't compile
  until its author says whether it can go stale. Each check gets its own
  kind's template (the invite's check reads its `code`) with no cast.
  `emailHandler` asks before it sends. If the state no longer holds, the
  email settles as a skipped send does. The reminder check is now the
  `run_reminder` row. The table lives here, not in `lib/contracts/email.ts`
  as #1334 proposed, because each check is a D1 read and contracts ship to
  the browser. A name-only table there would be a second copy. Each read is
  one statement on a primary key or a unique index. `ops` can't import
  `account` (`account` imports `ops/owed-email`), so the reads are on the
  tables.
- **A generation where state alone isn't enough.** A deletion request,
  then Keep, then a new request, leaves two rows on two keys. "A deletion
  is pending" holds for both, so the first would name the wrong day. The
  `email` outbox payload gets an optional `generation` (law 9: a new field
  is optional, and old rows check state alone). Both `deletion_scheduled`
  sites pass `purgeAfter`, and the read becomes `purge_after = generation`.
  A row owed before the generation existed reads its date from its key,
  where both sites already put `purge_after`. The check also drops the
  email once an age closure has marked the deletion (`closed_under_18_at`):
  the age email names the day, and "log in and keep it" can no longer be
  done. The ban and reopen emails take no generation: a second debt on the
  same key takes the row over, and its fast path sends the newer payload.
  But the takeover keeps the first payload, so when both fast paths fail
  the drain sends the older one (#1417, deferred). Their owing sites
  (`bans.ts`, `deauthorize.ts`) are unchanged.
- **An invite inside its Undo.** An invite owed while its code's revoke can
  still be undone (`REVOKE_UNDO_S`, moved to `lib/contracts/access.ts`)
  still goes, so an Undo does not lose an invite the drain reached in the
  meantime.
- **The age email's date (#1377).** The issue proposes two conditional
  debts on one key, but that means changing `banUserAction`
  (`safety/functions.ts`, not this lane's). Instead, `ageClosure`'s writes
  hold to what its read saw, as design 307's presses do. If a row was
  pending, an `UPDATE … SET closed_under_18_at` where `purge_after` is the
  date read. If none was, an `INSERT … ON CONFLICT DO NOTHING` of the
  fresh row. Both are `guarded`, and a miss fails the ban's `runGuarded`
  batch, so nothing lands, and the email's day is always the row's. A
  miss (this one, or #1286's) shows the operator a failure. Today
  `{ banned: false }` reads "Account closed.". `banUser`
  (`safety/runners/bans.ts`) throws a `ControlRefusal` on any guard miss,
  and Close account shows the §4a band with its cause line: "This account
  changed since the page loaded." (owner, 2026-11-30), with Try again
  (coordinator, 2026-11-30). The throw is in `banUser`, not in
  `banUserAction` as first planned, because
  `server-functions-are-glue.test.ts` forbids `throw` in an untestable
  `functions.ts` (coordinator, 2026-11-30, granting `bans.ts`).
  `banUserAction` is its only caller.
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
- Screens: D7 (Undo held only after this press's revoke), Desk ›
  Runners › Close account (a miss shows the failure band). One sentence
  (owner, 2026-11-30): "This account changed since the page loaded."

## Test plan

All vitest `worker` unless named. No Playwright: no flow changes.

- `owed-email`: for each StillTrue, the email goes while the state holds
  and is dropped once it doesn't: reopen then close, Keep, reconnect,
  revoke. Also a stale `generation`, and a row with no generation
  (state alone). The reminder cases are unchanged.
- `deletion-link`: an age closure whose read row is withdrawn, or one
  requested in the window (`beforeNextWriteBatch`), closes nothing and
  owes nothing. Otherwise the email's day is the row's. `ui`
  (`desk-runners`): a refused close renders the band and its sentence.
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

- Settled (coordinator, 2026-11-30): #1377 is the guarded closure, with
  the failure shown. #1380 takes the one change in `DeskCodes.tsx`.
  `generation` is on the `email` payload, beside `reminder`, and a test
  reads a row with none.
- Guess, partly wrong: content, removal, export and digest emails are
  `always`. The second-model review found two that can be reversed
  (`removal_reminder`, `export_ready`): #1419, deferred.
