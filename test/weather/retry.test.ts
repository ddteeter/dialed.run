import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  cronCheckpoints,
  idempotencyKeys,
  imports,
  rateLimits,
  runs,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid, type Ulid } from "../../src/lib/ids";
import { retryPendingWeather } from "../../src/modules/weather";
import { handleScheduled } from "../../src/modules/dispatch";
import {
  askedEpochs,
  mockVisualCrossing,
  pinNow,
} from "./fixtures/visual-crossing-observation";
import { gaveUpUpsert } from "../../src/modules/ops/gave-up/gave-up";
import { nowSeconds } from "../../src/lib/now";
import { gaveUpRow } from "../gave-up-rows";
import { countRow } from "../rate-limit-rows";
import { WEATHER_CALLS_PER_DAY } from "../../src/modules/weather/budget";

const HOUR = 3600;

function coreDb() {
  return drizzle(env.DIALED_CORE);
}

async function insertPendingRun(
  overrides: Partial<typeof runs.$inferInsert>,
): Promise<Ulid> {
  const id = newUlid();
  await coreDb()
    .insert(runs)
    .values({
      id,
      userId: newUlid(),
      source: "manual",
      startedAt: 1_768_485_600,
      durationS: 1800,
      distanceM: 5000,
      indoor: false,
      title: "Retry test run",
      weatherStatus: "pending",
      ...overrides,
    });
  return id;
}

async function statusOf(runId: Ulid): Promise<string | undefined> {
  const [row] = await coreDb()
    .select()
    .from(runs)
    .where(eq(runs.id, runId))
    .limit(1);
  return row?.weatherStatus;
}

/**
 * A start for a thirty-minute run whose retry window opened between
 * `hours` and `hours + 1` ago.
 *
 * The window opens when the run's last hour settles (D-156): two hours
 * after that hour ends. A run starting on the hour `S` has one hour, which
 * ends at `S + 1h` and settles at `S + 3h` — always on an hour boundary,
 * which is why the age can only be pinned to within an hour here. The
 * tests that need an exact boundary pin the clock instead.
 */
function startedForWindowAge(hours: number): number {
  const opens = Math.floor((nowSeconds() - hours * HOUR) / HOUR) * HOUR;
  return opens - 3 * HOUR;
}

function nothing(): void {
  /*
   * The point is to do nothing.
   */
}

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === "string") return input;
  return input instanceof URL ? input.href : input.url;
}

function silenceWarn() {
  return vi.spyOn(console, "warn").mockImplementation(nothing);
}

/**
Every fetch answers `body`, a fresh Response each: a body is read once.
*/
function mockFetchJson(body: unknown) {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(() => Promise.resolve(Response.json(body)));
}

/**
 * Each test's clock stands still at the moment it starts. A window opens
 * on the hour (`startedForWindowAge`), so its age is whole hours plus the
 * minutes past this one; a test that read the clock before 06:00 and a
 * cron that read it after saw a window five hours old become six, and
 * the give-up counted one try for it instead of five (a Stryker dry run
 * failed exactly so, at 06:00:00 UTC). A test that moves the clock
 * itself still does, over this.
 */
