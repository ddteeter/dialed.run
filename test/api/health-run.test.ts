import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { ulid } from "ulidx";

import { idempotencyKeys, runs, userProfiles } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { healthRunBodySchema } from "../../src/lib/contracts/api-v1/run";
import { HEALTH_RUN_FIELDS } from "../../src/lib/contracts/runs";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  HEALTH_RUNS_PER_DAY,
  saveHealthRun,
  type HealthRunDraft,
} from "../../src/modules/runs/health-run";
import { signedIn } from "../auth/app-sessions";
import {
  beforeEachWriteBatch,
  beforeNextWriteBatch,
} from "../before-write-batch";
import { makeRun, NOW, resetTables } from "../feed/helpers";
import { mockVisualCrossing } from "../weather/fixtures/visual-crossing-observation";
import { call } from "./helpers";

/**
 * `POST /v1/runs/health` (design 379), through the real frame, for runners
 * who signed up. An indoor run asks for no weather, so most here are.
 */
const db = primaryCoreDb();
const DAY = 24 * 60 * 60;

beforeEach(async () => {
  await resetTables();
  mockVisualCrossing();
  onTestFinished(() => {
    vi.restoreAllMocks();
  });
});

function workout(over: Record<string, unknown> = {}) {
  return {
    startedAt: new Date(NOW * 1000).toISOString(),
    durationS: 1800,
    distanceM: 5000,
    indoor: true,
    externalId: crypto.randomUUID(),
    ...over,
  };
}

function send(bearer: string, body: unknown, key: string = newUlid()) {
  return call("/v1/runs/health", bearer, { body, key });
}

function saved(runId: string, isFound: boolean, weatherStatus = "none") {
  return {
    status: 201,
    body: { data: { runId, deduplicated: isFound, weatherStatus } },
  };
}

/**
An id whose time is that many seconds from now.
*/
function idMadeIn(seconds: number) {
  return ulid((nowSeconds() + seconds) * 1000);
}

async function runsOf(userId: string) {
  return db.select().from(runs).where(eq(runs.userId, userId));
}

async function deleted(userId: string, runId: string) {
  await db.delete(runs).where(eq(runs.id, runId));
  expect(await runsOf(userId)).toStrictEqual([]);
}

