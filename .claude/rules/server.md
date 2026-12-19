---
paths:
  - "src/modules/**/*.ts"
  - "src/lib/**"
  - "src/env/**"
  - "src/server.ts"
---

# Server code: D1, trust boundaries, resilience

Loaded when you touch module, `lib/` or `env/` TypeScript. Code comments that
cite "CLAUDE.md law N" or "§D1 discipline" mean the sections below.

## D1 query discipline

- **Every D1 query goes through `coreDb()`, `weatherDb()` or
  `primaryCoreDb()` from `src/env`** (design 143, D-123). Reads may come from
  a read replica, so a check that authorizes a write reads the primary:
  `primaryCoreDb()`, `verifiedUserId()`'s pin, or `pinPrimary()`.
  dependency-cruiser's `d1-handles-come-from-env` rejects a value import of
  `drizzle-orm/d1` elsewhere (`import type` is fine), and
  `test/architecture/d1-access.test.ts` rejects naming a binding.
- Every query that backs a page is covered by an index. Rows _scanned_ are
  billed, not rows returned.
- Feed and list queries: fanout-on-read with covering indexes. Never
  fanout-on-write (no per-follower insert loops).
- Batch related reads with `db.batch()` where possible.
- **Filter in SQL, not in memory.** A `.filter()` a `WHERE` could have
  expressed is billed for every row it threw away, and it breaks `LIMIT`:
  `LIMIT 200` then a filter returns "the survivors of the first 200 rows",
  not "the first 200 survivors". **The one exception** is a join D1 cannot
  express: `DIALED_CORE` and `DIALED_WEATHER` are separate databases, so
  correlating runs with observations happens in code. Say so in a comment,
  or the next reader will "fix" it.
- **D1 has no interactive transactions.** `db.batch()` is the atomicity
  primitive: one batch commits together or not at all. Separately awaited
  writes are not a transaction.
- **Default to one batch; justify splitting.** Two writes in one handler go
  in one `batch()` unless you can say why they are independent. The tells
  that they are not: a write plus the notification, log row or event that
  records it; a claim (`INSERT OR IGNORE`, a status-claim `UPDATE`) plus the
  work it authorises — the worst case, because the claim stops a retry, so a
  gap after it loses the work for good; a delete plus whatever cleans up
  after it. A batch cannot branch on its own results, so a read that decides
  what to write goes _before_ it — a reason to reorder, not to split.
- **A guard that misses is not an error.** An `UPDATE … WHERE status =
'pending'` that matches nothing changes 0 rows, and the statements after
  it still commit. When they depend on it, first fold the condition into
  each dependent statement's own WHERE (`EXISTS`/`NOT EXISTS`), so the
  batch is right either way. When a miss must stop everything, or must be
  reported, wrap the write in `guarded()` and run the batch with
  `runGuarded()` (`lib/sql/batch-guard.ts`, design 277): a miss rolls the
  batch back and comes back as `{ ok: false, missed }`. Never guard a write
  that may miss on its own (a cleanup that found nothing), and remember
  the guard is one more statement in the results.
