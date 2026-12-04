# Design: 324 late-duplicate replays (wave 25, lane 25c)

## Problem

A late duplicate of an earlier press (a retry, a replayed POST, a stale
tab) can still undo a later change in sixteen places. On the runner's
side it can drop a new block, unblock, take a handle back, or delete a
new Strava connection (#1405, #1408). On the Desk it can act on a state
the operator never saw: re-deny a domain, take down a new photo, rename
a handle nobody showed, or decline a re-ask (#1405, #1406). And two
invite revokes in one second share one Undo time (#1418).

## Approach

The owner's shape (2026-12-01), on design 321's machinery: an update
carries what the screen saw and writes `… WHERE <field> = <seen>`, and a
create takes an `idempotencyKey` whose row outlives it as a tombstone.
A stale press is refused with `changedSinceLoaded()` ("This changed since
the page loaded."), shown in the control's own failure band, and the page
is read again (`whileFresh`). A press whose result already stands answers
success, and so does a retried undo that finds nothing.

**Which seen value.** The rule (coordinator, 2026-12-02): **a seconds
time is a safe seen value only when the page read it after the write.**
Then an ABA needs the write, a page load, the press and the rewrite all
inside one second. A value a press's own answer hands back (Undo's) gets
a counter instead (design 321's reason), since two presses in one second
would share it (#1418). `seenTimeSchema` in `lib/seen-revision.ts` is the
seconds time's parse. So:

| press                | input carries                             | held to                                      |
| -------------------- | ----------------------------------------- | -------------------------------------------- |
| Block (W2, H)        | `idempotencyKey` (kind `block`)           | key row; tombstone                           |
| Unblock (W2 roster)  | `blockedAt` as listed                     | `blocks.created_at`                          |
| Deny domain          | `idempotencyKey` (kind `domain_deny`)     | key row; tombstone                           |
| Takedown Unblock     | `createdAt` as listed                     | `takedown_blocks.created_at`                 |
| Garment match        | the stored `photoKey` the tile showed     | another photo now: refused, nothing written  |
| Record NCMEC report  | `seenReportedAt`, `seenReportId`          | both columns `IS <seen>`, audit too          |
| Force rename         | `shown`; left out = no handle shown       | another handle now: `moved`, no write        |
| Decline request      | `updatedAt` as listed                     | `access_requests.updated_at`                 |
| Revoke / Undo (D7)   | `revision` / the revision Revoke returned | **new** `invite_codes.revision`              |
| Claim handle         | `shown`, and `idempotencyKey`             | `username IS <shown>`; key row if it lands   |
| Keep placeholder     | the placeholder handle shown              | `username = <shown>` (each rename mints one) |
| Mark all read        | `through`, the newest markable row        | `(created_at, id) <= through`                |
| Disconnect Strava    | `connectedAt`, `null` for none kept       | `strava_connections.connected_at IS <seen>`  |
| Keep account         | `purgeAfter` the page showed              | `account_deletions.purge_after`              |
| Request email change | `idempotencyKey` (kind `email_change`)    | key row in both branches; tombstone          |

- **Invite codes (#1418, #1406).** One column, `revision`, bumped by
  every revoke and restore. Revoke answers the revision it wrote, Undo
  sends it, and Restore lands only on it. Three presses in one second are
  three revisions. `DeskCode` carries `revision` in place of `revokedAt`
  for the hold. The time is still shown.
- **Keys.** `idempotency_keys.kind` gains `block`, `domain_deny`,
  `email_change` and `handle_claim` (a TS enum: 0005 has no CHECK, so no SQL). The key row
  goes first in the create's batch, `guarded`, and the batch runs through
  `runGuarded`. A twin press that read no key either, and wrote it first,
  leaves this one writing nothing, so it cannot put a block back after
  an Unblock. Block and Deny read no key before the batch: the guard is
  the answer. A repeat answers as the first did and writes nothing. A
  key never names another person (`targetId` is `""` for Block): the
  key outlives the block, and the blocked runner's purge deletes keys
  only by their owner. Desk · Domains takes a new key when the domain or
  the reason is edited, so a lost answer for one domain cannot answer
  another as denied. The purge already deletes every row of a user
  (design 321), and `test/account/purge.test.ts` seeds one key of every
  kind. `create-keys.ts` moves out of `feed/entries` to the floor unit
  `ops/create-keys` (owner's grant, 2026-12-02, recorded on #1405): ops
  owns `idempotency_keys` in `eslint/table-owners.ts` (account keeps its
  purge delete), the unit joins `DIRECTION_LISTS.floor`, and the ops
  entry of `stryker.conf.json` gains `src/modules/ops/create-keys/**/*.ts`.
- **Required keys.** Block's and Deny's keys are required, as 25a's
  request-access key is: a tab open across the deploy sends none and is
  refused at the parse, and a reload mints one. Neither press is one a
  runner loses work over.
- **Held deletes.** `lib/sql/held-delete.ts`'s `heldDelete` deletes the
  row as shown and reads, in the same batch, whether a row still stands
  where the press looked: `deleted`, `gone` (done) or `changed`
  (refused). Unblock, the takedown Unblock and Keep account use it.
- **NCMEC.** The form shows only until the record is reported (Round
  68), so it sends `null` for both. A correction keeps the first
  recording's time, so the time alone cannot tell one correction from
  the next: the press also carries the number shown, and the update is
  held to both. The audit row goes first in the batch so it
  and the update read the same state. A retry whose number already
  stands answers `recorded` and writes no second audit row; any other
  press on a record reported since is refused, so a late duplicate
  cannot put back a number since corrected.
- **Garment match.** The tile's image is the card object
  (`<photoKey>/card.webp`), so the match carries the garment's stored
  key, `itemPhotoKey`, and the tile sends that. A mismatch is refused before anything is written
  (no audit row, no notice), not recorded against the old version as
  the in-batch `versionHeld` race still is: the Desk never decided on
  the photo there now. The tile stays, so the reviewer can search again.
- **Force rename.** `ForceRenameRequest.shown` is a key every caller
  states, `undefined` meaning the page showed no handle. The wire is
  unchanged: D8 already omitted `shown` exactly then, so a tab open
  across the deploy behaves the same.
- **Re-reading the page.** Where the row on screen is the loader's
  (W2's Blocked list, Review's Blocked, D7), a refusal also re-reads the
  page through `whileFresh`. Garment match (a search result) and the
  NCMEC row (which keeps its own state) show the band only. D7's
  refusal band has no Try again: it would resend the revision just
  refused. The row, read again, carries its own control.
- **Email change.** The key is checked after the password and before
  the rate-limit claims, so a retry spends nothing. The taken-address
  branch writes the key too, so a duplicate sends no second notice. A
  press refused for its password or a limit writes no key. The key row
  is first in the batch with the link or the notice, and guarded, as
  Block's is; it names nobody, since the address may be another
  runner's. The form takes a new key on "sent" and when the address is
  edited.
- **Handle claim (PR B).** O0, Settings › Username and the onboarding
  Privacy sheet send `shown`. A handle other than the one shown is
  refused before the screening call. The same hold is folded into the
  take and the retire, so a handle that moves during the screen is
  neither retired nor replaced, and the claim is refused rather than
  answered `taken`. Saving the handle already held still keeps it, which
  makes a retry of a landed claim `claimed`. `shown` alone cannot tell
  a late duplicate from a deliberate return (alpha to bravo and back to
  alpha), so the claim takes a key too (kind `handle_claim`), kept only
  with a claim that landed and guarded in its batch: a refused claim
  keeps none, so the same press can land later. The form holds to the
  handle it last saved until the page shows another (Settings stays
  mounted after a save), and O0's loader returns the handle held, so a
  first pick reached again by Back from O1 is held to it.
- **Strava reminder timing (PR B).** The reminder's bell row and email
  are timed after its reads, just before their batch, so a list loaded
  while they ran cannot end above it.
- **A reminder decided at most three times (PR B, as built).** A
  reminder whose claim lost is decided again from what is there now, by
  the job calling itself. Only `isClaimed` stopped that, so a claim that
  never landed (in production a pathological race, under mutation testing
  any mutant of the stop) decided it forever in one Worker, writing to D1
  each time: CI's `modules/runs/service` shard lost its runner twice to
  it. One delivery now decides a reminder at most three times
  (`REMINDER_DECISIONS`), then throws, and the queue redelivers it (law
  3). A test makes the claim lose on every decision and sees the job
  retried with nothing written.
- **Mark all read (PR B).** A notice raised again keeps its id and takes
  a new `created_at`, so `id` alone cannot bound the list. The bound is
  the row value `(created_at, id)` in the list's own order, and
  `through` is the newest markable row. Unread rows above it are owed
  reminders, which are never marked.
- **Keep account (PR B).** Through `heldDelete` on the request's purge
  day. `changed` is `too-late` while the request shown still stands (its
  purge started, or the Desk's age closure holds it), and refused when a
  newer request stands.
- **Disconnect Strava (PR B).** The delete, its revoke and the email go
  in one `runGuarded` batch held to the connection shown, and a miss is
  refused, unless the connection went another way meanwhile (Strava's
  side, the purge, another tab), which is done. An account deletion's
  silent disconnect is not held. T3 reads
  `StravaStatus`, a union with `connectedAt` when connected.
- **Send and block (#1472).** The report and its block were two writes,
  so a Worker that stopped between them filed the report and lost the
  block, and the retry, finding the report, never reached it. The
  block's writes (`blockWrites`, shared with `blockRunner`) now go in the
  report's batch, held to this report having landed. A repeat filing is
  still dropped before anything is written, so a late duplicate after
  an Unblock blocks nothing (a test pins it; #1468 closed).
- **Not here:** #1406's deletion-link send, which lane 25b built in
  #1477 (design 323).

## Accepted risks

- **An email-change link that committed but did not go.** The free
  address's link row and the press's key commit in one batch; the send
  follows (law 8c: D1 and the mail API are two systems). A Worker that
  stops between them leaves no outbox row, and a retry of that press
  answers "sent". The runner sees no email and presses again; the form
  took a new key on "sent", so that press sends. This is 8c's "neither":
  the failure is visible, and the runner can retry.
- **Two Strava connections made in the same second.** Disconnect is held
  to `connected_at`, a seconds time. Two OAuth callbacks finishing in
  one second, with a page loaded between them, share it, and a late
  Disconnect from that page removes the replacement and revokes its
  grant. It leans on the seen-value rule above (coordinator,
  2026-12-02): a seconds time is safe when the page read it after the
  write, and this ABA lies inside one second. The runner sees "not
  connected" on T3 and connects again.

## Contract touches

- Schema (additive, core **0009_add_invite_code_revision**, on 25a's
  0008, law 11):
  `invite_codes.revision integer NOT NULL DEFAULT 0`, and the new
  `kind` values (no SQL).
- `eslint/table-owners.ts`, `DIRECTION_LISTS.floor` and one
  `stryker.conf.json` line (owner's grant, above).
- Bindings, queues, crons and routes: **none**. The routes change wiring
  only.
- Screens: W2, H, O0, Settings · Username, Settings · Account (email),
  T3 (Strava), Notifications,
  `/account/leaving`, D7 (Access, Codes), D8, Desk · Domains, Review
  (garment match, NCMEC). No new copy.

## Test plan

All vitest (`worker`, or `ui` for components). No Playwright spec: no new
flow.

- For each held update: a stale press after an ABA writes nothing and is
  refused; a retry of a landed press succeeds; an undo of a gone row
  answers done.
- For each key: a repeat after the target is gone (unblock, undeny)
  makes nothing and answers as the first did.
- Invite codes: revoke, undo and revoke in one second, then a late Undo,
  restores nothing.
- `purge`: no row of the new kinds is left. `ui`: each control sends its
  seen value and shows the refusal.
- `verification-class`: the sixteen rows move off `{ open }`.

## Issues

- PR A (this branch): closes #1405, #1418, #1472 and #1406, whose
  deletion-link send landed first in #1477.
- PR B (`fix/w25-account-replays`): closes #1408.

## Decided

- **Split** (coordinator, 2026-12-02): PR A, Desk and safety (#1405,
  #1406 without the deletion link, #1418, the migration), shipped third.
  PR B, the runner's account (#1408), on A until A merges.
- The create-keys home (owner's grant, above).
- `claimUsernameFn` is on #1408 and is PR B's.
