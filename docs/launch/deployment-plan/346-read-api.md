## 1. Cloudflare account and domain

| step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | who                                          | cites             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------- |
| The read API's host (design 346): `wrangler.jsonc` routes the Worker to `api.dialed.run` as a second Custom Domain. Before the deploy that adds it, make sure `api.dialed.run` has **no CNAME record**. Never attach it by hand: the pipeline's promote job (`wrangler triggers deploy`) creates it once that version serves 100%. A rollback to a version from before it leaves the domain attached, and the API's host then serves that older app until the next deploy: roll forward instead, or detach the domain with the rollback. After the deploy, check that `http://api.dialed.run/v1/meta` gets the edge's redirect to `https` (Always Use HTTPS), that `https://api.dialed.run/v1/meta` answers `{"apiVersion":1}`, and that `https://api.dialed.run/closet` answers a 404 problem, never the app. | owner (check only; the route is in the repo) | design 346, #1699 |

## 2. Vars and secrets

| name               | kind   | required | read by / written by    | without it                                                                                                                                                                                                                                              |
| ------------------ | ------ | -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `API_TOKEN_SECRET` | secret | yes      | 346 · `auth/api-tokens` | No read token is made, and every token request to the API is a reported 500. Any long random string, set once before design 346's PR 3 deploys: rotating it refuses every token ever made, so a rotation is a stop-and-ask with a re-mint plan (#1723). |

## 7. Abuse controls at the zone

- **A rate-limiting rule on the path prefix `/v1/`**, per IP, well above
  one build's needs (30–90 requests a build, design 130 §Cost controls),
  in place before the read API's token gate deploys (design 346, PR 4).
  It matches the path, not the host: only the API's host serves `/v1/`,
  and a path rule can be written on any plan. A malformed or forged token
  costs no D1 read, so this rule is what bounds one source's invocations
  (#1700).
