/**
 * `GET /v1/call` (design 378 §C): the Call tab's own read, through
 * `call/ops`, mapped to the wire by plain functions.
 */
import type { z } from "zod";

import type {
  apiCallSchema,
  callQueryShape,
} from "../../lib/contracts/api-v1/call";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { callTabNow } from "../call/ops";

type WireCall = z.input<ReturnType<typeof apiCallSchema>>;
type Tab = Awaited<ReturnType<typeof callTabNow>>;

/**
The Call tab, as the wire writes it.
*/
export function callOf(tab: Tab): WireCall {
  const { header, pieces, paragraph } = tab.view;
  const coverage = [...tab.coverage];
  if (tab.state === "count" && header.kind === "count") {
    const { title, remaining, noun } = header;
    const { state, hasVerdicts } = tab;
    return { data: { state, title, remaining, noun, hasVerdicts, coverage } };
  }
  if (tab.state === "call" && header.kind === "call") {
    const { state, day, at, usual, effort, reading, runners } = tab;
    const { title, body, verb } = header;
    return {
      data: {
        state,
        title,
        body,
        noForecast: tab.facts.noForecast,
        verb,
        pieces: [...pieces],
        paragraph,
        whyNots: [...tab.facts.whyNots],
        day,
        at,
        usual,
        inUtc: tab.isUtc,
        effort,
        temperatureUnit: tab.unit,
        reading,
        runners: runners && {
          matched: runners.runners,
          dialed: runners.dialed,
          windowDays: runners.windowDays,
        },
        coverage,
      },
    };
  }
  throw new Error("the Call's header is not its state's");
}

/**
`GET /v1/call`.
*/
export async function callAnswer({
  session,
  query,
}: {
  readonly session: ApiSession;
  readonly query: z.output<
    z.ZodObject<ReturnType<typeof callQueryShape>, z.core.$strict>
  >;
}): Promise<WireCall> {
  // No device zone: the app sends none, so a runner with no saved place
  // reads the hour on their latest run's clock, as before (#2283).
  return callOf(await callTabNow(session.userId, query, undefined));
}
