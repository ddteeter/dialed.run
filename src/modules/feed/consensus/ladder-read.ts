import { sql } from "drizzle-orm";

import { runConditions } from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { countedConditionsOf, unitsFor } from "../conditions";
import { bandsAscendingWithGaps, tallyJudged } from "./coverage";
import type { CoverageBand } from "./coverage";

/**
 * The coverage ladder for one runner, gaps included.
 *
 * It counts the runs the Call counts: those whose copy in core holds a
 * verdict and settled weather (`countedConditionsOf`, owner 2026-12-06,
 * #1164). So at the fifteenth verdict the tab and the Call agree, and a
 * new run joins the ladder once its weather settles (D-156), a few hours
 * after it ends. The copy is core's own, so nothing here crosses to the
 * weather database.
 *
 * Its own read rather than a call to `ownProfile`, which also fetches
 * most-worn items and recent entries the Call tab has no use for. The
 * *counting* is shared (`tallyJudged`), which is the part that could
 * drift.
 */
export async function coverageLadder(userId: string): Promise<CoverageBand[]> {
  const database = coreDb();
  const judged = await database
    .select({
      // Never null: `countedConditionsOf` keeps only rows that hold both.
      judgedFeelsLikeC: sql<number>`${runConditions.judgedFeelsLikeC}`,
      verdict: sql<number>`${runConditions.verdict}`,
    })
    .from(runConditions)
    .where(countedConditionsOf(userId));
  // A runner who has logged nothing, which is every runner's first visit,
  // costs one read: their units are not asked for.
  if (judged.length === 0) return [];

  const units = await unitsFor(database, userId);
  return bandsAscendingWithGaps(tallyJudged(judged, units.temp), units.temp);
}
