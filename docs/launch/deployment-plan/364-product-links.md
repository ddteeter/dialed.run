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
