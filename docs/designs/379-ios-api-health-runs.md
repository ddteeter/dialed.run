# Design: 379 a run from Apple Health

> Lane 33a, wave 33, PR 4. #1915 (API-14a) and #1916 (API-15a).
> Plan: `docs/ios/workplan/02-api.md`, "Health runs and offline writes" 1 to 5.

## Problem

In the friends build a run reaches dialed.run from Apple Health. The app needs
to send it once, however many times or devices send it, and to read it back.

## Approach

- **`run`**: `GET /v1/runs/{runId}` mirrors `getRunSummaryFn` through a new
  `runs/ops`. It says where the conditions stand (`weatherStatus`).
- **`healthRun`**: `POST /v1/runs/health`, `header-key`, its own path in
  `runs/health-run.ts` rather than `submitManualRun` with a source: nothing is typed,
  the start is never the form's, and an overlap is an answer, not a second run.

### The body (D-256)

Strict. Required: `startedAt` (RFC 3339), `durationS` (whole, elapsed),
`distanceM` (above 0), `externalId`. Optional: `rpe` (1 to 10), `lat` with `lng`,
`indoor`. `null` is refused. The fields are one constant, `HEALTH_RUN_FIELDS`. A
start more than a day ahead is a 400, as a file's is. The point is rounded by
`storedStart` before any use. An outdoor run with no point takes the runner's
saved place, as a typed one does. `rpe` prefills `effort` (`effortFromWatch`).

### One run

- The `Idempotency-Key` **is** the run's id. A key whose time is more than a day
  ahead is a 400; one that is another runner's run is `CONFLICT`, no detail.
- A repeat of the key answers what the first did. The key's row outlives the
  run (design 325), so a repeat after a delete makes nothing.
- **A deleted Health run stays deleted** (owner, 2026-12-21). Its `externalId`
  is kept as a key row (`idempotency_keys`, kind `health_workout`, target the
  run), written in the insert's batch, so it outlives the run and goes with the
  account. A workout found to be a run already there is recorded the same way, so
  it stays deleted with that run too (owner, 2026-12-22). A resend of that workout under a new key is `CONFLICT`, as a repeat
  of the first key is.
- A new key answers the run already there for the same `externalId`, or for an
  overlapping run of any source: 201, that run's id, `deduplicated: true`. The
  key is recorded against that run.
- **Overlap**: the two elapsed intervals meet, for at least half of the shorter
  (`runs/overlap.ts`, one SQL condition). Read on `runs_user_started`, from
  seven days before the start: a longer run is missed, and costs a duplicate.
- The insert is held to both conditions in its own SQL and guarded, so two
  devices racing make one run.
- **Imports** keep their guard of 120 seconds either side, and also end as a
  `duplicate` of a Health run they overlap. The first arrival wins. An import is
  ended only while the run it duplicates is still there.
- A run synced late has its five hours of weather tries from when it was sent,
  read from its key's row, not from when it ran.
- Thirty a day a runner, on a count of its own, so Health runs never use up what
  may be typed (owner, 2026-12-21), then `DAILY_LIMIT`: a 429 of its own, so
  the app can tell it from a minute's limit, with `Retry-After` and the number
  as `limit`. The app says it from that number (owner, 2026-12-22, #1972).

### Counting

Health runs count in the conditions consensus and the Call (owner, 2026-12-21)
and never in published totals. **No code publishes totals yet** (#428), so a
constant for them would have no reader: the rule goes on #428 and in
`docs/contracts.md`, and no number the web shows changes.

### Not here

A Health run leaves a waiting Strava reminder unread, where an uploaded file
answers it. The plan says nothing about it.

## Contract touches

- Schema (approved, owner 2026-12-21): `health` joins `runSources`;
  `runs.external_id`, nullable; UNIQUE `(user_id, source, external_id)`. Core
  migration **0017**, expand-only. Nothing to do before it deploys.
- Garmin needs no `external_id`: `imports.garmin_activity_id` is unique already.
- `/v1/runs` for a token can now say `health`; the web's run detail says
  "Apple Health", read aloud as "from Apple Health", and the export's note on
  `added_from` names it (owner, 2026-12-21).
- New bindings/queues/crons: **none**. Diagram: `import.c4`, the guard's step.

## Test plan

All vitest, `worker`.

- `test/api/health-run.test.ts`: the plan's (a) to (d), (f) and (g); each
  refused body; a repeat after a delete, by the same key and
  by a new one; two at once; the daily limit.
- `test/runs/overlap.test.ts`: the half, one second under it, touching ends, a
  run inside another, another runner's run, the read's plan.
- `test/api/run.test.ts`: pending, attached, set by the runner, another's run.
- `test/idempotency.test.ts`: the new path.

(e) has no aggregate to test until #428.

## Issues

- Closes: #1915, #1916.

## Open questions

Proceeding on this unless vetoed: an overlap is looked for from seven days
before the start.
