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
`uvx`, WOFF, since satori reads no WOFF2), and puts them in `STATIC`
(`dialed-static`) under `fonts/`. Emoji come from Noto Emoji's SVGs (Apache 2.0) under
`fonts/emoji/`. The script writes a manifest (slice ranges and keys),
committed in `ops/public-web/og/`, so the Worker knows which slice holds a
character without a read. `loadAdditionalAsset` gets the slices a segment's
characters need through `env.STATIC`, keeps them per isolate, gives each read a
timeout, and returns `[]` on any failure, which keeps the box (law 5).

`dialed-static` is a bucket of its own (owner, 2026-12-07), not
`dialed-media`, which holds runners' photos. It holds only assets CI builds
from public, openly licensed sources: nothing a user uploaded, nothing
personal, nothing secret. The Worker only reads it, and
`test/architecture/static-bucket.test.ts` pins that. CI builds and uploads
the set (the card-assets jobs in `ci.yml`), so no step is manual. A job
with no secret builds it with uv and fontTools at pinned versions and
fails if the table it writes is not the one committed. A second job puts
it in the bucket through R2's S3 API. Its token is scoped to
`dialed-static` alone and held by that one step, which runs only the
runner's aws CLI. Wrangler's object commands go through the REST API,
which a bucket-scoped token cannot use. A set is named by the hash of the
table and the two scripts that pin its sources. The bucket's marker for
that hash, written after the upload, is what decides an upload. An Actions
cache entry saved after it only lets later pushes skip the build. It is
never taken for the files. The deploy waits for the upload, whatever its
result, so a new set is in the bucket before a version reads it (an
isolate keeps a miss). A failed upload never holds a deploy back.

**#967, cities from GeoNames.** Two new weather-DB tables (migration
`weather 0002_add_cities`, coordinator-assigned) hold GeoNames' `cities1000`
(CC BY 4.0). `cities` has GeoNames' id, the name, the region's code, name
and key, the country's two- and three-letter codes, name and key,
coordinates and population. `city_names` has one row for each name a city
is found by, as `normalizeIdentity` writes it: its name, its ASCII name, and its
Latin-script alternate names, the English ones among them (owner,
2026-12-06: about 608k rows; other scripts left out for now). A flag marks
the city's own names. The cities stay in the weather DB for now (owner,
2026-12-06); a reference DB of their own can come with a second reference
data set, and the move is a reload. `scripts/load-cities.ts` writes
batched `INSERT OR REPLACE` files stamped with the load's time, and a last
file that deletes every row an earlier load left, so re-running is harmless
(law 1).

The deploy loads them itself (owner, 2026-12-07): merging deploys, and with
an empty table every Find in production says "not found". A job with the
deploy token, which runs only Wrangler, asks whether a whole load is there
before anything downloads GeoNames. A load is whole when every city has
its names: the load writes every city before any name, and the reader
keeps only cities with a name and real numbers, so a load cut off part way
is not whole. A missing table counts as no load, and any other failure
stops the run. Only then does a job with no secret build the SQL. The
deploy job asks the same question again, after the migrations and before
the new version takes traffic, and runs each file only if the answer is
still no. That is "empty" on the first deploy, and a cut-off load is
finished by the next deploy, or by re-running the run. A refresh of
GeoNames' data stays a manual run of the script. `weather`'s `findCities(label, timeZone)` reads `city, region,
country` from the typed text and filters in SQL through `weatherDb()`: the
name key exactly, and the region or country (by name, or by code) when
typed. It returns five at most, and whether a sixth matched. The cities
it is the own name of come first ("Portland" before Sandusky, OH, once
called that). Within each group, the cities in the browser's time zone
come first, then the most populous (Round 70 · 410, #1654). The zone is
`Intl`'s, which CityFinder sends with the label (`lib/dates`'
`deviceTimeZone`). It is compared with GeoNames' zone for each city, in
`cities.time_zone`, and never kept. Find then offers those candidates as
the ruling draws them, and Use this saves the chosen one under the name
built from the fields (US regions as postal codes). Visual
Crossing's `resolvePlace`, `resolvePlaceFor` and `placeNameOf` go. No
provider call, so no weather budget is spent.

