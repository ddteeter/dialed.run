/**
 * The Call tab's read (design 361): everything `/call` draws, as plain
 * data. Below the verdict threshold, C0b's count and YOUR COVERAGE; above
 * it, the Call for the hour asked (Round 69, 366.4), its reading, B2's
 * runners block and YOUR COVERAGE.
 *
 * The forecast is secondary to the Call and never fails it (law 5): no
 * place, a spent budget or a provider down all give the Call with no
 * forecast (C0a), and a failure is reported. Below the threshold no
 * forecast is asked for at all, since the screen shows no Call.
 */
import { coreDb } from "../../../env";
import { homeZoneOf } from "../../../lib/dates";
import {
  type CoverageBand,
  coverageLadder,
  verdictsIn,
  yourConditionsConsensus,
} from "../../feed/consensus";
import { unitsOf } from "../../feed/conditions";
import { runnerTimeZone } from "../../onboarding";
import type { captureException } from "../../ops/sentry";
import type { CallConditions } from "../contract";
import { b2View, callReading } from "../evidence";
import {
  callRequestFrom,
  conditionsAtHome,
  type ForecastFetch,
  hasAnyVerdict,
  NO_FORECAST,
  placeFrom,
  runnerHalfOf,
} from "../request";
import { score } from "../scorer";
import {
  type CallTabView,
  type CoverageRung,
  type RunnersMatched,
  screenFacts,
} from "../screen";
import type { CallTabAsk } from "../ask";
import { callHour, usualStart } from "./hour";

export interface CallTabDeps {
  now: number;
  /**
  The forecast, counted against the runner's budget (`weather`'s `forecastFor`).
  */
  forecast: ForecastFetch;
  /**
  Where a failure is reported, with the runner and never a body (law 7).
  */
  report: typeof captureException;
  /**
   * The zone of the device asking, or none (#2283): the clock a runner
   * with no saved place reads the Call's hour on, as on their other
   * screens (`viewerZone`). Asked only for that runner. The app's
   * `/v1/call` has no device behind it and answers none.
   */
  deviceZone: () => Promise<string | undefined>;
}

/**
A rung of YOUR COVERAGE, from its band: the ladder has every band in the
runner's range, gaps included.
*/
function rungOf(band: CoverageBand): CoverageRung {
  return {
    bandFloorC: band.bandFloorC,
    label: band.label,
    said: band.said,
    verdicts: verdictsIn(band),
  };
}

/**
 * The runners in the Call hour's conditions (367.4): matched on its
 * feels-like and precipitation, as the feed matches now. None with no
 * forecast, under five runners, or when the read fails (law 5).
 */
async function runnersAt(
  conditions: CallConditions,
  userId: string,
  deps: CallTabDeps,
): Promise<RunnersMatched | undefined> {
  if (conditions.kind === "none") return undefined;
  try {
    const result = await yourConditionsConsensus(conditions, deps.now, userId);
    return result.status === "matched"
      ? {
          runners: result.runners,
          dialed: result.dialed.runners,
          windowDays: result.windowDays,
        }
      : undefined;
  } catch (error) {
    deps.report(error, { userId, surface: "call-runners" });
    return undefined;
  }
}

export async function callTab(
  userId: string,
  ask: CallTabAsk,
  deps: CallTabDeps,
): Promise<CallTabView> {
  const { half, names, profile } = await runnerHalfOf(userId, {
    report: (dropped) => {
      deps.report(new Error("A counted run's copy failed its parse"), {
        userId,
        surface: "call-history",
        runId: dropped.runId,
        fields: dropped.fields.join(","),
      });
    },
  });
  // The profile row came with the runs, in one batch: the units, the
  // clock and the home are read from it rather than asked for again.
  const units = unitsOf(profile);
  const bands = await coverageLadder(userId, units.temp);
  const coverage = bands.map((band) => rungOf(band));
  const options = { unit: units.temp, names };

  // Scored once with no forecast first: below the threshold the scorer
  // answers the count whatever the hour, so no forecast is spent on it.
  const bare = score(
    callRequestFrom(half, { hourStart: deps.now, conditions: NO_FORECAST }),
  );
  if (bare.confidence === "below-threshold") {
    const view = b2View(bare, options);
    return {
      state: "count",
      view,
      facts: screenFacts(bare, view, names),
      coverage,
      hasVerdicts:
        half.history.length > 0 || (await hasAnyVerdict(coreDb(), userId)),
    };
  }

  // The saved place's zone, else the device's, else the latest run's.
  const { homeZone } = homeZoneOf(
    profile?.timeZone ??
      (await deps.deviceZone()) ??
      (await runnerTimeZone(coreDb(), userId)),
  );
  const usual = usualStart(
    half.history.map((run) => run.startedAt),
    homeZone,
  );
  const hour = callHour(ask, usual, deps.now, homeZone);
  const effort = ask.effort ?? "easy";
  const place = placeFrom(profile);
  const conditions = await conditionsAtHome(place, hour.hourStart, {
    fetch: deps.forecast,
    report: (error) => {
      deps.report(error, { userId, surface: "call-forecast" });
    },
  });
  const result = score(
    callRequestFrom(half, { hourStart: hour.hourStart, effort, conditions }),
  );
  const view = b2View(result, options);
  return {
    state: "call",
    view,
    facts: {
      ...screenFacts(result, view, names),
      hasPlace: place !== undefined,
    },
    coverage,
    day: hour.day,
    at: hour.at,
    usual,
    isUtc: homeZone === undefined || homeZone === "UTC",
    effort,
    unit: units.temp,
    reading: callReading(conditions, units),
    runners: await runnersAt(conditions, userId, deps),
  };
}
