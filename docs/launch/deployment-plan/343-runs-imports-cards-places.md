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

#### Platform checks at the first deploy

- **A card draws another script and an emoji.** Make one kit public
  with a piece named `ジャケット 🏃`, open its card at `/og/<entry id>`,
  and read the image: the name is in Japanese characters and the runner
  is drawn, with no boxes. Then read the card's request in Workers Logs:
  its CPU time is under the plan's per-request limit, and nothing was
  fetched outside the Worker.
