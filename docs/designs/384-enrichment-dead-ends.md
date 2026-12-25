# Design: 384 enrichment's dead ends

> Wave 33, lane 33c. PR 1: #1896, #1883, #2133, #2135. PR 2: #2015, and the
> finished gender backfill retired (#2016, #2017, #2018).

## Problem

A pasted link can end somewhere that never heals. A shop that answers with
a holding page and status 200 is read as the product page (#1896). A
database error while counting a proxy call fails the product (#1883). And
two lines under a link tell the runner something untrue (#2133, #2135).

## Approach

**#1896, `enrichment/holding-page.ts`.** A page fetched with a 200 is a
holding page only when **all three** hold:

1. It declares no product: neither the JSON-LD nor the Shopify rung answers.
   A preview card doesn't count. The page seen in production gives a name,
   because its `<title>` is read as one, so "nothing on any rung" misses it.
2. Its readable text is at most 1,500 characters.
3. It says a phrase only a holding or challenge page says ("system
   maintenance", "access denied", "verify you are human").

Measured on the 33 pages production has stored (2026-12-21): the one holding
page has 1,007 characters of text, and the other 32 have 1,856 to 47,803.
A client-rendered shell is short and declares nothing, but says no phrase,
so it stays the page, as today.

A holding page is then a refusal, like a 403: the proxy if there is a key
and a call left, else a failed fetch, which the sweep tries again. It is no
longer stored as the product's page. A proxied page that is itself a holding
page is a failed fetch too, never a second call.

**The cost bound is the one a 403 has**, because it is the same path: one
proxy call per product or read a day, 150 a day across everyone, one per
page. A page wrongly called a holding page costs at most that.

**A read that already finished on such a page** is asked again by the next
paste once its first day is over, as a failed one is: a finished read with
no name, on a link that names no product. Production has one, so nothing is
run there by hand.

**#1883, `spend-limit.ts` and `bounds.ts`.** `claimProxyFor` throws a
`CountFailedError` when the database fails, and `beforeStored` lets it
through, so the queue retries the job and nothing is recorded against the
link. The product's own count is given back when the shared count throws, as
when it refuses, so the retry still has its call. Each retry is another
counted page fetch, at most three.

**#2133.** A read set aside on a save marks a product nothing had read
`done`, as the queue's own read does, and an unread link on the brand's own site,
if it has one, is read then. The line reads what the link's row says: read, but
not this product's. A product with specs from another page still names them.

**#2135.** A piece with a brand and a model but no product, whose runner is
confirmed, gets its own outcome.

**Words (owner, 2026-12-21).** #2133: `[Page doesn't match this piece] ·
Check the link`. #2135: `[Not read]`, with no second part.

**The gender backfill (PR 2).** Production, 2026-12-21: 32 of the 33
products made before the cutoff are filled, and none made since lacks a
gender. The last is a duplicate, which is #392's merge. The owner chose to
delete the job rather than fix it.

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- API: `/v1`'s piece outcome gains `mismatch` and `noProduct`
- Screens: garment detail's link line, two outcomes
- Diagram: `flows/enrichment.c4`'s refusal step, after #2121's PR merges

## Test plan

All vitest, `worker` unless named; no new journey, since no path through the
app changes.

- `holding-page.test.ts`: each phrase; each condition missing alone; the
  text bound at its edge; a client-rendered shell.
- `fetch-page.test.ts`: a holding page goes to the proxy; with no key or no
  call left it fails; a proxied holding page fails after one call.
- `consume.test.ts`, `link-reads.test.ts`: a count that throws is retried,
  the row still `pending` and the link untouched; the retry has its call.
- `garment-link` and `GarmentDetail` (`ui`): both new outcomes.

Every page in a test is invented, on `example` addresses.

## Issues

- Closes: #1896, #1883, #2133, #2135 (PR 1); #2015, #2016, #2017, #2018 (PR 2)
- Opens: none yet

## Open questions

- #2015 (owner, 2026-12-21): gender joins WRONG?'s fields after Name, with
  the closet form's four choices; the Desk applies it like any other. A gender
  that another product of the same name has is refused, as a taken name is.
