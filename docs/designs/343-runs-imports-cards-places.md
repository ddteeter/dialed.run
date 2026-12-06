# Design: 343 Run-file counts, card fonts, city search, a model-based test

> Wave 28, lane 28b. Owner answers of 2026-12-06 are on each issue. #547 was
> closed as superseded by the Codex review (#1292).

## Problem

Four small things. A GPX or TCX is read twice, once to count bytes that look
like tags and once to parse, and nothing records what a real file costs
(#918). A share card draws a box for any character its five bundled faces
lack (#966). A runner's place name is cut out of one provider string by
hand (#967). Example tests cover only the claim orders someone thought of
(#549).

## Approach

**#918, one pass.** `readXml` counts each tag and its attributes in
`onopentag` and refuses past `MAX_XML_NODES`. `hasTooManyNodes` goes. The
parse reports what it read (`nodes` for XML, none for FIT), and the import
consumer logs one line per import: `{ importId, format, bytes, nodes,
outcome }`. Workers Logs pairs it with the invocation's CPU time. The caps
and gzip wait for that figure (follow-up issue).

**#966, fonts from our own bucket.** A script (`scripts/card-fonts/`) takes
Noto Sans faces (OFL) for the scripts satori names, plus Noto Sans for
Latin, Greek and Cyrillic, cuts each into codepoint slices (pyftsubset via
`uvx`, WOFF, since satori reads no WOFF2), and puts them in `MEDIA` under
`fonts/`. Emoji come from Noto Emoji's SVGs (Apache 2.0) under
`fonts/emoji/`. The script writes a manifest (slice ranges and keys),
committed in `ops/public-web/og/`, so the Worker knows which slice holds a
character without a read. `loadAdditionalAsset` gets the slices a segment's
characters need through `env.MEDIA`, keeps them per isolate, gives each read a
timeout, and returns `[]` on any failure, which keeps the box (law 5). The
upload is a deploy step (`docs/launch/deployment-plan/343-…`). `fonts/` is
outside the media backup's photo prefixes.

**#967, cities from GeoNames.** A new weather-DB table, `cities` (migration
`weather 0002`, coordinator-assigned), holds GeoNames' `cities1000` (CC BY
4.0): id, name, ASCII name, a normalized key for each, region code and name,
country code and name, coordinates and population. A load script writes
batched `INSERT OR REPLACE` files tagged with the dump's date and deletes rows
from older loads, so re-running is harmless (law 1). `weather`'s
`findCities(label)` reads `name, region, country` from the typed text, matches
the key exactly through `weatherDb()`, filters by region or country when they
were typed, and returns the five most populous. Find then offers those
candidates, Use this saves the chosen one, and the name is built from the
fields (US regions as postal codes). Visual Crossing's `resolvePlace` and
`placeNameOf` go. No provider call, so no weather budget is spent.

**#549, fc.commands.** `test/protocols/review-claim.test.ts` (worker
project): a model written from the claim-lease description (two tabs, the
clock), with commands Claim, Resolve, Advance, Sweep and ResolveRace,
invariants after every step, a pinned seed and `numRuns` 20.

## Contract touches

- Schema: **one additive table**, weather `0002_add_cities` (coordinator, 12-06),
  a `KEPT` row in `tables-leave.node.test.ts` (reference data, replaced by
  a reload).
- `CityLookup` (`lib/contracts/city-lookup.ts`): `found` becomes a list of
  candidates. One field, `ui/CityFinder`, on O1 and Your conditions.
- Bindings: **none** (`MEDIA` exists). Dev dependencies: `@fast-check/vitest`.
- Notices: GeoNames, Noto fonts and Noto Emoji in
  `docs/legal/third-party-notices.md` (shown on `/open-source`). The owner reads
  the wording before ship.
- Protected paths: `scripts/` (two scripts), so the PR needs `owner-approved`.

## Test plan

- worker: `xml-events.test.ts` counts in one pass and refuses at the budget
  (the old fixtures, reused). The consumer logs one line per outcome with no
  file content.
- worker: `og/fonts.test.ts`. A card with katakana, Hangul, Arabic and 🏃
  draws no `.notdef` path. Every read goes to `MEDIA` and `fetch` is never
  called. A failed or slow read still renders. The manifest is pinned to
  its slices.
- worker: `cities.test.ts`. Seeded rows: an exact match, region and country
  filters, population order, accents, five at most, no match.
- ui: `CityFinder.dom.test.tsx` lists the candidates and Use this sends the
  one picked. e2e: the O1 journey's city step, extended.
- worker: `test/protocols/review-claim.test.ts`. node: the load script's row
  builder.

## Issues

- Closes: #918 (items 1–2), #966, #967, #549.
- Opens: the GPX/TCX cap raise and gzip (#918 items 3–4, after a production
  CPU figure). Outbox model test if #549 earns it.

## Open questions

- Design (to the coordinator): how Find shows several candidates. **Guess:**
  up to five rows in CityFinder's existing result band, each a Use this.
- #967's UI edits `onboarding/components/CalibrateForm.tsx` only after
  wave 27's tail merges and I rebase.
