## 1. Cloudflare account and domain

| step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | who                                            | cites      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- | ---------- |
| The `LINK_OPENS` binding's dataset, `dialed_link_opens` (design 364, #1680; owner-approved 2026-12-13): **nothing to do before the deploy.** Analytics Engine creates a dataset on its first write, as it did `dialed_vitals`, and a deploy that binds one not yet written succeeds. After the deploy, open a product link from a kit page, and check the next daily digest (12:00 UTC) has no `link-opens` line: a line there names the day the rollup could not read. Points are kept about 3 months, and the rollup reads only the last three days. | owner (check only; the binding is in the repo) | design 364 |

## 2. Vars and secrets

No new var or secret. `ANALYTICS_SQL_TOKEN` (Account Analytics Read, account-wide) already reads every dataset on the account, so it reads `dialed_link_opens` as it is. When this file is folded in, the token's row reads "165 · speed rollup; 364 · link opens rollup" under "read by", and adds to "without it": "No product link open is counted: the daily digest's `link-opens` line says so, and the opens are gone after Analytics Engine's ~3 months."

### Stage 0 — the owner alone

- **Products named by a site-wide og:title** (design 364, #1678). Until
  this deploy, the Open Graph rung named a product from any `og:title`.
  Running Warehouse sets that tag to "Contact us via LiveChat!" on every
  product page, so a pasted Running Warehouse link may have named a
  product that. After the deploy, list the suspects:
  `npx wrangler d1 execute dialed-core --remote --command "SELECT p.id, p.name, p.source_url FROM products p WHERE p.normalized_name LIKE '%livechat%' OR p.source_url LIKE '%runningwarehouse.com%'"`.
  The deploy fixes new reads only: a row's name is never rewritten by a
  re-read of a retailer's page. Correct each wrong name on the Desk (a
  name correction), using the brand's own name for the product. Check
  each garment that links to it too, since a runner's garment keeps the
  name it was saved under. Another shop whose `og:title` is the same on
  every page shows up as one name across several brands:
  `npx wrangler d1 execute dialed-core --remote --command "SELECT normalized_name, count(DISTINCT brand_id) AS brands FROM products GROUP BY normalized_name HAVING brands > 2"`.
