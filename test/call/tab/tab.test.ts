import { drizzle } from "drizzle-orm/d1";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import { runConditions, userProfiles } from "../../../src/db/schema-core";
import { env } from "../../../src/env";
import type { WeatherObservation } from "../../../src/lib/contracts";
import type { ForecastFetch } from "../../../src/modules/call/request";
import { callTab } from "../../../src/modules/call/tab";
import * as consensus from "../../../src/modules/feed/consensus";
import { queriesDuring } from "../../d1-spy";
import type { CallTabView } from "../../../src/modules/call/screen";
import type { CallTabDeps } from "../../../src/modules/call/tab/tab";
import {
  aGarment,
  aLoggedRun,
  aRunner,
  NOW,
  resetTables,
  settled,
} from "../request/fixtures";

/**
 * The Call tab's read (design 361), over D1 with the forecast handed in:
 * the count below the threshold, with no forecast spent on it; the Call
 * for the hour asked above it; the runners in that hour's conditions;
 * and YOUR COVERAGE under both.
 */

const DAY = 86_400;
const HOME = { lat: 44.98, lng: -93.27 };
/**
NOW's hour, 15:00 UTC; NOW itself is 15:33:20.
*/
const NOWS_HOUR = NOW - (NOW % 3600);

const FORECAST: WeatherObservation = {
  tempC: 1,
  feelsLikeC: -2,
  humidity: 70,
  windKph: 12,
  precipMm: 0,
  condition: "Clear",
};

/**
The verdict count `hasAnyVerdict` asks, when no counted run answers it.
*/
const VERDICT_COUNT = 'select count(*) from "outfit_entries"';

beforeEach(async () => {
  await resetTables();
});

function core() {
  return drizzle(env.DIALED_CORE);
}

function depsWith(fetch: ForecastFetch) {
  const deps = {
    now: NOW,
    forecast: vi.fn(fetch),
    report: vi.fn<CallTabDeps["report"]>(),
    deviceZone: () => Promise.resolve<string | undefined>(undefined),
  };
  return deps satisfies CallTabDeps;
}

function forecasting() {
  return depsWith(() => Promise.resolve(FORECAST));
}

/**
 * A runner at home with `count` judged runs, one a day before NOW, each
 * started at NOW's time of day and felt at 20 °C, far from the forecast,
 * so none is in the hour's conditions.
 */
async function aRunnerWithRuns(count: number): Promise<string> {
  const userId = await aRunner(HOME);
  const tee = await aGarment({ userId, id: "tee" });
  for (let day = 1; day <= count; day += 1) {
    await aLoggedRun({
      userId,
      startedAt: NOW - day * DAY,
      feelsLikeC: 20,
      kit: { verdict: 0, pieces: [{ itemId: tee }] },
    });
  }
  await settled();
  return userId;
}

/**
Shared runs by `count` other runners in the forecast's conditions, today.
*/
async function othersInTheHour(count: number, dialed: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    const userId = await aRunner();
    await aLoggedRun({
      userId,
      startedAt: NOW - 5 * 3600,
      feelsLikeC: FORECAST.feelsLikeC,
      kit: { verdict: index < dialed ? 0 : -1 },
    });
  }
  await settled();
}

describe("below the threshold", () => {
  it("is the count, with YOUR COVERAGE, and asks for no forecast", async () => {
    const userId = await aRunnerWithRuns(3);
    const deps = forecasting();

    const tab = await callTab(userId, {}, deps);

    expect(tab).toMatchObject({
      state: "count",
      hasVerdicts: true,
      coverage: [{ bandFloorC: 20, verdicts: 3 }],
    });
    expect(tab.view.header).toMatchObject({ kind: "count" });
    expect(deps.forecast).not.toHaveBeenCalled();
    expect(deps.report).not.toHaveBeenCalled();
  });

  it("has no verdicts for a runner who has given none", async () => {
    const userId = await aRunner(HOME);
    await aLoggedRun({ userId, kit: {} });
    await settled();

    expect(await callTab(userId, {}, forecasting())).toMatchObject({
      state: "count",
      hasVerdicts: false,
      coverage: [],
    });
  });

  it("has verdicts when none is counted: a verdict on a run with no weather", async () => {
    const userId = await aRunner(HOME);
    await aLoggedRun({ userId, feelsLikeC: "none", kit: { verdict: 1 } });
    await settled();

    const tabs: CallTabView[] = [];
    const { statements } = await queriesDuring(async () => {
      tabs.push(await callTab(userId, {}, forecasting()));
    });

    expect(tabs).toMatchObject([{ state: "count", hasVerdicts: true }]);
    expect(
      statements.filter((sql) => sql.startsWith(VERDICT_COUNT)),
    ).toHaveLength(1);
  });

  it("reports a counted run whose copy fails its parse, by its id and fields", async () => {
    const userId = await aRunner(HOME);
    const { runId } = await aLoggedRun({ userId, feelsLikeC: "none" });
    await core().insert(runConditions).values({
      runId,
      userId,
      feelsLikeC: 7,
      minFeelsLikeC: 7,
      maxFeelsLikeC: 7,
      precipClass: "dry",
      source: "visualcrossing",
      verdict: 3,
    });
    // A second field gone bad, past the column's type: the fields are
    // named together.
    await env.DIALED_CORE.prepare(
      "update run_conditions set precip_class = 'hail' where run_id = ?",
    )
      .bind(runId)
      .run();
    const deps = forecasting();

    await callTab(userId, {}, deps);

    expect(deps.report).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        message: "A counted run's copy failed its parse",
      }),
      { userId, surface: "call-history", runId, fields: "precip,verdict" },
    );
  });
});

