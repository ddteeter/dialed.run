import { coreDb } from "../../../env";
import { nowSeconds } from "../../../lib/now";
import { viewerZone } from "../../notifications";
import { captureException } from "../../ops/sentry";
import { forecastFor } from "../../weather";
import type { CallTabAsk } from "../ask";
import type { CallTabView } from "../screen";
import { callTab } from "../tab";

/**
 * The Call tab for `userId` now, with what only a request has: the clock,
 * the forecast counted against the runner's budget, Sentry, and the zone
 * of the device asking (`viewerZone`, the request's own; the app's request
 * carries none).
 */
export async function callTabNow(
  userId: string,
  ask: CallTabAsk,
): Promise<CallTabView> {
  return callTab(userId, ask, {
    now: nowSeconds(),
    forecast: forecastFor(userId),
    report: captureException,
    deviceZone: async () => {
      const viewer = await viewerZone(coreDb(), userId);
      return viewer.homeZone;
    },
  });
}
