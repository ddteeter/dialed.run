/**
 * The Desk's Gave up (Operator Screens D6, a section of Today since round
 * 30; register R-119): the jobs the system stopped retrying, what each was
 * doing, and the retry that fits it.
 *
 * Every row comes from `gave_up`, which the writers fill in the batch that
 * marks their own status (`db/gave-up.ts`). This file reads it and
 * acts on it; it never writes a failure.
 */
import { and, desc, eq, getTableColumns, inArray, lte } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { sql } from "drizzle-orm";

import {
  brands,
  gaveUp,
  imports,
  products,
  productSnapshots,
  runs,
  stravaConnections,
  userProfiles,
} from "../../../db/schema-core";
import { coreDb, env, type PrimaryCoreDb, primaryCoreDb } from "../../../env";
import { chunked, IN_LIST_CHUNK } from "../../../lib/chunked";
import type { GaveUpKind } from "../../../lib/contracts/gave-up";
import { clockLabel, monthDayLabel } from "../../../lib/dates";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { heldDelete, didTakeAsShown } from "../../../lib/sql/held-delete";
import { firstColumnWhere, firstRowWhere } from "../../../lib/sql/keyed-read";
import { reextract, retryFailedEnrichment } from "../../enrichment";
import {
  reminderFromSubject,
  type ImportJob,
  type ReminderJob,
} from "../../runs";
import { retryFailedImport, retryFailedWeather } from "../../runs/writes";
import type { GaveUpDrop, GaveUpRetry } from "../inputs";
import { ownerHandles } from "./owner-handles";
import { enrichmentDeps } from "./queues";
import { captureException } from "../sentry";

type Db = DrizzleD1Database & { $client: D1Database };

/**
 * How many rows Today loads. Today shows two and expands in place (round
 * 29 B·2), and its count is the whole table's, so a desk with more than
 * this many reads the true number with the newest this many listed.
 */
export const GAVE_UP_LIST_LIMIT = 50;

/**
 * The name the list's statement gives each row's place within its kind,
 * and reads it back by.
 */
export const PLACE_IN_KIND = "place";

/**
One row on Today's Gave up, worded for display.
*/
export interface GaveUpJob {
  readonly id: string;
  readonly kind: GaveUpKind;
  /**
  What it was trying to do: "Read the product page for Janji AFO Middle Layer".
  */
  readonly doing: string;
  readonly reason: string;
  readonly rawError: string | undefined;
  readonly tries: number;
  readonly firstFailedAt: number;
  readonly lastFailedAt: number;
  /**
   * Enrichment only: whether a fetched page is stored, which is what Re-run
   * extraction reads ("disabled with no fetched page", product.md D6).
   */
  readonly hasStoredPage: boolean;
}

/**
 * Who a row is about, as a sentence names them: "@sam", or "a runner"
 * for an account with no handle (or none left).
 */
function who(handle: string | null | undefined): string {
  return handle === null || handle === undefined ? "a runner" : `@${handle}`;
}

interface SubjectFacts {
  readonly products: ReadonlyMap<string, string>;
  readonly storedPages: ReadonlySet<string>;
  readonly runs: ReadonlyMap<
    string,
    { startedAt: number; handle: string | null }
  >;
  readonly imports: ReadonlyMap<string, string | null>;
  readonly athletes: ReadonlyMap<string, string | null>;
}

/**
 * What each row was doing, in the board's grammar ("Read the product page
 * for …", "Fetch weather for @sam's run, Sep 14 · 6:10 AM"). A subject that
 * has since gone still gets a sentence, so a row never renders blank. The
 * run's time is UTC, the Desk's clock: a run carries no zone of its own.
 */
export function doingOf(
  row: { kind: GaveUpKind; subjectId: string },
  facts: SubjectFacts,
): string {
  switch (row.kind) {
    case "enrichment": {
      const product = facts.products.get(row.subjectId);
      return product === undefined
        ? "Read the page for a product that is gone"
        : `Read the product page for ${product}`;
    }
    case "weather": {
      const run = facts.runs.get(row.subjectId);
      if (run === undefined) return "Fetch weather for a run that is gone";
      const at = `${monthDayLabel(run.startedAt)} · ${clockLabel(run.startedAt)}`;
      return `Fetch weather for ${who(run.handle)}'s run, ${at}`;
    }
    case "import": {
      return facts.imports.has(row.subjectId)
        ? `Read ${who(facts.imports.get(row.subjectId))}'s run file`
        : "Read a run file whose import is gone";
    }
    case "reminder": {
      const job = reminderFromSubject(row.subjectId);
      const handle =
        job === undefined ? undefined : facts.athletes.get(job.athleteId);
      return `Remind ${who(handle)} about a new run on Strava`;
    }
  }
}

