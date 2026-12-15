import { eq, sql } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";

import { imports, runs, userProfiles } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { handleImportsBatch } from "../../src/modules/runs";
import type { GarminConfig } from "../../src/modules/runs/garmin/config";
import {
  GARMIN_PICKER_SIZE,
  garminPicker,
  importGarminActivity,
} from "../../src/modules/runs/garmin/service";
import type { ImportJob } from "../../src/modules/runs/queue-messages";
import { ImportUploadError } from "../../src/modules/runs/upload-limits";
import { oweInCore } from "../../src/modules/ops/outbox";
import { inUtc, oweImportFileDeleteInCore } from "../queue-fakes";
import {
  batchOf,
  fakeMessage,
  importMessageFor,
  unlogged,
  weatherLater,
} from "../queue-fakes";
import { urlOf } from "./request-url";
import { fitFile } from "./fit-file";
import { zipOf } from "./zip-file";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { deleteRun } from "../../src/modules/feed";
import { createManualRun } from "../../src/modules/runs/service";
import { addAccount, keyRowsOf, makeUser } from "../feed/helpers";

/**
 * "Import from Garmin" against a stubbed Personal API. Synthetic
 * activities and a synthetic FIT; nothing from a real account (plan 160).
 */

const ORIGIN = "https://garmin.test";

function configFor(userId: string): GarminConfig {
  return { apiKey: "key", ownerUserId: userId, origin: ORIGIN };
}

interface Stub {
  fetchImpl: typeof fetch;
  downloads: string[];
}

function garminStub(options: {
  activities?: unknown;
  listStatus?: number;
  fit?: ArrayBuffer;
}): Stub {
  const downloads: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const url = urlOf(input);
    if (url.pathname.startsWith("/personalapitoken-service")) {
      return new Response("aaa.bbb.ccc");
    }
    if (url.pathname.startsWith("/activitylist-service")) {
      return options.listStatus === undefined
        ? Response.json(options.activities ?? [])
        : new Response("", { status: options.listStatus });
    }
    downloads.push(url.pathname);
    return new Response(
      await zipOf(options.fit ?? fitFile({ workoutRpe: 20 })),
    );
  };
  return { fetchImpl, downloads };
}

const summary = (activityId: number, day: number) => ({
  activityId,
  startTimeGMT: `2026-10-${String(day).padStart(2, "0")} 12:00:00`,
  distance: 5000,
  duration: 1800,
});

function queue() {
  const sent: ImportJob[] = [];
  return {
    sent,
    send: (message: ImportJob) => {
      sent.push(message);
      return Promise.resolve();
    },
  };
}

function reports() {
  const seen: { error: unknown; context: Record<string, string> }[] = [];
  return {
    seen,
    report: (error: unknown, context: Record<string, string>) => {
      seen.push({ error, context });
    },
  };
}

function importDeps(userId: string, stub: Stub) {
  const config = configFor(userId);
  const reported = reports();
  return {
    reported,
    sent: queue(),
    deps: (sent = queue()) => ({
      db: primaryCoreDb(),
      config,
      report: reported.report,
      fetchImpl: stub.fetchImpl,
      importBucket: env.IMPORTS,
      queue: sent,
    }),
  };
}

/**
A token whose body breaks while it is read: not one of the client's own
refusals.
*/
const brokenBody: typeof fetch = () =>
  Promise.resolve(
    new Response(
      new ReadableStream({
        start(controller) {
          controller.error(new RangeError("a broken body"));
        },
      }),
    ),
  );

/**
A token, and then a download Garmin refuses.
*/
const downloadFails: typeof fetch = (input) =>
  Promise.resolve(
    urlOf(input).pathname.includes("token")
      ? new Response("aaa.bbb.ccc")
      : new Response("", { status: 500 }),
  );

/**
The consumer's Sentry, for a run that is expected to go through.
*/
function ignoreException(): void {
  // Nothing is expected to fail here.
}

