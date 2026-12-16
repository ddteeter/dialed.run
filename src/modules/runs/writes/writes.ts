/**
 * `runs`' own writes that another module asks for (design 275, design 258
 * proposal 7): the Desk's two retries and a kit's pick of effort. Each
 * keeps its batch whole, so the caller hands in what rides with it: the
 * Desk's row to settle (`gave_up` is not `runs`'), or the verdict's other
 * statements around the effort's.
 */
import type { PrimaryCoreDb } from "../../../env";
import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { DrizzleD1Database } from "drizzle-orm/d1";

import { imports, outbox, runs } from "../../../db/schema-core";
import { firstColumnWhere, firstRowWhere } from "../../../lib/sql/keyed-read";
import { dedupeKeyFor } from "../../../lib/sql/outbox";
import { importJob, type ImportJob } from "../queue-messages";

type Db = DrizzleD1Database;

/**
 * The Desk's row for the job being retried, as a statement: put in the
 * retry's batch when there is something to retry, sent alone when there
 * is not.
 */
type Settle = () => BatchItem<"sqlite">;

/**
What a retry did: sent the job back, or found nothing left to retry.
*/
type Retried = "retried" | "gone";

export interface ImportRetryDeps {
  readonly settle: Settle;
  readonly queue: { send: (message: ImportJob) => Promise<unknown> };
  /**
  Whether an import's run file is still in the bucket.
  */
  readonly importFileExists: (key: string) => Promise<boolean>;
  readonly report: (error: unknown, context: Record<string, string>) => void;
}

/**
 * An import goes back to `pending`, its owed file deletion is cancelled —
 * the file is to be read again, and reading it owes its deletion (D-116) — and
 * `import` is sent. The row takes the new message's claim as it goes back
 * (#1607), so a dead letter of the attempt that failed it, delivered
 * again, finds the row another message's and leaves it alone, even when
 * the send failed and the sweep re-drives it. A send that fails leaves the import `pending`, which
 * the stalled-import sweep re-dispatches, so the send's failure is
 * reported rather than thrown. A retry that fails again re-owes the
 * deletion, as every failure does.
 *
 * The job is sent only when this retry moved the import off `failed`
 * (#1771): a second press finds it moved already, sends nothing, and
 * answers that nothing was left to retry.
 */
export async function retryFailedImport(
  db: PrimaryCoreDb,
  importId: string,
  deps: ImportRetryDeps,
): Promise<Retried> {
  const importRow = await firstRowWhere(db, imports, eq(imports.id, importId));
  // An import whose file has gone — its 30-day expiry paid, or the
  // account purged — cannot be read again: re-sending it would fail at
  // once and send its runner a second, misleading failure notice. So the
  // row goes, and nothing is sent.
  if (
    importRow === undefined ||
    !(await deps.importFileExists(importRow.r2Key))
  ) {
    await db.batch([deps.settle()]);
    return "gone";
  }
  const expiry = dedupeKeyFor({
    kind: "import_file_expire",
    payload: { userId: importRow.userId, key: importRow.r2Key },
  });
  const stillFailed = and(
    eq(imports.id, importRow.id),
    eq(imports.status, "failed"),
  );
  const owedExpiry = and(
    eq(outbox.kind, "import_file_expire"),
    eq(outbox.dedupeKey, expiry),
  );
  const job = importJob(importRow.id);
  const [moved] = await db.batch([
    // batch-unguarded -- an import no longer `failed` has nothing to retry: the
    // expiry cancelled beside it is owed only while it is failed, and the
    // consumer's claim absorbs a second send
    db
      .update(imports)
      .set({
        status: "pending",
        failureReason: sql`NULL`,
        claimedBy: job.claimId,
      })
      .where(stillFailed)
      .returning({ id: imports.id }),
    db.delete(outbox).where(owedExpiry),
    deps.settle(),
  ]);
  if (moved.length === 0) return "gone";
  try {
    await deps.queue.send(job);
  } catch (error) {
    // The row keeps the claim no message carries: a dead letter of the
    // attempt before still leaves it alone (#1607), and the stalled-import
    // sweep's message claims any `pending` row, whoever claimed it last.
    deps.report(error, {
      surface: "desk-retry-import",
      importId: importRow.id,
    });
  }
  return "retried";
}

/**
 * Weather goes back to `pending`, which is the hourly cron's own marker
 * (law 8c, reconciliation): no message to send, and nothing lost if the
 * Desk's request dies after the batch.
 */
export async function retryFailedWeather(
  db: PrimaryCoreDb,
  runId: string,
  settle: Settle,
): Promise<Retried> {
  const run = await firstColumnWhere(db, runs, runs.id, eq(runs.id, runId));
  const stillFailed = and(eq(runs.id, runId), eq(runs.weatherStatus, "failed"));
  await db.batch([
    // batch-unguarded -- a run no longer `failed` has nothing left to retry,
    // and settling its Gave-up row is right either way
    db.update(runs).set({ weatherStatus: "pending" }).where(stillFailed),
    settle(),
  ]);
  return run === undefined ? "gone" : "retried";
}

/**
 * The runner's own pick of effort (G5), for the verdict's batch because
 * it is the same Log it. It replaces a watch's prefill for good, and only
 * on their own run.
 */
export function runEffortStatement(
  db: Db,
  run: { readonly runId: string; readonly userId: string },
  effort: NonNullable<(typeof runs.$inferInsert)["effort"]>,
) {
  return db
    .update(runs)
    .set({ effort, effortSource: "runner" })
    .where(and(eq(runs.id, run.runId), eq(runs.userId, run.userId)));
}
