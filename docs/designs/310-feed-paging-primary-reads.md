# Design: 310 feed paging, primary reads, and two infra items

## Problem

The Following feed shows the newest 20 kits and can't reach an older one
(#1355). A copyright-held photo still lists on its author's own card
(#1356). Two checks that authorize a write read the replica (#1324), and the
lint rule that should have caught them doesn't (#1362). Separately, every
production Sentry trace is minified (#1244), and `wrangler.jsonc` can change
production without the owner's label (#1304). Two PRs: the feed PR (the first
four issues) and the infra PR (the last two).

## Approach

**Feed PR**

- **#1355, owner's call (2026-11-30): a "Show more" button at the end of the
  list**, not infinite scroll. `Feed` takes `nextCursor` and a `loadPage`
  prop (the route passes `followingFeedQuery`, since a component never
  imports a server function). A small hook in `Feed.tsx` holds the extra
  pages and the cursor, and dedupes by `entryId`. The button is a
  `SECONDARY_PILL` with `PendingLabel`'s breathing brackets while loading and
  `aria-busy`/`aria-disabled`, never `disabled`. A failed load keeps the
  button and announces "Couldn't load more. Try again." in the screen's one
  `FormStatus` (owner's wording, 2026-11-30).
  The route returns `page.nextCursor`. There's no board, so a Design ask
  opens for the surface (placeholder protocol).
- **#1356**: in `following/feed.ts`, the own-entry arm of `showable` becomes
  `and(inArray(entryId, own), ne(screenStatus, heldPhotoStatus))`, the same
  as entry detail and the photo route. The story's step 4 in
  `docs/diagrams/flows/feed.c4` gains "except one a copyright takedown holds".
- **#1324**: `assertOwnsEntry` takes the `PrimaryCoreDb` that `submitVerdict`
  already holds. The closet's create, update, retire, unretire and tap-list
  handlers pass `primaryCoreDb()`, and `withResolvedProduct` and the
  product-link functions that reach `isUnconfirmed` type their handle
  `PrimaryCoreDb`. Then I sweep the other write handlers for an authorizing
  `coreDb()` read and fix what I find.
- **#1362**, `eslint/batch-primary-reads.ts`: (1) follow an awaited call to a
  same-file function that takes no handle and reads through a module-level
  `db()` returning `coreDb()`; (2) also hold reads before an awaited
  single-statement `insert`/`update`/`delete`. Measure (2) on `src/` first.
  If it reports many reads that decide nothing, narrow it to reads feeding a
  branch that guards the write. The fixtures are #1324's two sites, before
  and after.
  - **Measured (2026-11-30):** 30 sites, about 20 of them reads that decide
    their write. The coordinator ruled that all of them get fixed in this
    PR. Each fix is the `PrimaryCoreDb` type plus `primaryCoreDb()` in the
    handler; in other lanes' files the edits go no further.
  - A hand-off to a same-file function is read rather than assumed, so a
    function given the handle only to build a statement reads nothing
    (`emailLinkWrite`).

**Infra PR**, under the owner's one-time grant on `ci.yml`,
`protected-paths.yml` and `vite.config.ts`:

- **#1244**: keep Toucan. toucan-js 4 runs on `@sentry/core` 8.9.2, whose
  `prepareEvent` adds `_sentryDebugIds` as `debug_meta`, so debug-id upload
  resolves frames with no `RewriteFrames`. `@sentry/cloudflare` would be a
  rewrite of `ops/sentry` for no gain here.
  - The `bundle` job runs `sentry-cli sourcemaps inject dist/server` after the
    build. It needs no secret.
  - The `deploy` job runs `sentry-cli sourcemaps upload --release $GITHUB_SHA`
    before `wrangler versions upload` (the gradual deploy, #575), with only
    `SENTRY_AUTH_TOKEN`. Maps for a version the smoke test rolls back serve
    nothing, which is harmless.
  - Toucan's `release` is the build flag `VITE_SENTRY_RELEASE`
    (`src/env/flags.ts`), which the bundle job sets to the commit. So
    `vite.config.ts` is unchanged.
  - The server build already maps every chunk that names a map (315). The
    7 that name none have nothing of ours to map: the bundler runtime, the
    Start manifest, and bare re-exports. `check:bundle` fails if the entry
    names no map, or if a chunk names a map that isn't there.
  - The upload step is `continue-on-error`: a Sentry outage, or the token
    not existing yet, leaves traces minified and doesn't block the deploy.
  - `@sentry/cli` 3.8.2 is pinned, with `"@sentry/cli": false` in
    `allowScripts` (owner's grant extended, 2026-11-30, on #1244).
  - The new secret is a row in
    `docs/launch/deployment-plan/310-sentry-source-maps.md`.
- **#1304**: add `wrangler\.jsonc` to `PROTECTED` and the header comment, and
  `"wrangler.jsonc"` to the test's `it.each`.

## Contract touches

- Schema changes needed: **none**
- New route files: none (`src/routes/feed/index.tsx` passes two more props)
- New bindings/queues/crons: **none**. One new GitHub secret,
  `SENTRY_AUTH_TOKEN`, created by the owner (granted on #1244).
- Screens: E1 gains its end-of-list control, an undesigned surface whose
  Design ask is listed below.

## Test plan

- `Feed.dom.test.tsx` (ui): no button without a cursor; Show more appends the
  next page and sends the cursor; the button breathes and stays focusable
  while loading; a failure keeps the button and reports in the status; a
  repeated entry isn't drawn twice.
- `test/feed/feed.test.ts` (worker): the 21st entry is reached through
  `nextCursor` via the route's own call shape. A held photo is left off its
  author's card, beside the copyright-hold test.
- worker tests that pin the ownership check and `isUnconfirmed` to the
  primary, using `test/d1-spy.ts`'s `spiedBinding`, as `test/auth/d1-request`
  does.
- `batch-primary-reads.node.test.ts` (node): helper-through-`db()` reported
  and its fixed form clean; a read before a single write reported and its
  fixed form clean; a read before a write that it doesn't decide, per the
  measurement.
- e2e: the feed journey reaches a second page (a server function newly wired
  to a screen), by extending the existing feed journey.
- `protected-paths.node.test.ts`: `wrangler.jsonc` fails without the label.
- `check:bundle`: the Worker entry and every chunk that names a map have it. A sentry test
  checks that `release` reaches Toucan.

## Issues

- Closes: #1355, #1356, #1324, #1362 (feed PR); #1244, #1304 (infra PR).
- Opens: #1371, the Design ask for the feed's end-of-list control.

## Open questions

None open. The owner granted the `@sentry/cli` pin and the
`check-bundle.ts` edit on #1244 (2026-11-30).
