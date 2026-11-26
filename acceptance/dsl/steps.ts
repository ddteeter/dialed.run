import type { Runner } from "./ports";
import { ok } from "./result";
import type { PieceCategory } from "./vocabulary";

/**
 * Givens many specs share, composed from the ports so every surface runs
 * them the same way. A given that refuses fails the spec there, through
 * `ok()`, rather than later at an assertion it was never about.
 */

/**
A piece in the runner's closet, by its id.
*/
export async function pieceIn(
  runner: Runner,
  name: string,
  category: PieceCategory,
): Promise<string> {
  return ok(await runner.closet.addPiece({ name, category })).pieceId;
}

/**
 * A run entered by hand with a kit attached: the run's id and the kit's.
 * `startedAt` is an ISO instant.
 */
export async function ranIn(
  runner: Runner,
  pieceIds: readonly string[],
  run: Readonly<{ distanceKm: number; minutes: number; startedAt: string }>,
): Promise<{ readonly runId: string; readonly kitId: string }> {
  const { runId } = ok(await runner.runs.logRun(run));
  const { kitId } = ok(await runner.runs.wear(runId, pieceIds));
  return { runId, kitId };
}
