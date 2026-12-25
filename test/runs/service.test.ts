import { env, primaryCoreDb } from "../../src/env";
import { runInD1Scope } from "../../src/lib/sql/d1-session";
import { eq } from "drizzle-orm";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { outfitEntries, runs, userProfiles } from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import type { Ulid } from "../../src/lib/ids";
import {
  countRuns,
  createManualRun,
  retimeRun,
  didRetryRunWeather,
  didSetRunConditions,
  findDuplicateRun,
  getRun,
  getRunSummary,
  initialWeatherStatus,
  listRunPage,
  listRunSummaries,
} from "../../src/modules/runs/service";
import { DUPLICATE_WINDOW_S } from "../../src/modules/runs/overlap";
import { recordManualObservation } from "../../src/modules/weather";
import { beforeNextWrite } from "../before-write-batch";
import { makeObservation } from "../feed/helpers";

import { nowSeconds } from "../../src/lib/now";
const START = 1_755_000_000;

describe("initialWeatherStatus (D-24)", () => {
  it("indoor runs never get conditions", () => {
    expect(initialWeatherStatus({ indoor: true, lat: 44, lng: -93 })).toBe(
      "none",
    );
    expect(initialWeatherStatus({ indoor: true })).toBe("none");
  });

  it("outdoor with a location waits on weather (pending)", () => {
    expect(initialWeatherStatus({ indoor: false, lat: 44, lng: -93 })).toBe(
      "pending",
    );
  });

  it("outdoor with no location is immediately eligible for the manual fallback", () => {
    expect(initialWeatherStatus({ indoor: false })).toBe("failed");
  });

  it("treats half a coordinate as no location at all", () => {
    // Both halves are required: a latitude with no longitude is not a
    // place, and storing it as one would put the run on the prime meridian.
    expect(initialWeatherStatus({ indoor: false, lat: 44 })).toBe("failed");
    expect(initialWeatherStatus({ indoor: false, lng: -93 })).toBe("failed");
  });
});

describe("createManualRun + findDuplicateRun (102 §1, resilience)", () => {
  it("indoor manual entry gets weather_status 'none' and no coordinates", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const created = await createManualRun(db, userId, {
      startedAt: START,
      durationS: 1800,
      distanceM: 5000,
      indoor: true,
      title: "Treadmill",
    });
    expect(created.weatherStatus).toBe("none");
    const run = await getRun(db, userId, created.id);
    expect(run?.lat).toBeNull();
    expect(run?.lng).toBeNull();
  });

  it("outdoor entry without coords falls back to the user's home location", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    await db.insert(userProfiles).values({ userId, lat: 44.98, lng: -93.27 });

    const created = await createManualRun(db, userId, {
      startedAt: START + 10_000,
      durationS: 1500,
      distanceM: 4000,
      indoor: false,
      title: "Loop",
    });
    expect(created.weatherStatus).toBe("pending");
    const run = await getRun(db, userId, created.id);
    expect(run?.lat).toBeCloseTo(44.98, 2);
    expect(run?.lng).toBeCloseTo(-93.27, 2);
  });

  it("outdoor entry with no coords and no home location is 'failed' (manual-temp eligible)", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const created = await createManualRun(db, userId, {
      startedAt: START + 20_000,
      durationS: 1200,
      distanceM: 3000,
      indoor: false,
      title: "Somewhere",
    });
    expect(created.weatherStatus).toBe("failed");
  });

  it("finds a duplicate exactly at the ±120s boundary and rejects just outside it", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const startedAt = START + 30_000;
    await createManualRun(db, userId, {
      startedAt,
      durationS: 1800,
      distanceM: 5000,
      indoor: true,
      title: "Original",
    });

    const atBoundary = await findDuplicateRun(db, userId, {
      startedAt: startedAt + DUPLICATE_WINDOW_S,
      durationS: 1800,
    });
    expect(atBoundary).toBeDefined();

    const justOutside = await findDuplicateRun(db, userId, {
      startedAt: startedAt + DUPLICATE_WINDOW_S + 1,
      durationS: 1800,
    });
    expect(justOutside).toBeUndefined();
  });

  it("lists runs newest-first, scoped to the user", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    await createManualRun(db, userId, {
      startedAt: START + 40_000,
      durationS: 600,
      distanceM: 1000,
      indoor: true,
      title: "First",
    });
    await createManualRun(db, userId, {
      startedAt: START + 41_000,
      durationS: 600,
      distanceM: 1000,
      indoor: true,
      title: "Second",
    });
    const rows = await listRunSummaries(db, userId);
    expect(rows.map((r) => r.startedAt)).toEqual([
      START + 41_000,
      START + 40_000,
    ]);
  });
});

function aDraft() {
  return {
    title: "Riverside loop",
    startedAt: nowSeconds() - 3600,
    durationS: 2400,
    distanceM: 7000,
    indoor: true,
  } as const;
}