describe("garminPicker", () => {
  it("is not there for anyone the feature is not for", async () => {
    const stub = garminStub({});
    expect(
      await garminPicker(
        {
          db: primaryCoreDb(),
          config: undefined,
          report: reports().report,
          fetchImpl: stub.fetchImpl,
        },
        newUlid(),
      ),
    ).toBeUndefined();
  });

  it("lists the recent runs and marks the ones already here", async () => {
    const userId = newUlid();
    const runId = newUlid();
    await primaryCoreDb()
      .insert(imports)
      .values([
        {
          id: newUlid(),
          userId,
          r2Key: `imports/${userId}/a.fit`,
          status: "done",
          runId,
          garminActivityId: "101",
          createdAt: nowSeconds(),
        },
        // On its way, not here yet: still IMPORT ›, and a tap returns it.
        {
          id: newUlid(),
          userId,
          r2Key: `imports/${userId}/b.fit`,
          status: "pending",
          garminActivityId: "102",
          createdAt: nowSeconds(),
        },
        // Another runner's import of the same id is not this runner's.
        {
          id: newUlid(),
          userId: newUlid(),
          r2Key: "imports/other/c.fit",
          status: "done",
          runId: newUlid(),
          garminActivityId: "103",
          createdAt: nowSeconds(),
        },
      ]);
    const stub = garminStub({
      activities: [summary(101, 23), summary(102, 22), summary(103, 21)],
    });

    const picker = await garminPicker(
      {
        db: primaryCoreDb(),
        config: configFor(userId),
        report: reports().report,
        fetchImpl: stub.fetchImpl,
      },
      userId,
    );

    expect(picker).toMatchObject({ status: "ready" });
    expect(
      picker?.status === "ready"
        ? picker.rows.map((row) => [row.activityId, row.runId])
        : [],
    ).toEqual([
      ["101", runId],
      ["102", undefined],
      ["103", undefined],
    ]);
  });

  it("shows the runs it asked for when Garmin answers with more", async () => {
    // Past D1's hundred parameters, had every id gone into the IN list.
    const activities = Array.from({ length: 150 }, (_, index) =>
      summary(1000 + index, (index % 28) + 1),
    );
    const userId = newUlid();
    const picker = await garminPicker(
      {
        db: primaryCoreDb(),
        config: configFor(userId),
        report: reports().report,
        fetchImpl: garminStub({ activities }).fetchImpl,
      },
      userId,
    );
    expect(
      picker?.status === "ready"
        ? picker.rows.map((row) => row.activityId)
        : [],
    ).toStrictEqual(
      activities
        .slice(0, GARMIN_PICKER_SIZE)
        .map((activity) => String(activity.activityId)),
    );
  });

  it("dates each run in its runner's saved zone, else UTC (#1578)", async () => {
    // 02:00 UTC on Sunday 25 October is still Saturday in Chicago.
    const late = {
      activityId: 104,
      startTimeGMT: "2026-10-25 02:00:00",
      distance: 5000,
      duration: 1800,
    };
    async function dayFor(userId: string): Promise<string | undefined> {
      const picker = await garminPicker(
        {
          db: primaryCoreDb(),
          config: configFor(userId),
          report: reports().report,
          fetchImpl: garminStub({ activities: [late] }).fetchImpl,
        },
        userId,
      );
      return picker?.status === "ready" ? picker.rows[0]?.day : undefined;
    }
    const chicago = await makeUser();
    await primaryCoreDb()
      .update(userProfiles)
      .set({ timeZone: "America/Chicago" })
      .where(eq(userProfiles.userId, chicago));

    expect(await dayFor(chicago)).toBe("Sat Oct 24");
    expect(await dayFor(await makeUser())).toBe("Sun Oct 25");
  });

  it("lists nothing when Garmin has no runs", async () => {
    const userId = newUlid();
    const picker = await garminPicker(
      {
        db: primaryCoreDb(),
        config: configFor(userId),
        report: reports().report,
        fetchImpl: garminStub({}).fetchImpl,
      },
      userId,
    );
    expect(picker).toEqual({ status: "ready", rows: [] });
  });

  it("lists the runs it can read, and reports how many it left out, once", async () => {
    const userId = newUlid();
    const good = Array.from({ length: 9 }, (_, index) =>
      summary(index + 1, index + 1),
    );
    const corrupt = { ...summary(10, 10), duration: 31_622_401 };
    const picker = async (activities: unknown[]) => {
      const reported = reports();
      const answer = await garminPicker(
        {
          db: primaryCoreDb(),
          config: configFor(userId),
          report: reported.report,
          fetchImpl: garminStub({ activities }).fetchImpl,
        },
        userId,
      );
      return { answer, reported };
    };

    const clean = await picker(good);
    expect(clean.reported.seen).toStrictEqual([]);

    const { answer, reported } = await picker([...good, corrupt]);
    expect(answer?.status === "ready" ? answer.rows.length : 0).toBe(9);
    expect(reported.seen).toHaveLength(1);
    expect(reported.seen[0]?.error).toStrictEqual(
      new Error("Garmin listed summaries the picker can't read"),
    );
    expect(reported.seen[0]?.context).toStrictEqual({
      surface: "garmin-list",
      userId,
      reason: "list: 1 dropped",
    });
  });

  it("says Garmin didn't answer, and reports why without a token", async () => {
    const userId = newUlid();
    const reported = reports();
    const picker = await garminPicker(
      {
        db: primaryCoreDb(),
        config: configFor(userId),
        report: reported.report,
        fetchImpl: garminStub({ listStatus: 503 }).fetchImpl,
      },
      userId,
    );

    expect(picker).toEqual({ status: "unreachable" });
    expect(reported.seen).toHaveLength(1);
    expect(reported.seen[0]?.context).toEqual({
      surface: "garmin-list",
      userId,
      reason: "list: HTTP 503",
    });
  });

  it("names a failure that is not one of the client's own as unexpected", async () => {
    const userId = newUlid();
    const reported = reports();
    await expect(
      garminPicker(
        {
          db: primaryCoreDb(),
          config: configFor(userId),
          report: reported.report,
          fetchImpl: brokenBody,
        },
        userId,
      ),
    ).resolves.toEqual({ status: "unreachable" });
    expect(reported.seen[0]?.context.reason).toBe("unexpected");
  });
});

