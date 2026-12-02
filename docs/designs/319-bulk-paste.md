# Design: 319 bulk paste into draft pieces

> Wave 24, lane 24b. #1421. Ships after 24a (#1420, design 318), whose
> link read and confirm form the drafts reuse. Screens: Design 390.4–390.5
> (#1422, Round 66).

## Problem

Seeding a closet one piece at a time is the slowest part of starting out.
A runner pastes up to 50 product links, one per line; each becomes a draft
piece filled from its link where the read can. They add the filled drafts
at once, fix the ones that need them, and the closet is seeded.

## Approach

**A sub-module, `src/modules/closet/drafts/`** with its own `index.ts`: it
has its own table and vocabulary (a draft, its state), and the closet
already holds several concerns.

- `lines.ts` (pure): pasted text → links. Lines trimmed, blanks and
  repeats (normalized URL) skipped, each parsed as an `http(s)` URL through
  zod. Non-links come back for "These lines aren't links." and stay in the
  box. The button's count ("Read 5 links") is this function's.
- `service.ts`: `pasteDrafts`, `listDrafts`, `addDraft`, `addFilledDrafts`,
  `deleteDraft`. Four server functions in `closet/functions.ts`
  (line-disjoint from 24a), each with a `verification-class` row.
- `view.ts` (pure): the list's words, counts and poll interval, and the
  draft page's lookup (through closet's `client.ts`).
- Routes `src/routes/closet/drafts.index.tsx` (the box and the list; the
  closet's add links to it, one tap from 24a's single link) and
  `drafts.$draftId.tsx` (one draft in F). A new `ui/` primitive,
  `TextAreaField`, holds the box; it and `TextField` wire their control
  through one helper. **P2.5 leads with the same box** (390.5): onboarding's
  `PasteFirst` takes the closet's `BulkPaste` as a slot.

**One read per link, 24a's** (`readProductLink` in `enrichment`, never
throws). A catalogue hit or a done read is filled at once; a miss claims a
`link_reads` row, counts one of the runner's 50 reads a day, and queues it.
**Past the reads left today a link is drafted with no read** (Round 67's
395.7; owner, 2026-12-02): a NO READS LEFT row, counted as NEEDS YOU,
keeping `reads_back_at`, the end of the runner's 24-hour window (24a's
`claimRunnerRequest`). The links after it are still read, since a
catalogue hit costs no read. Until then the list says "You can read these
at {time}, or add them by hand."; after, "Read N links" reads them on the
press (`readWaitingDrafts`; Design 398, #1460, a guess). (Until Round 67
they stayed in the box, and were lost on leaving the page.) A denied link
is drafted with no read, and needs the runner.

**A draft stores only what nothing else knows** (derive, don't mirror):
`closet_drafts(id, user_id, url, read_id null, reads_back_at null,
created_at)`, UNIQUE
`(user_id, url)`, so re-pasting a link makes nothing new (law 8b). The
state is derived when the list loads, from the read through 24a's
`startingValuesFrom`, the same mapping that fills F:

| state     | when                                                    |
| --------- | ------------------------------------------------------- |
| FILLED    | the read is done and gives category and type            |
| READING   | the read is pending and under 2 minutes old             |
| NEEDS YOU | no read, failed, done without a type, or 2 minutes gone |

**Caps** (owner, 2026-12-01): 50 links a paste (390.4's "up to 50"); at
most **100 open drafts** a runner, a paste past it drafting the room left
and saying so; at 100 the paste's button is off and says why (owner,
2026-12-02). That bounds the table without an expiry job.

**Adding.** A row opens F with 24a's `link` prop and its own save: closet's create path (`createItem`, the draft id as its
`idempotencyKey`), which applies the done read to the named product, then
the draft's delete. A retry returns the same piece and deletes the draft
(law 1). "Add N filled pieces" does the same for each FILLED draft, size
and colour empty, the closet's default visibility, in bounded runs the page
repeats until none is left. NEEDS YOU is never added without the runner.

**Removing** (Round 67's 392, #1437): F opened on a draft has "Drafts"
back to the list and, under its submit (F's `afterSubmit`), a quiet
"Remove draft", so a dead link does not hold one of the 100 for good. The
list it returns to says "Draft removed.". The delete is scoped to the
runner and idempotent.

**P2.5** (390.5; Round 67's 393 and 394): "What do you run in?" opens on
the box and its drafts. "Add by hand" opens today's naming list in place
under OR NAME THEM, focused on its first piece, and shows only when
something needs naming; the step always shows now, so
`skipNamingIfNothingToName` goes. Its one way on is a secondary pill,
"Skip for now" until a draft exists and "Next" after, live throughout.

**Leaving.** Drafts and their reads live on the server, so they keep
reading when the runner leaves; the list polls while any is READING
(TanStack Query's polling case), and never on mount. Account deletion
deletes them in `deleteCloset`'s batch (granted by coordinator-24).

## Contract touches

- Schema: **one new table**, `closet_drafts`, core migration **0007**
  (`add_closet_drafts`), after 24d's 0004, 24c's 0005 and 24a's 0006. Additive: it
  proceeds under `.claude/rules/schema.md`, said so in the PR.
- New route files: `src/routes/closet/drafts.index.tsx`,
  `src/routes/closet/drafts.$draftId.tsx`.
- New bindings/queues/crons: **none**.
- Screens: 390.4 (paste box, drafts list), 390.5 (P2.5 leads with it);
  Round 67's 392–395; a guess for Design 398 (#1460). Undrawn words are
  the owner's (on #1421).
- Bundle: the two routes' registration costs about 1 KB of the client
  entry chunk, which sits within a few hundred bytes of its budget.

## Test plan

- worker, `test/closet/drafts-lines.test.ts`: blank, padded, non-link,
  `javascript:`, repeated (normalized) and over-50 lines.
- worker, `test/closet/drafts.test.ts`: drafts each link once; a re-paste
  makes nothing; past today's reads a link drafts NO READS LEFT, and is
  read on the press once the reads are back; the
  100-draft room; a denied link drafts as NEEDS YOU; each state's rule,
  including the 2-minute edge; add creates once under a retry and deletes
  the draft; add-filled skips NEEDS YOU; another runner's draft is refused.
- worker: purge deletes a runner's drafts.
- dom: the paste box's count, refusal and left-over lines; the list's count
  line, row states, polling and add-all; Remove draft; P2.5's order and
  "Add by hand"; `TextAreaField`.
- e2e: a new journey, `e2e/closet/bulk-paste.journey.spec.ts` (a new route
  wired to four server functions), seeded with finished reads so nothing
  is fetched. P2.5's conformance, walkthrough and audit steps follow its
  new lead.

## Issues

- Closes: #1421.
- Design asks: closes #1437 (392), #1438 (393), #1439 (394); cites #1460
  (398), which stays open.
- Opens: anything deferred (e.g. a "read again" for a NEEDS YOU draft).

## Open questions

- None blocking. Guesses, open to veto: the drafts list is its own route;
  a P2.5 draft opened in F returns to the closet's drafts page, not P2.5.