describe("createManualRun, again", () => {
  describe("createManualRun idempotency", () => {
    // Built when the tests run, not while the file is collected (#1844),
    // and once, so a replayed key carries the same draft.
    let draft: ReturnType<typeof aDraft>;
    beforeAll(() => {
      draft = aDraft();
    });

    it("returns the same run when the same key is submitted twice", async () => {
      const db = primaryCoreDb();
      const userId = newUlid();
      const key = newUlid();

      const first = await createManualRun(db, userId, draft, key);
      const second = await createManualRun(db, userId, draft, key);

      expect(second.id).toBe(first.id);
      const rows = await db
        .select({ id: runs.id })
        .from(runs)
        .where(eq(runs.userId, userId));
      expect(rows).toHaveLength(1);
    });

    it("creates a second run for a different key", async () => {
      const db = primaryCoreDb();
      const userId = newUlid();

      const first = await createManualRun(db, userId, draft, newUlid());
      const second = await createManualRun(db, userId, draft, newUlid());

      expect(second.id).not.toBe(first.id);
    });

    it("does not let one user's key collide with another's", async () => {
      const db = primaryCoreDb();
      const key = newUlid();
      const userA = newUlid();
      const userB = newUlid();

      const a = await createManualRun(db, userA, draft, key);
      const b = await createManualRun(db, userB, draft, key);

      // Keys are client-generated, so the uniqueness that matters is per
      // user — a shared key must not hand B the run A created.
      expect(b.id).not.toBe(a.id);
    });

    it("still creates a run when no key is supplied", async () => {
      const db = primaryCoreDb();
      const userId = newUlid();

      const first = await createManualRun(db, userId, draft);
      const second = await createManualRun(db, userId, draft);

      expect(second.id).not.toBe(first.id);
    });
  });
});

describe("what a manual run records", () => {
  it("keeps the effort and the title the runner typed", async () => {
    const db = primaryCoreDb();
    const userId = newUlid();
    const { id } = await createManualRun(db, userId, {
      startedAt: START,
      durationS: 1800,
      distanceM: 5000,
      indoor: false,
      lat: 44.98,
      lng: -93.27,
      effort: "workout",
      title: "Tempo intervals",
    });

    const run = await getRun(db, userId, id);
    expect(run).toMatchObject({
      source: "manual",
      startedAt: START,
      durationS: 1800,
      distanceM: 5000,
      effort: "workout",
      title: "Tempo intervals",
    });
  });

  it("drops coordinates on an indoor run, even when they are given", async () => {
    // A treadmill run has no conditions to resolve, and storing the
    // coordinates would make it look like it did.
    const db = primaryCoreDb();
    const userId = newUlid();
    const { id, weatherStatus } = await createManualRun(db, userId, {
      startedAt: START + 1,
      durationS: 1800,
      distanceM: 5000,
      indoor: true,
      lat: 44.98,
      lng: -93.27,
      title: "Treadmill",
    });

    const run = await getRun(db, userId, id);
    expect(weatherStatus).toBe("none");
    expect(run?.lat).toBeNull();
    expect(run?.lng).toBeNull();
  });

  it("falls back on the home location only when a coordinate is missing", async () => {
    // Both halves: a run with its own coordinates keeps them, and a run
    // with half of them takes the profile's rather than storing half.
    const db = primaryCoreDb();
    const userId = newUlid();
    await db.insert(userProfiles).values({ userId, lat: 10, lng: 20 });

    const own = await createManualRun(db, userId, {
      startedAt: START + 2,
      durationS: 1800,
      distanceM: 5000,
      indoor: false,
      lat: 44.98,
      lng: -93.27,
      title: "Own location",
    });
    const latOnly = await createManualRun(db, userId, {
      startedAt: START + 400,
      durationS: 1800,
      distanceM: 5000,
      indoor: false,
      lat: 44.98,
      title: "Half a location",
    });
    const lngOnly = await createManualRun(db, userId, {
      startedAt: START + 800,
      durationS: 1800,
      distanceM: 5000,
      indoor: false,
      lng: -93.27,
      title: "The other half",
    });

    const ownRun = await getRun(db, userId, own.id);
    expect(ownRun?.lat).toBeCloseTo(44.98, 6);

    // Either half missing sends the whole pair to the profile — the run
    // never ends up with one given coordinate and one inferred.
    for (const created of [latOnly, lngOnly]) {
      const fallbackRun = await getRun(db, userId, created.id);
      expect(fallbackRun?.lat).toBe(10);
      expect(fallbackRun?.lng).toBe(20);
    }
  });
});

describe("findDuplicateRun looks only at the caller's own runs", () => {
  it("never matches another runner's run at the same instant", async () => {
    // Two people starting a run in the same minute is ordinary. Treating
    // it as a duplicate would drop one of their imports.
    const db = primaryCoreDb();
    const mine = newUlid();
    const theirs = newUlid();
    await createManualRun(db, theirs, {
      startedAt: START + 900,
      durationS: 1800,
      distanceM: 5000,
      indoor: true,
      title: "Theirs",
    });

    const span = { startedAt: START + 900, durationS: 1800 };
    expect(await findDuplicateRun(db, mine, span)).toBeUndefined();
  });
});

describe("listRunSummaries", () => {
  it("answers with nothing for a runner who has logged nothing", async () => {
    expect(await listRunSummaries(primaryCoreDb(), newUlid())).toStrictEqual(
      [],
    );
  });
});

