import type { PieceFlag, Runner } from "./ports";
import { ok } from "./result";
import type { PieceCategory, Verdict } from "./vocabulary";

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

const DAY_MS = 86_400_000;

/**
 * `count` runs on consecutive mornings from `firstDay` (an ISO date), each
 * wearing the same kit and judged the same way, privately: a runner's
 * history in one band, which is what the Call counts.
 */
export async function judgedRuns(
  runner: Runner,
  count: number,
  kit: Readonly<{
    pieceIds: readonly string[];
    verdict: Verdict;
    flags?: readonly PieceFlag[];
  }>,
  firstDay: string,
): Promise<void> {
  const first = Date.parse(`${firstDay}T07:00:00Z`);
  for (let day = 0; day < count; day += 1) {
    const { kitId } = await ranIn(runner, kit.pieceIds, {
      distanceKm: 8,
      minutes: 45,
      startedAt: new Date(first + day * DAY_MS).toISOString(),
    });
    ok(
      await runner.runs.giveVerdict(
        kitId,
        kit.verdict,
        "private",
        kit.flags ?? [],
      ),
    );
  }
}

/**
 * `count` other runners, each with one piece of `category` worn on one run
 * on `day` (an ISO date) and judged privately: a cohort in one band.
 */
export async function runnersWhoJudged(
  newRunner: () => Promise<Runner>,
  count: number,
  judged: Readonly<{ category: PieceCategory; verdict: Verdict; day: string }>,
): Promise<void> {
  for (let each = 0; each < count; each += 1) {
    const other = await newRunner();
    const piece = await pieceIn(other, "Their piece", judged.category);
    await judgedRuns(
      other,
      1,
      { pieceIds: [piece], verdict: judged.verdict },
      judged.day,
    );
  }
}
