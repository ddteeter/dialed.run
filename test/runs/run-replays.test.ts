import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";

import { idempotencyKeys, runs } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  deleteRun,
  deleteRuns,
  deleteRunsThrough,
} from "../../src/modules/feed";
import { createManualRun } from "../../src/modules/runs/service";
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

const draft = {
  title: "Riverside loop",
  startedAt: nowSeconds() - 3600,
  durationS: 2400,
  distanceM: 7000,
  indoor: true,
} as const;

async function runsOf(userId: string) {
  return db()
    .select({ id: runs.id })
    .from(runs)
    .where(eq(runs.userId, userId));
}

describe("a run logged by hand, keyed", () => {
  it("keeps its key in a row of its own, of kind run, naming the run", async () => {
    const userId = await runner();
    const key = newUlid();

    const made = await createManualRun(db(), userId, draft, key);

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "run", key, targetId: made.id },
    ]);
  });

  it("answers a repeat with the run the first made", async () => {
    const userId = await runner();
    const key = newUlid();
    const first = await createManualRun(db(), userId, draft, key);

    const again = await createManualRun(db(), userId, draft, key);

    expect(again).toStrictEqual(first);
    expect(await runsOf(userId)).toStrictEqual([{ id: first.id }]);
  });

  it("refuses a late copy after the run's Delete, and logs nothing", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createManualRun(db(), userId, draft, key);
    await deleteRun(db(), userId, made.id, quiet, purgeNothing);

    await expect(
      createManualRun(db(), userId, draft, key),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await runsOf(userId)).toStrictEqual([]);
  });

  it("refuses a late copy of a run made before the deploy, its key only on its row, after its Delete", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createManualRun(db(), userId, draft, key);
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));
    await deleteRun(db(), userId, made.id, quiet, purgeNothing);

    await expect(
      createManualRun(db(), userId, draft, key),
    ).rejects.toStrictEqual(changedSinceLoaded());

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "run", key, targetId: made.id },
    ]);
  });

  it("answers a run made before the deploy by the key on its row", async () => {
    const userId = await runner();
    const key = newUlid();
    const made = await createManualRun(db(), userId, draft, key);
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));

    const again = await createManualRun(db(), userId, draft, key);

    expect(again).toStrictEqual(made);
    expect(await runsOf(userId)).toStrictEqual([{ id: made.id }]);
  });

  it("answers the run a copy of the same press logged while it was on its way", async () => {
    const userId = await runner();
    const key = newUlid();
    let twin = "";
    const window = beforeNextWriteBatch(async () => {
      const made = await createManualRun(db(), userId, draft, key);
      twin = made.id;
    });

    const answered = await createManualRun(db(), userId, draft, key);

    expect(window.fired()).toBe(true);
    expect(answered.id).toBe(twin);
    expect(await runsOf(userId)).toStrictEqual([{ id: twin }]);
  });

  it("keeps a key to its runner", async () => {
    const userId = await runner();
    const other = await runner();
    const key = newUlid();
    const theirs = await createManualRun(db(), other, draft, key);

    const mine = await createManualRun(db(), userId, draft, key);

    expect(mine.id).not.toBe(theirs.id);
  });
});

describe("deleting runs keeps their keys, but never for the purge", () => {
  it("keeps the keys of the runs named, and only theirs", async () => {
    const userId = await runner();
    const gone = await createManualRun(db(), userId, draft, newUlid());
    const stays = await createManualRun(db(), userId, draft, newUlid());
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
    const bare = await createManualRun(db(), userId, draft);

    await deleteRuns(db(), userId, [bare.id], quiet, purgeNothing);

    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("keeps no key when every run goes, as the purge asks", async () => {
    const userId = await runner();
    await createManualRun(db(), userId, draft, newUlid());
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));

    await deleteRuns(db(), userId, "all", quiet, purgeNothing);

    expect(await runsOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("keeps no key when the purge deletes a page of runs", async () => {
    const userId = await runner();
    const made = await createManualRun(db(), userId, draft, newUlid());
    await db()
      .delete(idempotencyKeys)
      .where(eq(idempotencyKeys.userId, userId));

    await deleteRunsThrough(db(), userId, made.id, quiet, purgeNothing);

    expect(await runsOf(userId)).toStrictEqual([]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });
});
