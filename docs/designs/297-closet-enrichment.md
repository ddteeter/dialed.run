# Design: 297 closet WORKS AT thumbs, and enrichment's 520

> Wave 21, lane 21c. #1255 and #1263, both found at the first deploy.

## Problem

Back on the closet after a piece's temperature range changes the closet's
span, the WORKS AT bar keeps its old thumbs, so it reads an end nobody
asked for (`under 58°`) or draws a thumb mid-bar under a full fill
(#1255). Separately, a shop that answers the direct fetch with 520 never
gets the proxy, so its product is never enriched and has no fabric
composition (#1263). The owner's own piece is one of these.

## Approach

**#1255, `closet/components/WorksAt.tsx`.** `SpanBar` stores both thumb
values, an open end as the closet's bound at mount. When the span moves
under a mounted bar, the stored bound stays behind. The fix is to derive,
not mirror: the bar stores only the **asked** ends (`undefined` = open),
and a thumb's value is `asked ?? bound`, read from the span on every render.
An asked end stays asked, and an open end follows the span wherever it
moves. Dragging a thumb to its bound lets go of that end, as `barRange`
does today. I chose this over also keying on the span: a key remounts
the heading, and once the span is derived nothing is stored that could
go stale.

**#1309, the same component (found while recording #1255's demo).** The
bar was keyed on the search, so each key a thumb was let go on (one
search) drew a new thumb, and focus fell to the page: a keyboard moved
one degree per Tab. The key goes. A thumb being moved is held together
with the search it was moved from, and applies only while that search is
the one drawn. Otherwise the thumbs read the search's ends. Pointer and
key commits are unchanged. Clear still focuses the label after the
cleared search draws, now the same label element.

**#1263, `enrichment/fetch-page.ts`.** 520 joins `REFUSALS`. Cloudflare
documents 520 as the origin returning "an empty, unknown, or unexpected
response", including security software dropping requests. That is the
one 52x code where the origin has already seen _our request_ and answered
it badly. A bot filter that reads a Worker's request and resets it shows up
as exactly this, and the production case answered 520 the same way every
hour. The rest of the family stays out, because a proxied request takes
the same Cloudflare-to-origin path and would fail the same way:

- **521, 522**: the origin refuses or ignores the _connection_. That happens
  before it has seen any request, so it cannot single us out.
- **523, 525, 526**: routing or TLS between the shop's Cloudflare edge and
  its origin. These are configuration problems and fail for every visitor.
- **524, and 522's 90-second branch**: the origin is slow. Our 10-second
  timeout ends the fetch long before either of these appears.
- **530**: DNS resolution or a 1xxx code, about the hostname, not the
  client.

The cost of being wrong about 520 is bounded. A shop that 520s everyone
costs one credit per try, and only within the daily proxy budget
(`claimProxy`) and the sweep's six tries.

**Re-running the products already given up on: an existing operator
action, nothing new.** Once a product is past its day, the hourly
`listAbandonedEnrichments` lists it on the Desk's Today → Gave up as "The
shop returned 520." After this deploys, the owner presses **Retry**
(re-fetch) on each such row. That calls `retryFailedEnrichment`, which
claims the product from `failed` and sends `enrich` again, this time with
the proxy. The step goes in `docs/launch/deployment-plan/297-closet-enrichment.md`.

## Contract touches

- Schema changes needed: **none**
- New route files: none
- New bindings/queues/crons: **none**
- Screens: Closet C's WORKS AT (R-94, design 174); behaviour only, no
  drawing changes. The enrichment flow's proxy guard names the
  codes, so `docs/diagrams/flows/enrichment.c4` gains 520.

## Test plan

- dom, `test/modules/closet-filters.dom.test.tsx`: "keeps the thumbs on
  the closet's span when it changes under the bar". A host re-renders
  the rail with a wider span and then a narrower one, with both ends open
  and with one end asked. It reads both sliders' value, min and max, the
  header value (`Any`, or the asked end), and the fill.
- dom, same file, for #1309: a thumb keeps its element and focus over
  three key commits. A new search's lower or upper end replaces a thumb
  being moved. A thumb being moved holds against a search that has not
  caught up. The Clear test now asserts the same label is focused.
- unit (worker), `test/enrichment/fetch-page.test.ts`: 520 goes through
  the proxy. 519, 521–526 and 530 are failed fetches with one call each,
  added to the "escalates only…" test's two lists.
- No e2e spec: there is no server hop involved, and a dom test reaches
  every state. A demo video for #1255 and #1309, from a scratch spec.

## Issues

- Closes: #1255, #1263, #1309 (opened by this lane and taken in, at the
  coordinator's call).
- Opens: #1309.

## Open questions

- None blocking. My guess, open to veto: 520's Gave up reason stays "The
  shop returned 520." rather than joining 401/403's "It may be blocking
  us", since 520 also covers an origin that is simply broken.
