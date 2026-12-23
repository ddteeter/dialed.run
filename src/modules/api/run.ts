/**
 * One run, and a run sent from Apple Health (design 379), through
 * `runs/ops` and mapped to the wire by plain functions.
 */
import type { z } from "zod";

import { coreDb, primaryCoreDb, waitUntil } from "../../env";
import type {
  healthRunBodySchema,
  oneRunSchema,
  savedHealthRunSchema,
} from "../../lib/contracts/api-v1/run";
import { apiStart } from "../../lib/contracts/api-v1/runs";
import type { ApiSession } from "../../lib/contracts/api-v1/sessions";
import { isMintedAfter } from "../../lib/ids";
import { nowSeconds } from "../../lib/now";
import { captureException } from "../ops/sentry";
import { getRunSummary, saveHealthRun, type RunSummary } from "../runs/ops";
import { attachObservation } from "../weather";
import { Created, KEY_HEADER, Refused, Unreadable } from "./answers";
import { verdictWordOf } from "./kits";

type WireRun = z.input<ReturnType<typeof oneRunSchema>>;
type SentRun = z.output<ReturnType<typeof healthRunBodySchema>>;

interface InSession {
  readonly session: ApiSession;
}

/**
 * How far past the server's clock a start, or the time in a run's id, may
 * be: a day, as a typed start's.
 */
const AHEAD_S = 24 * 60 * 60;

function conditionsOf(
  conditions: RunSummary["conditions"],
): WireRun["data"]["conditions"] {
  if (conditions === undefined) return undefined;
  const { tempC, feelsLikeC, humidity, windKph, precipMm } = conditions;
  const { condition, isSetByYou, sky } = conditions;
  return {
    tempC,
    feelsLikeC,
    humidity,
    windKph,
    precipMm,
    condition,
    source: isSetByYou ? "manual" : "visualcrossing",
    sky,
  };
}

/**
`GET /v1/runs/{runId}`: the runner's run, and where its conditions stand.
*/
export async function oneRun({
  session,
  params,
}: InSession & { readonly params: { readonly runId: string } }): Promise<
  WireRun | undefined
> {
  const run = await getRunSummary(coreDb(), session.userId, params.runId);
  if (run === undefined) return undefined;
  const { clockZone, verdict } = run;
  return {
    data: {
      id: run.id,
      source: run.source,
      startedAt: apiStart(run.startedAt, clockZone),
      timeZone: clockZone,
      durationS: run.durationS,
      distanceM: run.distanceM,
      indoor: run.indoor,
      device: run.deviceName,
      weatherStatus: run.weatherStatus,
      canSetConditions: run.canSetConditions,
      hasPlace: run.hasPlace,
      conditions: conditionsOf(run.conditions),
      kitId: run.entryId,
      verdict: verdict === undefined ? undefined : verdictWordOf(verdict),
    },
  };
}

/**
The member of a sent run its schema cannot refuse alone, if one is wrong.
*/
function unreadableIn(
  body: SentRun,
  startedAt: number,
  runId: string,
  latest: number,
): string | undefined {
  if (isMintedAfter(runId, latest)) return KEY_HEADER;
  if (startedAt < 1 || startedAt > latest) return "startedAt";
  if (body.lat === undefined && body.lng !== undefined) return "lat";
  return body.lng === undefined && body.lat !== undefined ? "lng" : undefined;
}

/**
 * `POST /v1/runs/health`: a Health workout as a run, or the run it already
 * is. The `Idempotency-Key` is the run's id.
 */
export async function addHealthRun({
  session,
  body,
  idempotencyKey,
}: InSession & {
  readonly body: SentRun;
  readonly idempotencyKey: string;
}): Promise<Created | Refused | Unreadable> {
  const now = nowSeconds();
  const startedAt = Math.floor(Date.parse(body.startedAt) / 1000);
  const wrong = unreadableIn(body, startedAt, idempotencyKey, now + AHEAD_S);
  if (wrong !== undefined) return new Unreadable(wrong);
  const saved = await saveHealthRun(
    primaryCoreDb(),
    session.userId,
    {
      ...body,
      startedAt,
      indoor: body.indoor ?? false,
      // One workout, whichever case a device writes its identifier in.
      externalId: body.externalId.toLowerCase(),
    },
    idempotencyKey,
    {
      attach: attachObservation,
      keepAlive: waitUntil,
      report: captureException,
    },
  );
  if (saved.state === "over-limit") {
    const { until, limit } = saved;
    return new Refused("DAILY_LIMIT", Math.max(1, until - now), limit);
  }
  const { id, deduplicated, weatherStatus } = saved.run;
  const made: z.input<ReturnType<typeof savedHealthRunSchema>> = {
    data: { runId: id, deduplicated, weatherStatus },
  };
  return new Created(made, `/v1/runs/${id}`);
}
