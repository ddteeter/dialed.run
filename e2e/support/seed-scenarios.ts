import { callScenarios } from "./seed-scenarios/call";
import { closetScenarios } from "./seed-scenarios/closet";
import { feedScenarios } from "./seed-scenarios/feed";
import { newRunnerScenarios } from "./seed-scenarios/new-runner";
import { runToLogScenarios } from "./seed-scenarios/run-to-log";
import {
  SeedRefused,
  type Scenario,
  type SeededIds,
  type SeedWorld,
} from "./seed-scenarios/scenario";

/**
 * What the seed server can put in a runner's account (#1917, #2165), one
 * file per feature in `seed-scenarios/`. Each scenario parses its own
 * parameters and answers the ids of what it made. What a runner can do
 * goes through the Worker's own endpoints; a journey that needs another
 * scenario adds it to its feature's file.
 */
const SCENARIOS: ReadonlyMap<string, Scenario> = new Map<string, Scenario>([
  ...closetScenarios,
  ...runToLogScenarios,
  ...feedScenarios,
  ...callScenarios,
  ...newRunnerScenarios,
]);

/**
Runs the scenario `name` with the request's body as its parameters.
*/
export async function seedScenario(
  world: SeedWorld,
  name: string,
  body: unknown,
): Promise<SeededIds> {
  const scenario = SCENARIOS.get(name);
  if (scenario === undefined) {
    const known = Array.from(SCENARIOS, ([each]) => each);
    throw new SeedRefused(
      404,
      `no scenario "${name}"; there are: ${known.join(", ")}`,
    );
  }
  return scenario(world, body);
}