describe("getRun", () => {
  it("refuses to hand over another runner's run", async () => {
    const db = primaryCoreDb();
    const owner = newUlid();
    const { id } = await createManualRun(db, owner, {
      startedAt: START + 1200,
      durationS: 1800,
      distanceM: 5000,
      indoor: true,
      title: "Private",
    });

    expect(await getRun(db, newUlid(), id)).toBeUndefined();
    expect(await getRun(db, owner, id)).toBeDefined();
  });

  it("answers with nothing for a run that does not exist", async () => {
    expect(await getRun(primaryCoreDb(), newUlid(), newUlid())).toBeUndefined();
  });
});

const LAT = 44.98;
const LNG = -93.27;

/**
SQL NULL, as a run with no position holds it.
*/
const NOWHERE = z.null().parse(JSON.parse("null"));

/**
 * A run inserted as it stands in the table, so each test can put it in the
 * weather state it is about.
 */
async function aRun(
  userId: string,
  overrides: Partial<typeof runs.$inferInsert> = {},
): Promise<string> {
  const id = newUlid();
  await primaryCoreDb()
    .insert(runs)
    .values({
      id,
      userId,
      source: "file",
      startedAt: START,
      durationS: 3098,
      distanceM: 9978,
      title: "Morning run",
      lat: LAT,
      lng: LNG,
      weatherStatus: "failed",
      ...overrides,
    });
  return id;
}

async function statusOf(runId: string) {
  const run = await getRun(
    primaryCoreDb(),
    (await ownerOf(runId)) ?? "",
    runId,
  );
  return run?.weatherStatus;
}

async function ownerOf(runId: string): Promise<string | undefined> {
  const [row] = await primaryCoreDb()
    .select({ userId: runs.userId })
    .from(runs)
    .where(eq(runs.id, runId));
  return row?.userId;
}

/**
The weather module's writes, recorded rather than performed.
*/
function fakeWeather(outcome = "attached") {
  const attached: Ulid[] = [];
  const recorded: { runId: Ulid; tempC: number; sky: string }[] = [];
  return {
    attached,
    recorded,
    attach: (runId: Ulid) => {
      attached.push(runId);
      return Promise.resolve(outcome);
    },
    record: (runId: Ulid, tempC: number, sky: string) => {
      recorded.push({ runId, tempC, sky });
      return Promise.resolve();
    },
  };
}

