import { CALL_VERDICT_THRESHOLD } from "../../../src/lib/contracts";
import type { Garment } from "../../../src/lib/contracts";
import { nowSeconds } from "../../../src/lib/now";
import {
  OTHER_KIT,
  OTHER_KIT_RUNS,
  runStarts,
  USUAL_KIT,
} from "../../call/call-seed";
import type { RunnerSession } from "../seed-accounts";
import { parseBody, runnerSchema, type Scenario } from "./scenario";
import { addPiece, logJudgedRun, onboard } from "./steps";
import { seedForecast } from "./weather";

async function addKit(
  runner: RunnerSession,
  kit: readonly Garment[],
): Promise<string[]> {
  const itemIds: string[] = [];
  for (const piece of kit) itemIds.push(await addPiece(runner, piece));
  return itemIds;
}

/**
 * A runner at home with `count` verdicts, a day apart, and a forecast that
 * is the same every hour. The usual kit was dialed and the other a bit
 * warm, so the Call has a kit to name and pieces to say why not.
 */
function callAfter(count: number): Scenario {
  return async (world, body) => {
    const { userId } = parseBody(runnerSchema, body);
    await seedForecast();
    return world.asRunner(userId, async (runner) => {
      await onboard(runner, { atHome: true });
      const usual = await addKit(runner, USUAL_KIT);
      const other = await addKit(runner, OTHER_KIT);
      for (const [index, startedAt] of runStarts(
        nowSeconds(),
        count,
      ).entries()) {
        const isOther = index < OTHER_KIT_RUNS;
        await logJudgedRun(runner, {
          startedAt,
          itemIds: isOther ? other : usual,
          verdict: isOther ? 1 : 0,
          audience: "private",
        });
      }
      return {};
    });
  };
}

export const callScenarios = [
  ["call-learning", callAfter(CALL_VERDICT_THRESHOLD - 1)],
  ["call-ready", callAfter(CALL_VERDICT_THRESHOLD + 1)],
] as const satisfies readonly (readonly [string, Scenario])[];
