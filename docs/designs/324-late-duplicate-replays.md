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

**Which seen value.** A seconds time is enough when the page _read_ it
after the write: then an ABA needs the write, a page load, the press and
the rewrite all inside one second. A value a press's own answer hands
back gets a counter instead (design 321's reason). So:

| press                | input carries                               | held to                                      |
| -------------------- | ------------------------------------------- | -------------------------------------------- |
| Block (W2, H)        | `idempotencyKey` (kind `block`)             | key row; tombstone                           |
| Unblock (W2 roster)  | `blockedAt` as listed                       | `blocks.created_at`                          |
| Deny domain          | `idempotencyKey` (kind `domain_deny`)       | key row; tombstone                           |
| Takedown Unblock     | `createdAt` as listed                       | `takedown_blocks.created_at`                 |
| Garment match        | `photoKey` the Desk showed                  | `versionHeld`'s photo, the seen one          |
| Record NCMEC report  | `seen: { reportedAt, reportId }`            | both, null-safe (`IS`)                       |
| Force rename         | `shown`, required, `null` = no handle shown | `null` and a handle now: `moved`, no write   |
| Decline request      | `updatedAt` as listed                       | `access_requests.updated_at`                 |
| Revoke / Undo (D7)   | `revision` / the revision Revoke returned   | **new** `invite_codes.revision`              |
| Claim handle (O0)    | `shown`, the handle the page showed         | `user_profiles.username IS <shown>`          |
| Keep placeholder     | the placeholder handle shown                | `username = <shown>` (each rename mints one) |
| Mark all read        | `through`, the newest id the list showed    | `notifications.id <= through` (ULIDs)        |
| Disconnect Strava    | `connectedAt` as shown                      | `strava_connections.connected_at IS <seen>`  |
| Keep account         | `purgeAfter` the page showed                | `account_deletions.purge_after`              |
| Request email change | `idempotencyKey` (kind `email_change`)      | key row in both branches; tombstone          |

- **Invite codes (#1418, #1406).** One column, `revision`, bumped by
  every revoke and restore. Revoke answers the revision it wrote, Undo
  sends it, and Restore lands only on it. Three presses in one second are
  three revisions. `DeskCode` carries `revision` in place of `revokedAt`
  for the hold. The time is still shown.
- **Keys.** `idempotency_keys.kind` gains `block`, `domain_deny` and
  `email_change` (a TS enum: 0005 has no CHECK, so no SQL). The key row
  goes in the same batch as the create. A repeat answers as the first
  did and writes nothing. The purge already deletes every row of a user
  (design 321), and a test pins the new kinds. `create-keys.ts` moves
  out of `feed/entries`, since safety and account now write it too.
  **Guess** (asked of the coordinator): a floor unit `ops/create-keys`
  that owns `idempotency_keys`.
- **Email change.** The key is checked after the password and before
  the rate-limit claims, so a retry spends nothing. The taken-address
  branch writes the key too, so a duplicate sends no second notice.
- **Not here:** #1406's deletion-link send is 25b's (lane 25b).

## Contract touches

- Schema (additive, core **0009_add_invite_code_revision**, provisional):
  `invite_codes.revision integer NOT NULL DEFAULT 0`, and the three new
  `kind` values (no SQL).
- `eslint/table-owners.ts` (owner's grant, through the coordinator) and,
  if the guess holds, `DIRECTION_LISTS.floor`.
- Bindings, queues, crons and routes: **none**. The routes change wiring
  only.
- Screens: W2, H, O0, Settings · Account (email, Strava), Notifications,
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

- Closes: #1405, #1408, #1418. #1406 closes once 25b's deletion-link
  part is in too.

## Open questions

- **Split (proposed to the coordinator):** PR A, Desk and safety (#1405,
  #1406, #1418, with the migration). PR B, the runner's account (#1408).
- The create-keys home (above).
- `claimUsernameFn` is on #1408 but was not in the lane brief. It is
  taken here so #1408 can close.
