# Design: 366 Enforce the CSP

## Problem

The full Content-Security-Policy ships report-only (OPS-8), and nothing in CI
fails on a violation except four pages in `e2e/desk/desk-door.spec.ts`. The
owner's call on #849 (2026-11-18) is that the flip rests on tests, not on
waiting for reports. This lane builds that coverage (#849), then enforces the
policy (#362). Alongside it: two override pins and a read of two red Dependabot
PRs.

## Approach

**PR 1: the coverage.**

1. **`e2e/support/csp-violations.ts`, an auto fixture at the bottom of the
   suite's chain** (under `turnstile-stub.ts`, so everything that imports `test`
   from `a11y`, `demo` or `walkthrough` gets it). An init script on the context
   records every `securitypolicyviolation` (disposition, directive, blocked URI,
   source and line, document URL). A console listener catches Chromium's
   "Content Security Policy" lines, which fire where no listener can see them.
   At the end of the test, any violation on an app-origin document fails it,
   listing the directive, the blocked URL and the page. A page on another origin
   (`openBoard`'s boards) is not the app and is skipped. Desk-door's own
   `violationsVisiting` then uses the shared recorder instead of its copy, and
   keeps its "and hydrates" check.
   - **No switch turns it off.** The fixture always fails on a violation. The
     fixture's own spec, which breaks the policy on purpose, makes a context of
     its own and watches it with the exported `watchViolations`, in the open.
   - **A context a helper makes is watched too.** `signUpRunner` watches the
     context it signs a runner up in and checks it before handing it back, so
     the demo accounts' setup and every walkthrough's sign-up fail on a
     violation. `accounts.setup.ts` and `closet/closet-filters.spec.ts` take
     `test` from the fixture.
   - **Workers are not watched.** A worker runs no init script, and Playwright
     1.65 passes on only a worker's own `console` calls, never the browser's
     line about what the worker's policy refused (a probe in this lane saw the
     worker's own `securitypolicyviolation` event fire, and no line reach the
     test). The app starts none: the face blur's detector runs MediaPipe on the
     page. `e2e/csp/detector.spec.ts` checks it, in Chromium on both servers and
     in WebKit on the build: it waits for MediaPipe's own wasm and model, so the
     browser's built-in face detector cannot pass it, and asserts the page holds
     no worker. PR 2 drops `blob:` from `worker-src` on that reading.
   - **A page with scripts off** reports only through the console line, and the
     end of its watch does not wait on the page.
   - `test/e2e-support/csp-reach.node.test.ts` lists the files that may take
     `test` straight from Playwright, each with its reason, and fails on a
     `newContext` in `e2e/` that is not watched.
2. **Every inline script is the framework's.** Nothing under `src/` (tests
   aside) writes a JSX `<script>`, uses `dangerouslySetInnerHTML`, or builds a
   script element except Turnstile's, which loads a `src` the policy names. The
   root route's head `scripts` are written by the router, which stamps the nonce
   or the open-web marker. The check is a `no-restricted-syntax` selector in
   `eslint.config.js` (owner's grant, below). It refuses each way to make a
   script element: `createElement` or `createElementNS` of one in any case, by
   string or template, bare or on any object, React's and the JSX runtime's own
   calls, `createContextualFragment` and `document.write`. Turnstile's exemption
   covers exactly `document.createElement("script")`, the one form it uses.
3. **WebKit (#849 item 3)**: a `webkit` Playwright project that runs only
   `e2e/csp/*.webkit.spec.ts`: the key pages signed out and in, and a photo
   through face blur (MediaPipe's `'wasm-unsafe-eval'`). CI installs WebKit
   beside Chromium (owner's grant, below).
4. **Docs**: the CSP comment in `security-headers.ts` names the fixture, not
   desk-door, and the deployment plan's row says the flip rests on tests.

**PR 2 (or the same PR, as the owner chooses): the flip.** `CSP_HEADER` becomes
`Content-Security-Policy`, with `report-uri /api/csp-report` kept so a blocked
violation is still reported. `worker-src` loses `blob:`: the app starts no
worker, and the detector spec holds it to that. The separate enforced subset
(`ENFORCED_DIRECTIVES`, SA-M40/SA-L08) becomes redundant, because the full
policy now enforces those same directives. It goes, and so does its line in
`public/_headers`. `test/ops/static-headers.node.test.ts` pins both copies.

**What the suite cannot see.** The suite stubs Turnstile (#1501), so it never
loads the real widget. Its origin is already in `script-src` and `frame-src`, as
Cloudflare's docs ask. PR 2 adds a step to the production smoke spec
(`e2e/smoke/production.smoke.ts`) that opens `/auth/signup` on the uploaded
version and puts the smoke spec under the fixture. A violation, or a sign-up
page that is not a 200 with its heading, fails the smoke and rolls the deploy
back; a widget frame that never comes, with no violation, writes a warning on
the smoke job and leaves the deploy alone (owner, 2026-12-11 on #362). The
fixture judges a console line by the document it names, so Turnstile's frame
answers to its own policy, not ours. Sign-in by Google or Strava leaves by
redirect (`form-action`). Both are listed in the PR as watch items, not
blockers.

**Dependency hygiene.** In `package.json` `overrides`, minimatch goes from
11.0.11 to 11.0.12 and ws from 8.23.1 to 8.23.2. `docs/dependencies.md`
§Overrides changes only if a reason changed. The failing jobs on #1744 and #1745
are read and sorted (mechanical, or needing code) for the coordinator. Only one
needed code: #1745's ui mutation shard failed on `test/weather/retry.test.ts`,
whose window age straddled an hour. Its tests now freeze `Date.now` as they
start.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none**
- Screens: none. The change is in the headers of every response.

## Test plan

- `csp-violations` fixture (e2e: only a real browser raises the event). It rides
  on every e2e test, on both `E2E_SERVER` legs. Its own spec in `e2e/support/`
  loads a page that breaks the policy (an inline script with no nonce, put in
  through `page.route`) and checks that the recorder lists it with its directive
  and URL.
- The inline-script check: vitest `node` or lint (see below), with the sabotage
  cases (`<script>`, `dangerouslySetInnerHTML`, `createElement` without a `src`)
  caught, and the router's head scripts passed.
- The flip: `security-headers.test.ts` and `static-headers.node.test.ts`
  updated, and desk-door's header checks read the enforced name.

## Issues

- Closes: #849, #362.
- Opens: any violation the fixture finds that is not ours to fix here, and the
  Dependabot items that need code.

## Owner's answers (2026-12-10)

- **The inline-script check is a lint selector**: one granted edit to
  `eslint.config.js` (`no-restricted-syntax`), not an architecture test.
- **A WebKit smoke project**: a granted edit to `.github/workflows/ci.yml`
  installs WebKit beside Chromium, and a small CSP-only spec (the key pages, and
  a photo through face blur) runs in it. Firefox waits.
- **The flip is PR 2**, approved once PR 1's fixture is green across the suite.
