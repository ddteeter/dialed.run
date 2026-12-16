import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  idempotencyKeys,
  imports,
  rateLimits,
  runs,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  deleteRun,
  deleteRuns,
  deleteRunsThrough,
} from "../../src/modules/feed";
import { createManualRun } from "../../src/modules/runs/service";
import { startFileUpload } from "../../src/modules/runs/imports/imports";
import type { ImportJob } from "../../src/modules/runs/queue-messages";
import { beforeNextWriteBatch } from "../before-write-batch";
import { addAccount, keyRowsOf } from "../feed/helpers";

/**
 * A run's create keeps its key in a row of its own that outlives the run
 * (#1409, design 325): a late copy of R1's save after the run's Delete
 * logs nothing, and is refused, since the page it came from is out of
 * date. The account purge keeps none: it forgets the runner.
 */

function db() {
  return primaryCoreDb();
}

afterEach(() => {
  vi.restoreAllMocks();
});

const quiet = vi.fn();
const purgeNothing = vi.fn();

async function runner(): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, true);
  return userId;
}

// Read when the tests run, not while the file is collected (#1844), and
// once, so a replayed key carries the same draft.
const clock = { now: 0 };
beforeEach(() => {
  clock.now = nowSeconds();
});

function aDraft() {
  return {
    title: "Riverside loop",
    startedAt: clock.now - 3600,
    durationS: 2400,
    distanceM: 7000,
    indoor: true,
  } as const;
}

async function manualRunsCounted(userId: string): Promise<number | undefined> {
  const [row] = await db()
    .select({ count: rateLimits.count })
    .from(rateLimits)
    .where(
      and(
        eq(rateLimits.kind, "manual-run-runner"),
        eq(rateLimits.subject, userId),
      ),
    );
  return row?.count;
}

async function runsOf(userId: string) {
  return db().select({ id: runs.id }).from(runs).where(eq(runs.userId, userId));
}

describe("a run logged by hand, keyed", () => {
  it("keeps its key in a row of its own, of kind run, naming the run", async () => {
    const userId = await runner();
    const key = newUlid();

    const made = await createManualRun(db(), userId, aDraft(), key);

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "run", key, targetId: made.id },
    ]);
  });

  it("answers a repeat with the run the first made", async () => {
    const userId = await runner();
    const key = newUlid();
    const first = await createManualRun(db(), userId, aDraft(), key);

    const again = await createManualRun(db(), userId, aDraft(), key);

    expect(again).toStrictEqual(first);
    expect(await runsOf(userId)).toStrictEqual([{ id: first.id }]);
  });

  it("refuses a late copy after the run's Delete, and logs nothing", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createManualRun(db(), userId, aDraft(), key);
    await deleteRun(db(), userId, made.id, quiet, purgeNothing);

    await expect(
      createManualRun(db(), userId, aDraft(), key),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await runsOf(userId)).toStrictEqual([]);
  });

  it("counts a late copy after the run's Delete against nothing, since its key's row answers it first", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createManualRun(db(), userId, aDraft(), key);
    await deleteRun(db(), userId, made.id, quiet, purgeNothing);

    await expect(
      createManualRun(db(), userId, aDraft(), key),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await manualRunsCounted(userId)).toBe(1);
  });

  it("refuses a late copy of a run made before the deploy, its key only on its row, after its Delete", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createManualRun(db(), userId, aDraft(), key);
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));
    await deleteRun(db(), userId, made.id, quiet, purgeNothing);

    await expect(
      createManualRun(db(), userId, aDraft(), key),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "run", key, targetId: made.id },
    ]);
  });

  it("answers a run made before the deploy by the key on its row", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createManualRun(db(), userId, aDraft(), key);
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));

    const again = await createManualRun(db(), userId, aDraft(), key);

    expect(again).toStrictEqual(made);
    expect(await runsOf(userId)).toStrictEqual([{ id: made.id }]);
  });

  it("answers the run a copy of the same press logged while it was on its way", async () => {
    const userId = await runner();
    const key = newUlid();
    let twin = "";
    const window = beforeNextWriteBatch(async () => {
      const made = await createManualRun(db(), userId, aDraft(), key);
      twin = made.id;
    });

    const answered = await createManualRun(db(), userId, aDraft(), key);

    expect(window.fired()).toBe(true);
    expect(answered.id).toBe(twin);
    expect(await runsOf(userId)).toStrictEqual([{ id: twin }]);
  });

  it("keeps a key to its runner", async () => {
    const userId = await runner();
    const other = await runner();
    const key = newUlid();
    const theirs = await createManualRun(db(), other, aDraft(), key);

    const mine = await createManualRun(db(), userId, aDraft(), key);

    expect(mine.id).not.toBe(theirs.id);
  });
});