describe("getRunSummary / listRunSummaries: a run as the screens draw it", () => {
  it("carries the conditions the weather sent, and says they were not set by hand", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "attached" });
    await makeObservation({
      lat: LAT,
      lng: LNG,
      startedAt: START,
      tempC: 5,
      feelsLikeC: 2,
      precipMm: 1,
      timeZone: "America/Chicago",
    });

    const summary = await getRunSummary(primaryCoreDb(), userId, runId);

    expect(summary).toStrictEqual({
      id: runId,
      source: "file",
      startedAt: START,
      durationS: 3098,
      distanceM: 9978,
      indoor: false,
      weatherStatus: "attached",
      canSetConditions: false,
      hasPlace: true,
      conditions: {
        tempC: 5,
        feelsLikeC: 2,
        humidity: 50,
        windKph: 10,
        precipMm: 1,
        condition: "clear",
        timeZone: "America/Chicago",
        isSetByYou: false,
        sky: undefined,
      },
      entryId: undefined,
      hasVerdict: false,
      verdict: undefined,
      deviceName: undefined,
      clockZone: "America/Chicago",
    });
    const [listed] = await listRunSummaries(primaryCoreDb(), userId);
    expect(listed).toStrictEqual(summary);
  });

  it("reads a run with no zone of its own on its runner's home clock (P2a-02)", async () => {
    const userId = newUlid();
    // A treadmill run: no place, so no observation and no zone of its own.
    const runId = await aRun(userId, {
      lat: undefined,
      lng: undefined,
      indoor: true,
    });
    const before = await getRunSummary(primaryCoreDb(), userId, runId);
    expect(before?.conditions).toBeUndefined();
    expect(before?.clockZone).toBeUndefined();

    await primaryCoreDb()
      .insert(userProfiles)
      .values({ userId, timeZone: "America/Los_Angeles" });
    const after = await getRunSummary(primaryCoreDb(), userId, runId);
    expect(after?.clockZone).toBe("America/Los_Angeles");
    const [listed] = await listRunSummaries(primaryCoreDb(), userId);
    expect(listed?.clockZone).toBe("America/Los_Angeles");
  });

  it("marks a band chosen in R2b as set by you, in the list as on the run", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { startedAt: START + 7200 });
    await recordManualObservation(runId as Ulid, 12.5, "damp");

    const [listed] = await listRunSummaries(primaryCoreDb(), userId);
    expect(listed?.weatherStatus).toBe("manual");
    expect(listed?.conditions?.tempC).toBe(12.5);
    expect(listed?.conditions?.isSetByYou).toBe(true);
    expect(listed?.conditions?.sky).toBe("damp");
    const summary = await getRunSummary(primaryCoreDb(), userId, runId);
    expect(summary?.conditions?.isSetByYou).toBe(true);
  });

  it("carries the entry, and whether it has a verdict, so the row opens the right door", async () => {
    const userId = newUlid();
    const judged = await aRun(userId, { startedAt: START + 100 });
    const kitted = await aRun(userId, { startedAt: START + 200 });
    const bare = await aRun(userId, { startedAt: START + 300 });
    const judgedEntry = newUlid();
    const kittedEntry = newUlid();
    await primaryCoreDb()
      .insert(outfitEntries)
      .values([
        {
          id: judgedEntry,
          userId,
          runId: judged,
          verdict: 0,
          audience: "runners",
          createdAt: START,
        },
        {
          id: kittedEntry,
          userId,
          runId: kitted,
          audience: "runners",
          createdAt: START,
        },
      ]);

    const listed = await listRunSummaries(primaryCoreDb(), userId);

    expect(
      listed.map((run) => [run.id, run.entryId, run.hasVerdict, run.verdict]),
    ).toStrictEqual([
      [bare, undefined, false, undefined],
      [kitted, kittedEntry, false, undefined],
      // The verdict itself, for the list's mark (Round 55 · 235).
      [judged, judgedEntry, true, 0],
    ]);
  });

  it("says R2b may be offered for any run the weather gave up on, placed or not (Round 62 · 354)", async () => {
    const userId = newUlid();
    const failed = await aRun(userId, { startedAt: START + 10 });
    const nowhere = await aRun(userId, {
      startedAt: START + 20,
      lat: NOWHERE,
      lng: NOWHERE,
    });
    const pending = await aRun(userId, {
      startedAt: START + 30,
      weatherStatus: "pending",
    });
    // Half a place is no place: either half missing.
    const noLongitude = await aRun(userId, {
      startedAt: START + 40,
      lng: NOWHERE,
    });
    const noLatitude = await aRun(userId, {
      startedAt: START + 50,
      lat: NOWHERE,
    });

    const listed = await listRunSummaries(primaryCoreDb(), userId);
    const byId = new Map(listed.map((run) => [run.id, run]));

    expect(byId.get(failed)?.canSetConditions).toBe(true);
    expect(byId.get(nowhere)?.canSetConditions).toBe(true);
    expect(byId.get(pending)?.canSetConditions).toBe(false);
    expect(byId.get(failed)?.hasPlace).toBe(true);
    expect(byId.get(nowhere)?.hasPlace).toBe(false);
    expect(byId.get(noLongitude)?.hasPlace).toBe(false);
    expect(byId.get(noLatitude)?.hasPlace).toBe(false);
  });

  it("lists only the runner's own runs, and at most fifty, newest first", async () => {
    const userId = newUlid();
    for (let index = 0; index < 51; index += 1) {
      await aRun(userId, { startedAt: START + index, weatherStatus: "none" });
    }
    await aRun(newUlid());

    const listed = await listRunSummaries(primaryCoreDb(), userId);

    expect(listed).toHaveLength(50);
    expect(listed[0]?.startedAt).toBe(START + 50);
    expect(listed.at(-1)?.startedAt).toBe(START + 1);
  });

  it("answers nothing for another runner's run", async () => {
    const runId = await aRun(newUlid());
    expect(
      await getRunSummary(primaryCoreDb(), newUlid(), runId),
    ).toBeUndefined();
  });

  it("never lends a run someone else's hand-set band in the same place and hour", async () => {
    // The cache is keyed by place and hour, not by run: a band another
    // runner set there is theirs, and this run's weather still gave up.
    const startedAt = START + 5 * 3600;
    const theirs = await aRun(newUlid(), { startedAt });
    await recordManualObservation(theirs as Ulid, 12.5);
    const userId = newUlid();
    const mine = await aRun(userId, { startedAt });

    const [listed] = await listRunSummaries(primaryCoreDb(), userId);
    expect(listed?.id).toBe(mine);
    expect(listed?.conditions).toBeUndefined();
    const summary = await getRunSummary(primaryCoreDb(), userId, mine);
    expect(summary?.conditions).toBeUndefined();
  });

  it("keeps a hand-set band the run's own after the weather reaches its cell (B1)", async () => {
    // The first runner's band is theirs: a real reading another run later
    // fetched into the same place and hour does not replace it, and the
    // second runner gets that real reading, not the band.
    const startedAt = START + 6 * 3600;
    const firstRunner = newUlid();
    const first = await aRun(firstRunner, { startedAt });
    await recordManualObservation(first as Ulid, 12.5);
    await makeObservation({
      lat: LAT,
      lng: LNG,
      startedAt,
      tempC: 3,
      feelsLikeC: 1,
    });
    const secondRunner = newUlid();
    const second = await aRun(secondRunner, {
      startedAt,
      weatherStatus: "attached",
    });

    const mine = await getRunSummary(primaryCoreDb(), firstRunner, first);
    expect(mine?.weatherStatus).toBe("manual");
    expect(mine?.conditions?.tempC).toBe(12.5);
    expect(mine?.conditions?.isSetByYou).toBe(true);
    const theirs = await getRunSummary(primaryCoreDb(), secondRunner, second);
    expect(theirs?.conditions?.tempC).toBe(3);
    expect(theirs?.conditions?.isSetByYou).toBe(false);
  });

  it("draws no conditions for a hand-set run whose reading is gone", async () => {
    const userId = newUlid();
    await aRun(userId, {
      startedAt: START + 9 * 3600,
      weatherStatus: "manual",
    });

    const [listed] = await listRunSummaries(primaryCoreDb(), userId);
    expect(listed?.weatherStatus).toBe("manual");
    expect(listed?.conditions).toBeUndefined();
  });
});