interface SubjectRow {
  readonly kind: GaveUpKind;
  readonly subjectId: string;
}

/**
 * The facts every listed row's sentence needs, read `IN_LIST_CHUNK` rows
 * at a time, so each lookup's `IN (…)` list stays under D1's parameter
 * cap however many rows are listed.
 */
async function subjectFacts(
  db: Db,
  rows: readonly SubjectRow[],
): Promise<SubjectFacts> {
  const chunks = await Promise.all(
    chunked(rows, IN_LIST_CHUNK).map((chunk) => chunkFacts(db, chunk)),
  );
  return {
    products: new Map(chunks.flatMap((facts) => [...facts.products])),
    storedPages: new Set(chunks.flatMap((facts) => [...facts.storedPages])),
    runs: new Map(chunks.flatMap((facts) => [...facts.runs])),
    imports: new Map(chunks.flatMap((facts) => [...facts.imports])),
    athletes: new Map(chunks.flatMap((facts) => [...facts.athletes])),
  };
}

/**
 * The facts one chunk of rows needs, in one round trip: every lookup is
 * by primary key or an index (`product_snapshots_product_fetched`,
 * `strava_connections_athlete`), over the chunk's ids only. Each lookup
 * is handed every subject in the chunk, whatever its kind: the ids are
 * ULIDs, so a run's id finds no product, and one list is fewer things to
 * get wrong than four filtered ones.
 */
async function chunkFacts(
  db: Db,
  rows: readonly SubjectRow[],
): Promise<SubjectFacts> {
  const subjects = rows.map((row) => row.subjectId);
  const athleteIds = subjects
    .map((subject) => reminderFromSubject(subject))
    .filter((job) => job !== undefined)
    .map((job) => job.athleteId);
  const [productRows, pageRows, runRows, importRows, athleteRows] =
    await db.batch([
      db
        .select({
          id: products.id,
          // One column, worded in SQL: both tables call theirs `name`, and
          // D1 hands rows back keyed by column name. A product whose brand
          // row is gone is named alone.
          // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectFacts reads one fact per kind of gave-up subject (product name, stored page, run, import, athlete) from its own table; the two identical handle reads are already ownerHandles
          label: sql<string>`coalesce(${brands.name} || ' ', '') || ${products.name}`,
        })
        .from(products)
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectFacts reads one fact per kind of gave-up subject (product name, stored page, run, import, athlete) from its own table; the two identical handle reads are already ownerHandles
        .leftJoin(brands, eq(brands.id, products.brandId))
        .where(inArray(products.id, subjects)),
      db
        .selectDistinct({ id: productSnapshots.productId })
        .from(productSnapshots)
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectFacts reads one fact per kind of gave-up subject (product name, stored page, run, import, athlete) from its own table; the two identical handle reads are already ownerHandles
        .where(inArray(productSnapshots.productId, subjects)),
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectFacts reads one fact per kind of gave-up subject (product name, stored page, run, import, athlete) from its own table; the two identical handle reads are already ownerHandles
      db
        .select({
          // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectFacts reads one fact per kind of gave-up subject (product name, stored page, run, import, athlete) from its own table; the two identical handle reads are already ownerHandles
          id: runs.id,
          // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; subjectFacts reads one fact per kind of gave-up subject (product name, stored page, run, import, athlete) from its own table; the two identical handle reads are already ownerHandles
          startedAt: runs.startedAt,
          handle: userProfiles.username,
        })
        .from(runs)
        .leftJoin(userProfiles, eq(userProfiles.userId, runs.userId))
        .where(inArray(runs.id, subjects)),
      ownerHandles(db, imports, imports.id, imports.userId, subjects),
      ownerHandles(
        db,
        stravaConnections,
        stravaConnections.athleteId,
        stravaConnections.userId,
        athleteIds,
      ),
    ]);
  return {
    products: new Map(productRows.map((row) => [row.id, row.label])),
    storedPages: new Set(pageRows.map((row) => row.id)),
    runs: new Map(runRows.map(({ id, ...run }) => [id, run])),
    imports: new Map(importRows.map((row) => [row.id, row.handle])),
    athletes: new Map(athleteRows.map((row) => [row.id, row.handle])),
  };
}

/**
 * Today's Gave up rows: the newest `GAVE_UP_LIST_LIMIT` of each kind, so
 * one kind's rows never push another's off the list, newest failure
 * first. One statement: each row is numbered within its kind, newest
 * first, and the first `GAVE_UP_LIST_LIMIT` of each are read.
 */