describe("POST /v1/runs/health", () => {
  it("logs the workout under the id the app gave it", async () => {
    const { userId, bearer } = await signedIn();
    const runId = newUlid();
    const externalId = "0F8FAD5B-D9CB-469F-A165-70867728950E";
    const sent = await send(bearer, workout({ externalId, rpe: 7 }), runId);
    expect(sent).toMatchObject(saved(runId, false));
    expect(sent.headers.get("location")).toBe(`/v1/runs/${runId}`);
    expect(await runsOf(userId)).toMatchObject([
      {
        id: runId,
        source: "health",
        externalId: externalId.toLowerCase(),
        startedAt: NOW,
        durationS: 1800,
        distanceM: 5000,
        indoor: true,
        title: "Imported run",
        rpe: 7,
        effort: "workout",
        effortSource: "watch",
        weatherStatus: "none",
      },
    ]);
  });

  it("keeps the start to two decimals, or takes the runner's saved place", async () => {
    const { userId, bearer } = await signedIn();
    const outdoors = { indoor: undefined };
    const own = newUlid();
    expect(
      await send(
        bearer,
        workout({ ...outdoors, lat: 44.97775, lng: -93.26501 }),
        own,
      ),
    ).toMatchObject(saved(own, false, "pending"));
    const nowhere = newUlid();
    const later = new Date((NOW + DAY) * 1000).toISOString();
    expect(
      await send(bearer, workout({ ...outdoors, startedAt: later }), nowhere),
    ).toMatchObject(saved(nowhere, false, "failed"));
    await db
      .insert(userProfiles)
      .values({ userId, lat: 10, lng: 20 })
      .onConflictDoUpdate({
        target: userProfiles.userId,
        set: { lat: 10, lng: 20 },
      });
    const home = newUlid();
    const after = new Date((NOW + 2 * DAY) * 1000).toISOString();
    expect(
      await send(bearer, workout({ ...outdoors, startedAt: after }), home),
    ).toMatchObject(saved(home, false, "pending"));
    // Each is asked about once the answer is sent.
    await vi.waitFor(async () => {
      const logged = await runsOf(userId);
      const statuses = logged.map((run) => run.weatherStatus);
      expect(statuses).not.toContain("pending");
    });
    const logged = await runsOf(userId);
    const places = new Map(logged.map(({ id, lat, lng }) => [id, [lat, lng]]));
    expect(places.get(own)).toStrictEqual([44.98, -93.27]);
    expect(places.get(home)).toStrictEqual([10, 20]);
  });

  it("takes the plan's fields and no other", async () => {
    const { userId, bearer } = await signedIn();
    const { shape } = healthRunBodySchema();
    expect(new Set(Object.keys(shape))).toStrictEqual(
      new Set(HEALTH_RUN_FIELDS),
    );
    const none: unknown = JSON.parse("null");
    const ahead = new Date((nowSeconds() + DAY + 60) * 1000).toISOString();
    for (const [over, path] of [
      [{ heartRate: 150 }, []],
      [{ distanceM: 0 }, ["distanceM"]],
      [{ distanceM: undefined }, ["distanceM"]],
      [{ durationS: 0 }, ["durationS"]],
      [{ durationS: 1.5 }, ["durationS"]],
      [{ rpe: none }, ["rpe"]],
      [{ rpe: 11 }, ["rpe"]],
      [{ externalId: "a workout" }, ["externalId"]],
      [{ startedAt: "2025-09-04T15:33:20" }, ["startedAt"]],
      [{ startedAt: "1970-01-01T00:00:00Z" }, ["startedAt"]],
      [{ startedAt: ahead }, ["startedAt"]],
      [{ lat: 10 }, ["lng"]],
      [{ lng: 10 }, ["lat"]],
    ] as const) {
      const { status, body } = await send(bearer, workout(over));
      expect(status, JSON.stringify(over)).toBe(400);
      expect(body, JSON.stringify(over)).toMatchObject({
        code: "INVALID_REQUEST",
        issues: [{ path }],
      });
    }
    expect(await runsOf(userId)).toStrictEqual([]);
  });

  it("takes the first second there is, and a start just under a day ahead", async () => {
    const { bearer } = await signedIn();
    const near = new Date((nowSeconds() + DAY - 60) * 1000).toISOString();
    for (const startedAt of ["1970-01-01T00:00:01Z", near]) {
      const runId = newUlid();
      expect(await send(bearer, workout({ startedAt }), runId)).toMatchObject(
        saved(runId, false),
      );
    }
  });

  it("takes a start a day ahead to the second, and refuses the next", async () => {
    const { bearer } = await signedIn();
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const startingIn = (seconds: number) =>
      workout({
        startedAt: new Date((nowSeconds() + seconds) * 1000).toISOString(),
      });
    const last = newUlid();
    expect(await send(bearer, startingIn(DAY), last)).toMatchObject(
      saved(last, false),
    );
    expect(await send(bearer, startingIn(DAY + 1))).toMatchObject({
      status: 400,
      body: { issues: [{ path: ["startedAt"] }] },
    });
  });

  it("refuses an id made more than a day ahead, and takes one just under", async () => {
    const { bearer } = await signedIn();
    expect(await send(bearer, workout(), idMadeIn(DAY + 60))).toMatchObject({
      status: 400,
      body: { issues: [{ path: ["Idempotency-Key"] }] },
    });
    const near = idMadeIn(DAY - 60);
    expect(await send(bearer, workout(), near)).toMatchObject(
      saved(near, false),
    );
  });
});