describe("deleting runs keeps their keys, but never for the purge", () => {
  it("keeps the keys of the runs named, and only theirs", async () => {
    const userId = await runner();
    const gone = await createManualRun(db(), userId, aDraft(), newUlid());
    const stays = await createManualRun(db(), userId, aDraft(), newUlid());
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));

    await deleteRuns(db(), userId, [gone.id], quiet, purgeNothing);

    const kept = await keyRowsOf(userId);
    expect(kept.map((row) => row.targetId)).toStrictEqual([gone.id]);
    expect(await runsOf(userId)).toStrictEqual([{ id: stays.id }]);
  });

  it("keeps no key of a run made without one", async () => {
    const userId = await runner();
    const bare = await createManualRun(db(), userId, aDraft());

    await deleteRuns(db(), userId, [bare.id], quiet, purgeNothing);

    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("keeps no key when every run goes, as the purge asks", async () => {
    const userId = await runner();
    await createManualRun(db(), userId, aDraft(), newUlid());
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));

    await deleteRuns(db(), userId, "all", quiet, purgeNothing);

    expect(await runsOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("keeps no key when the purge deletes a page of runs", async () => {
    const userId = await runner();
    const made = await createManualRun(db(), userId, aDraft(), newUlid());
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));

    await deleteRunsThrough(db(), userId, made.id, quiet, purgeNothing);

    expect(await runsOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });
});

function fakeQueue() {
  const sent: ImportJob[] = [];
  return {
    sent,
    send: (message: ImportJob) => {
      sent.push(message);
      return Promise.resolve();
    },
  };
}

const gpx = new TextEncoder().encode("<gpx/>").buffer;

async function uploaded(
  userId: string,
  idempotencyKey: string,
  queue = fakeQueue(),
): Promise<string> {
  const started = await startFileUpload(
    db(),
    env.IMPORTS,
    queue,
    { userId, filename: "run.gpx", bytes: gpx, idempotencyKey },
    quiet,
  );
  if (!started.isStarted) throw new Error(started.refusal);
  return started.importId;
}

async function importsOf(userId: string) {
  return db()
    .select({ id: imports.id })
    .from(imports)
    .where(eq(imports.userId, userId));
}

async function storedFilesOf(userId: string): Promise<number> {
  const listed = await env.IMPORTS.list({ prefix: `imports/${userId}/` });
  return listed.objects.length;
}

/**
The run an upload made, as the parse would link it.
*/
async function linkedRun(userId: string, importId: string): Promise<string> {
  const run = await createManualRun(db(), userId, aDraft());
  await db()
    .update(imports)
    .set({ runId: run.id })
    .where(eq(imports.id, importId));
  return run.id;
}

