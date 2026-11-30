# Re-fetch the products a 520 gave up on (#1263, design 297)

Before this change, a shop that answered the direct fetch with 520 never
got the proxy, and the sweep gave up on its product after six tries. The
fix only affects fetches made after it deploys, so the products already
given up on need one operator retry. This is a one-time owner step, done
once the fix is on production.

### Stage 1 — invited friends

- **Re-fetch what a 520 gave up on**, once design 297 is deployed. On the
  Desk, open Today → Gave up. For each enrichment row whose reason reads
  "The shop returned 520.", press **Retry** (re-fetch, not re-run
  extraction). It sends the product back through the fetch, which now
  falls back to the proxy. Check: the row leaves Gave up, and within a few
  minutes the product's piece shows a fabric composition, or the shop's
  page states none. A product reaches Gave up only at the first hourly
  sweep after its first day (24 hours from the paste) ends, so if one you
  expect is missing, look again after that hour.