describe("a Health run sent again", () => {
  it("answers the first send, by its key or by its workout", async () => {
    const { userId, bearer } = await signedIn();
    const runId = newUlid();
    const body = workout();
    await send(bearer, body, runId);
    expect(await send(bearer, body, runId)).toMatchObject(saved(runId, false));
    const again = newUlid();
    // Moved a week on, so that only the workout says it is the same run.
    const moved = {
      ...body,
      startedAt: new Date((NOW + 7 * DAY) * 1000).toISOString(),
    };
    for (let sends = 0; sends < 2; sends += 1) {
      expect(await send(bearer, moved, again)).toMatchObject(
        saved(runId, true),
      );
    }
    expect(await runsOf(userId)).toHaveLength(1);
  });

  it("answers the run it overlaps, whatever its source, and logs one that does not", async () => {
    const { userId, bearer } = await signedIn();
    const typed = await makeRun({ userId, startedAt: NOW - 900 });
    const sent = await send(bearer, workout());
    expect(sent).toMatchObject(saved(typed, true));
    expect(sent.headers.get("location")).toBe(`/v1/runs/${typed}`);
    expect(await runsOf(userId)).toHaveLength(1);
    const runId = newUlid();
    const startedAt = new Date((NOW + 901) * 1000).toISOString();
    expect(await send(bearer, workout({ startedAt }), runId)).toMatchObject(
      saved(runId, false),
    );
  });

  it("answers the run its key was found to be, whatever is sent under it since", async () => {
    const { userId, bearer } = await signedIn();
    const typed = await makeRun({ userId });
    const key = newUlid();
    await send(bearer, workout(), key);
    const startedAt = new Date((NOW + 7 * DAY) * 1000).toISOString();
    expect(await send(bearer, workout({ startedAt }), key)).toMatchObject(
      saved(typed, true),
    );
    expect(await runsOf(userId)).toHaveLength(1);
  });

  it("is not tried as a new run when it is one already there", async () => {
    const userId = newUlid();
    const id = await makeRun({ userId });
    const writes = vi.fn(() => Promise.resolve());
    beforeEachWriteBatch(writes);
    const run = { id, weatherStatus: "none", deduplicated: true };
    expect(await saving(userId).save(newUlid())).toMatchObject({ run });
    // Its key and its workout's, beside the run found.
    expect(writes).toHaveBeenCalledTimes(1);
  });

  it("answers the earliest of several it overlaps", async () => {
    const { userId, bearer } = await signedIn();
    await makeRun({ userId, startedAt: NOW + 60 });
    const first = await makeRun({ userId, startedAt: NOW - 60 });
    expect(await send(bearer, workout())).toMatchObject(saved(first, true));
  });

  it("stays deleted, by its key and by its workout", async () => {
    const { userId, bearer } = await signedIn();
    const runId = newUlid();
    const body = workout();
    await send(bearer, body, runId);
    await deleted(userId, runId);
    for (const key of [runId, newUlid()]) {
      expect(await send(bearer, body, key)).toMatchObject({
        status: 409,
        body: { code: "CONFLICT" },
      });
    }
    expect(await runsOf(userId)).toStrictEqual([]);
  });

  it("answers the run it was found to be, wherever that run is moved, and stays deleted with it", async () => {
    const { userId, bearer } = await signedIn();
    const file = await makeRun({ userId, startedAt: NOW });
    const body = workout();
    expect(await send(bearer, body)).toMatchObject(saved(file, true));
    await db
      .update(runs)
      .set({ startedAt: NOW - 3 * DAY })
      .where(eq(runs.id, file));
    expect(await send(bearer, body)).toMatchObject(saved(file, true));
    expect(await runsOf(userId)).toHaveLength(1);
    await deleted(userId, file);
    expect(await send(bearer, body)).toMatchObject({
      status: 409,
      body: { code: "CONFLICT" },
    });
    expect(await runsOf(userId)).toStrictEqual([]);
  });

  it("refuses an id another runner's run has, and says no more", async () => {
    const theirs = await makeRun({ userId: newUlid() });
    const { userId, bearer } = await signedIn();
    expect(await send(bearer, workout(), theirs)).toMatchObject({
      status: 409,
      body: { code: "CONFLICT" },
    });
    expect(await runsOf(userId)).toStrictEqual([]);
    expect(
      await db
        .select()
        .from(idempotencyKeys)
        .where(eq(idempotencyKeys.userId, userId)),
    ).toStrictEqual([]);
  });
});

/**
A runner's run saved past the frame, with its weather's calls to read.
*/
function saving(userId: string, over: Partial<HealthRunDraft> = {}) {
  const attach = vi.fn(() => Promise.resolve("attached"));
  const kept: Promise<unknown>[] = [];
  const draft: HealthRunDraft = {
    startedAt: NOW,
    durationS: 1800,
    distanceM: 5000,
    indoor: true,
    externalId: crypto.randomUUID(),
    ...over,
  };
  const save = (runId: string) =>
    saveHealthRun(db, userId, draft, runId, {
      attach,
      keepAlive: (work) => {
        kept.push(work);
      },
      report: vi.fn(),
    });
  return { save, attach, kept, draft };
}

