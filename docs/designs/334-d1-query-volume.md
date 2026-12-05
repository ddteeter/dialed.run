# Design: 334 D1 query volume

> Wave 27, lane 27b, #565. All five parts in one PR (owner, 2026-12-05,
> recorded on #565). Settled before this doc: D-123 holds, `cookieCache`
> stays out, cron and queue loops are #493, #492 stays its own item.

## Problem

Each signed-in request reads the session 3 or 4 times and runs the auth
gate's batch once per server function. A server-rendered page spends about
15 statements on that before it does any work. The scaling tests grow only
the reading runner's own rows, so a read that scans a shared table passes
them. The query baseline counts statements but not round trips, misses the
rate limiter, and fails nothing.

## Approach

1. **Read once per request.** `d1-session.ts` gains `requestCache<T>()`:
   a value held for the request's scope. It is dropped once the request
   writes to core, so a write and the gate after it never disagree.
   Outside a scope it holds nothing. Each scope counts its core writes;
   the cache is a `WeakMap` keyed by the scope, so `Scope` needs no slot
   per use.
   - **Session**: `auth/session.ts` reads `auth.api.getSession` through
     it, keyed by the `cookie` header. Every reader uses it: the gates,
     `getSession`, `signedInQuery` (so the root route's two reads share
     one) and `sessionFromRequest`.
   - **Gate rows**: `terms-gate.ts` caches the batch it read, by runner,
     with its level: `agreed` (3 seeks) or `confirmed` (5). A stronger
     gate's rows serve a weaker one, because they are the same seeks on
     the same primary before any write. A weaker gate's rows never serve
     a stronger one: that gate reads its whole batch, still one round
     trip. `pinPrimary` and `offerRunnerBookmark` still run on every
     call. `activeUserId` and `keepableUserId` (1 seek each, rare) and
     the session-create hooks keep reading: the hooks' second read is
     deliberate.
   - D-123 holds: every cached row came from the primary, in this
     request, after its last write.
2. **Scaling against the table.** Each shared-table read behind a page
   (world and following feed, runner search, profile, consensus,
   conditions, social-proof counts, product search, the Desk queues)
   gets a test that seeds about 1,000 rows from other runners. It asserts
   `EXPLAIN QUERY PLAN` shows no `SCAN` of a shared table, or that
   `rowsRead` stays within a stated bound. Each test is checked once,
   by hand, against its index dropped. **Found:** the public profile's
   photo read sought by status and read every passed photo on the site,
   and the Desk's runner list scanned every account. Migration 0010
   adds `entry_photos (entry_id, screen_status)` and `user (created_at)`.
   The Desk's filters and counts still read every account, and fixing
   that is a code change in 27c's files: #1602.
3. **Round trips.** `QueryTally` gains `roundTrips`: a bare statement
   counts one, and a whole batch counts one. It is carried through
   `counted-statement.ts`, the `x-d1-queries` header
   (`route;statements;roundTrips;rowsRead`), the lines, the report and
   the baseline.
4. **The rate limiter.** A worker test runs one `/api/auth/*` request
   through `createAuth` on an https origin, with the limiter on and with
   it off. The difference pins `AUTH_RATE_LIMIT_QUERIES` in
   `query-report.ts`, and the report adds one line with it.
5. **The baseline is a gate.** The teardown throws, which fails the run,
   when a route's p50 statements or round trips rise at all, or its max
   rises by more than `QUERY_NOISE` (2). Evidence: three main CI runs on
   2026-12-05 agree on the p50 of 211 of 212 routes; the one that
   differs changed code. The gate applies in CI (`CI`) and under
   `e2e:ci` (`E2E_CI_LOCK_HELD`), where the whole suite runs. A partial
   local run only reports. `QUERY_RECORD=1` re-records, as now. No
   workflow change: CI's dev e2e leg already runs the teardown.

## Contract touches

- Schema: core migration **0010**
  (`add_photo_status_user_created_weather_retry_indexes`). Additive:
  four indexes. Number from the coordinator. It also carries #1566's two
  (`runs_weather_pending`, partial on `weather_status = 'pending'`, and
  `imports_run`) for the hourly weather retry, so that is one migration,
  not two. D1 honours the partial index with the status bound as a
  parameter; checked with `EXPLAIN QUERY PLAN` in workerd.
- Routes, bindings, queues, crons, `.github/workflows/`: **none**.
- Protected paths: none expected. The new and changed files are already
  in `stryker.conf.json`'s globs.

## Test plan

- worker: `test/lib/request-cache.test.ts`: held in a scope, dropped on
  a core write, kept on a weather write, nothing outside a scope, two
  scopes apart.
- worker: `terms-gate` and `verification-gate` tests: a second gate in a
  scope reads nothing, `confirmed` serves `agreed`, `agreed` does not
  serve `confirmed`, and a write in between re-reads.
- worker: `test/auth/session-once.test.ts`: one read for two callers with
  the same cookie, and two for different cookies.
- worker: `test/auth/rate-limit-queries.test.ts` (part 4).
- worker: `query-tally`, `counted-statement` and `query-report` tests:
  round trips, the new header, and the gate's rules.
- worker: the new scaling tests (part 2), in `test/<module>/`.
- e2e: none new. The baseline is re-recorded from a full run.
  `/onboarding/done` should fall by about 10 statements.

## Issues

- Closes: #565, #1566.
- Opens: #1602 (the Desk's runner filters and counts).

## Open questions

- None open. Guesses for the reviewer to veto: `QUERY_NOISE` = 2 on max,
  with no tolerance on p50; and the gate applies only where the whole
  suite runs.