describe("a run file's upload, keyed", () => {
  it("keeps its key in a row of its own, of kind run_import, naming the import", async () => {
    const userId = await runner();
    const key = newUlid();

    const importId = await uploaded(userId, key);

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "run_import", key, targetId: importId },
    ]);
  });

  it("answers a repeat with the import the first started, storing and sending nothing more", async () => {
    const userId = await runner();
    const key = newUlid();
    const queue = fakeQueue();
    const first = await uploaded(userId, key, queue);

    const again = await uploaded(userId, key, queue);

    expect(again).toBe(first);
    expect(await importsOf(userId)).toStrictEqual([{ id: first }]);
    expect(queue.sent).toHaveLength(1);
    expect(await storedFilesOf(userId)).toBe(1);
  });

  it("refuses a late copy after its run's Delete, and stores nothing", async () => {
    const userId = await runner();
    const key = newUlid();
    const importId = await uploaded(userId, key);
    const runId = await linkedRun(userId, importId);
    await deleteRun(db(), userId, runId, quiet, purgeNothing);
    const filesBefore = await storedFilesOf(userId);

    await expect(uploaded(userId, key)).rejects.toStrictEqual(
      changedSinceLoaded(),
    );

    expect(await importsOf(userId)).toStrictEqual([]);
    expect(await storedFilesOf(userId)).toBe(filesBefore);
  });

  it("keeps the key of an upload made before the deploy, its key only on its row, as its run goes", async () => {
    const userId = await runner();
    const key = newUlid();
    const importId = await uploaded(userId, key);
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));
    const runId = await linkedRun(userId, importId);

    await deleteRun(db(), userId, runId, quiet, purgeNothing);

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "run_import", key, targetId: importId },
    ]);
  });

  it("keeps the file of an upload whose batch landed though its answer was lost, for the retry it answers", async () => {
    const userId = await runner();
    const key = newUlid();
    const batch = env.DIALED_CORE.batch.bind(env.DIALED_CORE);
    let isLost = false;
    vi.spyOn(env.DIALED_CORE, "batch").mockImplementation(
      async (statements) => {
        const results = await batch(statements);
        // The import's batch: its key, the key's guard and the row.
        if (!isLost && statements.length === 3) {
          isLost = true;
          throw new Error("Network connection lost.");
        }
        return results;
      },
    );
    await expect(uploaded(userId, key)).rejects.toThrow(
      "Network connection lost.",
    );

    const importId = await uploaded(userId, key);

    const [row] = await db()
      .select({ r2Key: imports.r2Key })
      .from(imports)
      .where(eq(imports.id, importId));
    expect(await env.IMPORTS.head(row?.r2Key ?? "")).not.toBeNull();
    expect(await storedFilesOf(userId)).toBe(1);
  });

  it("takes back the file of an upload whose batch failed, which no row names", async () => {
    const userId = await runner();
    const batch = env.DIALED_CORE.batch.bind(env.DIALED_CORE);
    let isRefused = false;
    vi.spyOn(env.DIALED_CORE, "batch").mockImplementation(
      async (statements) => {
        // The import's batch, refused before it lands; the file was put.
        if (!isRefused && statements.length === 3) {
          isRefused = true;
          throw new Error("D1 is down.");
        }
        return batch(statements);
      },
    );

    await expect(uploaded(userId, newUlid())).rejects.toThrow("D1 is down.");

    expect(isRefused).toBe(true);
    expect(await importsOf(userId)).toStrictEqual([]);
    expect(await storedFilesOf(userId)).toBe(0);
  });

  it("answers the import a copy of the same press started while it was on its way, and takes its own file back", async () => {
    const userId = await runner();
    const key = newUlid();
    const queue = fakeQueue();
    let twin = "";
    const window = beforeNextWriteBatch(async () => {
      twin = await uploaded(userId, key, queue);
    });

    const answered = await uploaded(userId, key, queue);

    expect(window.fired()).toBe(true);
    expect(answered).toBe(twin);
    expect(await importsOf(userId)).toStrictEqual([{ id: twin }]);
    expect(queue.sent).toHaveLength(1);
    expect(await storedFilesOf(userId)).toBe(1);
  });
});