describe("a Health run saved", () => {
  it("is answered as it was saved, though its runner deletes it that moment", async () => {
    const userId = newUlid();
    const id = newUlid();
    const batch = env.DIALED_CORE.batch.bind(env.DIALED_CORE);
    vi.spyOn(env.DIALED_CORE, "batch").mockImplementation(
      async (statements) => {
        const results = await batch(statements);
        await db.delete(runs).where(eq(runs.id, id));
        return results;
      },
    );
    const run = { id, weatherStatus: "none", deduplicated: false };
    expect(await saving(userId).save(id)).toStrictEqual({
      state: "saved",
      run,
    });
    expect(await runsOf(userId)).toStrictEqual([]);
  });
});

describe("two sends at once", () => {
  it("of one workout make one run", async () => {
    const userId = newUlid();
    const { save } = saving(userId);
    const [mine, other] = [newUlid(), newUlid()];
    const raced = beforeNextWriteBatch(() => save(other));
    const run = { id: other, weatherStatus: "none", deduplicated: true };
    expect(await save(mine)).toStrictEqual({ state: "saved", run });
    expect(raced.fired()).toBe(true);
    expect(await runsOf(userId)).toHaveLength(1);
  });

  it("under one key make one run, and both say so", async () => {
    const userId = newUlid();
    const { save } = saving(userId);
    const id = newUlid();
    beforeNextWriteBatch(() => save(id));
    const run = { id, weatherStatus: "none", deduplicated: false };
    expect(await save(id)).toStrictEqual({ state: "saved", run });
    expect(await runsOf(userId)).toHaveLength(1);
  });

  it("under one key answer the run that key made, whatever each sent", async () => {
    const userId = newUlid();
    const id = newUlid();
    const earlier = saving(userId, { startedAt: NOW - DAY });
    const raced = beforeNextWriteBatch(() => earlier.save(id));
    const run = { id, weatherStatus: "none", deduplicated: false };
    expect(await saving(userId).save(id)).toStrictEqual({
      state: "saved",
      run,
    });
    expect(raced.fired()).toBe(true);
    expect(await runsOf(userId)).toMatchObject([{ id, startedAt: NOW - DAY }]);
  });

  it("find a run typed in between", async () => {
    const userId = newUlid();
    const { save } = saving(userId);
    beforeNextWriteBatch(() => makeRun({ userId }));
    expect(await save(newUlid())).toMatchObject({
      run: { deduplicated: true },
    });
    expect(await runsOf(userId)).toHaveLength(1);
  });
});

describe("a Health run's weather", () => {
  it("is asked for once the run is saved, and not for one indoors", async () => {
    const userId = newUlid();
    const outside = saving(userId, { indoor: false, lat: 1, lng: 1 });
    const id = newUlid();
    await outside.save(id);
    await Promise.all(outside.kept);
    expect(outside.attach).toHaveBeenCalledExactlyOnceWith(id);
    const inside = saving(userId, { startedAt: NOW + DAY });
    await inside.save(newUlid());
    expect(inside.kept).toStrictEqual([]);
  });
});

describe("the day's limit", () => {
  it("refuses the thirty-first, says when, and never counts a repeat", async () => {
    expect(HEALTH_RUNS_PER_DAY).toBe(30);
    const { userId, bearer } = await signedIn();
    const body = workout();
    const runId = newUlid();
    await send(bearer, body, runId);
    await db.run(
      sql`UPDATE rate_limits SET count = ${HEALTH_RUNS_PER_DAY - 1} WHERE kind = 'health-run-runner' AND subject = ${userId}`,
    );
    expect(await send(bearer, body, runId)).toMatchObject({ status: 201 });
    expect(await send(bearer, body)).toMatchObject({ status: 201 });
    const refused = await send(bearer, body);
    expect(refused).toMatchObject({
      status: 429,
      body: { code: "DAILY_LIMIT", limit: HEALTH_RUNS_PER_DAY },
    });
    const wait = Number(refused.headers.get("retry-after"));
    expect(wait).toBeGreaterThan(DAY - 120);
    expect(wait).toBeLessThanOrEqual(DAY);
    expect(await send(bearer, body, runId)).toMatchObject({ status: 201 });
  });
});