describe("above the threshold", () => {
  it("is the Call for the usual start's next hour, easy, with its reading", async () => {
    const userId = await aRunnerWithRuns(15);
    const deps = forecasting();

    const tab = await callTab(userId, {}, deps);

    expect(tab).toMatchObject({
      state: "call",
      day: "tomorrow",
      at: "15:30",
      usual: "15:30",
      isUtc: true,
      effort: "easy",
      unit: "f",
      reading: { feels: { shown: "Feels 28° dry" } },
      runners: undefined,
    });
    expect(tab.view.header).toMatchObject({ kind: "call" });
    expect(tab.facts.hasPlace).toBe(true);
    expect(tab.coverage).toMatchObject([{ bandFloorC: 20, verdicts: 15 }]);
    expect(deps.forecast).toHaveBeenCalledExactlyOnceWith(
      HOME.lat,
      HOME.lng,
      new Date((NOWS_HOUR + DAY) * 1000),
    );
  });

  it("is the day, time and effort asked", async () => {
    const userId = await aRunnerWithRuns(15);
    const deps = forecasting();

    const tab = await callTab(
      userId,
      { day: "today", at: "18:15", effort: "race" },
      deps,
    );

    expect(tab).toMatchObject({
      state: "call",
      day: "today",
      at: "18:15",
      usual: "15:30",
      effort: "race",
    });
    expect(deps.forecast).toHaveBeenCalledWith(
      HOME.lat,
      HOME.lng,
      new Date((NOWS_HOUR + 3 * 3600) * 1000),
    );
  });

  it("reads the runner's own clock and units", async () => {
    const userId = await aRunnerWithRuns(15);
    await core()
      .update(userProfiles)
      .set({ timeZone: "America/Chicago", tempUnit: "c" })
      .where(eq(userProfiles.userId, userId));

    const tab = await callTab(userId, {}, forecasting());

    // 15:33 UTC is 10:33 in Chicago (CDT); the runs started then.
    expect(tab).toMatchObject({
      state: "call",
      at: "10:30",
      usual: "10:30",
      isUtc: false,
      unit: "c",
    });
  });

  it("reads the device's clock for a runner with no saved zone (#2283)", async () => {
    const userId = await aRunnerWithRuns(15);
    await core()
      .update(userProfiles)
      .set({ timeZone: sql`NULL` })
      .where(eq(userProfiles.userId, userId));
    const deps = {
      ...forecasting(),
      deviceZone: () => Promise.resolve("America/Denver"),
    };

    // 15:33 UTC is 09:33 in Denver (MDT).
    expect(await callTab(userId, {}, deps)).toMatchObject({
      state: "call",
      at: "09:30",
      isUtc: false,
    });
  });

  it("reads the saved zone over the device's", async () => {
    const userId = await aRunnerWithRuns(15);
    await core()
      .update(userProfiles)
      .set({ timeZone: "America/Chicago" })
      .where(eq(userProfiles.userId, userId));
    const deps = {
      ...forecasting(),
      deviceZone: () => Promise.resolve("America/Denver"),
    };

    expect(await callTab(userId, {}, deps)).toMatchObject({ at: "10:30" });
  });

  it("is the Call in UTC, with no forecast, for a runner with no profile row", async () => {
    const userId = await aRunnerWithRuns(15);
    await core().delete(userProfiles).where(eq(userProfiles.userId, userId));
    const deps = forecasting();

    const tab = await callTab(userId, {}, deps);

    expect(tab).toMatchObject({ state: "call", at: "15:30", isUtc: true });
    expect(tab.facts.hasPlace).toBe(false);
    expect(deps.forecast).not.toHaveBeenCalled();
  });

  it("reads a saved zone that is no zone as UTC", async () => {
    const userId = await aRunnerWithRuns(15);
    await core()
      .update(userProfiles)
      .set({ timeZone: "Nowhere/Atlantis" })
      .where(eq(userProfiles.userId, userId));

    expect(await callTab(userId, {}, forecasting())).toMatchObject({
      state: "call",
      at: "15:30",
      isUtc: true,
    });
  });

  it("reads a saved zone of UTC as UTC, and a saved zone of Chicago as not", async () => {
    const userId = await aRunnerWithRuns(15);
    await core()
      .update(userProfiles)
      .set({ timeZone: "UTC" })
      .where(eq(userProfiles.userId, userId));

    expect(await callTab(userId, {}, forecasting())).toMatchObject({
      state: "call",
      at: "15:30",
      isUtc: true,
    });

    await core()
      .update(userProfiles)
      .set({ timeZone: "America/Chicago" })
      .where(eq(userProfiles.userId, userId));

    expect(await callTab(userId, {}, forecasting())).toMatchObject({
      state: "call",
      isUtc: false,
    });
  });

  it("is the Call with no forecast when the forecast fails, and reports it", async () => {
    const userId = await aRunnerWithRuns(15);
    const failure = new Error("provider down");
    const deps = depsWith(() => Promise.reject(failure));

    const tab = await callTab(userId, {}, deps);

    expect(tab).toMatchObject({ state: "call", runners: undefined });
    expect(tab.state === "call" && tab.reading).toBeUndefined();
    // A place, and still no forecast: the note says it failed this once.
    expect(tab.facts.hasPlace).toBe(true);
    expect(deps.report).toHaveBeenCalledExactlyOnceWith(failure, {
      userId,
      surface: "call-forecast",
    });
  });
});

