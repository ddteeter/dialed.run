import { and, eq, gt, inArray } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { linkReads } from "../../../db/schema-core";
import { READ_DEADLINE_S } from "../../../lib/contracts";
import { readInChunks } from "../../../lib/chunked";
import { nowSeconds } from "../../../lib/now";

type Db = ReturnType<typeof drizzle>;

/**
 * The products among `productIds` whose link is still being read (Design
 * 390.2): a piece saved mid-read keeps its closet tile at [READING] until
 * the read is done or its deadline has passed. One read for the whole
 * list, on `link_reads_product`; the deadline is in the WHERE, as
 * `isWithinDeadline` states it (`now < claimed_at + READ_DEADLINE_S`).
 */
export async function readingProductIds(
  db: Db,
  productIds: readonly string[],
  now = nowSeconds(),
): Promise<ReadonlySet<string | null>> {
  const ids = [...new Set(productIds)];
  const rows = await readInChunks(ids, (chunk) =>
    db
      .select({ productId: linkReads.productId })
      .from(linkReads)
      .where(
        and(
          inArray(linkReads.productId, chunk),
          eq(linkReads.status, "pending"),
          gt(linkReads.claimedAt, now - READ_DEADLINE_S),
        ),
      ),
  );
  return new Set(rows.map((row) => row.productId));
}