beforeEach(() => {
  vi.spyOn(Date, "now").mockReturnValue(Date.now());
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("retryPendingWeather (103, hourly cron)", () => {
  it("pending -> success: a claimed run resolves on this pass", async () => {
    const runId = await insertPendingRun({ lat: 60.1, lng: 20.1 });
    mockVisualCrossing();

    const result = await retryPendingWeather(nothing);

    expect(result.attached).toBeGreaterThanOrEqual(1);
    expect(await statusOf(runId)).toBe("attached");
  });

  it("pending -> exhausted: past the 5h window with no resolution becomes failed", async () => {
    const sixHoursAgo = startedForWindowAge(5);
    const runId = await insertPendingRun({
      lat: 61.1,
      lng: 21.1,
      startedAt: sixHoursAgo,
    });
    mockFetchJson({ unexpected: "shape" }); // provider keeps failing

    const result = await retryPendingWeather(nothing);

    expect(result.failed).toBe(1);
    expect(await statusOf(runId)).toBe("failed");
  });

  it("a run within the 5h window stays pending rather than failing early", async () => {
    const oneHourAgo = startedForWindowAge(1);
    const runId = await insertPendingRun({
      lat: 62.1,
      lng: 22.1,
      startedAt: oneHourAgo,
    });
    mockFetchJson({ unexpected: "shape" });

    const result = await retryPendingWeather(nothing);

    expect(result.failed).toBe(0);
    expect(await statusOf(runId)).toBe("pending");
  });
});

/**
A run from two days ago, sent that many hours ago.
*/
async function sentAgo(hours: number, lat: number): Promise<Ulid> {
  const userId = newUlid();
  const runId = await insertPendingRun({
    userId,
    source: "health",
    lat,
    lng: 26.1,
    startedAt: startedForWindowAge(48),
  });
  await coreDb()
    .insert(idempotencyKeys)
    .values({
      userId,
      kind: "run",
      idempotencyKey: runId,
      targetId: runId,
      createdAt: nowSeconds() - hours * HOUR,
    });
  return runId;
}

describe("a Health run synced long after it ran (design 379)", () => {
  it("has its five hours of tries from when it was sent", async () => {
    const [fresh, spent] = [await sentAgo(4, 66.1), await sentAgo(5, 66.3)];
    mockFetchJson({ unexpected: "shape" });

    await retryPendingWeather(nothing);

    expect(await statusOf(fresh)).toBe("pending");
    expect(await statusOf(spent)).toBe("failed");
  });
});

describe("ops.handleScheduled dispatches the weather retry cron", () => {
  it("writes its own heartbeat and reattaches pending runs", async () => {
    const runId = await insertPendingRun({ lat: 63.1, lng: 23.1 });
    mockVisualCrossing();

    await handleScheduled({ cron: "0 * * * *" } as ScheduledController);

    const [checkpoint] = await coreDb()
      .select()
      .from(cronCheckpoints)
      .where(eq(cronCheckpoints.cronName, "weather-retry"));
    expect(checkpoint).toBeDefined();
    expect(await statusOf(runId)).toBe("attached");
  });
});

/**
 * The cron's own arithmetic, which is where its survivors were.
 *
 * The three tests above assert the happy path and the two ends of the age
 * window, but they run against a shared database and so lean on
 * `toBeGreaterThanOrEqual`. That is exactly the assertion a mutant slips
 * through: the counts it returns could be made up, the exhaustion warning
 * could be silenced, and the boundary could move by a second, with all
 * three still green.
 *
 * These clear the pending rows first so the counts are exact.
 */
async function clearPendingRuns(): Promise<void> {
  await coreDb().delete(runs).where(eq(runs.weatherStatus, "pending"));
}

describe("retryPendingWeather counts what it actually did", () => {
  it("returns three zeros when nothing is pending, and asks the provider nothing", async () => {
    await clearPendingRuns();
    const fetchSpy = mockVisualCrossing();

    expect(await retryPendingWeather(nothing)).toStrictEqual({
      claimed: 0,
      attached: 0,
      failed: 0,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("counts a claimed-but-unresolved run as claimed, not attached", async () => {
    await clearPendingRuns();
    // Entered its window an hour ago: still inside the five-hour retry
    // budget, so it stays pending rather than being given up on.
    const runId = await insertPendingRun({
      lat: 64.1,
      lng: 24.1,
      startedAt: startedForWindowAge(1),
    });
    mockFetchJson({ unexpected: "shape" });

    // Claimed one, attached none: the run is still pending and inside its
    // window, so nothing failed either.
    expect(await retryPendingWeather(nothing)).toStrictEqual({
      claimed: 1,
      attached: 0,
      failed: 0,
    });
    expect(await statusOf(runId)).toBe("pending");
  });

  it("does not warn about exhaustion when nothing was exhausted", async () => {
    await clearPendingRuns();
    await insertPendingRun({
      lat: 65.1,
      lng: 25.1,
      startedAt: startedForWindowAge(1),
    });
    mockFetchJson({ unexpected: "shape" });
    const warn = silenceWarn();

    await retryPendingWeather(nothing);

    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining("exhausted"),
      expect.anything(),
    );
  });

  it("names the runs it gave up on", async () => {
    await clearPendingRuns();
    const runId = await insertPendingRun({
      lat: 66.1,
      lng: 26.1,
      startedAt: startedForWindowAge(5),
    });
    mockFetchJson({ unexpected: "shape" });
    const warn = silenceWarn();

    await retryPendingWeather(nothing);

    // The only trace an operator gets that a run stopped retrying.
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("exhausted"), {
      runIds: [runId],
    });
  });

  it("gives up exactly at five hours, not a second before", async () => {
    // `>=` rather than `>`: a run that entered the window exactly
    // FAIL_AFTER_SECONDS ago has had its five hours. One second younger
    // has not.
    //
    // The clock is pinned for the whole test, and that is what makes the
    // assertion mean anything. The boundary is only `>=` rather than `>`
    // at *exactly* FAIL_AFTER_SECONDS, so the age the cron computes has to
    // be exactly that — and it reads its own `Date.now()` some
    // milliseconds after this test reads one. On a fast machine the two
    // land in the same second and the mutant dies; on a loaded CI runner
    // the drift makes the age strictly greater, both operators agree, and
    // the mutant survives. It did, on CI, on a run where nothing about
    // this code had changed.
    //
    // The window opens when the run's last hour settles (D-156), so the
    // start is fixed on an hour and the clock is what moves.
    const FAIL_AFTER = 5 * HOUR;
    const startedAt = startedForWindowAge(FAIL_AFTER / HOUR);
    const opens = startedAt + 3 * HOUR;
    mockFetchJson({ unexpected: "shape" });

    await clearPendingRuns();
    vi.spyOn(Date, "now").mockReturnValue((opens + FAIL_AFTER) * 1000);
    const atTheLimit = await insertPendingRun({
      lat: 67.1,
      lng: 27.1,
      startedAt,
    });
    const exhausted = await retryPendingWeather(nothing);
    expect(exhausted.failed).toBe(1);
    expect(await statusOf(atTheLimit)).toBe("failed");

    await clearPendingRuns();
    vi.spyOn(Date, "now").mockReturnValue((opens + FAIL_AFTER - 1) * 1000);
    const justInside = await insertPendingRun({
      lat: 68.1,
      lng: 28.1,
      startedAt,
    });
    const stillTrying = await retryPendingWeather(nothing);
    expect(stillTrying.failed).toBe(0);
    expect(await statusOf(justInside)).toBe("pending");
  });
});

describe("one run whose attach throws (#892)", () => {
  it("costs that run its turn: the runs after it are tried, and the give-up still runs", async () => {
    silenceWarn();
    await clearPendingRuns();
    mockVisualCrossing();
    // Oldest start first, so the one that throws is the second of three.
    // A minute apart inside one hour, so all three windows opened together,
    // five hours ago: the give-up has work to do.
    const startedAt = startedForWindowAge(5);
    const [first, second, third] = [
      await insertPendingRun({ lat: 64.1, lng: 24.1, startedAt }),
      await insertPendingRun({
        lat: 65.1,
        lng: 25.1,
        startedAt: startedAt + 60,
      }),
      await insertPendingRun({
        lat: 66.1,
        lng: 26.1,
        startedAt: startedAt + 120,
      }),
    ];
    // Not a provider failure, which the attach absorbs: the write that
    // would settle the second run fails in the database.
    await env.DIALED_CORE.exec(
      `CREATE TRIGGER weather_settle_lost BEFORE UPDATE ON runs WHEN NEW.id = '${second}' AND NEW.weather_status = 'attached' BEGIN SELECT RAISE(ABORT, 'weather_settle_lost'); END`,
    );
    const report =
      vi.fn<(error: unknown, context: Record<string, string>) => void>();

    let result;
    try {
      result = await retryPendingWeather(report);
    } finally {
      await env.DIALED_CORE.exec("DROP TRIGGER weather_settle_lost");
    }

    expect(await statusOf(first)).toBe("attached");
    expect(await statusOf(third)).toBe("attached");
    // Still `pending` after its failed attach, and past its window, so the
    // pass's give-up fails it and lists it where an operator sees it.
    expect(await statusOf(second)).toBe("failed");
    expect(await gaveUpRow("weather", second)).toMatchObject({ tries: 5 });
    expect(await gaveUpRow("weather", first)).toBeUndefined();
    expect(await gaveUpRow("weather", third)).toBeUndefined();
    expect(result).toStrictEqual({ claimed: 3, attached: 2, failed: 1 });
    // Reported once, with the run and nothing of its contents (law 7).
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]?.[0]).toBeInstanceOf(Error);
    expect(report.mock.calls[0]?.[1]).toStrictEqual({
      surface: "weather-retry",
      runId: second,
    });
  });
});

describe("the Desk's Gave up (R-119)", () => {
  it("lists a run the cron gave up on, with the window's hours as its tries", async () => {
    silenceWarn();
    const runId = await insertPendingRun({
      lat: 63.1,
      lng: 23.1,
      startedAt: startedForWindowAge(5),
    });
    mockFetchJson({ unexpected: "shape" });

    await retryPendingWeather(nothing);

    const row = await gaveUpRow("weather", runId);
    expect(row?.rawError).toBeNull();
    expect(row).toMatchObject({
      reason:
        "No weather came back for this run in five hours of hourly tries.",
      tries: 5,
    });
  });

  it("fails, without listing, a run only its runner's spent budget held back", async () => {
    silenceWarn();
    const userId = newUlid();
    await coreDb()
      .insert(rateLimits)
      .values(
        countRow("weather-runner", userId, WEATHER_CALLS_PER_DAY, nowSeconds()),
      );
    const runId = await insertPendingRun({
      userId,
      lat: 63.4,
      lng: 23.4,
      startedAt: startedForWindowAge(5),
    });
    const fetchSpy = mockVisualCrossing();

    await retryPendingWeather(nothing);

    const asked = fetchSpy.mock.calls.filter(([input]) =>
      urlOf(input).includes("63.4"),
    );
    expect(asked).toStrictEqual([]);
    expect(await statusOf(runId)).toBe("failed");
    expect(await gaveUpRow("weather", runId)).toBeUndefined();
  });

  it("keeps a budget-held run pending inside its window", async () => {
    silenceWarn();
    const userId = newUlid();
    await coreDb()
      .insert(rateLimits)
      .values(
        countRow("weather-runner", userId, WEATHER_CALLS_PER_DAY, nowSeconds()),
      );
    const runId = await insertPendingRun({
      userId,
      lat: 63.6,
      lng: 23.6,
      startedAt: startedForWindowAge(1),
    });
    mockVisualCrossing();

    await retryPendingWeather(nothing);

    expect(await statusOf(runId)).toBe("pending");
    expect(await gaveUpRow("weather", runId)).toBeUndefined();
  });

  it("does not list a run still inside the window", async () => {
    silenceWarn();
    const runId = await insertPendingRun({
      lat: 64.1,
      lng: 24.1,
      startedAt: startedForWindowAge(1),
    });
    mockFetchJson({ unexpected: "shape" });

    await retryPendingWeather(nothing);

    expect(await gaveUpRow("weather", runId)).toBeUndefined();
  });

  it("takes a run off the list once its conditions resolve", async () => {
    // Inside the window, so the cap's own clean-up never reaches it: the
    // resolve is what takes it off.
    const runId = await insertPendingRun({
      lat: 65.1,
      lng: 25.1,
      startedAt: startedForWindowAge(1),
    });
    await gaveUpUpsert(coreDb(), {
      kind: "weather",
      subjectId: runId,
      reason: "x",
      tries: 5,
    });
    mockVisualCrossing();

    await retryPendingWeather(nothing);

    expect(await statusOf(runId)).toBe("attached");
    expect(await gaveUpRow("weather", runId)).toBeUndefined();
  });

  it("keeps a run on the list while it is only pending again", async () => {
    silenceWarn();
    const runId = await insertPendingRun({
      lat: 66.1,
      lng: 26.1,
      startedAt: startedForWindowAge(1),
    });
    await gaveUpUpsert(coreDb(), {
      kind: "weather",
      subjectId: runId,
      reason: "x",
      tries: 5,
    });
    mockFetchJson({ unexpected: "shape" });

    await retryPendingWeather(nothing);

    expect(await statusOf(runId)).toBe("pending");
    expect(await gaveUpRow("weather", runId)).toBeDefined();
  });
});

describe("a give-up after the window (R-119): a Retry is one try, not five", () => {
  const LATE_REASON =
    "No weather came back for this run on its latest try, made after its five-hour window had closed.";

  it("counts one try for a run failed again after an operator's Retry, and says so", async () => {
    // The Desk's Retry clears the row and puts the run back to `pending`;
    // the next pass finds it hours past its window and fails it at once.
    silenceWarn();
    const runId = await insertPendingRun({
      lat: 69.1,
      lng: 29.1,
      startedAt: startedForWindowAge(9),
    });
    mockFetchJson({ unexpected: "shape" });

    await retryPendingWeather(nothing);

    expect(await gaveUpRow("weather", runId)).toMatchObject({
      reason: LATE_REASON,
      tries: 1,
    });
  });

  it("adds one try to a run still listed when it fails again", async () => {
    silenceWarn();
    const runId = await insertPendingRun({
      lat: 70.1,
      lng: 30.1,
      startedAt: startedForWindowAge(9),
    });
    await gaveUpUpsert(coreDb(), {
      kind: "weather",
      subjectId: runId,
      reason:
        "No weather came back for this run in five hours of hourly tries.",
      tries: 5,
    });
    mockFetchJson({ unexpected: "shape" });

    await retryPendingWeather(nothing);

    expect(await gaveUpRow("weather", runId)).toMatchObject({
      reason: LATE_REASON,
      tries: 6,
    });
  });

  it("draws the line at six hours: the window's five tries before it, one after", async () => {
    const startedAt = startedForWindowAge(6);
    const opens = startedAt + 3 * HOUR;
    silenceWarn();
    mockFetchJson({ unexpected: "shape" });

    await clearPendingRuns();
    vi.spyOn(Date, "now").mockReturnValue((opens + 6 * HOUR - 1) * 1000);
    const justInside = await insertPendingRun({
      lat: 71.1,
      lng: 31.1,
      startedAt,
    });
    await retryPendingWeather(nothing);
    const inside = await gaveUpRow("weather", justInside);
    expect(inside?.tries).toBe(5);

    await clearPendingRuns();
    vi.spyOn(Date, "now").mockReturnValue((opens + 6 * HOUR) * 1000);
    const atTheLine = await insertPendingRun({
      lat: 72.1,
      lng: 32.1,
      startedAt,
    });
    await retryPendingWeather(nothing);
    const atLine = await gaveUpRow("weather", atTheLine);
    expect(atLine?.tries).toBe(1);
  });
});

describe("the cap fails only what is still pending", () => {
  it("neither fails nor lists a run past the window that this pass attached", async () => {
    await clearPendingRuns();
    const runId = await insertPendingRun({
      lat: 60.2,
      lng: 20.2,
      startedAt: startedForWindowAge(9),
    });
    mockVisualCrossing();
    const warn = silenceWarn();

    const result = await retryPendingWeather(nothing);

    expect(result.failed).toBe(0);
    expect(await statusOf(runId)).toBe("attached");
    expect(await gaveUpRow("weather", runId)).toBeUndefined();
    expect(warn).not.toHaveBeenCalledWith(
      expect.stringContaining("exhausted"),
      expect.anything(),
    );
  });

  it("leaves a band saved since the read alone: not failed, not listed", async () => {
    // The race: the runner saves a band (`manual`) after this pass has
    // tried their run but before its cap. The pass tries runs oldest
    // first, so the band lands while it is trying a younger one.
    await clearPendingRuns();
    const banded = await insertPendingRun({
      lat: 60.3,
      lng: 20.3,
      startedAt: startedForWindowAge(10),
    });
    await insertPendingRun({
      lat: 60.35,
      lng: 20.35,
      startedAt: startedForWindowAge(9),
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (urlOf(input).includes("60.35")) {
        await coreDb()
          .update(runs)
          .set({ weatherStatus: "manual" })
          .where(eq(runs.id, banded));
      }
      return Response.json({ unexpected: "shape" });
    });
    silenceWarn();

    const result = await retryPendingWeather(nothing);

    expect(result.failed).toBe(1);
    expect(await statusOf(banded)).toBe("manual");
    expect(await gaveUpRow("weather", banded)).toBeUndefined();
  });

  it("lists no run deleted since the read, and still lists the one beside it", async () => {
    // The race: the runner deletes a run (or their account goes) after
    // this pass read it and before its cap. The delete's batch clears the
    // run's row, so a row written after it would name nothing.
    await clearPendingRuns();
    const deleted = await insertPendingRun({
      lat: 60.5,
      lng: 20.5,
      startedAt: startedForWindowAge(10),
    });
    const kept = await insertPendingRun({
      lat: 60.55,
      lng: 20.55,
      startedAt: startedForWindowAge(9),
    });
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      if (urlOf(input).includes("60.55")) {
        await coreDb().delete(runs).where(eq(runs.id, deleted));
      }
      return Response.json({ unexpected: "shape" });
    });
    silenceWarn();

    const result = await retryPendingWeather(nothing);

    expect(result.failed).toBe(1);
    expect(await statusOf(deleted)).toBeUndefined();
    expect(await gaveUpRow("weather", deleted)).toBeUndefined();
    expect(await gaveUpRow("weather", kept)).toBeDefined();
  });

  it("keeps another run's row when it fails one beside it", async () => {
    await clearPendingRuns();
    silenceWarn();
    const failing = await insertPendingRun({
      lat: 60.4,
      lng: 20.4,
      startedAt: startedForWindowAge(5),
    });
    mockFetchJson({ unexpected: "shape" });

    await retryPendingWeather(nothing);

    expect(await statusOf(failing)).toBe("failed");
    expect(await gaveUpRow("weather", failing)).toBeDefined();
  });
});

