# Design: 323 deletion and email tail (wave 25, lane 25b)

## Problem

Six loose ends around closing, deleting and emailing. A failed timezone
read after the deletion link's claim leaves a link the Desk reads as sent
(#1277). The Desk offers Reopen during a running purge and reads the
refusal as success (#1285). The operators' morning email can go twice
(#1220). A closure email's takeover can send the first closure's notice
(#1417). The removal reminder and export-ready emails can report what has
changed (#1419). And a late "Send deletion link" can act on a closure the
operator never saw (#1406's deletion-link item).

## Approach

- **#1277** `sendDeletionLink` reads the zone before the claim: it decides
  nothing the claim needs. Since #1359 the harm was 10 minutes, not 7 days:
  the panel read the unsent link as SENT and refused the next press.
- **#1406 (deletion link)** The input carries the `bannedAt` the panel
  showed (`deletionLinkInput`, `safety/inputs.ts`); the read must match it
  and the claim's `heldTo` holds to it. **Every refusal** (closed since,
  reopened, deletion pending, link live) now throws `changedSinceLoaded()`
  rather than answering `{ status: "refused" }`, which the panel read as
  success. `LinkAsk` wraps the press in `whileFresh`, so the page reloads.
  The replay row moves to `seen: ["deletionLinkInput", "bannedAt"]`.
- **#1285** `deskRunners`' deletion map keeps `purgeStartedAt`;
  `closedPanelOf` gives a started purge its own kind, `purging`, before
  the cause decides: no pills, "[Deletion started <day>]" / "It can't be
  stopped or reopened now." (owner, 2026-12-02). `unbanUserAction` throws
  `changedSinceLoaded()` when the lift did not land, in place of
  `{ banned: true }`; Reopen goes through `whileFresh`, so its band reads
  "Still closed · This changed since the page loaded." (owner, 2026-12-02)
  and the page reloads to show why.
- **#1220** The grace is decided by the debt: `oweFastPathed(message)`
  (`ops/outbox`) marks a debt its writer settles at once, and `outboxRow`
  gives such a row the grace whatever its kind. The digest owes through it;
  every other `operator_email` stays due at once. `operator_email` stays a
  scheduled kind for the drain's settle-without-a-line rule. The two
  comments in `lib/sql/outbox.ts` say so. (Dropping the fast path instead
  would delay the morning email up to an hour.)
- **#1417** Option two: **each closure owes its own email.** The closure
  key becomes `account_closed:<userId>:<bannedAt>` (both `banEmail` and
  `ageClosure`), and the payload's `generation` is that `bannedAt`.
  `isClosedNow` holds to it: the email goes only while the account is
  closed by that closure. Without the second half, closure A's row (its
  own key now) would pass "closed" under B and both notices would go. A
  row with no generation (an earlier deploy's) checks the state alone (law
  9). `banUserAction` reads the clock once and hands it to `ageClosure`,
  `banEmail` and `banUser`. Option one (the takeover replaces the payload)
  breaks `run_reminder`, whose day key relies on keeping the first payload.
- **#1419** `export_ready`: the export is still `ready`, by the template's
  own `token` (`data_exports_link`), and not past `expires_at`; no new
  field. `removal_reminder`: a new optional `removal` reference on the
  email payload (law 9), `{ kind: "request", id }` or `{ kind: "report",
  subjectType, subjectId }`, written by the reminder. `safety/reports`
  exports `isRemovalUndecided` beside `undecidedRemovalsDue`, sharing its
  "undecided" predicates; `UndecidedRemoval.key` is derived from the ref. A
  reminder with no ref goes as owed.

## Contract touches

- Schema changes: **none**. Payload: one optional field (law 9).
- New route files: none. Bindings/queues/crons: **none**.
- Screens: D8's closed-account panel (a `purging` state, Reopen's band, the
  link ask's band). Design delta for the `purging` state, which no board
  draws: `docs/design-deltas/323-deletion-and-email-tail.md`.

## Test plan

- `test/account/deletion-link.test.ts` (worker): zone read throws → no
  link row; a press holding an older `bannedAt` is refused and writes
  none; each refusal throws the band's line.
- worker: `unbanUserAction`'s refusal during a started purge; the deletion
  map carries `purgeStartedAt`; `isClosedNow` by generation; per-closure
  keys; takeover after reopen + age closure sends only the age email;
  `isRemovalUndecided` and the export check; digest rows wait the grace.
- ui (`*.dom.test.tsx`): the `purging` panel; Reopen and Send link bands.
- e2e: extend the Desk closed-account journey for the demo video only.

## Issues

- Closes: #1277, #1285, #1220, #1417, #1419. Builds #1406's deletion-link
  item (25c closes #1406).

## Open questions

- None open. The reopen email (`account_reopened:<userId>`) keeps one key:
  its payload is only the handle, so a takeover sends the same words.
