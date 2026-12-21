/**
 * The cohort a request carries today: none. This is the one place that
 * says so.
 *
 * The cells come from a table and a nightly rollup that do not exist yet
 * (design 194, "Cohort rollup"); both are schema and cron changes, decided
 * with their own design. Until then every Call is answered from the
 * runner's own runs and the estimates, and the scorer never borrows.
 */
import type { CohortCell } from "../contract";

export function noCohort(): readonly CohortCell[] {
  return [];
}
