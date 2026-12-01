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
  `discardDraft`. Server functions in `closet/functions.ts` (line-disjoint
  from 24a), each with a `verification-class` row.
- Route `src/routes/closet/drafts.tsx` (the list; the closet's add links to
  it, one tap from 24a's single link), lazy, since the entry chunk is at
  278.7 of 280 KB. **P2.5 leads with the same paste box** (390.5): its
  onboarding files are this lane's; 24d's two files stay theirs.

**One read per link, 24a's** (`readProductLink` in `enrichment`, never
throws). A catalogue hit or a done read is filled at once; a miss claims a
`link_reads` row, counts one of the runner's 50 reads a day, and queues it.
**Past the reads left today the paste stops drafting** (owner, 2026-12-01):
that link and the rest stay in the box under "NO READS LEFT TODAY". A
denied link is drafted with no read, and needs the runner.

**A draft stores only what nothing else knows** (derive, don't mirror):
`closet_drafts(id, user_id, url, read_id null, created_at)`, UNIQUE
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
and saying so. That bounds the table without an expiry job.

**Adding.** A row opens 24a's `LinkFilledForm` with the draft's fill and
its own save: closet's create path (`createItem`, the draft id as its
`idempotencyKey`), which applies the done read to the named product, then
the draft's delete. A retry returns the same piece and deletes the draft
(law 1). "Add N filled pieces" does the same for each FILLED draft, size
and colour empty, the closet's default visibility, in bounded runs the page
repeats until none is left. NEEDS YOU is never added without the runner.

**Leaving.** Drafts and their reads live on the server, so they keep
reading when the runner leaves; the list polls while any is READING
(TanStack Query's polling case). Account deletion deletes them in
`deleteCloset`'s batch (granted by coordinator-24), and the export lists
them.

## Contract touches

- Schema: **one new table**, `closet_drafts`, core migration **0006**
  (`add_closet_drafts`), after 24d's 0004 and 24a's 0005. Additive: it
  proceeds under `.claude/rules/schema.md`, said so in the PR.
- New route files: `src/routes/closet/drafts.tsx`.
- New bindings/queues/crons: **none**.
- Screens: 390.4 (paste box, drafts list), 390.5 (P2.5 leads with it).

## Test plan

- worker, `test/closet/drafts-lines.test.ts`: blank, padded, non-link,
  `javascript:`, repeated (normalized) and over-50 lines.
- worker, `test/closet/drafts.test.ts`: drafts each link once; a re-paste
  makes nothing; past today's reads the rest come back undrafted; the
  100-draft room; a denied link drafts as NEEDS YOU; each state's rule,
  including the 2-minute edge; add creates once under a retry and deletes
  the draft; add-filled skips NEEDS YOU; another runner's draft is refused.
- worker: purge deletes a runner's drafts; the export lists them.
- dom: the paste box's count and non-link lines; the list's count line and
  row states.
- e2e: P2.5's and the closet's paste → read → add, because the fill
  crosses the queue and only a served app shows it.

## Issues

- Closes: #1421.
- Opens: anything deferred (e.g. a "read again" for a NEEDS YOU draft).

## Open questions

- None blocking. Guess, open to veto: the drafts list is its own route,
  reached from the closet's add and from P2.5, rather than a panel.
