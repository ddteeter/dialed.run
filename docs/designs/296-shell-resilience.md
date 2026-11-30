# Design: 296 shell resilience

## Problem

The first deploy showed three shell faults. Hashed scripts are served with
`max-age=0, must-revalidate`, so every navigation re-checks each chunk (#1250).
A route script that fails to import says "Your connection dropped." and stays
broken (#1251). A form that navigates on success puts its button back to rest
before the page leaves (#1254). Three commits, one PR.

## Approach

**#1250.** `public/_headers` gains `/assets/*` →
`Cache-Control: public, max-age=31536000, immutable`. Cloudflare applies every
matching rule, so `/*`'s security headers still apply. Documents never reach
`_headers`: the Worker answers them with `private, no-store`
(`ops/edge/secure-response.ts`). The drift test now reads one rule at a time.

**#1251.** Premise checked: TanStack's `lazyRouteComponent` already reloads
once on a failed import. But its guard is a per-message sessionStorage flag
that never clears, so after one reload in a tab, every later failure reaches
the error screen, which `classifyFailure` words as a dropped connection.

- `classifyFailure` gains a `load` kind ahead of the `TypeError` branch,
  decided by `lib/import-failure.ts`. Its three openings are TanStack's
  `isModuleNotFoundError`. `@tanstack/router-core` is not our dependency, so
  the list is copied, and a node test reads the router's source and fails
  when the two differ.
- `lib/browser/reload-once.ts`: `didReloadOnce({ storage, now, reload })`
  reloads unless it already did in the last 60 s, so it never loops and a
  later deploy in the same tab still recovers. Refused storage means no reload.
- `RouteFailed` reloads on a `load` failure, drawing nothing meanwhile. If the
  guard refuses, the band says the new line with **Reload** (the root crash's
  label), because Try again's `router.invalidate()` cannot re-fetch a failed
  module.
- **No `vite:preloadError` listener.** It fires for every dynamic import,
  including one inside a form (the photo blur), where a reload loses what was
  typed. A failed route has nothing to lose.

**#1254.** `useFormSubmit` holds `pending` and the double-submit guard through
the announce grace and `await onSuccess`, and releases them in `finally`. A
form that navigates unmounts still pending. One that stays comes to rest when
`onSuccess` settles. A press meanwhile is dropped, but no longer silently,
because the button says it is working. `useAuthForm` passes through, and
`useControlAction` already behaved this way. A navigating `onSuccess` must
return its navigation: the onboarding routes' `{ void navigate() }` becomes
`() => navigate()`, their prop types widen to `() => void | Promise<void>`,
and `HandleForm`'s `settle` returns `onClaimed`'s. VerdictForm's `onSuccess`
waits on Noted's stat, so Log it now says Logging until the receipt is up.

## Contract touches

- Schema, bindings, queues, crons, routes: **none**.
- X2's new cause line, "The app needs a reload." (owner, 2026-11-29), reuses
  the band and the Reload label. No drawing is needed. `docs/product.md`
  §Forms & failure records it and the pending rule.

## Test plan

All vitest. No e2e: the auth journeys already cross log-in and sign-up.

- `static-headers.dom`: the year on `/assets/*`, no cache rule on `/*`.
- `import-failure` and `import-failure.node`: each engine's message, and the
  list matches TanStack's. `classify-failure.dom`: `load` vs `network`, offline.
- `reload-once.dom`: reloads, refuses inside 60 s, recovers after, refused storage.
- `system-state.dom`: a `load` error reloads. Refused, it shows the line and Reload.
- `submit-pending.dom` (new; `form.dom` is held): held through `onSuccess`,
  a second press dropped, rest after a staying success, `useAuthForm` and
  `HandleForm` pass the navigation through.
- Updated: two `form.dom` tests that checked for rest at "Saved." (held, so
  the push waits on #1301), `verdict-form.dom` (Logging while the stat is
  out), and `takedown-pages.dom` (a press that landed in the old gap).

## Issues

- Closes: #1250, #1251, #1254. Opens: none.

## Open questions

- GUESS: the 60 s window. A reload that fails again stops, and a later deploy
  still recovers.
