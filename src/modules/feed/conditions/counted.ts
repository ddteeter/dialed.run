import { and, eq, isNotNull } from "drizzle-orm";

import { runConditions } from "../../../db/schema-core";

/**
 * The runs a runner's verdicts count for, as one `where` on their copy in
 * core (`run_conditions`, D-175): a verdict, and a judged feel to band it
 * by. The copy holds a run's weather once every hour of it has settled
 * (D-156), so a run counts a few hours after it ends, not as soon as its
 * first hour is cached.
 *
 * One clause for every count of a runner's own verdicts: the Call's
 * history (`call/request/history.ts`), and through `countedVerdictsOf`
 * (`consensus/ladder-read.ts`) the Call tab's ladder and the profile's
 * coverage. Both counts that
 * decide a runner's first Call read this copy (owner, 2026-12-06, #1164),
 * and so does the profile (owner, 2026-12-06, #1659), so the three agree.
 */
export function countedConditionsOf(runnerId: string) {
  return and(
    eq(runConditions.userId, runnerId),
    isNotNull(runConditions.verdict),
    isNotNull(runConditions.judgedFeelsLikeC),
  );
}
