# Design: 331 Turnstile answered locally in e2e (#1501)

## Problem

The takedown journey failed twice in CI's e2e build leg on Turnstile,
not on our code. Siteverify was unreachable from the runner (#1498), and
the widget's token never arrived (#1500). Every sign-up in the suite goes
through the same two calls to Cloudflare, so any of them can flake the
same way. The suite tests our forms, not Cloudflare's endpoints.

## Approach

Both halves of Turnstile are answered on the machine, the way Garmin's
API already is (plan 160, `e2e/garmin/stub-origin.ts`). The owner chose
this over a spec-level retry (2026-12-03, on #1501).

- **The widget.** `e2e/support/turnstile-stub.ts`: an init script defines
  Turnstile's API before the app runs, so `ui/Turnstile.tsx` finds it
  loaded and never asks Cloudflare for its script. It answers with the
  dummy token Cloudflare's always-pass test secret accepts. It rides at the
  bottom of the fixtures, and in `signUpRunner`'s own context. Not a
  `context.route`: routing every request slowed page loads until the a11y
  fixture checked a document that was still parsing.
- **Siteverify.** `ops/edge/turnstile.ts` reads an optional
  `TURNSTILE_VERIFY_ORIGIN` (`ops/edge/siteverify.ts`, which plain Node
  can load). Unset, it is Cloudflare's origin, as now. It is honoured only
  for a loopback `http:` origin (localhost, 127.0.0.1), and only while the
  secret is Cloudflare's always-pass test secret, which accepts every token
  anyway. Anything else asks Cloudflare, a value that is not a string
  included. So the variable cannot point the bot check at a host that
  always says yes, and a real secret is never sent anywhere else. The
  Garmin stub server also answers `/turnstile/v0/siteverify`, and
  `pointServerAtStub` writes the origin into the e2e vars file, for dev
  and preview alike. Nothing in `ci.yml` or `wrangler.jsonc` changes.
- `known-user.ts`'s retry of an API sign-up refused by Turnstile goes:
  that refusal was the network, and the network is no longer in the path.
- **The a11y coverage baseline moves by this change's cost.** With the
  widget stubbed, no journey loads Cloudflare's script, so `Turnstile.tsx`'s
  script-loading branches (`whenLoaded`'s wait, its settle, load and error
  paths) are reached only by the dom tests: about four branches, 0.11
  points. `e2e/a11y-coverage.json`'s `branches` goes from 77.98 to 77.87
  (owner, 2026-12-03). Main's own drift (77.66 on 6778b4627's CI) stays
  measured against the band.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none**. One optional var in
  `src/env/env.d.ts`, which no deployment sets.
- Screens: none change.

## Test plan

- unit (`test/ops/turnstile.test.ts`): the verify URL is Cloudflare's when
  the origin is unset, blank, not a string or not loopback (https, another
  host, a host that only starts with localhost), and for any secret but
  the always-pass one. It is the stub's for `http://localhost:N` and
  `http://127.0.0.1:N` under that secret. `verifyTurnstileToken` reads the
  deployed var and secret.
- unit, law 10's shape: no deployed configuration sets the variable
  (`wrangler.jsonc`, `.dev.vars.example`, every workflow file).
- e2e: none new. The journeys that pass through Turnstile (auth, account,
  takedown, the setup's sign-ups) are the proof, on both legs.

## Issues

- Closes: #1501.
- Opens: none.

## Open questions

None. The scope (A over B) is the owner's call on #1501.