export async function gaveUpJobs(
  db: Db = coreDb(),
): Promise<readonly GaveUpJob[]> {
  const ranked = db
    .select({
      ...getTableColumns(gaveUp),
      place:
        sql<number>`row_number() over (partition by ${gaveUp.kind} order by ${gaveUp.lastFailedAt} desc)`.as(
          PLACE_IN_KIND,
        ),
    })
    .from(gaveUp)
    .as("ranked");
  const rows = await db
    .select()
    .from(ranked)
    .where(lte(ranked.place, GAVE_UP_LIST_LIMIT))
    .orderBy(desc(ranked.lastFailedAt));
  const facts = await subjectFacts(db, rows);
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    doing: doingOf(row, facts),
    reason: row.reason,
    rawError: row.rawError ?? undefined,
    tries: row.tries,
    firstFailedAt: row.firstFailedAt,
    lastFailedAt: row.lastFailedAt,
    hasStoredPage:
      row.kind === "enrichment" && facts.storedPages.has(row.subjectId),
  }));
}

/**
 * What a retry needs from outside: the two queues and the extraction
 * deps, handed in so a test can watch what is sent.
 */
export interface RetryDeps {
  readonly db: PrimaryCoreDb;
  readonly enrichmentQueue: Parameters<
    typeof retryFailedEnrichment
  >[2]["queue"];
  readonly importsQueue: {
    send: (message: ImportJob | ReminderJob) => Promise<unknown>;
  };
  readonly reextract: (productId: string) => Promise<unknown>;
  /**
  Whether an import's run file is still in the bucket.
  */
  readonly importFileExists: (key: string) => Promise<boolean>;
}

function liveRetryDeps(): RetryDeps {
  return {
    db: primaryCoreDb(),
    enrichmentQueue: env.ENRICHMENT_QUEUE,
    importsQueue: env.IMPORTS_QUEUE,
    reextract: (productId) => reextract(enrichmentDeps(), productId),
    importFileExists: async (key) => (await env.IMPORTS.head(key)) !== null,
  };
}

/**
 * What a retry did: sent the job back (`retried`), found nothing left to
 * retry (`gone` — the row already went, to a second press or another
 * operator, or the job's subject did: its product, run or import, or the
 * run file an import would read), or found no stored page to re-extract
 * (`no-page`, the row stays). A `gone` row is cleared, never re-sent.
 */
export type RetryOutcome = "retried" | "gone" | "no-page";

type Row = typeof gaveUp.$inferSelect;

/**
 * The row as the retry read it: its id, at the tries it read. A failure
 * recorded since is the same row with more tries, which this leaves.
 */
function asRead(row: Row) {
  return and(eq(gaveUp.id, row.id), eq(gaveUp.tries, row.tries));
}

/**
 * The row gone as the retry read it, as a statement: in the batch that
 * moves the job back, or alone once the job is sent.
 */
function clearAsRead(db: DrizzleD1Database, row: Row) {
  // batch-unguarded -- a row gone already or failed again since is left as it
  // is: the job's own move in the batch holds to its subject, not to this row
  return db.delete(gaveUp).where(asRead(row));
}

/**
 * The row taken as read, before the work it stands for: of two presses
 * that read it, one takes it and the other finds nothing left to retry.
 */
async function wasClaimed(db: DrizzleD1Database, row: Row): Promise<boolean> {
  const taken = await clearAsRead(db, row).returning({ id: gaveUp.id });
  return taken.length > 0;
}

/**
 * A claimed row put back as it was read, when the work it was claimed for
 * did not happen. A failure recorded since keeps its own row.
 */
async function putBack(db: DrizzleD1Database, row: Row): Promise<void> {
  await db.insert(gaveUp).values(row).onConflictDoNothing();
}

/**
 * The work a claimed row stands for, with the row put back when it
 * throws, or when it answers that it did nothing (`undefined`). An
 * isolate cancelled between the claim and the put-back (the request
 * dropped mid-work) runs neither, and the row is lost: the failure is no
 * longer listed, though nothing was retried. The paid work is why the
 * claim comes first; a lost row is the cheaper of the two misses.
 */
async function workingClaim<T>(
  db: DrizzleD1Database,
  row: Row,
  work: () => Promise<T | undefined>,
): Promise<T | undefined> {
  try {
    const done = await work();
    if (done === undefined) await putBack(db, row);
    return done;
  } catch (error) {
    await putBack(db, row);
    throw error;
  }
}

