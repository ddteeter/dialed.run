## 2. Vars and secrets

| name                 | kind   | required | read by / written by      | without it                                                                                                                                                                                                                                                                                                                                                                                                   |
| -------------------- | ------ | -------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `API_SESSION_SECRET` | secret | yes      | 370 · `auth/api-sessions` | The app's sign-in, sign-out and session rows are each a reported 500, and no app session is made; the web is untouched. Any long random string (at least 32 bytes: `openssl rand -base64 32`), different from `BETTER_AUTH_SECRET` and `API_TOKEN_SECRET` (the instance refuses either) and from the value CI or a `.dev.vars` uses. Rotating it ends every app session at once: each runner signs in again. |

## 11. Rollout gates

### Stage 0 — the owner alone

- **Before design 370's A3 deploys, set `API_SESSION_SECRET`** with
  `npx wrangler secret put API_SESSION_SECRET --name dialed`, then check
  that `npx wrangler secret list --name dialed` names it. The list shows
  names only; no value is written anywhere but the password manager.