/**
2026's `month` (0-based) `day` at `hour` UTC, in seconds.
*/
function at(month: number, day: number, hour = 12): number {
  return Math.floor(Date.UTC(2026, month, day, hour) / 1000);
}

describe("listRunPage: the runs list past its fifty (R58·299)", () => {
  it("lists what it was asked for, counts every run, and counts the cut month whole", async () => {
    const userId = newUlid();
    for (const startedAt of [at(11, 2), at(10, 20), at(10, 10), at(9, 5)]) {
      await aRun(userId, { startedAt });
    }
    // Someone else's November run is no part of it.
    await aRun(newUlid(), { startedAt: at(10, 15) });

    const page = await listRunPage(primaryCoreDb(), userId, 2);

    expect(page.runs.map((run) => run.startedAt)).toEqual([
      at(11, 2),
      at(10, 20),
    ]);
    expect(page.total).toBe(4);
    // November 20 is listed and November 10 is past the cut: two.
    expect(page.cutMonth).toStrictEqual({ month: "November 2026", count: 2 });
  });

  it("takes the cut month from the last listed run, not the second", async () => {
    const userId = newUlid();
    // Three listed, two of them December's; the oldest listed is November
    // 20, and November 10 is past the cut.
    for (const startedAt of [at(11, 5), at(11, 2), at(10, 20), at(10, 10)]) {
      await aRun(userId, { startedAt });
    }

    const page = await listRunPage(primaryCoreDb(), userId, 3);

    expect(page.cutMonth).toStrictEqual({ month: "November 2026", count: 2 });
  });

  it("has no cut month when it lists nothing, though a run exists", async () => {
    // What a run landing between the list's read and its count looks like:
    // nothing listed and one counted. No month is cut, and nothing throws.
    const userId = newUlid();
    await aRun(userId, { startedAt: at(10, 20) });

    const page = await listRunPage(primaryCoreDb(), userId, 0);

    expect(page.runs).toEqual([]);
    expect(page.total).toBe(1);
    expect(page.cutMonth).toBeUndefined();
  });

  it("has no cut month once every run is listed", async () => {
    const userId = newUlid();
    await aRun(userId, { startedAt: at(10, 20) });
    await aRun(userId, { startedAt: at(10, 10) });

    const page = await listRunPage(primaryCoreDb(), userId, 2);

    expect(page.runs).toHaveLength(2);
    expect(page.total).toBe(2);
    expect(page.cutMonth).toBeUndefined();
  });

  it("reads the cut month on each run's own clock, as the list does", async () => {
    const userId = newUlid();
    await primaryCoreDb()
      .insert(userProfiles)
      .values({ userId, timeZone: "America/Chicago" });
    // Nov 1, 05:00 UTC is midnight in Chicago: November. An hour before
    // it is still October 31 there, so it is not November's, though UTC
    // would count it.
    for (const startedAt of [
      at(11, 2),
      at(10, 1, 5),
      at(10, 1, 4),
      at(9, 20),
    ]) {
      await aRun(userId, { startedAt });
    }

    const page = await listRunPage(primaryCoreDb(), userId, 2);

    expect(page.cutMonth).toStrictEqual({ month: "November 2026", count: 1 });
  });

  it("counts a run started the same second as the cut once", async () => {
    const userId = newUlid();
    await aRun(userId, { startedAt: at(11, 2) });
    await aRun(userId, { startedAt: at(10, 20) });
    await aRun(userId, { startedAt: at(10, 20) });

    const page = await listRunPage(primaryCoreDb(), userId, 2);

    expect(page.total).toBe(3);
    expect(page.cutMonth).toStrictEqual({ month: "November 2026", count: 2 });
  });

  it("reaches back a whole month from the cut, and no further", async () => {
    const userId = newUlid();
    // Listed: Dec 31 and Dec 30. Past the cut, Dec 1 is December's;
    // Nov 29 is a month and a day back, and not.
    for (const startedAt of [
      at(11, 31),
      at(11, 30),
      at(11, 1, 0),
      at(10, 29),
    ]) {
      await aRun(userId, { startedAt });
    }

    const page = await listRunPage(primaryCoreDb(), userId, 2);

    expect(page.cutMonth).toStrictEqual({ month: "December 2026", count: 3 });
  });
});

describe("countRuns: what disconnecting Strava keeps", () => {
  it("counts the runner's own runs, and no one else's", async () => {
    const userId = newUlid();
    expect(await countRuns(primaryCoreDb(), userId)).toBe(0);
    await aRun(userId, { startedAt: START + 1 });
    await aRun(userId, { startedAt: START + 2 });
    await aRun(newUlid());

    expect(await countRuns(primaryCoreDb(), userId)).toBe(2);
  });
});

