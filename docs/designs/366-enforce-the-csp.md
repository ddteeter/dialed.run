# Design: 366 Enforce the CSP

## Problem

The full Content-Security-Policy ships report-only (OPS-8), and nothing in CI
fails on a violation except four pages in `e2e/desk/desk-door.spec.ts`. The
owner's call on #849 (2026-11-18) is that the flip rests on tests, not on
waiting for reports. This lane builds that coverage (#849), then enforces the
policy (#362). Alongside it: two override pins and a read of two red
Dependabot PRs.

## Approach

**PR 1: the coverage.**

1. **`e2e/support/csp-violations.ts`, an auto fixture at the bottom of the
   suite's chain** (under `turnstile-stub.ts`, so everything that imports
   `test` from `a11y`, `demo` or `walkthrough` gets it). An init script on the
   context records every `securitypolicyviolation` (disposition, directive,
   blocked URI, source and line, document URL). A console listener catches
   Chromium's "Content Security Policy" lines, which fire where no listener
   can see them. At the end of the test, any violation on an app-origin
   document fails it, listing the directive, the blocked URL and the page. A
   page on another origin (`openBoard`'s boards) is not the app and is
   skipped. Desk-door's own `violationsVisiting` then uses the shared
   recorder instead of its copy, and keeps its "and hydrates" check.
2. **Every inline script is the framework's.** Nothing under `src/` (tests
   aside) writes a JSX `<script>`, uses `dangerouslySetInnerHTML`, or builds a
   script element except Turnstile's, which loads a `src` the policy names.
   The root route's head `scripts` are written by the router, which stamps
   the nonce or the open-web marker. The check is a `no-restricted-syntax`
   selector in `eslint.config.js` (owner's grant, below).
3. **WebKit (#849 item 3)**: a `webkit` Playwright project that runs only
   `e2e/csp/*.webkit.spec.ts`: the key pages signed out and in, and a photo
   through face blur (MediaPipe's `'wasm-unsafe-eval'`). CI installs WebKit
   beside Chromium (owner's grant, below).
4. **Docs**: the CSP comment in `security-headers.ts` names the fixture, not
   desk-door, and the deployment plan's row says the flip rests on tests.

**PR 2 (or the same PR, as the owner chooses): the flip.** `CSP_HEADER`
becomes `Content-Security-Policy`, with `report-uri /api/csp-report` kept so
a blocked violation is still reported. The separate enforced subset
(`ENFORCED_DIRECTIVES`, SA-M40/SA-L08) becomes redundant, because the full
policy now enforces those same directives. It goes, and so does its line in
`public/_headers`. `test/ops/static-headers.node.test.ts` pins both copies.

**What the suite cannot see.** The suite stubs Turnstile (#1501), so the
real widget under an enforced policy is covered only by the production
smoke spec. Its origin is already in `script-src` and `frame-src`, as
Cloudflare's docs ask. Sign-in by Google or Strava leaves by redirect
(`form-action`). Both are listed in the PR as watch items, not blockers.

**Dependency hygiene.** In `package.json` `overrides`, minimatch goes from
11.0.11 to 11.0.12 and ws from 8.23.1 to 8.23.2. `docs/dependencies.md`
§Overrides changes only if a reason changed. The failing jobs on #1744 and
#1745 are read and sorted (mechanical, or needing code) for the coordinator.
Only one needed code: #1745's ui mutation shard failed on
`test/weather/retry.test.ts`, whose window age straddled an hour. Its
tests now freeze `Date.now` as they start.

## Contract touches

- Schema changes needed: **none**
- New route files: **none**
- New bindings/queues/crons: **none**
- Screens: none. The change is in the headers of every response.

## Test plan

- `csp-violations` fixture (e2e: only a real browser raises the event). It
  rides on every e2e test, on both `E2E_SERVER` legs. Its own spec in
  `e2e/support/` loads a page that breaks the policy (an inline script with
  no nonce, put in through `page.route`) and checks that the recorder lists
  it with its directive and URL.
- The inline-script check: vitest `node` or lint (see below), with the
  sabotage cases (`<script>`, `dangerouslySetInnerHTML`, `createElement`
  without a `src`) caught, and the router's head scripts passed.
- The flip: `security-headers.test.ts` and `static-headers.node.test.ts`
  updated, and desk-door's header checks read the enforced name.

## Issues

- Closes: #849, #362.
- Opens: any violation the fixture finds that is not ours to fix here, and
  the Dependabot items that need code.

## Owner's answers (2026-12-10)

- **The inline-script check is a lint selector**: one granted edit to
  `eslint.config.js` (`no-restricted-syntax`), not an architecture test.
- **A WebKit smoke project**: a granted edit to `.github/workflows/ci.yml`
  installs WebKit beside Chromium, and a small CSP-only spec (the key pages,
  and a photo through face blur) runs in it. Firefox waits.
- **The flip is PR 2**, approved once PR 1's fixture is green across the
  suite.
