## 1. Cloudflare account and domain

| step                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | who                                          | cites             |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ----------------- |
| The read API's host (design 346): `wrangler.jsonc` routes the Worker to `api.dialed.run` as a second Custom Domain. Before the deploy that adds it, make sure `api.dialed.run` has **no CNAME record**. Never attach it by hand: the pipeline's promote job (`wrangler triggers deploy`) creates it once that version serves 100%. A rollback to a version from before it leaves the domain attached, and the API's host then serves that older app until the next deploy: roll forward instead, or detach the domain with the rollback. After the deploy, check that `http://api.dialed.run/v1/meta` gets the edge's redirect to `https` (Always Use HTTPS), that `https://api.dialed.run/v1/meta` answers `{"apiVersion":1}`, and that `https://api.dialed.run/closet` answers a 404 problem, never the app. | owner (check only; the route is in the repo) | design 346, #1699 |

## 2. Vars and secrets

| name               | kind   | required | read by / written by    | without it                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | ------ | -------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `API_TOKEN_SECRET` | secret | yes      | 346 · `auth/api-tokens` | No read token is made, and every token request to the API is a reported 500. Any long random string (at least 32 characters: `openssl rand -base64 32`), never the value CI or a `.dev.vars` uses, since CI's tokens show in its traces and videos; set once before design 346's PR 3 deploys: rotating it refuses every token ever made, so a rotation is a stop-and-ask with a re-mint plan (#1723). |

## 6. Spend caps

| vendor     | action                                                                                                                                                                                                                                                                                                                                              | cites                                 |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Cloudflare | The read API's limiter, `READ_API_LIMITER` (namespace `1001`, design 346 PR 4). Before PR 4 deploys, check in the dashboard whether the account is billed for rate-limiting bindings; if it is, add the cost to this row and to the usage notifications. A namespace id is unique across the account: check that no other Worker on it uses `1001`. | design 346, design 130 §Cost controls |

## 7. Abuse controls at the zone

- **A rate-limiting rule on the path prefix `/v1/`**, per IP, well above
  one build's needs (30–90 requests a build, design 130 §Cost controls),
  in place before the read API's token gate deploys (design 346, PR 4).
  It matches the path, not the host: only the API's host serves `/v1/`,
  and a path rule can be written on any plan. A malformed or forged token
  costs no D1 read, so this rule is what bounds one source's invocations
  (#1700). Done 2026-12-12: 150 requests per 10 seconds per IP, then a
  10-second block (the Free plan's settings).

## 11. Rollout gates

### Stage 0 — the owner alone

- **Stop and check before design 346's PR 4 (the token gate) deploys.**
  From PR 4 on, an account with no password can't make a read token.
  Someone with production access lists the unrevoked tokens whose owner
  has no password sign-in, and for each one either revokes it (Settings ›
  Account › API tokens, signed in as that account, or `revoked_at` set by
  hand) or has the owner confirm it is theirs and keep it:

  ```sh
  npx wrangler d1 execute dialed-core --remote --command "SELECT t.id, t.user_id, t.name, t.created_at FROM api_tokens t WHERE t.revoked_at IS NULL AND NOT EXISTS (SELECT 1 FROM account a WHERE a.user_id = t.user_id AND a.provider_id = 'credential')"
  ```

  Deploy only once the list is empty or every row on it is confirmed.

- **The emailed link needs no step of its own.** From the PR that adds
  it, an account with no password makes a read token through a one-use
  link emailed to its address (design 346 §Tokens). It adds no secret,
  binding or migration: the link is an `email_verifications` row of
  purpose `token`, and the send uses the email binding the app already
  has. The check above stays as it ran.
