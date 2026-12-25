/**
 * The runs port over `/v1`, as each of the API's two callers has it
 * (design 395): a personal token reads the history, every page
 * (`/v1/runs`), and the app sends a workout and opens its run, picks a
 * kit, attaches it, judges it and opens it. What a caller cannot do goes to the in-process port.
 */
import { attempt, type RunsPort, type RunView, type Verdict } from "../../dsl";
import {
  kitIdSchema,
  kitSchemas,
} from "../../../src/lib/contracts/api-v1/kits";
import {
  oneRunSchema,
  savedHealthRunSchema,
} from "../../../src/lib/contracts/api-v1/run";
import {
  type ApiRun,
  runsPageSchemas,
  verdictWords,
} from "../../../src/lib/contracts/api-v1/runs";
import { PAGE_MAX } from "../../../src/lib/contracts/api-v1/reads";
import { type Read, refusalOf, unlessNotFound, type Write } from "./transport";

const SECONDS_PER_MINUTE = 60;
const METRES_PER_KM = 1000;

/**
Every run `path` lists, page after page.
*/
export async function runPages(
  read: Read,
  path: string,
): Promise<readonly ApiRun[]> {
  const runs: ApiRun[] = [];
  let query = `?limit=${String(PAGE_MAX)}`;
  for (;;) {
    const page = runsPageSchemas().everything.parse(
      await read(`${path}${query}`),
    );
    runs.push(...page.data);
    if (page.next === undefined) return runs;
    query = `?limit=${String(PAGE_MAX)}&cursor=${page.next}`;
  }
}

const SCALE: readonly Verdict[] = [-2, -1, 0, 1, 2];

/**
A verdict's wire word as the DSL says it, or none.
*/
export function verdictOf(
  word: ApiRun["verdict"] | undefined,
): Verdict | undefined {
  const words = verdictWords();
  return SCALE.find((verdict) => words[verdict] === word);
}

function viewOf(run: ApiRun): RunView {
  return {
    runId: run.id,
    distanceKm: run.distance.km,
    minutes: run.durationS / SECONDS_PER_MINUTE,
    verdict: verdictOf(run.verdict),
  };
}

export function tokenRuns(read: Read, inProcess: RunsPort): RunsPort {
  return {
    ...inProcess,
    history: async () => {
      const runs = await runPages(read, "/v1/runs");
      return runs.map((run) => viewOf(run));
    },
  };
}

/**
A kit as the app opens it.
*/
async function kitAt(read: Read, kitId: string) {
  const { data } = kitSchemas().one.parse(await read(`/v1/kits/${kitId}`));
  return data;
}

/**
The workout, the kit and the verdict as the app reads and writes them.
*/
export function appRuns(
  read: Read,
  write: Write,
  inProcess: RunsPort,
): RunsPort {
  return {
    ...inProcess,
    sendWorkout: (workout) =>
      attempt(async () => {
        const { data } = savedHealthRunSchema().parse(
          await write("/v1/runs/health", {
            startedAt: workout.startedAt,
            durationS: workout.minutes * SECONDS_PER_MINUTE,
            distanceM: workout.distanceKm * METRES_PER_KM,
            indoor: workout.indoor,
            externalId: workout.workoutId,
          }),
        );
        return { runId: data.runId, wasThere: data.deduplicated };
      }, refusalOf),
    openRun: (runId) =>
      unlessNotFound(async () => {
        const { data } = oneRunSchema().parse(await read(`/v1/runs/${runId}`));
        return {
          runId: data.id,
          distanceKm: data.distanceM / METRES_PER_KM,
          minutes: data.durationS / SECONDS_PER_MINUTE,
          verdict: verdictOf(data.verdict),
          indoor: data.indoor,
          fromHealth: data.source === "health",
        };
      }),
    picker: (runId) =>
      unlessNotFound(async () => {
        const { data } = kitSchemas().options.parse(
          await read(`/v1/runs/${runId}/kit-options`),
        );
        return {
          pieceIds: data.groups.flatMap(({ pieces }) =>
            pieces.map(({ id }) => id),
          ),
          kitId: data.kitId,
        };
      }),
    suggested: async (runId) => {
      const { data } = kitSchemas().suggested.parse(
        await read(`/v1/runs/${runId}/suggested-kit`),
      );
      return data.kit?.pieceIds;
    },
    openKit: (kitId) =>
      unlessNotFound(async () => {
        const kit = await kitAt(read, kitId);
        return {
          kitId: kit.id,
          runId: kit.runId,
          handle: kit.runner.handle,
          audience: kit.visibility,
          verdict: verdictOf(kit.verdict),
          pieceIds: kit.pieces.map(({ id }) => id),
        };
      }),
    wear: (runId, pieceIds) =>
      attempt(async () => {
        const { data } = kitIdSchema().parse(
          await write("/v1/kits", { runId, pieceIds }),
        );
        return { kitId: data.id };
      }, refusalOf),
    giveVerdict: (kitId, verdict, audience, flags = []) =>
      attempt(async () => {
        // The app sends back the revision it read the kit at.
        const { revision = 0 } = await kitAt(read, kitId);
        await write(`/v1/kits/${kitId}/verdict`, {
          verdict: verdictWords()[verdict],
          visibility: audience,
          tags: [],
          flags,
          revision,
        });
      }, refusalOf),
  };
}
