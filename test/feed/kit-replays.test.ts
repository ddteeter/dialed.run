import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  entryTags,
  idempotencyKeys,
  outfitEntries,
  outfitEntryItems,
  runConditions,
  runs,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { ForbiddenError, NotFoundError } from "../../src/lib/errors";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  attachKit,
  entryDetailForViewer,
  getEntryDetail,
  judgeKit,
  submitVerdict,
} from "../../src/modules/feed/entries/entries";
import { retractEntry } from "../../src/modules/feed/entries/retract";
import { purgePublicPages } from "../../src/modules/ops/public-web";
import { beforeNextRead } from "../before-next-read";
import { beforeNextWriteBatch } from "../before-write-batch";
import {
  keyRowsOf,
  makeEntry,
  makeItem,
  makeRun,
  makeVerifiedUser,
  resetTables,
  revisionOf,
} from "./helpers";

/**
 * Design 321 (#1404): what a late duplicate of a kit's press can and
 * cannot do. A create is keyed by a row that outlives what it made; a
 * save is held to the revision its screen loaded.
 */

function core() {
  return primaryCoreDb();
}

function quiet(): void {
  /*
   * Retract reports what it could not reach; nothing here is.
   */
}

async function entriesOn(runId: string) {
  const rows = await core()
    .select({ id: outfitEntries.id, verdict: outfitEntries.verdict })
    .from(outfitEntries)
    .where(eq(outfitEntries.runId, runId));
  return rows.map((row) => ({ id: row.id, verdict: row.verdict ?? undefined }));
}

async function aRun() {
  const userId = await makeVerifiedUser();
  const runId = await makeRun({ userId });
  return { userId, runId };
}

async function savedTwice() {
  const userId = await makeVerifiedUser();
  const runId = await makeRun({ userId });
  const itemId = await makeItem({ userId });
  const entryId = await attachKit({
    userId,
    runId,
    itemIds: [itemId],
    idempotencyKey: newUlid(),
  });
  const shared = {
    userId,
    entryId,
    verdict: 1,
    audience: "runners",
    tags: ["hands_cold"],
    itemFlags: [{ itemId, flag: "too_much" }],
    effort: "steady",
    seenRevision: 0,
  } as const;
  await submitVerdict(shared, purgePublicPages);
  const last = {
    userId,
    entryId,
    verdict: -1,
    audience: "private",
    tags: [],
    // A flag left out keeps its value; one sent with none clears it.
    itemFlags: [{ itemId }],
    effort: "easy",
    seenRevision: 1,
  } as const;
  await submitVerdict(last, purgePublicPages);
  return { userId, runId, entryId, shared, last };
}

async function savedOnce() {
  const userId = await makeVerifiedUser();
  const runId = await makeRun({ userId });
  const itemId = await makeItem({ userId });
  const entryId = await attachKit({
    userId,
    runId,
    itemIds: [itemId],
    idempotencyKey: newUlid(),
  });
  const press = {
    userId,
    entryId,
    verdict: 1,
    audience: "runners",
    tags: ["hands_cold", "chafed"],
    itemFlags: [{ itemId, flag: "too_much" }],
    effort: "steady",
    seenRevision: 0,
  } as const;
  await submitVerdict(press, purgePublicPages);
  return { runId, entryId, itemId, press };
}

async function stateOf(entryId: string, runId: string) {
  const [entry] = await core()
    .select({
      verdict: outfitEntries.verdict,
      audience: outfitEntries.audience,
      revision: outfitEntries.revision,
    })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  const tags = await core()
    .select({ tag: entryTags.tag })
    .from(entryTags)
    .where(eq(entryTags.entryId, entryId));
  const flags = await core()
    .select({ flag: outfitEntryItems.flag })
    .from(outfitEntryItems)
    .where(eq(outfitEntryItems.entryId, entryId));
  const [run] = await core()
    .select({ effort: runs.effort })
    .from(runs)
    .where(eq(runs.id, runId));
  const [copy] = await core()
    .select({ verdict: runConditions.verdict })
    .from(runConditions)
    .where(eq(runConditions.runId, runId));
  return {
    entry,
    tags,
    flags: flags.map((row) => row.flag ?? undefined),
    effort: run?.effort,
    copy,
  };
}

