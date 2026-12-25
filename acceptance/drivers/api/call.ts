/**
 * The Call's port over the Call's engine, in process, the way the Call's
 * server function will ask it (design 282, "Binding the Call"): the
 * hour's conditions at the runner's home place (`homeConditions`, with
 * the world's forecast as its fetch), the request read from the app's
 * own data (`callRequestFor`), and the scorer's answer (`score`), as the
 * signed-up runner.
 *
 * `verdictsToGo` is the Call tab's own read, as the web's server function
 * asks it (`call/ops`). Every import is a door. The hour's Call is asked
 * by no server function yet, so the surface names a forecast failure and a dropped run
 * are reported under are this driver's guesses at them. A dropped run is
 * reported by its id and failing fields, never what the row held.
 */
import type { CallPort } from "../../dsl";
import type { CallResult, PieceFact } from "../../../src/modules/call/contract";
import type { ForecastFetch } from "../../../src/modules/call/request";
import { homeConditions } from "../../../src/modules/call/request/conditions";
import { callRequestFor } from "../../../src/modules/call/request/build";
import { callTabNow } from "../../../src/modules/call/ops";
import { score } from "../../../src/modules/call/scorer";
import { captureException } from "../../../src/modules/ops/sentry";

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
      const request = await callRequestFor(
        userId,
        { hourStart, conditions },
        {
          report: (dropped) => {
            captureException(
              new Error("a counted run's copy failed to parse"),
              {
                surface: "call.request",
                userId,
                runId: dropped.runId,
                fields: dropped.fields.join(","),
              },
            );
          },
        },
      );
      const result = score(request);
      return {
        confidence: result.confidence,
        verdictsSoFar: result.verdictsSoFar,
        kit: result.kit.map((piece) => piece.pieceId),
        cohortRunners: cohortRunnersOf(result),
      };
    },
    verdictsToGo: async () => {
      const { view } = await callTabNow(userId, {}, undefined);
      return view.header.kind === "count" ? view.header.remaining : undefined;
    },
  };
}