describe("importGarminActivity", () => {
  it("is not there for anyone the feature is not for", async () => {
    const userId = newUlid();
    const stub = garminStub({});
    const { deps } = importDeps(userId, stub);
    expect(
      await importGarminActivity({ ...deps(), config: undefined }, userId, {
        activityId: "1",
        idempotencyKey: newUlid(),
      }),
    ).toBeUndefined();
    expect(stub.downloads).toEqual([]);
  });

  it("fetches the run, starts an ordinary import, and lands a Garmin run", async () => {
    const userId = newUlid();
    const stub = garminStub({});
    const sent = queue();
    const { deps } = importDeps(userId, stub);

    const started = await importGarminActivity(deps(sent), userId, {
      activityId: "20123",
      idempotencyKey: newUlid(),
    });

    expect(started).toMatchObject({ status: "started" });
    const importId = started?.status === "started" ? started.importId : "";
    expect(stub.downloads).toEqual(["/download-service/files/activity/20123"]);
    expect(sent.sent).toEqual([importMessageFor(importId)]);
    const [row] = await primaryCoreDb()
      .select()
      .from(imports)
      .where(eq(imports.id, importId));
    expect(row).toMatchObject({ garminActivityId: "20123", status: "pending" });
    expect(row?.r2Key.endsWith(".fit")).toBe(true);

    await handleImportsBatch(
      batchOf("dialed-imports", [
        fakeMessage("m", { type: "import", importId }),
      ]),
      {
        db: primaryCoreDb(),
        importBucket: env.IMPORTS,
        captureException: ignoreException,
        owe: oweInCore,
        runnerTimeZone: inUtc,
        oweFileDelete: oweImportFileDeleteInCore,
        attachObservation: weatherLater,
        logParse: unlogged,
      },
    );
    const [run] = await primaryCoreDb()
      .select()
      .from(runs)
      .innerJoin(imports, eq(imports.runId, runs.id))
      .where(eq(imports.id, importId));
    expect(run?.runs).toMatchObject({
      source: "garmin",
      deviceName: "Garmin",
      rpe: 2,
      effort: "easy",
      effortSource: "watch",
    });
  });

  it("returns the import already made for the activity and fetches nothing", async () => {
    const userId = newUlid();
    const stub = garminStub({});
    const { deps } = importDeps(userId, stub);
    const first = await importGarminActivity(deps(), userId, {
      activityId: "7",
      idempotencyKey: newUlid(),
    });

    const again = await importGarminActivity(deps(), userId, {
      activityId: "7",
      idempotencyKey: newUlid(),
    });

    expect(again).toEqual(first);
    expect(stub.downloads).toHaveLength(1);
  });

  it("answers a race with the import that won it", async () => {
    const userId = newUlid();
    const stub = garminStub({});
    const { deps } = importDeps(userId, stub);

    const [one, two] = await Promise.all([
      importGarminActivity(deps(), userId, {
        activityId: "8",
        idempotencyKey: newUlid(),
      }),
      importGarminActivity(deps(), userId, {
        activityId: "8",
        idempotencyKey: newUlid(),
      }),
    ]);

    expect(one).toEqual(two);
    const rows = await primaryCoreDb()
      .select({ id: imports.id })
      .from(imports)
      .where(eq(imports.userId, userId));
    expect(rows).toHaveLength(1);
  });

  it("says Garmin didn't answer, writes nothing, and reports the step", async () => {
    const userId = newUlid();
    const reported = reports();

    const result = await importGarminActivity(
      {
        db: primaryCoreDb(),
        config: configFor(userId),
        report: reported.report,
        fetchImpl: downloadFails,
        importBucket: env.IMPORTS,
        queue: queue(),
      },
      userId,
      { activityId: "9", idempotencyKey: newUlid() },
    );

    expect(result).toEqual({ status: "unreachable" });
    expect(reported.seen[0]?.context).toEqual({
      surface: "garmin-download",
      userId,
      reason: "download: HTTP 500",
    });
    const rows = await primaryCoreDb()
      .select()
      .from(imports)
      .where(eq(imports.userId, userId));
    expect(rows).toEqual([]);
  });

  it("lets a failure that is not a race or Garmin's through", async () => {
    const userId = newUlid();
    const stub = garminStub({ fit: new ArrayBuffer(0) });
    const { deps } = importDeps(userId, stub);
    // An empty file is refused by the upload rule itself, not a race: the
    // refusal itself comes back, and no import answers the press's key.
    await expect(
      importGarminActivity(deps(), userId, {
        activityId: "10",
        idempotencyKey: newUlid(),
      }),
    ).rejects.toBeInstanceOf(ImportUploadError);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });
});

