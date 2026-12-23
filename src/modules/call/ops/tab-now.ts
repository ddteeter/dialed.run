import { nowSeconds } from "../../../lib/now";
import { captureException } from "../../ops/sentry";
import { forecastFor } from "../../weather";
import type { CallTabAsk } from "../ask";
import type { CallTabView } from "../screen";
import { callTab } from "../tab";

/**
 * The Call tab for `userId` now, with what only a request has: the clock,
 * the forecast counted against the runner's budget, and Sentry.
 */
export async function callTabNow(
  userId: string,
  ask: CallTabAsk,
): Promise<CallTabView> {
  return callTab(userId, ask, {
    now: nowSeconds(),
    forecast: forecastFor(userId),
    report: captureException,
  });
}
