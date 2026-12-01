import { MIN_RUNNERS } from "../../../lib/contracts";
import type { CohortCell } from "../contract";

/**
 * The cells the scorer may read: the ones counted from enough runners,
 * both in the band and class and among those who wore the group (owner,
 * 2026-11-26, #1103: D-108's "5+ distinct runners per figure"). A cell
 * short on either gives no figure at all: no dialed share, no share of
 * runners, no evidence fact.
 *
 * The producer of the cells should never send one below the floor, and
 * it leaves typed-weather runs out before it counts. The scorer drops a
 * thin cell anyway: the floor is a privacy rule, and a rule held in one
 * place fails the day that place has a bug.
 */
export function cellsAboveFloor(cells: readonly CohortCell[]): CohortCell[] {
  return cells.filter(
    (cell) =>
      cell.bandRunners >= MIN_RUNNERS && cell.groupRunners >= MIN_RUNNERS,
  );
}
