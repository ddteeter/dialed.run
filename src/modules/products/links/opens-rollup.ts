/**
 * The daily rollup of product link opens (design 364, #1680): each of the
 * last `OPENS_ROLLUP_DAYS` days' points in the link-opens dataset into
 * `product_link_clicks`, one row per runner, product and UTC day.
 *
 * A point names a garment, never its runner: the runner is read here,
 * from the garment as it is now. A garment that is gone, deleted by its
 * runner or with their account, yields no row, so nothing outlives an
 * account in `product_link_clicks` (privacy policy, "Your closet"). Its
 * opens in the days not yet rolled up are lost with it, by design.
 *
 * Rides the daily firing as one digest check, as the speed rollup does,
 * through the same day loop (`lib/sql/analytics-days.ts`): a day the SQL
 * API could not answer is one line in the digest, and is rolled up again
 * by the next firing. A day is replaced whole in one batch, so a re-run
 * sets its counts rather than adding to them (law 1).
 */
import { eq, sql } from "drizzle-orm";
import { z } from "zod";

import { productLinkClicks, wardrobeItems } from "../../../db/schema-core";
import type { PrimaryCoreDb } from "../../../env";
import { ulidSchema } from "../../../lib/ids";
import {
  analyticsNumber,
  answerSchema,
  dayWindow,
  FIGURE_MAX,
  rollupDays,
  type AnalyticsQuery,
} from "../../../lib/sql/analytics-days";
import { LINK_OPENS_DATASET } from "./clicks";

/**
 * How many days back each firing rolls up, yesterday included: a day the
 * API missed, and points that arrived late, are caught by the next two.
 */
export const OPENS_ROLLUP_DAYS = 3;

/**
 * The most garments one day's read returns, the most opened first. Each
 * is one statement in the day's batch, and D1 runs at most 1,000 queries
 * in one invocation, which the firing's other checks share. A day that
 * reaches it says so in the digest.
 */
export const MAX_OPENS_ROWS = 500;

export interface OpensRollupDeps {
  /**
   * The SQL API, or `undefined` when the account and token are not
   * configured.
   */
  readonly query: AnalyticsQuery | undefined;
  readonly db: Pick<PrimaryCoreDb, "batch" | "delete" | "insert" | "select">;
}

/**
 * One UTC day's opens per garment and product, the most opened first.
 */
export function dayOpensQuery(day: string): string {
  return [
    "SELECT blob1 AS garmentId, blob2 AS productId,",
    "sum(_sample_interval) AS opens",
    `FROM ${LINK_OPENS_DATASET}`,
    ...dayWindow(day),
    "GROUP BY blob1, blob2",
    "ORDER BY opens DESC",
    `LIMIT ${String(MAX_OPENS_ROWS)}`,
    "FORMAT JSON",
  ].join("\n");
}

/**
 * One garment's opens on a day. A garment id is a ULID and a product id
 * at most 96 characters, Analytics Engine's index limit.
 */
const dayRowSchema = z.object({
  garmentId: ulidSchema,
  productId: z.string().min(1).max(96),
  opens: analyticsNumber.pipe(z.number().int().positive().lte(FIGURE_MAX)),
});

type DayRow = z.infer<typeof dayRowSchema>;

/**
 * Adds one garment's opens on `day` to its runner's count for the product,
 * the runner read from the garment as it is now. Each selected value is
 * named for the column it fills, read from the table.
 */
function addOpens(db: OpensRollupDeps["db"], day: string, row: DayRow) {
  const ownerOf = db
    .select({
      ownerId: wardrobeItems.userId,
      productId: sql<string>`${row.productId}`.as(
        productLinkClicks.productId.name,
      ),
      day: sql<string>`${day}`.as(productLinkClicks.day.name),
      count: sql<number>`${row.opens}`.as(productLinkClicks.count.name),
    })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.id, row.garmentId));
  // batch-unguarded -- a garment gone since its opens, deleted or purged with its runner, rightly adds no row
  return db
    .insert(productLinkClicks)
    .select(ownerOf)
    .onConflictDoUpdate({
      target: [
        productLinkClicks.ownerId,
        productLinkClicks.productId,
        productLinkClicks.day,
      ],
      set: { count: sql`${productLinkClicks.count} + excluded.count` },
    });
}

/**
 * Rolls up the `OPENS_ROLLUP_DAYS` UTC days before `today` (`YYYY-MM-DD`).
 * Each day's rows go, and each garment's opens are added to its runner's
 * count for the product, in one batch, so two garments of one runner and
 * product make one row. What it could not do goes into `anomalies`.
 */
export async function rollupLinkOpens(
  today: string,
  anomalies: string[],
  deps: OpensRollupDeps,
): Promise<void> {
  const { db } = deps;
  await rollupDays(
    {
      label: "link opens rollup",
      today,
      days: OPENS_ROLLUP_DAYS,
      query: deps.query,
      rollDay: async (day, query) => {
        const rows = answerSchema(dayRowSchema, MAX_OPENS_ROWS).parse(
          await query(dayOpensQuery(day)),
        ).data;
        await db.batch([
          db.delete(productLinkClicks).where(eq(productLinkClicks.day, day)),
          ...rows.map((row) => addOpens(db, day, row)),
        ]);
        if (rows.length >= MAX_OPENS_ROWS) {
          anomalies.push(
            `link opens rollup for ${day} kept only the ${String(MAX_OPENS_ROWS)} most opened garments`,
          );
        }
      },
    },
    anomalies,
  );
}
