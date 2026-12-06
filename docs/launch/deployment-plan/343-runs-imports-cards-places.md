### Stage 0 — the owner alone

- **The share cards' faces and emoji are in `MEDIA`** (#966, design 343).
  A card draws text in a script its bundled faces lack (Japanese, Arabic,
  Hindi and the rest) and any emoji from Noto files under `fonts/` in
  `dialed-media`. Without them, those characters draw as boxes and the
  card still renders. Build the files and upload them, once, and again
  whenever `scripts/card-fonts.ts` changes its pins or its faces:
  1. Install `uv` (for `uvx`, which runs fontTools); `git` is needed too.
  2. `npx tsx scripts/card-fonts.ts <a work folder outside the repo>`.
     It downloads the pinned faces, cuts about 1,200 slices, copies
     about 4,000 emoji SVGs (about 85 MB in all), and rewrites
     `src/modules/ops/public-web/og/card-faces.json`. If `git diff`
     shows that file changed, the pins changed: commit it and deploy it
     with the upload, not before.
  3. Run the upload command it prints:
     `npx wrangler r2 bulk put dialed-media --remote --filename <work folder>/upload.json`.
     A re-run is harmless: each key is the same file, and a put replaces
     it.

- **Find's cities are in the weather database** (#967, design 343). Find
  matches a typed city against GeoNames' `cities1000` (CC BY 4.0) in
  `dialed-weather`'s `cities` and `city_names` (migration `0002_add_cities`,
  applied with the weather migrations). With no rows, every Find says the
  city was not found. Load them once, and again whenever GeoNames' data
  should be refreshed (it changes daily; a few times a year is plenty):
  1. `npx tsx scripts/load-cities.ts <a work folder outside the repo>`. It
     downloads `cities1000.zip`, `admin1CodesASCII.txt` and
     `countryInfo.txt` from `download.geonames.org`, and writes about
     18 SQL files (about 40 MB: 172,000 cities and 608,000 names) under
     `<work folder>/cities-sql/`.
  2. Run the loop it prints, which runs each file in order with
     `npx wrangler d1 execute dialed-weather --remote --yes --file …`, and
     stops at the first failure. Run it again from the start after a
     failure: every file replaces what it writes, and the last file, which
     deletes the rows an earlier load left, runs only once the rest have.
  3. Check: `npx wrangler d1 execute dialed-weather --remote --command "SELECT count(*) FROM cities"`
     is about 172,000. Then, from a browser on US Pacific time, Find for
     `Portland` offers Portland, OR first and says more places match.

#### Platform checks at the first deploy

- **A card draws another script and an emoji.** Make one kit public
  with a piece named `ジャケット 🏃`, open its card at `/og/kit/<entry id>`,
  and read the image: the name is in Japanese characters and the runner
  is drawn, with no boxes. Then read the card's request in Workers Logs:
  its CPU time is under the plan's per-request limit, and nothing was
  fetched outside the Worker.