describe("didSetRunConditions: R2b's pick", () => {
  it("stores the band's middle for a run the weather gave up on", async () => {
    const userId = newUlid();
    const runId = await aRun(userId);
    const weather = fakeWeather();

    expect(
      await didSetRunConditions(primaryCoreDb(), weather, userId, runId, {
        bandFloorC: 10,
        sky: "rain",
      }),
    ).toBe(true);
    expect(weather.recorded).toStrictEqual([
      { runId, tempC: 12.5, sky: "rain" },
    ]);
  });

  it("stores a band for a run with no place (Round 62 · 354)", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { lat: NOWHERE, lng: NOWHERE });
    const weather = fakeWeather();

    expect(
      await didSetRunConditions(primaryCoreDb(), weather, userId, runId, {
        bandFloorC: 0,
        sky: "dry",
      }),
    ).toBe(true);
    expect(weather.recorded).toStrictEqual([{ runId, tempC: 2.5, sky: "dry" }]);
  });

  it("refuses a run whose weather arrived, and someone else's", async () => {
    const userId = newUlid();
    const weather = fakeWeather();
    const attached = await aRun(userId, { weatherStatus: "attached" });
    const theirs = await aRun(newUlid());

    for (const runId of [attached, theirs]) {
      expect(
        await didSetRunConditions(primaryCoreDb(), weather, userId, runId, {
          bandFloorC: 10,
          sky: "rain",
        }),
      ).toBe(false);
    }
    expect(weather.recorded).toHaveLength(0);
  });
});

describe("didRetryRunWeather: R2b's Try again", () => {
  it("puts the run back to pending, then asks once", async () => {
    const userId = newUlid();
    const runId = await aRun(userId);
    const statusWhenAsked: (string | undefined)[] = [];
    const weather = {
      attach: async (asked: Ulid) => {
        statusWhenAsked.push(await statusOf(asked));
        return "pending";
      },
    };

    expect(
      await didRetryRunWeather(primaryCoreDb(), weather, userId, runId),
    ).toBe(true);
    // Pending before the attempt: that is the marker the hourly cron
    // re-drives if this one comes to nothing.
    expect(statusWhenAsked).toStrictEqual(["pending"]);
    expect(await statusOf(runId)).toBe("pending");
  });

  it("refuses a run R2b may not be offered for, and changes nothing", async () => {
    const userId = newUlid();
    const weather = fakeWeather();
    const attached = await aRun(userId, { weatherStatus: "attached" });
    const theirs = await aRun(newUlid());

    expect(
      await didRetryRunWeather(primaryCoreDb(), weather, userId, attached),
    ).toBe(false);
    expect(
      await didRetryRunWeather(primaryCoreDb(), weather, userId, theirs),
    ).toBe(false);
    expect(weather.attached).toHaveLength(0);
    expect(await statusOf(attached)).toBe("attached");
  });

  it("refuses a run with no place to ask about, either half missing", async () => {
    const userId = newUlid();
    const weather = fakeWeather();
    const noLat = await aRun(userId, { lat: NOWHERE });
    const noLng = await aRun(userId, { startedAt: START + 10, lng: NOWHERE });

    for (const runId of [noLat, noLng]) {
      expect(
        await didRetryRunWeather(primaryCoreDb(), weather, userId, runId),
      ).toBe(false);
      expect(await statusOf(runId)).toBe("failed");
    }
    expect(weather.attached).toHaveLength(0);
  });
});

// START is 2025-08-12 12:00 UTC.
function retime(
  weather: Parameters<typeof retimeRun>[1],
  userId: string,
  runId: string,
  startedAt: number,
  shownStartedAt = START,
) {
  return retimeRun(primaryCoreDb(), weather, userId, {
    runId,
    startedAt,
    shownStartedAt,
  });
}

