import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { drizzle } from "drizzle-orm/d1";

import { follows as followsTable } from "../../src/db/schema-core";
import { env } from "../../src/env";
import {
  conditionsAt,
  currentConditions,
  nowReadingFor,
  observationsForEntries,
  observationsForRuns,
} from "../../src/modules/feed/conditions/conditions";
import type { NowReading } from "../../src/modules/feed/conditions/conditions";
import type { WeatherObservation } from "../../src/lib/contracts";
import { WeatherBudgetSpentError } from "../../src/modules/weather/budget";
import {
  follow,
  followerCount,
} from "../../src/modules/feed/following/follows";
import { pointConditions } from "./conditions-fixture";
import {
  makeEntry,
  makeForecast,
  makeManualBand,
  makeObservation,
  makeRun,
  makeUser,
  makeVerifiedUser,
  resetTables,
  NOW,
} from "./helpers";

import { nowSeconds } from "../../src/lib/now";
/**
 * The entry → run → observation walk, which exists because `DIALED_CORE`
 * and `DIALED_WEATHER` are separate databases and D1 cannot join them
 * (law 8c). Three call sites had it copy-pasted before it was one function,
 * and none of them tested the parts that are easy to get wrong: a run with
 * no coordinates, more runs than fit in one `IN` list, and a row that comes
 * back from the same query but belongs to a different cell.
 */

const HOUR = 3600;

/**
An unset coordinate column, parsed rather than written as a literal.
*/
function coordinateNull(): number | null {
  return z.null().parse(JSON.parse("null"));
}

function coreDb() {
  return drizzle(env.DIALED_CORE);
}

beforeEach(async () => {
  await resetTables();
});