describe("the runners in the hour's conditions", () => {
  it("are five or more runners who ran in them, and how many were dialed", async () => {
    const userId = await aRunnerWithRuns(15);
    await othersInTheHour(5, 3);

    expect(await callTab(userId, {}, forecasting())).toMatchObject({
      runners: { runners: 5, dialed: 3, windowDays: 3 },
    });
  });

  it("are none when their read fails, and the failure is reported", async () => {
    const userId = await aRunnerWithRuns(15);
    const failure = new Error("consensus down");
    const read = vi
      .spyOn(consensus, "yourConditionsConsensus")
      .mockRejectedValueOnce(failure);
    onTestFinished(() => {
      read.mockRestore();
    });
    const deps = forecasting();

    const tab = await callTab(userId, {}, deps);

    expect(tab).toMatchObject({ state: "call", runners: undefined });
    expect(tab.state === "call" && tab.reading).toBeDefined();
    expect(deps.report).toHaveBeenCalledExactlyOnceWith(failure, {
      userId,
      surface: "call-runners",
    });
  });

  it("are none under five runners", async () => {
    const userId = await aRunnerWithRuns(15);
    await othersInTheHour(4, 4);

    const deps = forecasting();

    const tab = await callTab(userId, {}, deps);

    expect(tab).toMatchObject({ state: "call", runners: undefined });
    expect(deps.report).not.toHaveBeenCalled();
  });
});

describe("what the read costs", () => {
  it("asks for no verdict count when a counted run already says there is one", async () => {
    const userId = await aRunnerWithRuns(3);

    const { statements } = await queriesDuring(() =>
      callTab(userId, {}, forecasting()),
    );

    expect(
      statements.filter((sql) => sql.startsWith(VERDICT_COUNT)),
    ).toHaveLength(0);
  });

  it("asks the profile once, in the batch with the runs, for a runner with a saved zone", async () => {
    const userId = await aRunnerWithRuns(15);
    await core()
      .update(userProfiles)
      .set({ timeZone: "America/Chicago" })
      .where(eq(userProfiles.userId, userId));
    await othersInTheHour(5, 3);

    const { statements } = await queriesDuring(() =>
      callTab(userId, {}, forecasting()),
    );

    expect(
      // A read of the profile row itself; the consensus's opt-out check
      // names the table inside a subquery, and is not one.
      statements.filter((sql) =>
        /^select [^(]* from "user_profiles"/u.test(sql),
      ),
    ).toHaveLength(0);
    // The batch (runs, pieces, profile), the closet, the counted copies
    // for YOUR COVERAGE, and the runners matched in the first window.
    expect(statements).toHaveLength(7);
  });
});
