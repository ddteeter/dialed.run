/**
 * The Call's request, read from the app's own data (design 303).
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
import { runnerFrom, type RunnerRow, runnerRowOf } from "./runner";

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
 * Everything a request holds that is the runner's rather than the ask's,
 * and the names of the closet's pieces (design 361). A route reads this
 * first because the hour it asks for can depend on the runner's history
 * (their usual start), then makes the request with `callRequestFrom`.
 */
export interface RunnerHalf {
  half: Omit<CallRequest, keyof CallAsk>;
  names: ReadonlyMap<string, string>;
  /**
  The runner's profile row as the batch read it, or none without a profile.
  */
  profile: RunnerRow | undefined;
}

/**
 * The runner's half of the request.
 *
 * The runs, what was worn on them and the runner's row are one batch, so
 * one snapshot. The closet is a second read (closet's own): a piece
 * deleted between the two is on neither side, a piece retired between
 * them is history and not a pick, and a run saved between them is in the
 * next request.
 */
export async function runnerHalfOf(
  runnerId: string,
  deps: RequestDeps,
): Promise<RunnerHalf> {
  const db = coreDb();
  const [counted, pieces, runnerRows] = await db.batch([
    countedRunsOf(db, runnerId),
    wornPiecesOf(db, runnerId),
    runnerRowOf(db, runnerId),
  ]);
  const { closet, names } = await closetOf(db, runnerId);
  return {
    half: {
      runner: runnerFrom(runnerRows),
      history: historyFrom(counted, pieces, deps.report),
      closet,
      cohort: NO_COHORT,
    },
    names,
    profile: runnerRows[0],
  };
}

/**
The request for an ask, over the runner's half.
*/
export function callRequestFrom(
  half: RunnerHalf["half"],
  ask: CallAsk,
): CallRequest {
  return {
    hourStart: ask.hourStart,
    effort: ask.effort,
    conditions: ask.conditions,
    ...half,
  };
}

/**
The request the scorer takes for this runner and this ask.
*/
export async function callRequestFor(
  runnerId: string,
  ask: CallAsk,
  deps: RequestDeps,
): Promise<CallRequest> {
  const { half } = await runnerHalfOf(runnerId, deps);
  return callRequestFrom(half, ask);
}
