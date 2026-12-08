/**
 * The Call's server functions (design 361). Route files import from here;
 * the work is `call/tab`'s, so this file is glue: the gate, the parse, and
 * the dependencies only a request has (the clock, the forecast counted
 * against the runner's budget, Sentry).
 */
import { createServerFn } from "@tanstack/react-start";

import { nowSeconds } from "../../lib/now";
import { requireUserId } from "../auth";
import { captureException } from "../ops/sentry";
import { forecastFor } from "../weather";
import { callAskSchema } from "./screen";
import { callTab } from "./tab";

/**
 * The Call tab for the hour and effort asked (`/call`'s search params):
 * C0b below the threshold, else the Call.
 */
export const callTabQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => callAskSchema.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return callTab(userId, data, {
      now: nowSeconds(),
      forecast: forecastFor(userId),
      report: captureException,
    });
  });