/**
A runner with an account, so their runs can be deleted as a runner would.
*/
async function garminRunner(): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, true);
  return userId;
}

/**
The run an import made, as the parse would link it, then deleted.
*/
async function runDeleted(userId: string, importId: string): Promise<void> {
  const run = await createManualRun(primaryCoreDb(), userId, {
    title: "Garmin run",
    startedAt: nowSeconds() - 3600,
    durationS: 2400,
    distanceM: 7000,
    indoor: false,
  });
  await primaryCoreDb()
    .update(imports)
    .set({ runId: run.id })
    .where(eq(imports.id, importId));
  await deleteRun(primaryCoreDb(), userId, run.id, ignoreException, vi.fn());
}

function startedId(result: Awaited<ReturnType<typeof importGarminActivity>>) {
  if (result?.status !== "started") throw new Error("not started");
  return result.importId;
}

describe("importGarminActivity, keyed (#1409, design 325)", () => {
  it("answers a repeat of a press with its import, before it looks for the activity", async () => {
    const userId = await garminRunner();
    const stub = garminStub({});
    const { deps } = importDeps(userId, stub);
    const press = { activityId: "31", idempotencyKey: newUlid() };
    const first = startedId(await importGarminActivity(deps(), userId, press));
    await primaryCoreDb()
      .update(imports)
      .set({ garminActivityId: sql`NULL` })
      .where(eq(imports.id, first));

    const again = await importGarminActivity(deps(), userId, press);

    expect(again).toEqual({ status: "started", importId: first });
    expect(stub.downloads).toHaveLength(1);
  });

  it("refuses a late copy of a press after its run's Delete, and fetches nothing", async () => {
    const userId = await garminRunner();
    const stub = garminStub({});
    const { deps } = importDeps(userId, stub);
    const press = { activityId: "32", idempotencyKey: newUlid() };
    const first = startedId(await importGarminActivity(deps(), userId, press));
    await runDeleted(userId, first);

    await expect(
      importGarminActivity(deps(), userId, press),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(stub.downloads).toHaveLength(1);
    expect(
      await primaryCoreDb()
        .select({ id: imports.id })
        .from(imports)
        .where(eq(imports.userId, userId)),
    ).toStrictEqual([]);
  });

  it("keeps the key of a press the activity answered, so a late copy of it after the run's Delete is refused", async () => {
    const userId = await garminRunner();
    const stub = garminStub({});
    const { deps } = importDeps(userId, stub);
    const first = startedId(
      await importGarminActivity(deps(), userId, {
        activityId: "33",
        idempotencyKey: newUlid(),
      }),
    );
    const other = { activityId: "33", idempotencyKey: newUlid() };
    expect(await importGarminActivity(deps(), userId, other)).toEqual({
      status: "started",
      importId: first,
    });
    await runDeleted(userId, first);

    await expect(
      importGarminActivity(deps(), userId, other),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(stub.downloads).toHaveLength(1);
  });

  it("keeps both keys of a race, naming the import that won it", async () => {
    const userId = await garminRunner();
    const stub = garminStub({});
    const { deps } = importDeps(userId, stub);
    const keys = [newUlid(), newUlid()];

    const [one] = await Promise.all(
      keys.map((idempotencyKey) =>
        importGarminActivity(deps(), userId, {
          activityId: "34",
          idempotencyKey,
        }),
      ),
    );

    const winner = startedId(one);
    const kept = await keyRowsOf(userId);
    expect(new Set(kept.map((row) => row.key))).toStrictEqual(new Set(keys));
    expect(kept.map((row) => row.targetId)).toStrictEqual([winner, winner]);
  });
});
