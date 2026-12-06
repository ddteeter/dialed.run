import { and, eq, isNotNull } from "drizzle-orm";

import { runConditions } from "../../../db/schema-core";

/**
 * The runs a runner's verdicts count for, as one `where` on their copy in
 * core (`run_conditions`, D-175): a verdict, and a judged feel to band it
 * by. The copy holds a run's weather once every hour of it has settled
 * (D-156), so a run counts a few hours after it ends, not as soon as its
 * first hour is cached.
 *
 * One clause for the two counts that decide a runner's first Call: the
 * Call's history (`call/request/history.ts`) and the Call tab's ladder
 * (`consensus/ladder-read.ts`). Both read this copy (owner, 2026-12-06,
 * #1164), so at the fifteenth verdict the tab and the Call agree.
 */
export function countedConditionsOf(runnerId: string) {
  return and(
    eq(runConditions.userId, runnerId),
    isNotNull(runConditions.verdict),
    isNotNull(runConditions.judgedFeelsLikeC),
  );
}
