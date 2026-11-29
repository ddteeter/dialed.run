# Design: 296 shell resilience

## Problem

The first deploy showed three shell faults. Hashed scripts are served with
`max-age=0, must-revalidate`, so every navigation re-checks each chunk (#1250).
A route script that fails to import says "Your connection dropped." and stays
broken (#1251). A form that navigates on success drops its button back to rest
before the page leaves (#1254). Three commits, one PR.

## Approach

**#1250, cache the hashed files.** `public/_headers` gains a second rule,
`/assets/*` → `Cache-Control: public, max-age=31536000, immutable`. Cloudflare
merges every matching rule, so the security headers on `/*` still apply.
Documents never reach `_headers`: the Worker answers them, and
`ops/edge/secure-response.ts` sets `private, no-store`. The drift test's
reader stops at the next rule instead of reading to the end of the file.

**#1251, recover from a failed import.** Premise checked: TanStack's
`lazyRouteComponent` already reloads once on a failed import, but its guard is
a sessionStorage flag per error message that is never cleared. After one reload
in a tab, every later failure goes straight to the error screen, where
`classifyFailure` calls the `TypeError` a dropped connection.

- `classifyFailure` gains a `load` kind, ahead of the `TypeError` branch,
  decided by TanStack's own `isModuleNotFoundError` from `@tanstack/router-core`
  (derive, don't mirror: no second copy of the three engines' messages).
- `lib/browser/reload-once.ts`: `didReloadOnce({ storage, now, reload })` reloads unless it
  already reloaded in the last 60 s (whole seconds, `lib/now`), so the guard never loops and a later
  deploy in the same tab can still recover. Storage that throws counts as
  "already reloaded".
- `RouteFailed` handles a `load` failure by calling `didReloadOnce`. If the
  guard refuses, it shows the band with the new cause line and **Reload**
  (RootCrashedState's existing label) in place of Try again, because
  `router.invalidate()` never re-fetches a module the browser marked failed.
- **No `vite:preloadError` listener.** That event fires for _every_ dynamic
  import, including ones inside a form (the photo blur). A reload there throws
  away what the runner typed. Route failures already show a dead screen, so
  reloading there loses nothing.

**#1254, pending through the navigation.** `useFormSubmit` keeps `pending` and
the double-submit guard held through the announce grace and `await
onSuccess`, and releases them in the `finally`. A form that navigates away
unmounts while still pending. A form that stays comes back to rest when its
`onSuccess` settles. Before, the guard was released early so that a resubmit
inside the grace would not be dropped silently. The button now says it is
working, so dropping that resubmit is the guard doing its job.
`useAuthForm` passes through and inherits the change. Every navigating
`onSuccess` must hand back the navigation's promise. The onboarding routes do
`{ void navigate(...) }`, so they become `() => navigate(...)`, with their
prop types widened to `() => void | Promise<void>`. `HandleForm`'s `settle`
returns its `onClaimed`. An `onSuccess` that waits on other work stays pending
through it too. VerdictForm's waits on Noted's stat, and the button now says
Logging until the receipt is up, where before it rested for a moment first.
`useControlAction` already held pending through its `onSuccess`.

## Contract touches

- Schema changes: **none**. Bindings, queues, crons: **none**. New routes: none.
- Screens: X2 (loader failed) gets a new cause line, "The app needs a reload." (owner, 2026-11-29).
  It reuses the band and the Reload label, so no new drawing is needed.
- Docs: `docs/product.md` §Forms & failure, the failure kinds and their lines.

## Test plan

- `test/ops/static-headers.dom.test.tsx` (vitest): `/assets/*` carries the
  immutable year. No rule sets `Cache-Control` on `/*`. The `/*` rule still
  equals the Worker's headers.
- `test/ui/classify-failure.dom.test.tsx`: each engine's import message is
  `load`. A plain `TypeError` is still `network`.
- `test/lib/reload-once.dom.test.tsx`: first call reloads; a second call
  within 60 s refuses; after 60 s it reloads again; storage that throws refuses.
- `test/modules/system-state.dom.test.tsx`: a `load` error reloads. When the
  guard refuses, it shows the new line and Reload, which reloads.
- `test/ui/submit-pending.dom.test.tsx` (new file, because `form.dom.test.tsx`
  is held): pending holds until `onSuccess` settles, a resubmit during it is
  dropped, pending rests after a staying success, and `useAuthForm` and
  `HandleForm` hand their navigation through. Two tests in the held
  `form.dom.test.tsx` checked for rest straight after "Saved.", and now
  wait out the grace, so this PR's push waits on #1301.
  `verdict-form.dom.test.tsx` now expects Logging while the stat is out.
  In `takedown-pages.dom.test.tsx`, a test pressed Decline in the gap
  before its row settled. It drops that press (Enter had already sent the
  decision).
- e2e: none new. The journeys already cross sign-up and log-in. The demo
  video shows log-in's button pending through the navigation.

## Issues

- Closes: #1250, #1251, #1254.
- Opens: none yet.

## Open questions

- Settled (owner, 2026-11-29): the `load` cause line is "The app needs a reload."
- GUESS: the 60 s window. Long enough that a reload which fails again stops,
  short enough that a later deploy recovers.
