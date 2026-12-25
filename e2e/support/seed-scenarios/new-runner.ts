import { eq } from "drizzle-orm";

import { accountDeletions } from "../../../src/db/schema-core";
import { newUlid } from "../../../src/lib/ids";
import { parseBody, runnerSchema, type Scenario } from "./scenario";
import { made, onboard } from "./steps";

/**
 * The gates before the app. An account as `POST /accounts` makes it has
 * onboarding still to do, and its `stopAt` leaves one with an unconfirmed
 * address or no handle; these two are the ones a scenario reaches.
 */

/**
Past every gate, with nothing logged.
*/
const onboarded: Scenario = async (world, body) => {
  const { userId } = parseBody(runnerSchema, body);
  await world.asRunner(userId, (runner) => onboard(runner, { atHome: true }));
  return {};
};

/**
 * The runner asked to delete their account, which signs them out
 * everywhere: the journey signs in again and meets "Keep your account?".
 */
const leaving: Scenario = async (world, body) => {
  const { userId } = parseBody(runnerSchema, body);
  await world.asRunner(userId, async (runner) => {
    await onboard(runner, { atHome: true });
    await runner.act("src/modules/account/functions.ts", "requestDeletionFn", {
      currentPassword: runner.password,
      idempotencyKey: newUlid(),
    });
  });
  await made(
    "asking to delete the account",
    accountDeletions,
    accountDeletions.userId,
    eq(accountDeletions.userId, userId),
  );
  return {};
};

export const newRunnerScenarios = [
  ["onboarded", onboarded],
  ["leaving", leaving],
] as const satisfies readonly (readonly [string, Scenario])[];
