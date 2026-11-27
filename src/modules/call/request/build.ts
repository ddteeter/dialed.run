/**
 * The Call's request, read from the app's own data (design sprint-a7).
 *
 * It reads and never writes, and takes the hour, the effort and the
 * conditions as arguments: no clock, no randomness, no fetch.
 */
import { coreDb } from "../../../env";
import type { Effort } from "../../../lib/contracts";
import type { CallConditions, CallRequest } from "../contract";
import { closetOf } from "./closet";
import { NO_COHORT } from "./cohort";
import {
  countedRunsOf,
  type DroppedRun,
  historyFrom,
  wornPiecesOf,
} from "./history";
import { runnerFrom, runnerRowOf } from "./runner";

/**
What a Call is asked: the hour (epoch seconds), the effort if the runner gave one, and the hour's conditions.
*/
export interface CallAsk {
  hourStart: number;
  effort?: Effort | undefined;
  conditions: CallConditions;
}

export interface RequestDeps {
  /**
   * Told of each counted run left out because its copy is broken, by id
   * and failing field, so a broken row is seen (laws 6 and 7). The Call is
   * still built from the rest.
   */
  report: (dropped: DroppedRun) => void;
}

/**
 * The request the scorer takes for this runner and this ask.
 *
 * The runs, what was worn on them and the runner's row are one batch, so
 * one snapshot. The closet is a second read (closet's own): a piece
 * deleted between the two is on neither side, a piece retired between
 * them is history and not a pick, and a run saved between them is in the
 * next request.
 */
export async function callRequestFor(
  runnerId: string,
  ask: CallAsk,
  deps: RequestDeps,
): Promise<CallRequest> {
  const db = coreDb();
  const [counted, pieces, runnerRows] = await db.batch([
    countedRunsOf(db, runnerId),
    wornPiecesOf(db, runnerId),
    runnerRowOf(db, runnerId),
  ]);
  return {
    hourStart: ask.hourStart,
    effort: ask.effort,
    conditions: ask.conditions,
    runner: runnerFrom(runnerRows),
    history: historyFrom(counted, pieces, deps.report),
    closet: await closetOf(db, runnerId),
    cohort: NO_COHORT,
  };
}
