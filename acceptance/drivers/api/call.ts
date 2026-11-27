/**
 * The Call's port over the Call's engine, in process, the way the Call's
 * server function will ask it (design 282, "Binding the Call"): the
 * hour's conditions at the runner's home place (`homeConditions`, with
 * the world's forecast as its fetch), the request read from the app's
 * own data (`callRequestFor`), and the scorer's answer (`score`), as the
 * signed-up runner.
 *
 * Every import is a door. The server function and its route are not
 * built yet, so the surface name a forecast failure is reported under is
 * this driver's guess at it.
 */
import type { CallPort } from "../../dsl";
import type { CallResult, PieceFact } from "../../../src/modules/call/contract";
import {
  callRequestFor,
  type ForecastFetch,
  homeConditions,
} from "../../../src/modules/call/request";
import { score } from "../../../src/modules/call/scorer";
import { captureException } from "../../../src/modules/ops";

const MS_PER_SECOND = 1000;

type CohortFact = Extract<PieceFact, { kind: "cohort-share" }>;

function isCohortFact(fact: PieceFact): fact is CohortFact {
  return fact.kind === "cohort-share";
}

/**
 * How many runners each cohort line of the kit counts: the group's
 * runners on each of its pieces' cohort facts, in kit order.
 */
export function cohortRunnersOf(result: CallResult): number[] {
  return result.kit.flatMap((piece) =>
    piece.evidence.filter(isCohortFact).map((fact) => fact.groupRunners),
  );
}

export function callPort(userId: string, forecast: ForecastFetch): CallPort {
  return {
    forHour: async (startsAt) => {
      const hourStart = Date.parse(startsAt) / MS_PER_SECOND;
      const conditions = await homeConditions(userId, hourStart, {
        fetch: forecast,
        report: (error) => {
          captureException(error, { surface: "call.forecast", userId });
        },
      });
      const result = score(
        await callRequestFor(userId, { hourStart, conditions }),
      );
      return {
        confidence: result.confidence,
        verdictsSoFar: result.verdictsSoFar,
        kit: result.kit.map((piece) => piece.pieceId),
        cohortRunners: cohortRunnersOf(result),
      };
    },
  };
}