async function aKit() {
  const { userId, runId } = await aRun();
  const entryId = await attachKit({
    userId,
    runId,
    itemIds: [],
    idempotencyKey: newUlid(),
  });
  return { userId, runId, entryId };
}

async function aRevisedKit() {
  const userId = await makeVerifiedUser();
  const runId = await makeRun({ userId });
  const entryId = await makeEntry({ userId, runId, audience: "runners" });
  await core()
    .update(outfitEntries)
    .set({ revision: 3 })
    .where(eq(outfitEntries.id, entryId));
  return { userId, entryId };
}

/**
 * How many reads of the key table a call sends: a read is billed, and a
 * press that made its kit has its answer without one more.
 */
function keyReads(): { count: () => number } {
  const binding = env.DIALED_CORE;
  const prepare = binding.prepare.bind(binding);
  let count = 0;
  vi.spyOn(binding, "prepare").mockImplementation((query) => {
    if (/^select .*from "idempotency_keys"/u.test(query)) count += 1;
    return prepare(query);
  });
  return { count: () => count };
}

beforeEach(async () => {
  await resetTables();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("attachKit's key", () => {
  it("answers a repeat with the first entry and makes no second one", async () => {
    const { userId, runId } = await aRun();
    const press = { userId, runId, itemIds: [], idempotencyKey: newUlid() };

    const first = await attachKit(press);
    const again = await attachKit(press);

    expect(again).toBe(first);
    expect(await entriesOn(runId)).toStrictEqual([
      { id: first, verdict: undefined },
    ]);
  });

  it("writes the key's row, of kind entry, naming the entry", async () => {
    const { userId, runId } = await aRun();
    const idempotencyKey = newUlid();

    const entryId = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey,
    });

    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "entry", key: idempotencyKey, targetId: entryId },
    ]);
  });

  it("makes nothing when it repeats after a Retract, and answers the retracted id", async () => {
    const { userId, runId } = await aRun();
    const press = { userId, runId, itemIds: [], idempotencyKey: newUlid() };
    const entryId = await attachKit(press);
    await retractEntry(core(), userId, entryId, quiet, purgePublicPages);

    const again = await attachKit(press);

    expect(again).toBe(entryId);
    expect(await entriesOn(runId)).toStrictEqual([]);
  });

  it("answers a repeat with the entry it made after the run itself is deleted", async () => {
    const { userId, runId } = await aRun();
    const press = { userId, runId, itemIds: [], idempotencyKey: newUlid() };
    const entryId = await attachKit(press);
    await retractEntry(core(), userId, entryId, quiet, purgePublicPages);
    await core().delete(runs).where(eq(runs.id, runId));

    expect(await attachKit(press)).toBe(entryId);
  });

  it("reads its key once for a press that makes the kit", async () => {
    const { userId, runId } = await aRun();
    const reads = keyReads();

    const entryId = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey: newUlid(),
    });

    expect(reads.count()).toBe(1);
    expect(await entriesOn(runId)).toStrictEqual([
      { id: entryId, verdict: undefined },
    ]);
  });

  it("keeps a key to its runner: another runner's same key makes their own kit", async () => {
    const one = await aRun();
    const two = await aRun();
    const idempotencyKey = newUlid();

    const first = await attachKit({ ...one, itemIds: [], idempotencyKey });
    const second = await attachKit({ ...two, itemIds: [], idempotencyKey });

    expect(second).not.toBe(first);
    expect(await entriesOn(two.runId)).toStrictEqual([
      { id: second, verdict: undefined },
    ]);
  });

  it("keeps a key to its kind: a photo's key does not answer an attach", async () => {
    const { userId, runId } = await aRun();
    const idempotencyKey = newUlid();
    await core().insert(idempotencyKeys).values({
      userId,
      kind: "entry_photo",
      idempotencyKey,
      targetId: "a-photo-key",
      createdAt: nowSeconds(),
    });

    const entryId = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey,
    });

    expect(entryId).not.toBe("a-photo-key");
    expect(await entriesOn(runId)).toStrictEqual([
      { id: entryId, verdict: undefined },
    ]);
  });

  it("answers the racing copy's entry when the key is taken between its read and its batch", async () => {
    const { userId, runId } = await aRun();
    const idempotencyKey = newUlid();
    const racer = newUlid();
    const window = beforeNextWriteBatch(() =>
      core().insert(idempotencyKeys).values({
        userId,
        kind: "entry",
        idempotencyKey,
        targetId: racer,
        createdAt: nowSeconds(),
      }),
    );

    const answered = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey,
    });

    expect(window.fired()).toBe(true);
    expect(answered).toBe(racer);
    expect(await entriesOn(runId)).toStrictEqual([]);
  });

  it("still says the run is gone when it was deleted in that window", async () => {
    const { userId, runId } = await aRun();
    const idempotencyKey = newUlid();
    const window = beforeNextWriteBatch(() =>
      core().delete(runs).where(eq(runs.id, runId)),
    );

    await expect(
      attachKit({ userId, runId, itemIds: [], idempotencyKey }),
    ).rejects.toThrow(new NotFoundError("run not found"));

    expect(window.fired()).toBe(true);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("answers A2 pressed again by a new key with the run's entry, and keeps that key naming it", async () => {
    const { userId, runId } = await aRun();
    const first = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey: newUlid(),
    });
    const later = { userId, runId, itemIds: [], idempotencyKey: newUlid() };

    expect(await attachKit(later)).toBe(first);
    expect(await revisionOf(first)).toBe(0);
    expect(await keyRowsOf(userId)).toContainEqual({
      kind: "entry",
      key: later.idempotencyKey,
      targetId: first,
    });

    // So a late duplicate of that press, after a Retract, makes nothing.
    await retractEntry(core(), userId, first, quiet, purgePublicPages);
    expect(await attachKit(later)).toBe(first);
    expect(await entriesOn(runId)).toStrictEqual([]);
  });

  it("answers A2 pressed again over a kit with it before checking the pieces, which it adds to nothing", async () => {
    const { userId, runId } = await aRun();
    const first = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey: newUlid(),
    });
    const strangers = await makeItem({ userId: await makeVerifiedUser() });

    expect(
      await attachKit({
        userId,
        runId,
        itemIds: [strangers],
        idempotencyKey: newUlid(),
      }),
    ).toBe(first);
    expect(await entriesOn(runId)).toStrictEqual([
      { id: first, verdict: undefined },
    ]);
  });

  it("answers A2 with the kit another tab made by another key while its batch waited, and keeps its key naming it", async () => {
    const { userId, runId } = await aRun();
    const idempotencyKey = newUlid();
    let other = "";
    const window = beforeNextWriteBatch(async () => {
      other = await makeEntry({ userId, runId });
    });

    const answered = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey,
    });

    expect(window.fired()).toBe(true);
    expect(answered).toBe(other);
    expect(await entriesOn(runId)).toStrictEqual([
      { id: other, verdict: undefined },
    ]);
    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "entry", key: idempotencyKey, targetId: other },
    ]);
  });

  it("refuses a judged create when another tab made a kit while its batch waited, and keeps no key", async () => {
    const { userId, runId } = await aRun();
    const idempotencyKey = newUlid();
    let other = "";
    beforeNextWriteBatch(async () => {
      other = await makeEntry({ userId, runId });
    });

    await expect(
      attachKit({ userId, runId, itemIds: [], verdict: 1, idempotencyKey }),
    ).rejects.toThrow(changedSinceLoaded());

    expect(await entriesOn(runId)).toStrictEqual([
      { id: other, verdict: undefined },
    ]);
    expect(await keyRowsOf(userId)).toStrictEqual([]);
  });

  it("answers the kit its key names, not a newer one on the run, when a copy took the key after its read", async () => {
    // A copy of this press made kit A and took the key; the runner
    // retracted A and made B. This press read no key, then found B.
    const { userId, runId } = await aRun();
    const newer = await makeEntry({ userId, runId });
    const idempotencyKey = newUlid();
    const retracted = newUlid();
    const window = beforeNextRead(/from "outfit_entries"/u, () =>
      core().insert(idempotencyKeys).values({
        userId,
        kind: "entry",
        idempotencyKey,
        targetId: retracted,
        createdAt: nowSeconds(),
      }),
    );

    const answered = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey,
    });

    expect(window.fired()).toBe(true);
    expect(answered).toBe(retracted);
    expect(await entriesOn(runId)).toStrictEqual([
      { id: newer, verdict: undefined },
    ]);
    expect(await keyRowsOf(userId)).toStrictEqual([
      { kind: "entry", key: idempotencyKey, targetId: retracted },
    ]);
  });

  it("refuses a judged create over a run that has an entry, and writes nothing", async () => {
    // The old path wrote the verdict on the existing entry by its bare id;
    // a backlog row over a kit is judgeKit's now (design 321).
    const { userId, runId } = await aRun();
    const entryId = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey: newUlid(),
      verdict: -1,
    });
    const idempotencyKey = newUlid();

    await expect(
      attachKit({ userId, runId, itemIds: [], idempotencyKey, verdict: 2 }),
    ).rejects.toThrow(changedSinceLoaded());

    expect(await entriesOn(runId)).toStrictEqual([
      { id: entryId, verdict: -1 },
    ]);
    const keyed = await keyRowsOf(userId);
    expect(keyed.map((row) => row.key)).not.toContain(idempotencyKey);
  });

  it("answers a judged create with the entry a copy of the same press made since its key was read", async () => {
    const { userId, runId } = await aRun();
    const idempotencyKey = newUlid();
    const copy = await makeEntry({ userId, runId, verdict: 1 });
    // The copy's batch lands between this press's read of its key and its
    // read of the run's entry: the entry and its key, together.
    const window = beforeNextRead(
      /from "outfit_entries" where "outfit_entries"\."run_id" = \?/u,
      () =>
        core().insert(idempotencyKeys).values({
          userId,
          kind: "entry",
          idempotencyKey,
          targetId: copy,
          createdAt: nowSeconds(),
        }),
    );

    const answered = await attachKit({
      userId,
      runId,
      itemIds: [],
      idempotencyKey,
      verdict: -2,
    });

    expect(window.fired()).toBe(true);
    expect(answered).toBe(copy);
    expect(await entriesOn(runId)).toStrictEqual([{ id: copy, verdict: 1 }]);
    expect(await revisionOf(copy)).toBe(0);
  });
});