describe("observationsForRuns", () => {
  it("answers with nothing for no runs", async () => {
    const observations = await observationsForRuns([]);
    expect(observations.size).toBe(0);
  });

  it("resolves each run to the observation at its own cell", async () => {
    const userId = await makeUser();
    const first = await makeRun({ userId, lat: 41.11, lng: -93.27 });
    const second = await makeRun({ userId, lat: 42.22, lng: -93.27 });
    await makeObservation({
      lat: 41.11,
      lng: -93.27,
      startedAt: NOW,
      tempC: 1,
      feelsLikeC: -1,
    });
    await makeObservation({
      lat: 42.22,
      lng: -93.27,
      startedAt: NOW,
      tempC: 20,
      feelsLikeC: 21,
    });

    const observations = await observationsForRuns([
      { id: first, lat: 41.11, lng: -93.27, startedAt: NOW, durationS: 0 },
      { id: second, lat: 42.22, lng: -93.27, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(first)?.tempC).toBe(1);
    expect(observations.get(second)?.tempC).toBe(20);
  });

  it("drops a run missing either coordinate rather than keying it to zero", async () => {
    // `cacheKeyFor` rounds, so a null coordinate keys to 0 — a run with no
    // location would be handed the weather at Null Island.
    await makeObservation({
      lat: 0,
      lng: 0,
      startedAt: NOW,
      tempC: 30,
      feelsLikeC: 33,
    });
    await makeObservation({
      lat: 43.33,
      lng: 0,
      startedAt: NOW,
      tempC: 30,
      feelsLikeC: 33,
    });
    await makeObservation({
      lat: 0,
      lng: -73.33,
      startedAt: NOW,
      tempC: 30,
      feelsLikeC: 33,
    });

    const missing = coordinateNull();
    const observations = await observationsForRuns([
      { id: "no-lat", lat: missing, lng: -73.33, startedAt: NOW, durationS: 0 },
      { id: "no-lng", lat: 43.33, lng: missing, startedAt: NOW, durationS: 0 },
      {
        id: "neither",
        lat: missing,
        lng: missing,
        startedAt: NOW,
        durationS: 0,
      },
    ]);

    expect(observations.size).toBe(0);
  });

  it("resolves more runs than fit in one query", async () => {
    // The reads are chunked. A chunk loop that stops early, or slices the
    // whole list every time, silently answers about the first twenty runs.
    const userId = await makeUser();
    const runIds: string[] = [];
    for (let index = 0; index < 25; index += 1) {
      const lat = 44 + index / 100;
      runIds.push(await makeRun({ userId, lat, lng: -93.27 }));
      await makeObservation({
        lat,
        lng: -93.27,
        startedAt: NOW,
        tempC: index,
        feelsLikeC: index,
      });
    }

    const observations = await observationsForRuns(
      runIds.map((id, index) => ({
        id,
        durationS: 0,
        lat: 44 + index / 100,
        lng: -93.27,
        startedAt: NOW,
      })),
    );

    expect(observations.size).toBe(25);
    expect(observations.get(runIds[24] ?? "")?.tempC).toBe(24);
  });

  it("never gives a run the observation from a neighbouring place", async () => {
    // Same hour, different longitude. One query fetches both rows, so all
    // three key parts have to match or the nearer run takes whichever came
    // back first.
    const userId = await makeUser();
    const here = await makeRun({ userId, lat: 53.11, lng: -93.27 });
    const there = await makeRun({ userId, lat: 53.11, lng: -80.27 });
    await makeObservation({
      lat: 53.11,
      lng: -93.27,
      startedAt: NOW,
      tempC: 2,
      feelsLikeC: 0,
    });
    await makeObservation({
      lat: 53.11,
      lng: -80.27,
      startedAt: NOW,
      tempC: 22,
      feelsLikeC: 20,
    });

    const observations = await observationsForRuns([
      { id: here, lat: 53.11, lng: -93.27, startedAt: NOW, durationS: 0 },
      { id: there, lat: 53.11, lng: -80.27, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(here)?.tempC).toBe(2);
    expect(observations.get(there)?.tempC).toBe(22);
  });

  it("never gives a run an observation from a neighbouring cell", async () => {
    // One query fetches the whole chunk, so every row of it comes back for
    // every run in it. Matching on all three key parts is what keeps them
    // apart — two runs an hour apart at the same place would otherwise
    // share whichever row was found first.
    const userId = await makeUser();
    const early = await makeRun({ userId, lat: 46.11, lng: -93.27 });
    const late = await makeRun({
      userId,
      lat: 46.11,
      lng: -93.27,
      startedAt: NOW + HOUR,
    });
    await makeObservation({
      lat: 46.11,
      lng: -93.27,
      startedAt: NOW,
      tempC: 2,
      feelsLikeC: 0,
    });

    const observations = await observationsForRuns([
      { id: early, lat: 46.11, lng: -93.27, startedAt: NOW, durationS: 0 },
      {
        id: late,
        lat: 46.11,
        lng: -93.27,
        startedAt: NOW + HOUR,
        durationS: 0,
      },
    ]);

    expect(observations.get(early)?.tempC).toBe(2);
    expect(observations.has(late)).toBe(false);
  });
});

/**
 * Review blocker B1: a band a runner set in R2b is that run's conditions
 * and nobody else's. It is read by run, never by cell — so another run in
 * the same place and hour never sees it — and it wins over the cell for
 * its own run, which is what A2's context, A3's band and DS2 all read.
 */
describe("a run's own band (B1)", () => {
  it("is its run's conditions, tagged manual, as one point", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId, lat: 47.11, lng: -93.27 });
    await makeManualBand(runId, 12.5);

    const observations = await observationsForRuns([
      { id: runId, lat: 47.11, lng: -93.27, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(runId)).toStrictEqual({
      ...pointConditions({
        tempC: 12.5,
        feelsLikeC: 12.5,
        condition: "manual",
        windKph: 0,
      }),
      source: "manual",
    });
  });

  it("carries the sky its runner picked, so the band reads back whole (R2-RUNS-04)", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId, lat: 47.12, lng: -93.27 });
    await makeManualBand(runId, 12.5, "damp");

    const observations = await observationsForRuns([
      { id: runId, lat: 47.12, lng: -93.27, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(runId)?.sky).toBe("damp");
    expect(observations.get(runId)?.source).toBe("manual");
  });

  it("wins over a real reading someone else's run fetched into the cell", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId, lat: 47.22, lng: -93.27 });
    await makeManualBand(runId, 12.5);
    await makeObservation({
      lat: 47.22,
      lng: -93.27,
      startedAt: NOW,
      tempC: 3,
      feelsLikeC: 1,
    });

    const observations = await observationsForRuns([
      { id: runId, lat: 47.22, lng: -93.27, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(runId)?.tempC).toBe(12.5);
    expect(observations.get(runId)?.source).toBe("manual");
  });

  it("is never another run's, in the same place and hour", async () => {
    const theirs = await makeRun({
      userId: await makeUser(),
      lat: 47.33,
      lng: -93.27,
    });
    await makeManualBand(theirs, 12.5);
    const mine = await makeRun({
      userId: await makeUser(),
      lat: 47.33,
      lng: -93.27,
    });
    await makeObservation({
      lat: 47.33,
      lng: -93.27,
      startedAt: NOW,
      tempC: 3,
      feelsLikeC: 1,
    });

    const observations = await observationsForRuns([
      { id: mine, lat: 47.33, lng: -93.27, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(mine)?.tempC).toBe(3);
    expect(observations.get(mine)?.source).toBe("visualcrossing");
  });
});

describe("the run's own zone (R-96)", () => {
  it("carries the observation's zone, so the run's date is local to it", async () => {
    const userId = await makeUser();
    const run = await makeRun({ userId, lat: 41.88, lng: -87.63 });
    await makeObservation({
      lat: 41.88,
      lng: -87.63,
      startedAt: NOW,
      tempC: 5,
      feelsLikeC: 2,
      timeZone: "America/Chicago",
    });

    const observations = await observationsForRuns([
      { id: run, lat: 41.88, lng: -87.63, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(run)?.timeZone).toBe("America/Chicago");
  });

  it("leaves no zone field at all when the observation has none", async () => {
    // Not `timeZone: undefined` — an absent key, so conditions without a
    // zone are the same object they were before the column existed.
    const userId = await makeUser();
    const run = await makeRun({ userId, lat: 41.77, lng: -87.63 });
    await makeObservation({
      lat: 41.77,
      lng: -87.63,
      startedAt: NOW,
      tempC: 5,
      feelsLikeC: 2,
    });

    const observations = await observationsForRuns([
      { id: run, lat: 41.77, lng: -87.63, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(run)).not.toHaveProperty("timeZone");
  });

  it("drops a stored zone this runtime would reject", async () => {
    const userId = await makeUser();
    const run = await makeRun({ userId, lat: 41.66, lng: -87.63 });
    await makeObservation({
      lat: 41.66,
      lng: -87.63,
      startedAt: NOW,
      tempC: 5,
      feelsLikeC: 2,
      timeZone: "Mars/Olympus_Mons",
    });

    const observations = await observationsForRuns([
      { id: run, lat: 41.66, lng: -87.63, startedAt: NOW, durationS: 0 },
    ]);

    expect(observations.get(run)).not.toHaveProperty("timeZone");
  });
});

describe("observationsForEntries", () => {
  it("asks nothing for no entries", async () => {
    const observations = await observationsForEntries(coreDb(), []);
    expect(observations.size).toBe(0);
  });

  it("walks entry to run to observation", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId, lat: 47.11, lng: -93.27 });
    await makeObservation({
      lat: 47.11,
      lng: -93.27,
      startedAt: NOW,
      tempC: 7,
      feelsLikeC: 5,
    });
    await makeEntry({ userId, runId });

    const observations = await observationsForEntries(coreDb(), [{ runId }]);

    expect(observations.get(runId)?.feelsLikeC).toBe(5);
  });
});

/**
 * A reading for now, as `weather`'s forecast path answers it (design 306).
 */
const READING: WeatherObservation = {
  tempC: 6,
  feelsLikeC: 4,
  humidity: 50,
  windKph: 12,
  precipMm: 2,
  condition: "Light rain",
};

/**
A reading for now that answers `answer`, and records what it was asked and told.
*/
function nowReading(answer: () => Promise<WeatherObservation>) {
  const fetch = vi.fn(answer);
  const report = vi.fn();
  const now: NowReading = { fetch, report };
  return { now, fetch, report };
}

describe("currentConditions", () => {
  it("is the reading for now at the place, asked for this moment", async () => {
    const { now, fetch } = nowReading(() => Promise.resolve(READING));

    expect(await currentConditions(48.11, -93.27, NOW, now)).toStrictEqual({
      ...pointConditions({
        tempC: 6,
        feelsLikeC: 4,
        precipMm: 2,
        windKph: 12,
        condition: "Light rain",
      }),
    });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      48.11,
      -93.27,
      new Date(NOW * 1000),
    );
  });

  it("carries the zone of the place when the reading names one", async () => {
    const { now } = nowReading(() =>
      Promise.resolve({ ...READING, timeZone: "America/Chicago" }),
    );

    const conditions = await currentConditions(49.11, -93.27, NOW, now);

    expect(conditions?.timeZone).toBe("America/Chicago");
  });

  it("never matches on a settled observation: with no reading there is none", async () => {
    // The observation cache holds this place's hour from three hours ago,
    // the newest it can hold (D-156). The owner declined serving it as
    // "now" (#1354): only the forecast path answers.
    await makeObservation({
      lat: 50.11,
      lng: -93.27,
      startedAt: NOW - 3 * HOUR,
      tempC: 3,
      feelsLikeC: 1,
    });
    const failure = new Error("provider down");
    const { now, report } = nowReading(() => Promise.reject(failure));

    expect(await currentConditions(50.11, -93.27, NOW, now)).toBeUndefined();
    expect(report).toHaveBeenCalledExactlyOnceWith(failure);
  });

  it("answers nothing on a spent budget, and does not report it", async () => {
    const { now, report } = nowReading(() =>
      Promise.reject(new WeatherBudgetSpentError()),
    );

    expect(await currentConditions(51.11, -93.27, NOW, now)).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });
});

describe("nowReadingFor", () => {
  beforeEach(resetTables);

  it("reads the forecast cache for the viewer", async () => {
    const at = nowSeconds();
    await makeForecast({
      lat: 52.11,
      lng: -93.27,
      at,
      tempC: 6,
      feelsLikeC: 4,
    });

    const reading = await nowReadingFor("01VIEWER").fetch(
      52.11,
      -93.27,
      new Date(at * 1000),
    );

    expect(reading).toMatchObject({ tempC: 6, feelsLikeC: 4 });
  });

  it("tells Sentry who was looking", () => {
    const report = vi.fn();
    const failure = new Error("provider down");

    nowReadingFor("01VIEWER", report).report(failure);

    expect(report).toHaveBeenCalledExactlyOnceWith(failure, {
      userId: "01VIEWER",
      surface: "conditions-now",
    });
  });
});

describe("follow", () => {
  it("silently ignores an attempt to follow yourself", async () => {
    // Not an error — the button is simply never offered, and a crafted
    // request must not make a runner their own follower.
    const userId = await makeUser();

    await follow(userId, userId);

    expect(await followerCount(userId)).toBe(0);
  });

  it("stamps the follow in epoch seconds", async () => {
    const follower = await makeUser();
    const followee = await makeVerifiedUser();
    const before = nowSeconds();

    await follow(follower, followee);

    const [row] = await coreDb().select().from(followsTable);
    expect(row?.createdAt).toBeGreaterThanOrEqual(before - 5);
    expect(row?.createdAt).toBeLessThanOrEqual(before + 5);
  });
});

describe("conditionsAt", () => {
  it("asks for nothing when either coordinate is missing", async () => {
    // A browser can refuse geolocation, and the picker still has to show
    // the closet. Half a location is no location: `cacheKeyFor` rounds a
    // missing coordinate to NaN, and asking the provider about it would
    // spend the viewer's budget on nowhere.
    const { now, fetch } = nowReading(() => Promise.resolve(READING));

    expect(await conditionsAt(undefined, -93.27, NOW, now)).toBeUndefined();
    expect(await conditionsAt(55.11, undefined, NOW, now)).toBeUndefined();
    expect(await conditionsAt(undefined, undefined, NOW, now)).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("resolves the conditions when both are known", async () => {
    const { now } = nowReading(() => Promise.resolve(READING));

    const conditions = await conditionsAt(56.11, -93.27, NOW, now);
    expect(conditions?.tempC).toBe(6);
  });
});