**#549, fc.commands.** `test/protocols/review-claim.test.ts` (worker
project): a model written from the claim-lease description (two tabs, the
clock), with commands Claim, Resolve, Advance, Sweep and ResolveRace,
invariants after every step, a pinned seed and `numRuns` 20.

## Contract touches

- Schema: **two additive tables**, `cities` (with GeoNames' `time_zone`)
  and `city_names`, in weather
  `0002_add_cities` (coordinator, 12-06), with `KEPT` rows in
  `tables-leave.node.test.ts` (reference data, replaced by a reload) and
  owner rows in `eslint/table-owners.ts` (coordinator's yes, 12-06).
- `CityLookup` (`lib/contracts/city-lookup.ts`): `found` carries `places`,
  one to five candidates, and `hasMore`. Each is a `FoundPlace`: the old
  address, coordinates and stamp, plus `parts` (city, region, country) for
  a row. `cityLookupInput` takes an optional `timeZone`. O1's form and Your
  conditions pass all of it through unchanged. One field, `ui/CityFinder`,
  on both.
- Bindings: `STATIC` → `dialed-static` (owner, 2026-12-07). Dev
  dependencies: `@fast-check/vitest`.
- CI: the cities jobs (`data-needs`, `cities-build`, and a load in
  `deploy`) and the card-assets jobs (`card-assets-build`,
  `card-assets-upload`), with new secrets `R2_STATIC_ACCESS_KEY_ID` and
  `R2_STATIC_SECRET_ACCESS_KEY` in the production environment. The owner
  granted this PR `wrangler.jsonc` and `.github/workflows/ci.yml`
  (2026-12-07).
- Notices: GeoNames, Noto fonts and Noto Emoji in
  `docs/legal/third-party-notices.md` (shown on `/open-source`). The owner reads
  the wording before ship.
- Protected paths: `scripts/`, `wrangler.jsonc` and `.github/workflows/`,
  so the PR needs `owner-approved`.

## Test plan

- worker: `xml-events.test.ts` counts in one pass and refuses at the budget
  (the old fixtures, reused). The consumer logs one line per outcome with no
  file content.
- worker: `ops/card-assets.test.ts` and `ops/og-fallback.test.tsx`. A
  card with katakana, Hangul, Arabic and 🏃 draws each from the store
  where it drew a box. Every read goes to the store and `fetch` is never
  called. A failed or slow read still renders. The generated table holds
  every script satori names. node: the script's slicing.
- worker: `weather/cities.test.ts`. Seeded rows: an exact match, region and
  country filters, own names first, population order, accents, five at
  most, no match.
- ui: `city-finder.dom.test.tsx` lists the candidates and Use this sends the
  one picked. e2e: the O1 journey's city step uses the real Find against
  one seeded city.
- worker: `test/protocols/review-claim.test.ts`. node: the load script's row
  builder.

## Issues

- Closes: #918 (items 1–2), #966, #967, #549, #1654.
- Opens: the GPX/TCX cap raise and gzip (#918 items 3–4, after a production
  CPU figure). Outbox model test if #549 earns it.

## Open questions

- Design (to the coordinator): how Find shows several candidates.
  **Answered in Round 70 · 410 (#1654)** and built as drawn. What the board
  leaves out is in `docs/design-deltas/343-runs-imports-cards-places.md`.
- #967 needed no edit to `onboarding/components/CalibrateForm.tsx` or
  `ConditionsTab.tsx`. `FoundPlace` gained `parts` and the answer gained
  `hasMore`, and both pass through those files untouched; only their
  tests' fixtures moved.
