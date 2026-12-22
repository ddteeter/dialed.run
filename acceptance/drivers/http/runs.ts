/**
 * The runs port over `/v1/runs`, which a personal token reads (design
 * 395): the history, every page. Every write is the in-process port's.
 */
import type { RunsPort, RunView, Verdict } from "../../dsl";
import {
  type ApiRun,
  runsPageSchemas,
  verdictWords,
} from "../../../src/lib/contracts/api-v1/runs";
import { PAGE_MAX } from "../../../src/lib/contracts/api-v1/reads";
import type { Read } from "./transport";

const SECONDS_PER_MINUTE = 60;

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
function verdictOf(word: ApiRun["verdict"]): Verdict | undefined {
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
