# Design: 307 safety and auth replays (wave 22, lane 22a)

## Problem

Eight small gaps on the Desk and on the email links. A late duplicate of
Close account, Reopen or Restore undoes a reopen, a closure or a
revocation made since (#1286, #1346, #1347). An age closure can take the date of a deletion the runner just
withdrew (#1345). Confirming an email spends its link before the work it
authorises (#1344). A deletion link whose send never finished blocks the
next one for 7 days (#1359), and a failed send can withdraw a newer link
(#1278). The Desk can deny a public suffix such as `co.uk` (#1312).

## Approach

- **Reopen holds to the closure it saw (#1346).** The Desk's runner row
  carries `bannedAt`. Reopen sends it (`reopenAccountInput`, extending the
  bare `{ userId }` that Send deletion link keeps), and `unbanUser`'s
  `stillBanned` adds `banned_at = <seen>`. A later closure doesn't match,
  so nothing is lifted, recorded, owed or undone. Keep account already
  works this way (`flaggedAt`).
- **Close account holds to the open account it saw (#1286).** "Open"
  recurs after a Reopen, so `banned_at IS NULL` alone would let a replay
  through. The ban form sends the page's load time (`seenAt`), and
  `banUser` closes only while the account is open and no `ban` or
  `unban` has been recorded on it since (`created_at >= seenAt`, on the
  `moderation_actions_subject` index). The profile upsert is guarded
  (`runGuarded`), so a miss writes nothing else: no email, no deletion,
  no purge.
- **Restore holds to the revocation it saw (#1347).** `DeskCode` carries
  `revokedAt` in place of `isRevoked`. Undo sends `{ id, revokedAt }`, and
  `restoreInviteCode` matches `revoked_at = <seen>`, like Undeny domain's
  `createdAt`. The row holds its Undo from the press of Revoke, before
  the revoke is back, so until the reload brings the time the Undo is
  busy (`inFlight`), and a press does nothing.
- **Age closure (#1345).** The insert always writes `now + grace`. The
  conflict update still sets only `closed_under_18_at`, so a pending row
  that still exists keeps its own date, decided in the statement. The
  early read only names the day in the email.
- **Confirm email (#1344).** Both branches go through `runGuarded`, with
  `emailLinkSpend` as a guarded statement in the batch that does the work
  (#1271's shape). A miss reads USED. `didClaimEmailLink`,
  `releaseEmailLink` and `spendClaimed` go once nothing uses them.
- **Deletion link send (#1359).** `claimFreshEmailLink` writes the link
  with a short send window (`DELETION_LINK_SEND_S`, 10 min), not 7 days.
  Once `deliverEmail` returns, one update widens it to 7 days, held to
  this press's token hash and to the link being unspent. If the Worker
  stops mid-send, the next press is refused for 10 minutes, not 7 days.
  The claim still holds through the send, so two presses never both send.
  A failed send withdraws this press's link by its hash, never a newer
  one (#1278). **The tradeoff** (coordinator, 2026-11-30): a stop mid-send
  blocks the next press for 10 minutes. The issue's other fix, a sent
  mark, needs a column, and would let two presses at once both send.
- **Public suffix (#1312).** The dependency is `tldts` (`getPublicSuffix`
  with private domains on, so `github.io` is a suffix too). It is
  maintained with releases that track the Public Suffix List, it has one
  dependency (`tldts-core`) and no install script, and Dependabot is its
  update path. `psl` was last released in 2024, and `parse-domain` needs a
  build step to refresh its list. **It stays out of the client.**
  `lib/domain.ts` and `safety/inputs.ts` both ship to the browser
  (`ProductLink`, `DeskDomains`), so `denyDomain` asks it, from
  `safety/rules/public-suffix.ts` (outside the rules barrel), and throws a
  field refusal (`lib/field-refusal`) on the Domain field, as
  `DeniedLinkError` does. A refinement in the validator would not do: a
  thrown zod error crosses the response as a bare `Error`, which reads
  "Our end failed". `scripts/check-bundle.ts` gets a marker so the list
  can't reach a chunk.

## Contract touches

- Schema changes needed: **none**. No migration (`revoked_at`,
  `banned_at` and `expires_at` already exist).
- New route files: none. `routes/desk/runners.tsx` and `codes.tsx` keep
  their wiring; only the payloads change.
- New bindings/queues/crons: **none**. New dependency: `tldts`.
- Screens: D8 (Reopen), D7 (Undo), Desk · Domains. No visual change.
  One new sentence (owner, 2026-11-30): "{site} is an ending many sites
  share. Enter the site's own domain."

## Test plan

All vitest (`worker` unless named). No Playwright: no flow changes.

- `bans`: a Reopen holding an older `bannedAt` lifts nothing after a
  re-close. With the current one it lifts.
- `invites`: Restore with a stale `revokedAt` leaves the code revoked.
  With the current one it restores.
- `deletion-link`: an age closure whose pending row is gone before the
  batch writes `now + grace`. A pending row that is still there keeps its
  date.
- `verification`: a batch that fails leaves the link unspent (verify and
  change). Two presses: one confirms, the other reads used.
- `deletion-link`: a send that never returns leaves a link that runs out
  in the window, and the next press after it sends. A sent link lives 7
  days. A failed send withdraws only its own link.
- `public-suffix` and `denylist`: `co.uk`, `github.io` and a pasted
  `www.` link refused on the Domain field, with nothing stored;
  `example.co.uk`, `shop.github.io` and an underscore host accepted.
- `ui`: DeskRunners' Reopen and DeskCodes' Undo send the seen time.

## Issues

- Closes: #1312, #1346, #1347, #1345, #1344, #1359, #1286, #1278.
- Opens: #1376 (the `replay` column, below) and #1377 (the age email's
  date, below).

## Open questions

- **The `replay` column isn't cheap.** About 100 POST rows, each needing a
  judgement (key, claim, expected state, idempotent because). Proposed as
  its own issue, #1376, not built here.
- #1345's email still states the date the early read saw. If Keep lands
  in the window, it names the withdrawn date, while the row (now right)
  says `now + grace`. Fixing that means two conditional debts on one key:
  deferred to #1377.
- Guess: ban/reopen in the same second as an earlier one, or revoke →
  restore → revoke in one second, can't be told apart (seconds
  resolution). Not worth a column.