describe("submitVerdict, held to the revision A3 loaded", () => {
  it("lands each save on its revision and bumps it", async () => {
    const { entryId, runId } = await savedTwice();

    expect(await stateOf(entryId, runId)).toStrictEqual({
      entry: { verdict: -1, audience: "private", revision: 2 },
      tags: [],
      flags: [undefined],
      effort: "easy",
      copy: { verdict: -1 },
    });
  });

  it("refuses a late duplicate of a SHARED save after a PRIVATE one, and writes nothing", async () => {
    const { entryId, runId, shared } = await savedTwice();
    const before = await stateOf(entryId, runId);

    await expect(submitVerdict(shared, purgePublicPages)).rejects.toThrow(
      changedSinceLoaded(),
    );

    expect(await stateOf(entryId, runId)).toStrictEqual(before);
  });

  it("answers a retry of the save that landed, its answer lost, as saved, and writes nothing more", async () => {
    const { entryId, runId, last } = await savedTwice();
    const before = await stateOf(entryId, runId);

    await expect(
      submitVerdict(last, purgePublicPages),
    ).resolves.toBeUndefined();

    expect(await stateOf(entryId, runId)).toStrictEqual(before);
  });

  it("answers a retry that asks no effort as saved, whatever effort the run has", async () => {
    const { entryId, runId, press } = await savedOnce();
    const before = await stateOf(entryId, runId);

    await expect(
      submitVerdict({ ...press, effort: undefined }, purgePublicPages),
    ).resolves.toBeUndefined();

    expect(await stateOf(entryId, runId)).toStrictEqual(before);
  });

  it.each([
    ["verdict", { verdict: 2 }],
    ["audience", { audience: "private" }],
    ["a tag fewer", { tags: ["hands_cold"] }],
    ["another tag", { tags: ["hands_cold", "sleeves_damp"] }],
    ["effort", { effort: "easy" }],
  ] as const)(
    "refuses a stale save whose %s differs from what the kit holds",
    async (_differs, change) => {
      const { entryId, runId, press } = await savedOnce();
      const before = await stateOf(entryId, runId);

      await expect(
        submitVerdict({ ...press, ...change }, purgePublicPages),
      ).rejects.toThrow(changedSinceLoaded());

      expect(await stateOf(entryId, runId)).toStrictEqual(before);
    },
  );

  it.each([
    ["another flag", "not_enough"],
    ["no flag", undefined],
  ] as const)(
    "refuses a stale save whose piece has %s",
    async (_differs, flag) => {
      const { entryId, runId, itemId, press } = await savedOnce();
      const before = await stateOf(entryId, runId);

      await expect(
        submitVerdict(
          { ...press, itemFlags: [{ itemId, flag }] },
          purgePublicPages,
        ),
      ).rejects.toThrow(changedSinceLoaded());

      expect(await stateOf(entryId, runId)).toStrictEqual(before);
    },
  );

  it("refuses a stale save that differs on one of two pieces' flags", async () => {
    const userId = await makeVerifiedUser();
    const runId = await makeRun({ userId });
    const kept = await makeItem({ userId });
    const changed = await makeItem({ userId });
    const entryId = await attachKit({
      userId,
      runId,
      itemIds: [kept, changed],
      idempotencyKey: newUlid(),
    });
    const press = {
      userId,
      entryId,
      verdict: 1,
      audience: "runners",
      tags: [],
      itemFlags: [
        { itemId: kept, flag: "too_much" },
        { itemId: changed, flag: "too_much" },
      ],
      seenRevision: 0,
    } as const;
    await submitVerdict(press, purgePublicPages);
    const before = await stateOf(entryId, runId);

    await expect(
      submitVerdict(
        {
          ...press,
          itemFlags: [
            { itemId: kept, flag: "too_much" },
            { itemId: changed, flag: "not_enough" },
          ],
        },
        purgePublicPages,
      ),
    ).rejects.toThrow(changedSinceLoaded());

    expect(await stateOf(entryId, runId)).toStrictEqual(before);
  });

  it("refuses a save whose kit was retracted after it was read", async () => {
    const { entryId, press } = await savedOnce();
    const window = beforeNextWriteBatch(() =>
      retractEntry(core(), press.userId, entryId, quiet, purgePublicPages),
    );

    await expect(
      submitVerdict(
        { ...press, verdict: 2, seenRevision: 1 },
        purgePublicPages,
      ),
    ).rejects.toThrow(changedSinceLoaded());

    expect(window.fired()).toBe(true);
  });

  it("tells the edge nothing for a refused save", async () => {
    const { shared } = await savedTwice();
    const purge = vi.fn(purgePublicPages);

    await expect(submitVerdict(shared, purge)).rejects.toThrow(
      changedSinceLoaded(),
    );

    expect(purge).not.toHaveBeenCalled();
  });
});