/**
 * Enrichment's two retries (D6: "re-fetch starts over; re-run extraction
 * reuses the stored page"). Each claims the row before its work: the
 * model's run is paid, and a send is a fetch, so two presses do either
 * once. Re-run extraction writes no row of its own when it fails, so a
 * throw or no stored page puts the row back. Re-fetch is
 * `retryFailedEnrichment`, which claims the product from `failed` and
 * sends `enrich`; a product no longer `failed` claims nothing, and the
 * row goes either way, because there is nothing left to retry.
 */
async function retryEnrichment(
  row: Row,
  step: GaveUpRetry["step"],
  deps: RetryDeps,
): Promise<RetryOutcome> {
  const product = await firstColumnWhere(
    deps.db,
    products,
    products.id,
    eq(products.id, row.subjectId),
  );
  if (product === undefined) {
    await clearAsRead(deps.db, row);
    return "gone";
  }
  if (!(await wasClaimed(deps.db, row))) return "gone";
  if (step === "extract") {
    const report = await workingClaim(deps.db, row, () =>
      deps.reextract(row.subjectId),
    );
    return report === undefined ? "no-page" : "retried";
  }
  await workingClaim(deps.db, row, () =>
    retryFailedEnrichment(deps.db, row.subjectId, {
      queue: deps.enrichmentQueue,
      captureException,
    }),
  );
  return "retried";
}

/**
 * Weather goes back to `pending` (`runs`' `retryFailedWeather`), with the
 * row settled as read in its batch: the batch is the claim, and the
 * hourly cron's own failure lists the run again.
 */
function retryWeather(row: Row, deps: RetryDeps): Promise<RetryOutcome> {
  return retryFailedWeather(deps.db, row.subjectId, () =>
    clearAsRead(deps.db, row),
  );
}

/**
 * An import goes back to `pending` and is sent again (`runs`'
 * `retryFailedImport`), with the row settled in its batch, or alone when
 * the import or its file has gone.
 */
function retryImport(row: Row, deps: RetryDeps): Promise<RetryOutcome> {
  return retryFailedImport(deps.db, row.subjectId, {
    settle: () => clearAsRead(deps.db, row),
    queue: deps.importsQueue,
    importFileExists: deps.importFileExists,
    report: captureException,
  });
}

/**
 * A reminder is sent again as the job it was — the row is the only record
 * of it, so the send comes first and the row goes only once it is on the
 * queue, as read: a failure recorded since keeps its row. A send that
 * fails throws and the row stays, for the operator to press again.
 * Sending twice is harmless: the consumer's claim and the notification's
 * UNIQUE key make a second delivery write nothing. The queue's send takes
 * no idempotency key.
 */
async function retryReminder(row: Row, deps: RetryDeps): Promise<RetryOutcome> {
  const job = reminderFromSubject(row.subjectId);
  if (job !== undefined) await deps.importsQueue.send(job);
  await clearAsRead(deps.db, row);
  return job === undefined ? "gone" : "retried";
}

/**
 * The operator's Retry (D6: "A retry leaves the row at once and goes back
 * to the queue; if it fails again it returns here with the new reason").
 * Safe to press twice: the second finds no row.
 *
 * Held to the failure the Desk showed: a job that gave up again since
 * the page loaded is the same row with more tries and a new reason, so
 * a press that read fewer is refused, and the page reads the row again.
 */
export async function retryGaveUp(
  input: GaveUpRetry,
  deps: RetryDeps = liveRetryDeps(),
): Promise<RetryOutcome> {
  const row = await firstRowWhere(deps.db, gaveUp, eq(gaveUp.id, input.id));
  if (row === undefined) return "gone";
  if (row.tries !== input.tries) throw changedSinceLoaded();
  switch (row.kind) {
    case "enrichment": {
      return retryEnrichment(row, input.step, deps);
    }
    case "weather": {
      return retryWeather(row, deps);
    }
    case "import": {
      return retryImport(row, deps);
    }
    case "reminder": {
      return retryReminder(row, deps);
    }
  }
}

/**
 * The operator's Drop (D6: "Drop is quiet on purpose: it removes the row
 * and the job, nothing else"). The row is all that is left of the job, so
 * removing it is removing both; the subject keeps its `failed`.
 *
 * Held to the failure the Desk showed, as the retry is: the row goes
 * only at the tries the page read. A row already gone is done; one that
 * gave up again since is refused.
 */
export async function dropGaveUp(
  shown: GaveUpDrop,
  db: Db = coreDb(),
): Promise<void> {
  const theRow = eq(gaveUp.id, shown.id);
  const asShown = and(theRow, eq(gaveUp.tries, shown.tries));
  didTakeAsShown(await heldDelete(db, gaveUp, { asShown, stands: theRow }));
}
