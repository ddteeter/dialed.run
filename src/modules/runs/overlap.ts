/**
 * When two of a runner's runs are one activity (design 379): their elapsed
 * intervals meet for at least half of the shorter. In SQL alone, so the
 * read that decides and the insert held to it ask the same thing.
 */
import { and, between, eq, gte, lt, lte, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";

import { runs } from "../../db/schema-core";

/**
A run's elapsed interval, in epoch seconds and seconds.
*/
export interface Span {
  readonly startedAt: number;
  readonly durationS: number;
}

/**
 * How far before a run's start an overlapping one is looked for: seven
 * days, so the read stays a short range of `runs_user_started`. A run
 * that began earlier and is still going is missed, and costs a duplicate.
 */
export const OVERLAP_LOOKBACK_S = 7 * 24 * 60 * 60;

/**
Two starts this close are one activity, whatever the durations say.
*/
export const DUPLICATE_WINDOW_S = 120;

/**
 * The stored run meets `span` for at least half of the shorter of the two.
 * Both last a second or more, so runs that only touch never pass.
 */
function meets({ startedAt, durationS }: Span): SQL {
  const end = startedAt + durationS;
  return sql`2 * (min(${runs.startedAt} + ${runs.durationS}, ${end}) - max(${runs.startedAt}, ${startedAt})) >= min(${runs.durationS}, ${durationS})`;
}

/**
The runner's runs of any source that are the same activity as `span`.
*/
export function overlappingRunWhere(userId: string, span: Span) {
  return and(
    eq(runs.userId, userId),
    gte(runs.startedAt, span.startedAt - OVERLAP_LOOKBACK_S),
    lt(runs.startedAt, span.startedAt + span.durationS),
    meets(span),
  );
}

/**
 * The run an import is a copy of: one starting within
 * `DUPLICATE_WINDOW_S` either side, or a Health run it overlaps. One range
 * of the runs(user_id, started_at) index holds both.
 */
export function duplicateRunWhere(userId: string, span: Span) {
  const { startedAt, durationS } = span;
  const startsBeside = between(
    runs.startedAt,
    startedAt - DUPLICATE_WINDOW_S,
    startedAt + DUPLICATE_WINDOW_S,
  );
  const meetsHealth = and(eq(runs.source, "health"), meets(span));
  return and(
    eq(runs.userId, userId),
    gte(runs.startedAt, startedAt - OVERLAP_LOOKBACK_S),
    lte(runs.startedAt, startedAt + Math.max(DUPLICATE_WINDOW_S, durationS)),
    or(startsBeside, meetsHealth),
  );
}
