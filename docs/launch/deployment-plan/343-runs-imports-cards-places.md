### Stage 0 — the owner alone

The share cards' faces and emoji and Find's cities are loaded by CI, not by
hand (owner, 2026-12-07; design 343). What stays manual is done once, and
it must be done before this PR merges: merging deploys, and the deploy
binds a bucket that has to exist.

- **Create the bucket `dialed-static`** (#966): R2 → Create bucket,
  location automatic, with no public access and no custom domain. It
  holds only assets CI builds from public, openly licensed sources
  (Noto, OFL): nothing a user uploaded, nothing personal, nothing secret.
  The Worker reads it as `STATIC`.
- **Create its token**: R2 → Manage API tokens → Create API token, with
  permission **Object Read & Write**, applied to **specific buckets only:
  `dialed-static`**, no TTL and no IP filter. Keep the **Access Key ID**
  and the **Secret Access Key** it shows once. The upload goes through
  R2's S3 API, because a bucket-scoped token cannot use the REST API that
  Wrangler's object commands call.
- **Add both as secrets** of the GitHub environment `production`:
  `R2_STATIC_ACCESS_KEY_ID` and `R2_STATIC_SECRET_ACCESS_KEY`. Only the
  card-assets upload step reads them. The deploy token is unchanged.

Find's cities need nothing from the owner. On a deploy that finds the
`cities` table empty, CI builds the load from GeoNames (`cities1000`,
CC BY 4.0) and runs it after the migrations, before the new version takes
traffic. A later refresh of GeoNames' data stays manual:
`npx tsx scripts/load-cities.ts <a work folder outside the repo>`, then
the loop it prints.

#### Platform checks at the first deploy

- **The data loaded.** In the run's "Decide what data to load" job,
  the cities table was empty. "Build the cities load" and "Load the
  cities" ran, and "Build the card assets" and "Upload the card assets"
  put the set in `dialed-static`.
  `npx wrangler d1 execute dialed-weather --remote --command "SELECT count(*) FROM cities"`
  is about 172,000. From a browser on US Pacific time, Find for
  `Portland` offers Portland, OR first and says more places match. On
  the next push to main, "Decide" says the table is loaded and the
  card-assets build skips, so neither downloads anything.
- **A card draws another script and an emoji.** Make one kit public
  with a piece named `ジャケット 🏃`, open its card at `/og/kit/<entry id>`,
  and read the image: the name is in Japanese characters and the runner
  is drawn, with no boxes. Then read the card's request in Workers Logs:
  its CPU time is under the plan's per-request limit, and nothing was
  fetched outside the Worker.
