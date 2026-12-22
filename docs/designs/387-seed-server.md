# Design: #1917 (TEST-07) seed server

## Problem

An iOS journey needs a real account on the lane's local Worker, a real bearer
and known rows, before the app opens. The seeding code is TypeScript and the
journey is Swift, so a small HTTP server in Node sits between them. It also has
to break in web CI when a web change breaks seeding.

## Approach

`tsx e2e/support/seed-server.ts` reads `DIALED_E2E_PORT` (the Worker's port) and
listens on `127.0.0.1` at that port + 100, with the three endpoints of
`docs/ios/workplan/05-testing.md` §7.

```mermaid
sequenceDiagram
  participant J as Journey
  participant S as Seed server
  participant W as Worker (local)
  participant D as Local D1
  J->>S: POST /accounts {journey}
  S->>D: the harness's invite code
  S->>W: POST /api/auth/sign-up/email
  S->>D: re-key the confirm link
  S->>W: confirmEmailFn(token)
  S->>W: web sign-in, claimUsernameFn, web sign-out
  S->>W: POST /v1/auth/sign-in/email
  S-->>J: {email, password, userId, handle, token}
```

- **The stop condition does not fire.** Sign-up from Node goes through Better
  Auth's own endpoint with `admissionHeaders()`, as `scripts/api-contract/seed.ts`
  does. The Worker gains no route, flag or branch.
- **Confirm and the handle are server functions**, so `server-fn.ts` learns to
  call one: the id is read from the module the dev server serves to a browser, or
  from the build's manifest, and the body is written by `seroval`, the serializer
  Start uses. `confirmEmail` and `claimUsername` cannot run in Node (they reach
  `cloudflare:workers`), and writing the columns by hand would skip the app's own
  rules. The answers are not decoded: the account is checked by what it left
  (`emailConfirmed` in the `/v1` answer, the handle's row).
- **Refuses a database that is not local.** Before it listens it reads
  `wrangler.jsonc`, the config `withLocalDb` opens, and stops if a D1 binding is
  `remote`, or if the local D1 has no tables. If the Worker on the port belongs to
  another checkout, `/accounts` says so: the new user is not in this database.
- **Files:** `seed-server.ts`, `seed-accounts.ts`, `seed-scenarios.ts` and
  `seed-server.spec.ts`, in `e2e/support/`.

## Contract touches

- Schema, routes, bindings, queues, crons, screens: **none**.
- `seroval` becomes a declared dev dependency, at the version the lockfile
  already installs for Start. No new package is downloaded.
- `knip.json`: `e2e/**/*.ts` joins its `project` list (owner, 2026-12-22). It
  did not read `e2e/`, so it called `seroval` unused. It now reports unused
  exports there too, and this PR clears what it found.
  `e2e/support/demo.ts` is an entry, because demo specs in the gitignored
  `e2e/scratch/` import it.
- Protected paths: `test/architecture/seed-server-stays-out.test.ts` (new) and
  `knip.json`.

## Test plan

- Playwright, `e2e/support/seed-server.spec.ts`. It has to be e2e: the subject is
  a real Worker over HTTP and the D1 file two processes share. It opens no page.
  - an account's token reads an empty closet over `/v1`, then the seeded piece;
  - a config with a remote D1 stops the server before it listens;
  - two servers on two lane ports run at once, each naming its own Worker;
  - an unknown scenario, an unknown runner and a bad body are refused.
- Vitest (worker), `test/architecture/seed-server-stays-out.test.ts`: nothing
  under `src/` imports from `e2e/`.

## Issues

- Closes: #1917. Opens: none so far.

## Open questions

- The account has not been through onboarding: the iOS journeys start signed in
  and the plan does not ask for it. A scenario can add it.
