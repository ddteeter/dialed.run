import { and, eq, lt, sql } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { linkReads } from "../../../db/schema-core";
import { nowSeconds } from "../../../lib/now";
import { stalledPending } from "../../../lib/sql/keyed-read";
import { redispatchEach } from "../../../lib/sql/queue-batch";
import { abandonedBefore } from "../abandon";
import type { ReadLinkDeps } from "./reads";

type Db = ReturnType<typeof drizzle>;

/**
 * Reconciliation for a link's read (law 8c), on the product sweep's hour:
 * the `pending` row is the durable "owes a read", so a read whose message
 * was lost, or that the hour's counts put off, is sent again here.
 *
 * Past the two-minute deadline nothing waits on it (Design 390.3); the
 * re-drive is for the shared row, which serves the next paste of the link.
 * The same fifteen minutes' grace as a product, measured from the claim.
 */
const READ_STALL_GRACE_S = 15 * 60;

export async function redispatchStalledReads(
  db: Db,
  anomalies: string[],
  deps: Pick<ReadLinkDeps, "queue" | "captureException">,
  now = nowSeconds(),
): Promise<void> {
  await abandonStalledReads(db, now);
  const stalled = await stalledPending(
    db,
    {
      table: linkReads,
      id: linkReads.id,
      pending: eq(linkReads.status, "pending"),
      createdAt: linkReads.claimedAt,
      order: sql`random()`,
    },
    READ_STALL_GRACE_S,
  );
  await redispatchEach(anomalies, stalled, {
    queue: deps.queue,
    captureException: deps.captureException,
    message: (row) => ({ type: "read-link" as const, readId: row.id }),
    errorContext: (row) => ({
      surface: "link-read-redispatch",
      readId: row.id,
    }),
    describe: (count) =>
      `${String(count)} link read(s) unfinished and were re-dispatched`,
  });
}

/**
 * A read still `pending` a day after its claim is given up: `failed`, so
 * the next paste of the link claims it afresh (`readProductLink`) instead
 * of waiting on a read nothing is running. Nothing else waits on it, so
 * nothing is listed.
 */
async function abandonStalledReads(db: Db, now: number): Promise<void> {
  const dayAgo = abandonedBefore(now);
  await db
    .update(linkReads)
    .set({ status: "failed" })
    .where(
      and(eq(linkReads.status, "pending"), lt(linkReads.claimedAt, dayAgo)),
    );
}
