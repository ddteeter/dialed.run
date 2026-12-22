import { z } from "zod";

import type { RunnerSession } from "../seed-accounts";
import { parseBody, runnerSchema, type Scenario } from "./scenario";
import {
  addPiece,
  attachKit,
  earlierToday,
  logJudgedRun,
  logRun,
  onboard,
} from "./steps";

const DAY_S = 86_400;

const waitingRunSchema = runnerSchema.extend({
  /**
  Whether the run has its weather. Without it the runner has no saved city.
  */
  conditions: z.boolean().default(true),
  /**
  Whether an earlier run in the same weather has a dialed kit to suggest.
  */
  earlierKit: z.boolean().default(false),
});

/**
Two pieces to pick from.
*/
async function topAndBottom(runner: RunnerSession) {
  const top = await addPiece(runner, {
    category: "top",
    type: "longSleeve",
    name: "Merino long sleeve",
  });
  const bottom = await addPiece(runner, {
    category: "bottom",
    type: "halfTights",
    name: "Half tights",
  });
  return { top, bottom };
}

/**
A run with no kit yet, and a closet to pick one from.
*/
const runWaiting: Scenario = async (world, body) => {
  const { userId, conditions, earlierKit } = parseBody(
    waitingRunSchema.refine((asked) => asked.conditions || !asked.earlierKit, {
      error: "a kit is suggested by its weather: earlierKit needs conditions",
    }),
    body,
  );
  return world.asRunner(userId, async (runner) => {
    await onboard(runner, { atHome: conditions });
    const pieces = await topAndBottom(runner);
    const startedAt = earlierToday();
    const earlier = earlierKit
      ? await logJudgedRun(runner, {
          startedAt: startedAt - DAY_S,
          itemIds: [pieces.top, pieces.bottom],
          verdict: 0,
          audience: "private",
        })
      : undefined;
    const runId = await logRun(runner, { startedAt, atHome: conditions });
    return {
      ...pieces,
      runId,
      ...(earlier && { earlierEntryId: earlier.entryId }),
    };
  });
};

/**
A run with its kit, whose verdict was never given.
*/
const kitWithoutVerdict: Scenario = async (world, body) => {
  const { userId } = parseBody(runnerSchema, body);
  return world.asRunner(userId, async (runner) => {
    await onboard(runner, { atHome: true });
    const pieces = await topAndBottom(runner);
    const runId = await logRun(runner, {
      startedAt: earlierToday(),
      atHome: true,
    });
    const entryId = await attachKit(runner, runId, [pieces.top, pieces.bottom]);
    return { ...pieces, runId, entryId };
  });
};

export const runToLogScenarios = [
  ["run-waiting", runWaiting],
  ["kit-without-verdict", kitWithoutVerdict],
] as const satisfies readonly (readonly [string, Scenario])[];