/**
 * D-156 from the cron's side: it fetches only settled hours too, and its
 * five-hour window opens when the run's last hour settles, so a long run
 * is never given up on before its last hour could be asked for.
 *
 * A run starting on the hour `S` and lasting two hours spans `S`, `S+1h`
 * and `S+2h`; the last ends at `S+3h` and settles at `S+5h`.
 */
describe("the cron waits for a run's hours to settle (D-156)", () => {
  const S = 1_768_485_600;
  const LAST_SETTLES = S + 5 * HOUR;

  it("leaves a run wholly inside the settling margin pending, asking for nothing", async () => {
    await clearPendingRuns();
    pinNow(S + 3 * HOUR - 1);
    const fetchSpy = mockVisualCrossing();
    const runId = await insertPendingRun({
      lat: 73.1,
      lng: 33.1,
      durationS: 2 * HOUR,
    });

    expect(await retryPendingWeather(nothing)).toStrictEqual({
      claimed: 1,
      attached: 0,
      failed: 0,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(await statusOf(runId)).toBe("pending");
  });

  it("fills the last hour once it settles, and not a second before", async () => {
    await clearPendingRuns();
    const runId = await insertPendingRun({
      lat: 73.2,
      lng: 33.2,
      durationS: 2 * HOUR,
    });

    pinNow(LAST_SETTLES - 1);
    const before = mockVisualCrossing();
    expect(await passCount("attached")).toBe(0);
    expect(askedEpochs(before)).toStrictEqual([S, S + HOUR]);
    expect(await statusOf(runId)).toBe("pending");
    vi.restoreAllMocks();

    pinNow(LAST_SETTLES);
    const after = mockVisualCrossing();
    expect(await passCount("attached")).toBe(1);
    expect(askedEpochs(after)).toStrictEqual([S + 2 * HOUR]);
    expect(await statusOf(runId)).toBe("attached");
  });

  it("gives up five hours after the last hour settles, not five after the start", async () => {
    // Counted from its start, this run's window would have closed at
    // S+5h, the moment its last hour first became fetchable.
    mockFetchJson({ unexpected: "shape" });
    silenceWarn();

    await clearPendingRuns();
    pinNow(LAST_SETTLES + 5 * HOUR - 1);
    const inside = await insertPendingRun({
      lat: 73.3,
      lng: 33.3,
      durationS: 2 * HOUR,
    });
    expect(await passCount("failed")).toBe(0);
    expect(await statusOf(inside)).toBe("pending");

    await clearPendingRuns();
    pinNow(LAST_SETTLES + 5 * HOUR);
    const atTheLimit = await insertPendingRun({
      lat: 73.4,
      lng: 33.4,
      durationS: 2 * HOUR,
    });
    expect(await passCount("failed")).toBe(1);
    expect(await gaveUpRow("weather", atTheLimit)).toMatchObject({
      tries: 5,
    });
  });

  it("opens the window at the sixth hour for a run longer than the six it samples", async () => {
    // Ten hours long, but only six are sampled (S to S+5h): the last
    // settles at S+8h, so the window closes at S+13h.
    mockFetchJson({ unexpected: "shape" });
    silenceWarn();

    await clearPendingRuns();
    pinNow(S + 13 * HOUR - 1);
    await insertPendingRun({ lat: 73.5, lng: 33.5, durationS: 10 * HOUR });
    expect(await passCount("failed")).toBe(0);

    await clearPendingRuns();
    pinNow(S + 13 * HOUR);
    await insertPendingRun({ lat: 73.6, lng: 33.6, durationS: 10 * HOUR });
    expect(await passCount("failed")).toBe(1);
  });

  it("opens the window on arrival for a file uploaded long after its hours settled", async () => {
    mockFetchJson({ unexpected: "shape" });
    silenceWarn();
    const arrived = S + 100 * HOUR;

    await clearPendingRuns();
    pinNow(arrived + 5 * HOUR - 1);
    const inside = await insertPendingRun({ lat: 73.7, lng: 33.7 });
    await insertImportFor(inside, arrived);
    expect(await passCount("failed")).toBe(0);

    await clearPendingRuns();
    pinNow(arrived + 5 * HOUR);
    const atTheLimit = await insertPendingRun({ lat: 73.8, lng: 33.8 });
    await insertImportFor(atTheLimit, arrived);
    expect(await passCount("failed")).toBe(1);
  });

  it("reads a run once, by the import that made it, when a duplicate points at it too (#1199)", async () => {
    mockFetchJson({ unexpected: "shape" });
    silenceWarn();
    const arrived = S + 100 * HOUR;
    await clearPendingRuns();
    pinNow(arrived + 5 * HOUR + 30 * 60);
    const runId = await insertPendingRun({ lat: 73.9, lng: 33.9 });
    await insertImportFor(runId, arrived);
    // The same file uploaded again, matched to this run, and itself past
    // five hours: read as a row of its own, it was tried and listed twice.
    await insertImportFor(runId, arrived + 30 * 60, "duplicate");

    expect(await retryPendingWeather(nothing)).toStrictEqual({
      claimed: 1,
      attached: 0,
      failed: 1,
    });
    expect(await gaveUpRow("weather", runId)).toMatchObject({ tries: 5 });
  });

  it("dates a typed run's window from its hours, not from a later file it duplicates (#1199)", async () => {
    mockFetchJson({ unexpected: "shape" });
    silenceWarn();
    await clearPendingRuns();
    // A thirty-minute run on the hour settles at `S + 3h`, so its five
    // hours are up at `S + 8h`; the file came at `S + 6h`.
    pinNow(S + 8 * HOUR);
    const typed = await insertPendingRun({ lat: 74.1, lng: 34.1 });
    await insertImportFor(typed, S + 6 * HOUR, "duplicate");

    expect(await passCount("failed")).toBe(1);
  });
});

/**
 * One pass of the cron, and one of its counts.
 */
async function passCount(
  count: "claimed" | "attached" | "failed",
): Promise<number> {
  const result = await retryPendingWeather(nothing);
  return result[count];
}

async function insertImportFor(
  runId: Ulid,
  createdAt: number,
  status: "done" | "duplicate" = "done",
): Promise<void> {
  await coreDb()
    .insert(imports)
    .values({
      id: newUlid(),
      userId: newUlid(),
      r2Key: `imports/${runId}-${String(createdAt)}.gpx`,
      status,
      runId,
      createdAt,
    });
}

describe("one runner's many pending runs", () => {
  it("try every runner's oldest before any runner's second", async () => {
    // On the hour, so the other runner's run below has every hour settled.
    const now = Math.floor(nowSeconds() / HOUR) * HOUR;
    pinNow(now);
    mockVisualCrossing();
    const many = newUlid();
    const theirs: Ulid[] = [];
    for (let hour = 1; hour <= 60; hour += 1) {
      theirs.push(
        await insertPendingRun({
          userId: many,
          startedAt: hour * HOUR,
          lat: 51.5,
          lng: -0.12,
        }),
      );
    }
    const other = await insertPendingRun({
      startedAt: now - 4 * HOUR,
      lat: 40.71,
      lng: -74,
    });

    await retryPendingWeather(nothing);

    expect(await statusOf(other)).toBe("attached");
    // The first runner's oldest are read, oldest first; their newest waits.
    expect(await statusOf(theirs[0] ?? newUlid())).not.toBe("pending");
    expect(await statusOf(theirs.at(-1) ?? newUlid())).toBe("pending");
  });
});