- **A batched write that can change no row is guarded, or says why not**
  (`dialed/batch-guarded`, designs 277 §4 and 308): an `update` or
  `delete` whose WHERE is more than `eq`/`inArray` on the columns of one
  key of its table, and an `insert` from a `.select()`, one with
  `onConflictDoNothing()` (a claim is this shape), or one whose
  `onConflictDoUpdate` has a `setWhere`. Such a write, in a batch with
  other statements, either goes through `guarded()` or carries, on the
  line before it, `// batch-unguarded -- <reason>`: why a miss at that
  site is a correct no-op in that batch, in 20 characters or more, about
  that site. The keys are read from the table's `sqliteTable(...)` call
  (`eslint/table-keys.ts`). A named function that returns such a builder
  is checked at each call; an opt-out on the builder inside it settles
  every caller, so it is for a write whose miss is a no-op in any batch
  (a sweep, a cleanup, a write held to its caller's condition). An
  opt-out on nothing the rule holds is an error too. Don't build the
  UPDATE in one function and add its `.where()` in another: the rule
  reads the WHERE where the builder is made, and reports a `.where()`
  put on a builder made elsewhere.
- **What a function reads before a batch that writes, it reads from the
  primary** (`dialed/batch-primary-reads`, design 277 §1b). Type the
  function's handle `PrimaryCoreDb` (from `src/env`); only
  `primaryCoreDb()` makes one, and the compiler then asks every caller
  for it. The rule holds an awaited drizzle read, and an async call that
  is passed a handle, alone or in an object. Outside a request every
  handle is the primary already, so there only the type changes. It does
  not stop two requests that both read the primary and both batch: only
  a condition in the SQL does.
- **A write asks what the read before it asked** (`dialed/batch-primary-reads`,
  `unheld`). When an awaited read before a write asks one of the
  predicates in `eslint/decision-predicates.ts` (who may see whom and
  what), the write asks it too: in its own WHERE, in the WHERE of its
  `insert … select` (`rowWhere`), or in a condition of a statement of
  its batch. Both sides are followed by declaration, so a predicate
  inside a helper or a `const` counts. A row or an id the read returned
  is a value, not the question, so a write that only uses one does not
  ask it. `follow` and `setUsefulReaction` are the worked examples. A write that is right whatever the answer is
  by then carries, on the line before it, `// write-unheld -- <reason>`,
  in 20 characters or more. A new predicate in `safety/rules/visibility.ts`
  or `runner-standing.ts` joins the list, or the list of what is not one
  (`test/eslint/decision-predicates.node.test.ts`). The rule holds the
  batches and single writes written in the function itself, and cannot
  see a decision that reaches the write as a plain boolean.
- **A claim's answer is read** (`dialed/batch-guarded`, `discarded`). An
  awaited `insert … onConflictDoNothing()` that is a statement of its
  own has written its row or found one there, and nothing reads which.
  Where the function goes on to write, in place, through a function it
  calls, or in a `catch` or `finally` on the way out, read the insert's
  `.returning()` or row count and write only
  when it landed, or put the later writes in its batch held to its row.
  When they are right either way, say why on the line before the insert:
  `// batch-unguarded -- <reason>`.
- **A builder an async function hands back runs.** A drizzle builder is
  a thenable, so `return db.insert(t)…` in an async function, or
  `async () => db.insert(t)…`, is a write as `await` makes one, and both
  rules above read it as one. A plain function that returns a builder
  only builds it, for a batch.
- **An IN list read at run time is chunked, a subquery, or says what caps
  it** (`dialed/in-list-bounded`, #1584). D1 refuses a statement with
  more than 100 bound parameters, and `inArray` binds one per item, so a
  list read from rows passes every test and fails for the runner with the
  most history. The rule passes a subquery, a list fixed before any row is
  read (written out, a tuple, a module constant, a closed set of literals),
  a chunk from `readInChunks` or `chunked(x, n)`, rows under `.limit(K)` or
  `.slice(0, K)` with K at most `IN_LIST_CHUNK`, what is mapped, filtered
  or de-duplicated from those, and a named function's parameter, which it
  checks at each call. Two runtime lists in one `where` share the hundred.
  What caps a list the rule cannot read (a schema's `.max`, a limit inside
  another helper) goes on the line before the `inArray`, the list's
  declaration, or the call that hands it over:
  `// in-list-bounded -- <reason>`, in 20 characters or more.
- **A drizzle builder is lazy.** `db.insert(t).values(v)` assembles SQL and
  sends nothing until it is `await`ed or passed to `batch()`. A bare builder
  statement is now a lint error (`no-floating-promises` with
  `checkThenables`), but a builder held in a variable and never batched is
  not — when you move a statement into a batch, the `await` is what you
  delete, and forgetting the array entry silently drops the write.

## Which module writes which table

`eslint/table-owners.ts` maps every table to its owner module and lists
every other module that writes it, with what it writes (design 261 ruling
5, design 263). The lint rule `dialed/table-writes` fails an `insert`,
`update` or `delete` the map does not list, for the module the call is in.

- **To write another module's table, call a function that module exports.**
  If it has to be your write, add it to the map in the same PR: the kind,
  or for an update the columns, and a `why`. A column group (`safety`'s
  status columns on the rows it moderates, ruling 6) lets a module update
  only those columns.
- **A move edits the map.** The old writer's line goes, the new one's comes.
  `test/eslint/table-owners-used.node.test.ts` fails on an `others` kind or
  column that no write in `src` uses, so a forgotten old line is caught.
- **The rule reads the table from its type.** An array of tables is checked
  table by table. A helper that takes the table as a parameter
  (`didClaim`) is checked where it is called, in the caller's module. Don't
  annotate a table as `SQLiteTable` outside a helper's parameter (use
  `as const`), and don't hand a writing helper on as a value: the rule
  reports both, since it can't see the table.

## Trust boundaries: parse, don't validate

Everything from outside — form data, search params, webhook payloads, weather
API responses, uploaded file contents, queue messages — is `unknown` until
parsed through a zod schema in `lib/codecs/` or the owning module.
`JSON.parse(x) as T` is a violation (lint); the diff-auditor rejects new
structural casts. Server function inputs are parsed with zod validators,
always.

The garment contract is a **discriminated union on `category`** — only the
attributes valid for that category exist on the parsed type. All wardrobe
reads/writes go through `garmentSchema` in `lib/contracts/garments.ts`; never
construct a garment object outside it.

## Server functions

- **One gate per concern.** `requireUserId` (server functions) and
  `requireSession` (route loaders) in `modules/auth` are the only auth gates;
  an eslint rule rejects new ones. A write other runners can see, or one that
  trusts the address, takes `verifiedUserId()` instead (D-113): follow,
  Useful, report, email change, the Desk. Every server function and route
  handler is classified in `test/architecture/verification-class.test.ts`, so
  a new one needs a row there — and choosing the class is a product call. When
  it is not obvious from "visible to others", ask.
- **A component never imports a server function** — `functions.ts` pulls
  TanStack Start's virtual entry, so nothing that reaches it is importable by
  a test. Routes wire server functions and pass them down as props, typed
  with the server function's own shape.
- **Do not wrap `createServerFn` in a generic helper.** It looks extractable
  and is not: `ServerFnReturnType` applies `ValidateSerializableInput` to the
  handler's result, so a wrapper returning a generic `TResult` does not
  typecheck. This has been tried; don't spend the hour again.
- Input schemas live in `inputs.ts`, not `functions.ts`, so they can be
  tested.
- **A step every caller hands in is required** (#1589, design 341). A
  dependency a queue entry, a cron or a server function hands in (a purge,
  an attach, a reporter) is a required parameter, not `?:`, so a caller
  that forgets it does not compile. `test/architecture/required-steps.node.test.ts`
  counts the production sites of each optional step (callable, render slot,
  or an object with a callable member) and fails one every site supplies,
  and one no site supplies that nothing stands in for. A step some callers
  supply and others leave out stays optional. One that stays optional
  anyway carries `// optional-step -- <why, 20+ characters>` on the line
  before it. The test's list of steps not yet required only shrinks.

## Resilience laws (this app has no ops team)

Laws, not suggestions. Numbering is stable because code comments cite it;
8 and 11 live in `.claude/rules/schema.md`.

1. **At-least-once mindset.** Queues redeliver and crons re-fire. Every
   consumer and cron handler is safely re-runnable from any point.
   Idempotency lives in the database (UNIQUE keys, `INSERT OR IGNORE`,
   status-claim updates), never in memory.
2. **Claim, then work.** Cron/batch handlers claim rows optimistically
   (`UPDATE … SET status='processing' WHERE status='pending'`) and operate
   only on rows the update actually claimed.
3. **No hand-rolled retry loops in request handlers.** Transient work belongs
   on the queue; redelivery + `max_retries` + the DLQ _is_ the retry
   mechanism. Request handlers do one attempt.
4. **Every outbound fetch** gets `AbortSignal.timeout(...)` (10s default) and
   a zod parse.
5. **Degrade, don't fail.** A secondary feature failing (weather, photo
   processing, notification insert) never fails the primary action. Catch,
   record status, let the retry machinery own it. The only errors a user sees
   are about the thing they asked for.
6. **Surface terminal failures.** When retries exhaust, the failure lands
   where a human eventually sees it: the user's own UI or the admin digest.
   Silent permanent failure is a bug.
7. **Errors go to Sentry** with enough context to act on (userId, entity id,
   job id) — never tokens, file contents, or request bodies.

8b. **User-initiated writes are at-least-once too.** A double-click, a
replayed POST and a retry over a flaky connection are indistinguishable
from a second submission unless the request carries a key. A server
function that **creates** a row from a form takes a client-generated
`idempotencyKey` (minted when the form mounts, resent on every retry),
backed by a UNIQUE index **scoped to the user**. On a repeat, return the
row the first call made; do not error. `createManualRun` is the worked
example.

8c. **Nothing is transactional across two systems.** `db.batch()` does not
span D1 and a queue, R2, an HTTP API — **or `DIALED_CORE` and
`DIALED_WEATHER`**, the instance people miss. Pick how it becomes
eventually true: - **Reconciliation** — when one side already carries durable "not
finished" state and something re-drives it. `runs.weather_status`
stays `pending` until an observation is linked and the hourly cron
re-runs it. Cheapest; preferred when the marker exists. - **Transactional outbox** — when it does not. Revoking a Strava grant
leaves no marker once the row is deleted, so the intent is a row
(`strava_revocations`) written in the same batch, dispatched on a fast
path, deleted only when the far side confirms, and re-dispatched by
something scheduled. An outbox nothing drains is a record of good
intentions. - **Neither** — when a failure is visible and the user can retry (a photo
upload that fails says so). The test is whether a failure leaves the
systems disagreeing _with nobody able to tell_.

9. **A queue message is a wire format between two deploys.** The new
   consumer must still parse the old shape. Add a variant to the
   discriminated union on `type`, never repurpose or tighten one; new fields
   are optional; a field stops being _written_ one deploy before it stops
   being _read_. Deleting a `type` is a two-deploy operation.
10. **Anything the platform binds, a test asserts.** Cron schedules and queue
    names live in `modules/ops/desk/crons.ts` and `modules/ops/desk/queues.ts`, and
    `test/bindings-conformance.test.ts` fails CI when `wrangler.jsonc`
    disagrees. Add to those registries, not a literal at the use site.