describe("retimeRun: A1's time correction", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("moves the start and asks for the weather at the new hour", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "attached" });
    const weather = fakeWeather();

    expect(await retime(weather, userId, runId, START - 5400)).toBe("moved");

    const run = await getRun(primaryCoreDb(), userId, runId);
    expect(run?.startedAt).toBe(START - 5400);
    expect(run?.weatherStatus).toBe("pending");
    expect(weather.attached).toStrictEqual([runId]);
  });

  it("reads the zone that decides the day from the weather primary", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "attached" });
    const opened = vi.spyOn(env.DIALED_WEATHER, "withSession");

    await runInD1Scope(undefined, () =>
      retime(fakeWeather(), userId, runId, START - 5400),
    );

    const constraints = new Set(opened.mock.calls.map(([asked]) => asked));
    expect([...constraints]).toStrictEqual(["first-primary"]);
  });

  it("moves the start of a run with no place, and asks for no weather", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, {
      lat: NOWHERE,
      lng: NOWHERE,
      weatherStatus: "failed",
    });
    const weather = fakeWeather();

    expect(await retime(weather, userId, runId, START + 600)).toBe("moved");

    const run = await getRun(primaryCoreDb(), userId, runId);
    expect(run?.startedAt).toBe(START + 600);
    expect(run?.weatherStatus).toBe("failed");
    expect(weather.attached).toHaveLength(0);
  });

  it("needs both halves of a position to ask again", async () => {
    const userId = newUlid();
    const halfway = await aRun(userId, {
      lng: NOWHERE,
      weatherStatus: "failed",
    });
    const otherHalf = await aRun(userId, {
      startedAt: START + 60,
      lat: NOWHERE,
      weatherStatus: "failed",
    });
    const weather = fakeWeather();

    await retime(weather, userId, halfway, START + 60);
    await retime(weather, userId, otherHalf, START + 120, START + 60);

    expect(weather.attached).toHaveLength(0);
    expect(await statusOf(halfway)).toBe("failed");
    expect(await statusOf(otherHalf)).toBe("failed");
  });

  it("will not move someone else's run", async () => {
    const owner = newUlid();
    const runId = await aRun(owner);

    expect(await retime(fakeWeather(), newUlid(), runId, START + 600)).toBe(
      "refused",
    );
    const run = await getRun(primaryCoreDb(), owner, runId);
    expect(run?.startedAt).toBe(START);
  });

  it("holds the date fixed, on the runner's home clock for a run with no conditions", async () => {
    // Round 26, item 1: "The date is fixed." 12:00 UTC on the 12th is
    // 07:00 in Chicago; 23:59 Chicago the same day is allowed, 00:00 the
    // next day is not.
    const userId = newUlid();
    await primaryCoreDb()
      .insert(userProfiles)
      .values({ userId, timeZone: "America/Chicago" });
    const runId = await aRun(userId, { weatherStatus: "attached" });
    const weather = fakeWeather();
    const lastMinute = Math.floor(Date.UTC(2025, 7, 13, 4, 59) / 1000);
    const nextDay = lastMinute + 60;

    expect(await retime(weather, userId, runId, nextDay)).toBe("refused");
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START,
      weatherStatus: "attached",
    });
    expect(weather.attached).toHaveLength(0);

    expect(await retime(weather, userId, runId, lastMinute)).toBe("moved");
    const moved = await getRun(primaryCoreDb(), userId, runId);
    expect(moved?.startedAt).toBe(lastMinute);
  });

  it("holds the date fixed on the observation's clock, over the runner's home clock", async () => {
    // A Chicago runner's run observed in Tokyo: 12:00 UTC on the 12th is
    // 21:00 on the 12th in Tokyo and 07:00 on the 12th in Chicago. Each
    // move below is the same day on one clock and another on the other,
    // and Tokyo's clock decides both.
    const userId = newUlid();
    await primaryCoreDb()
      .insert(userProfiles)
      .values({ userId, timeZone: "America/Chicago" });
    const tokyo = { lat: 35.68, lng: 139.69 };
    const runId = await aRun(userId, { ...tokyo, weatherStatus: "attached" });
    await makeObservation({
      ...tokyo,
      startedAt: START,
      tempC: 25,
      feelsLikeC: 27,
      timeZone: "Asia/Tokyo",
    });
    const weather = fakeWeather();
    // 00:00 on the 13th in Tokyo; 10:00 on the 12th in Chicago.
    const tokyoNextDay = Math.floor(Date.UTC(2025, 7, 12, 15, 0) / 1000);
    // 13:59 on the 12th in Tokyo; 23:59 on the 11th in Chicago.
    const chicagoDayBefore = Math.floor(Date.UTC(2025, 7, 12, 4, 59) / 1000);

    const summary = await getRunSummary(primaryCoreDb(), userId, runId);
    expect(summary?.clockZone).toBe("Asia/Tokyo");
    expect(await retime(weather, userId, runId, tokyoNextDay)).toBe("refused");
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START,
      weatherStatus: "attached",
    });
    expect(weather.attached).toHaveLength(0);

    expect(await retime(weather, userId, runId, chicagoDayBefore)).toBe(
      "moved",
    );
    const moved = await getRun(primaryCoreDb(), userId, runId);
    expect(moved?.startedAt).toBe(chicagoDayBefore);
    expect(weather.attached).toStrictEqual([runId]);
  });

  it("holds the date fixed on UTC's clock for a runner with no zone", async () => {
    // The same move as above, for a runner with no home zone and a run
    // with no place, so no conditions: on UTC's clock 04:59 on the 13th
    // is another day, whatever zone a card names.
    const userId = newUlid();
    const runId = await aRun(userId, { lat: NOWHERE, lng: NOWHERE });
    const lastMinute = Math.floor(Date.UTC(2025, 7, 13, 4, 59) / 1000);
    const request = {
      runId,
      startedAt: lastMinute,
      shownStartedAt: START,
      timeZone: "America/Chicago",
    };

    expect(
      await retimeRun(primaryCoreDb(), fakeWeather(), userId, request),
    ).toBe("refused");
    const run = await getRun(primaryCoreDb(), userId, runId);
    expect(run?.startedAt).toBe(START);
  });

  it("treats a retry of the same start as the first call having landed", async () => {
    // The start travels absolute, so a retry after a lost response asks
    // for where the run already is: moved, and nothing moves or refetches.
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "attached" });
    const weather = fakeWeather();

    expect(await retime(weather, userId, runId, START)).toBe("moved");

    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START,
      weatherStatus: "attached",
    });
    expect(weather.attached).toHaveLength(0);
  });

  it("asks again, and answers truly, when a retry lands while the first is still fetching", async () => {
    // The first call moved the run and is still getting its weather: the
    // run is `pending` at the new start. A retry must not report "moved"
    // for a move the first call may yet undo.
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "pending" });

    expect(await retime(fakeWeather("pending"), userId, runId, START)).toBe(
      "no-weather",
    );
    // Nothing to put back: this call did not move it.
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START,
    });

    const settled = fakeWeather("attached");
    expect(await retime(settled, userId, runId, START)).toBe("moved");
    expect(settled.attached).toStrictEqual([runId]);
  });

  it("puts the time and the conditions back when the new hour has no weather", async () => {
    // Round 26, item 1: a run never carries a time whose weather we lack.
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "attached" });
    const weather = fakeWeather("pending");

    expect(await retime(weather, userId, runId, START + 1800)).toBe(
      "no-weather",
    );

    expect(weather.attached).toStrictEqual([runId]);
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START,
      weatherStatus: "attached",
    });
  });

  it.each(["attached", "manual"] as const)(
    "does not undo a move a retry settled as %s in the meantime",
    async (settled) => {
      // The first call's attach failed, but before it reverts, a retry of
      // the same correction settled the run: the revert leaves that alone.
      const userId = newUlid();
      const runId = await aRun(userId, { weatherStatus: "failed" });
      const racing = {
        attach: async () => {
          await primaryCoreDb()
            .update(runs)
            .set({ weatherStatus: settled })
            .where(eq(runs.id, runId));
          return "pending";
        },
      };

      // The move stood, with its weather in, and the answer says so (#2248).
      expect(await retime(racing, userId, runId, START + 1800)).toBe("moved");
      expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
        startedAt: START + 1800,
        weatherStatus: settled,
      });
    },
  );

  it("says no weather when the run was corrected to a third start in the meantime", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "failed" });
    const racing = {
      attach: async () => {
        await primaryCoreDb()
          .update(runs)
          .set({ startedAt: START + 3600, weatherStatus: "attached" })
          .where(eq(runs.id, runId));
        return "pending";
      },
    };
    expect(await retime(racing, userId, runId, START + 1800)).toBe(
      "no-weather",
    );
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START + 3600,
    });
  });

  it("says no weather when the run was deleted in the meantime", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "failed" });
    const racing = {
      attach: async () => {
        await primaryCoreDb().delete(runs).where(eq(runs.id, runId));
        return "pending";
      },
    };
    expect(await retime(racing, userId, runId, START + 1800)).toBe(
      "no-weather",
    );
  });

  it("keeps the new time when another call had settled its weather already (#2248)", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "attached" });
    expect(
      await retime(
        fakeWeather("skipped-resolved"),
        userId,
        runId,
        START + 1800,
      ),
    ).toBe("moved");
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START + 1800,
    });
  });

  it("keeps the new time when its hours are only too recent to fetch yet (D-156)", async () => {
    // Weather owed is not weather refused: the run stays pending at the new
    // start, and the hourly cron fills it once its hours settle.
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "attached" });

    expect(
      await retime(fakeWeather("awaiting-hours"), userId, runId, START + 1800),
    ).toBe("moved");
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START + 1800,
      weatherStatus: "pending",
    });
  });

  it("keeps the new time when the run's own band settles it", async () => {
    // A band the runner set is the run's conditions whatever the hour.
    const userId = newUlid();
    const runId = await aRun(userId, { weatherStatus: "manual" });

    expect(
      await retime(fakeWeather("manual"), userId, runId, START + 1800),
    ).toBe("moved");
    expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
      startedAt: START + 1800,
    });
  });

  it.each([
    ["a run with a place", {}, "attached"],
    ["a run with no place", { lat: NOWHERE, lng: NOWHERE }, "failed"],
  ] as const)(
    "refuses a late copy of a correction once %s was corrected again (#1832)",
    async (_, place, weatherStatus) => {
      const userId = newUlid();
      const runId = await aRun(userId, { ...place, weatherStatus });
      const weather = fakeWeather();
      const [first, second] = [START + 600, START + 1200];
      expect(await retime(weather, userId, runId, first)).toBe("moved");
      expect(await retime(weather, userId, runId, second, first)).toBe("moved");
      await primaryCoreDb()
        .update(runs)
        .set({ weatherStatus })
        .where(eq(runs.id, runId));
      const asked = weather.attached.length;

      expect(await retime(weather, userId, runId, first)).toBe("refused");

      expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
        startedAt: second,
        weatherStatus,
      });
      expect(weather.attached).toHaveLength(asked);
    },
  );

  it.each([
    ["a run with a place", {}],
    ["a run with no place", { lat: NOWHERE, lng: NOWHERE }],
  ] as const)(
    "leaves %s corrected between its read and its write",
    async (_, place) => {
      const userId = newUlid();
      const runId = await aRun(userId, { ...place, weatherStatus: "attached" });
      const weather = fakeWeather();
      const since = START + 1200;
      const race = beforeNextWrite(() =>
        primaryCoreDb()
          .update(runs)
          .set({ startedAt: since })
          .where(eq(runs.id, runId)),
      );

      expect(await retime(weather, userId, runId, START + 600)).toBe("refused");

      expect(race.fired()).toBe(true);
      expect(await getRun(primaryCoreDb(), userId, runId)).toMatchObject({
        startedAt: since,
        weatherStatus: "attached",
      });
      expect(weather.attached).toHaveLength(0);
    },
  );

  it("counts a copy that finds the run already moved between its read and its write as moved", async () => {
    const userId = newUlid();
    const runId = await aRun(userId, { lat: NOWHERE, lng: NOWHERE });
    beforeNextWrite(() =>
      primaryCoreDb()
        .update(runs)
        .set({ startedAt: START + 600 })
        .where(eq(runs.id, runId)),
    );

    expect(await retime(fakeWeather(), userId, runId, START + 600)).toBe(
      "moved",
    );
  });
});