describe("judgeKit: a backlog row over a kit", () => {
  it("lands on its revision, bumps it, writes the run's copy and answers the entry", async () => {
    const { userId, runId, entryId } = await aKit();

    const judged = await judgeKit({
      userId,
      entryId,
      verdict: 2,
      seenRevision: 0,
    });

    // The revision it left, which the row's next press holds.
    expect(judged).toStrictEqual({ entryId, revision: 1 });
    expect(await entriesOn(runId)).toStrictEqual([{ id: entryId, verdict: 2 }]);
    expect(await revisionOf(entryId)).toBe(1);
    const [copy] = await core()
      .select({ verdict: runConditions.verdict })
      .from(runConditions)
      .where(eq(runConditions.runId, runId));
    expect(copy?.verdict).toBe(2);
  });

  it("answers the revision it left from a later one too", async () => {
    const { userId, entryId } = await aKit();
    const first = await judgeKit({
      userId,
      entryId,
      verdict: 2,
      seenRevision: 0,
    });

    const second = await judgeKit({
      userId,
      entryId,
      verdict: -1,
      seenRevision: first.revision,
    });

    expect(second).toStrictEqual({ entryId, revision: 2 });
    expect(await revisionOf(entryId)).toBe(2);
  });

  it("refuses a stale one and writes nothing", async () => {
    const { userId, runId, entryId } = await aKit();
    await judgeKit({ userId, entryId, verdict: 2, seenRevision: 0 });

    await expect(
      judgeKit({ userId, entryId, verdict: -2, seenRevision: 0 }),
    ).rejects.toThrow(changedSinceLoaded());

    expect(await entriesOn(runId)).toStrictEqual([{ id: entryId, verdict: 2 }]);
    expect(await revisionOf(entryId)).toBe(1);
    const [copy] = await core()
      .select({ verdict: runConditions.verdict })
      .from(runConditions)
      .where(eq(runConditions.runId, runId));
    expect(copy?.verdict).toBe(2);
  });

  it("answers a retry of a judgement that landed, its answer lost, with the revision that holds it", async () => {
    const { userId, entryId } = await aKit();
    await judgeKit({ userId, entryId, verdict: 2, seenRevision: 0 });
    // Moved on since by a write that kept the verdict (Change pieces).
    await core()
      .update(outfitEntries)
      .set({ revision: 3 })
      .where(eq(outfitEntries.id, entryId));

    expect(
      await judgeKit({ userId, entryId, verdict: 2, seenRevision: 0 }),
    ).toStrictEqual({ entryId, revision: 3 });
    expect(await revisionOf(entryId)).toBe(3);
  });

  it("answers the revision it left, not a later judgement's that lands before the answer", async () => {
    const { userId, entryId } = await aKit();
    // Read only for a judgement that wrote nothing.
    const window = beforeNextRead(/^select "verdict", "revision" from/u, () =>
      judgeKit({ userId, entryId, verdict: 2, seenRevision: 1 }),
    );

    expect(
      await judgeKit({ userId, entryId, verdict: 2, seenRevision: 0 }),
    ).toStrictEqual({ entryId, revision: 1 });
    expect(window.fired()).toBe(false);
  });

  it("refuses one whose kit was retracted after it was read", async () => {
    const { userId, entryId } = await aKit();
    const window = beforeNextWriteBatch(() =>
      retractEntry(core(), userId, entryId, quiet, purgePublicPages),
    );

    await expect(
      judgeKit({ userId, entryId, verdict: 2, seenRevision: 0 }),
    ).rejects.toThrow(changedSinceLoaded());

    expect(window.fired()).toBe(true);
  });

  it("forbids another runner's entry", async () => {
    const { entryId, runId } = await aKit();
    const stranger = await makeVerifiedUser();

    await expect(
      judgeKit({ userId: stranger, entryId, verdict: 1, seenRevision: 0 }),
    ).rejects.toThrow(ForbiddenError);

    expect(await entriesOn(runId)).toStrictEqual([
      { id: entryId, verdict: undefined },
    ]);
  });

  it("says a missing entry is not found", async () => {
    const userId = await makeVerifiedUser();

    await expect(
      judgeKit({ userId, entryId: newUlid(), verdict: 1, seenRevision: 0 }),
    ).rejects.toThrow(new NotFoundError("entry not found"));
  });
});

describe("the entry's revision on its detail", () => {
  it("gives the author the revision", async () => {
    const { userId, entryId } = await aRevisedKit();

    const detail = await getEntryDetail(entryId, userId);
    const forViewer = await entryDetailForViewer(entryId, userId);

    expect(detail?.revision).toBe(3);
    expect(forViewer?.revision).toBe(3);
  });

  it("gives another viewer none", async () => {
    const { entryId } = await aRevisedKit();
    const viewer = await makeVerifiedUser();

    const detail = await getEntryDetail(entryId, viewer);
    const forViewer = await entryDetailForViewer(entryId, viewer);

    expect(detail?.id).toBe(entryId);
    expect(detail?.revision).toBeUndefined();
    expect(forViewer?.id).toBe(entryId);
    expect(forViewer?.revision).toBeUndefined();
  });
});
