import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  entryTags,
  outfitEntries,
  outfitEntryItems,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { purgePublicPages } from "../operator-purge";
import {
  saveBacklogRow,
  unjudgedRunCount,
  verdictBacklog,
} from "../../src/modules/feed/attach/backlog";
import {
  attachKit,
  judgeKit,
  shouldPromptForVerdict,
} from "../../src/modules/feed/entries/entries";
import { retractEntry } from "../../src/modules/feed/entries/retract";
import {
  makeEntry,
  makeItem,
  makeObservation,
  makeRun,
  makeUser,
  resetTables,
  NOW,
} from "./helpers";
import { newUlid } from "../../src/lib/ids";
import { beforeNextRead } from "../before-next-read";

/**
 * DS2's reads and its one write.
 *
 * The table itself is `test/modules/verdict-backlog.dom.test.tsx`; what
 * is here is the two things only a real D1 can answer — which runs are in
 * the backlog at all, and that a saved row lands as an ordinary entry
 * with an ordinary verdict on it. *"Verdicts saved here count exactly
 * like verdicts from the phone."*
 */
const DAY = 86_400;
const PLACE = { lat: 44.98, lng: -93.27 };

function coreDb() {
  return drizzle(env.DIALED_CORE);
}

beforeEach(async () => {
  await resetTables();
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function retire(itemId: string): Promise<void> {
  await coreDb()
    .update(wardrobeItems)
    .set({ retired: true })
    .where(eq(wardrobeItems.id, itemId));
}

/**
A run with an observation at the same place and hour.
*/
async function runAt(
  userId: string,
  startedAt: number,
  feelsLikeC: number,
): Promise<string> {
  await makeObservation({
    ...PLACE,
    startedAt,
    tempC: feelsLikeC + 2,
    feelsLikeC,
  });
  return makeRun({ userId, ...PLACE, startedAt });
}

describe("which runs are in the backlog", () => {
  it("holds the runs with no outfit, oldest first", async () => {
    const userId = await makeUser();
    const older = await runAt(userId, NOW - 3 * DAY, 3);
    const newer = await runAt(userId, NOW - DAY, 5);

    const { rows } = await verdictBacklog(userId);

    // Oldest first, which is the order the contract's own header states —
    // a backlog is worked from the end you have forgotten most.
    expect(rows.map((backlogRow) => backlogRow.runId)).toStrictEqual([
      older,
      newer,
    ]);
  });

  it("drops a run the moment it has a verdict, and keeps a kit without one", async () => {
    // The owner's ruling: DS2 and the bell count one set, runs awaiting a
    // verdict — no entry, or an entry whose verdict is null. A kit with no
    // verdict is still waiting; a judged run is done.
    const userId = await makeUser();
    const judged = await runAt(userId, NOW - 3 * DAY, 3);
    const kitOnly = await runAt(userId, NOW - 2 * DAY, 4);
    const bare = await runAt(userId, NOW - DAY, 5);
    await makeEntry({ userId, runId: judged, verdict: 0 });
    await makeEntry({ userId, runId: kitOnly });

    const { rows } = await verdictBacklog(userId);

    expect(rows.map((backlogRow) => backlogRow.runId)).toStrictEqual([
      kitOnly,
      bare,
    ]);
  });

  it("shows nobody else's runs", async () => {
    const mine = await makeUser();
    const theirs = await makeUser();
    // Different hours: an observation is keyed by place and hour bucket,
    // so two runs at the same place in the same hour are one observation
    // and the second insert is a UNIQUE violation rather than a fixture.
    await runAt(theirs, NOW - 2 * DAY, 3);
    const own = await runAt(mine, NOW - DAY, 3);

    const { rows } = await verdictBacklog(mine);
    expect(rows.map((backlogRow) => backlogRow.runId)).toStrictEqual([own]);
  });

  it("carries the conditions each row is judged against", async () => {
    const userId = await makeUser();
    await runAt(userId, NOW - DAY, 3);

    const { rows } = await verdictBacklog(userId);

    expect(rows[0]?.conditions?.feelsLikeC).toBe(3);
  });

  it("answers an empty table without asking the weather anything", async () => {
    const userId = await makeUser();

    expect(await verdictBacklog(userId)).toStrictEqual({
      rows: [],
      runnerZone: undefined,
    });
  });

  it("hands the table the runner's saved zone, for a run with none of its own (#1578)", async () => {
    const userId = await makeUser();
    await coreDb()
      .update(userProfiles)
      .set({ timeZone: "America/Chicago" })
      .where(eq(userProfiles.userId, userId));
    const other = await makeUser();
    await coreDb()
      .update(userProfiles)
      .set({ timeZone: "Asia/Tokyo" })
      .where(eq(userProfiles.userId, other));
    await runAt(userId, NOW - DAY, 5);

    const backlog = await verdictBacklog(userId);
    expect(backlog.runnerZone).toBe("America/Chicago");
  });
});

describe("how many are waiting", () => {
  it("counts what the table would show, for the feed's link", async () => {
    // The feed draws "Clear the queue ›" from a count rather than from
    // the rows: the link needs one number and the table needs everything,
    // and running the full assembly to decide whether to draw a link
    // would cost three reads and a weather round trip on every feed load.
    const userId = await makeUser();
    expect(await unjudgedRunCount(userId)).toBe(0);

    await runAt(userId, NOW - 2 * DAY, 3);
    await runAt(userId, NOW - DAY, 5);
    expect(await unjudgedRunCount(userId)).toBe(2);
  });

  it("counts every run that waits, past the fifty the table shows (#2293)", async () => {
    const userId = await makeUser();
    const other = await makeUser();
    await makeRun({ userId: other, ...PLACE, startedAt: NOW - DAY });
    for (let run = 0; run < 53; run += 1) {
      await makeRun({ userId, ...PLACE, startedAt: NOW - DAY - run });
    }

    expect(await unjudgedRunCount(userId)).toBe(53);
    // The table still shows its first fifty.
    const table = await verdictBacklog(userId);
    expect(table.rows).toHaveLength(50);
  });

  it("stops counting a run the moment it has a verdict", async () => {
    // The same rule the table follows, so the link cannot promise a row
    // the table will not show.
    const userId = await makeUser();
    const judged = await runAt(userId, NOW - 3 * DAY, 3);
    const kitOnly = await runAt(userId, NOW - 2 * DAY, 4);
    await runAt(userId, NOW - DAY, 5);
    await makeEntry({ userId, runId: judged, verdict: -1 });
    await makeEntry({ userId, runId: kitOnly });

    expect(await unjudgedRunCount(userId)).toBe(2);
  });
});

describe("what the outfit cell is offered", () => {
  it("suggests the kit worn in the nearest conditions, with its names", async () => {
    const userId = await makeUser();
    const halfZip = await makeItem({ userId, name: "Janji half-zip" });
    const tee = await makeItem({ userId, name: "Tracksmith tee" });

    // Two prior entries, one much nearer the backlog run's 3°C.
    const nearRun = await runAt(userId, NOW - 10 * DAY, 4);
    await makeEntry({
      userId,
      runId: nearRun,
      verdict: 0,
      itemIds: [halfZip],
      createdAt: NOW - 10 * DAY,
    });
    const farRun = await runAt(userId, NOW - 9 * DAY, 18);
    await makeEntry({
      userId,
      runId: farRun,
      verdict: 0,
      itemIds: [tee],
      createdAt: NOW - 9 * DAY,
    });

    await runAt(userId, NOW - DAY, 3);
    const { rows } = await verdictBacklog(userId);
    const [only] = rows;

    expect(only?.suggestion?.itemNames).toStrictEqual(["Janji half-zip"]);
    expect(only?.suggestion?.itemIds).toStrictEqual([halfZip]);
    // The day the kit was worn, so the cell can say "Same as …?" rather
    // than "a previous run".
    expect(only?.suggestion?.wornAt).toBe(NOW - 10 * DAY);
  });

  it("leaves a retired or deleted piece out of a suggestion: a new kit may not hold one (#2242)", async () => {
    const userId = await makeUser();
    const kept = await makeItem({ userId, name: "Janji half-zip" });
    const gone = await makeItem({ userId, name: "Deleted tee" });
    const old = await makeItem({ userId, name: "Retired tee" });
    const priorRun = await runAt(userId, NOW - 10 * DAY, 4);
    await makeEntry({
      userId,
      runId: priorRun,
      verdict: 0,
      itemIds: [kept, gone, old],
      createdAt: NOW - 10 * DAY,
    });
    await coreDb().delete(wardrobeItems).where(eq(wardrobeItems.id, gone));
    await retire(old);

    const runId = await runAt(userId, NOW - DAY, 3);
    const { rows } = await verdictBacklog(userId);
    const suggestion = rows[0]?.suggestion;
    expect(suggestion?.itemIds).toStrictEqual([kept]);
    expect(suggestion?.itemNames).toStrictEqual(["Janji half-zip"]);

    // What Use sends is a kit the save takes.
    await expect(
      saveBacklogRow({
        userId,
        runId,
        itemIds: suggestion?.itemIds ?? [],
        verdict: 0,
        idempotencyKey: newUlid(),
      }),
    ).resolves.toMatchObject({ revision: 0 });
  });

  it("offers nothing when every piece of the nearest kit is retired (#2242)", async () => {
    const userId = await makeUser();
    const old = await makeItem({ userId, name: "Retired tee" });
    const priorRun = await runAt(userId, NOW - 10 * DAY, 4);
    await makeEntry({
      userId,
      runId: priorRun,
      verdict: 0,
      itemIds: [old],
      createdAt: NOW - 10 * DAY,
    });
    await retire(old);
    await runAt(userId, NOW - DAY, 3);
    const { rows } = await verdictBacklog(userId);
    expect(rows[0]?.suggestion).toBeUndefined();
  });

  it("keeps a retired piece, and a deleted one's id, on the kit a run already has", async () => {
    const userId = await makeUser();
    const old = await makeItem({ userId, name: "Retired tee" });
    const gone = await makeItem({ userId, name: "Deleted tee" });
    const runId = await runAt(userId, NOW - DAY, 3);
    await makeEntry({ userId, runId, itemIds: [old, gone] });
    await coreDb().delete(wardrobeItems).where(eq(wardrobeItems.id, gone));
    await retire(old);
    const { rows } = await verdictBacklog(userId);
    expect(new Set(rows[0]?.kit?.itemIds)).toStrictEqual(new Set([old, gone]));
    expect(rows[0]?.kit?.itemNames).toStrictEqual(["Retired tee"]);
  });

  it("offers nothing when the only prior entry had an empty kit", async () => {
    // An entry with no garments is one the runner saved without attaching
    // anything, and "same as that" offers nothing.
    const userId = await makeUser();
    const priorRun = await runAt(userId, NOW - 10 * DAY, 4);
    await makeEntry({
      userId,
      runId: priorRun,
      verdict: 0,
      createdAt: NOW - 10 * DAY,
    });

    await runAt(userId, NOW - DAY, 3);
    const { rows } = await verdictBacklog(userId);

    expect(rows[0]?.suggestion).toBeUndefined();
  });

  it("offers nothing to a row whose own conditions never resolved", async () => {
    // Nothing to be near. An indoor run, or one the cron has not reached.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId, name: "Janji half-zip" });
    const priorRun = await runAt(userId, NOW - 10 * DAY, 4);
    await makeEntry({
      userId,
      runId: priorRun,
      verdict: 0,
      itemIds: [halfZip],
      createdAt: NOW - 10 * DAY,
    });

    // No observation for this one.
    await makeRun({ userId, ...PLACE, startedAt: NOW - DAY });
    const { rows } = await verdictBacklog(userId);

    expect(rows[0]?.conditions).toBeUndefined();
    expect(rows[0]?.suggestion).toBeUndefined();
  });
});

describe("the kits' reads, one list at a time (#491)", () => {
  it("keeps once the pieces of a suggested kit that is also a row's own", async () => {
    // A kit with no verdict yet is a row of its own, and it is also the
    // nearest kit to the bare run after it, so both of `kitsFor`'s lists
    // name its entry: by run, and as a suggestion.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId, name: "Janji half-zip" });
    const tee = await makeItem({ userId, name: "Tracksmith tee" });
    const kitted = await runAt(userId, NOW - 2 * DAY, 4);
    await makeEntry({
      userId,
      runId: kitted,
      itemIds: [halfZip, tee],
      createdAt: NOW - 2 * DAY,
    });
    const bare = await runAt(userId, NOW - DAY, 3);

    const { rows } = await verdictBacklog(userId);

    // In the order the items' key reads them.
    const pieces = [halfZip, tee].toSorted((a, b) => a.localeCompare(b));
    expect(
      rows.map((row) => [row.runId, row.kit?.itemIds, row.suggestion?.itemIds]),
    ).toStrictEqual([
      [kitted, pieces, undefined],
      [bare, undefined, pieces],
    ]);
  });
});

describe("a run that already has a kit", () => {
  it("carries the kit it has, with its names, and is offered no other", async () => {
    // A kit with no verdict is in the backlog (the owner's ruling), and
    // `attachKit` never replaces a kit — so the row must show the one the
    // verdict will be saved against, not a suggestion that would be
    // silently dropped.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId, name: "Janji half-zip" });
    const tee = await makeItem({ userId, name: "Tracksmith tee" });
    // A near prior entry that *would* be suggested to a bare run here.
    const nearRun = await runAt(userId, NOW - 10 * DAY, 4);
    await makeEntry({
      userId,
      runId: nearRun,
      verdict: 0,
      itemIds: [tee],
      createdAt: NOW - 10 * DAY,
    });
    const kitted = await runAt(userId, NOW - DAY, 3);
    const entryId = await makeEntry({
      userId,
      runId: kitted,
      itemIds: [halfZip],
    });
    // Changed twice since it was made: the row carries the revision as it
    // is now, which its save sends back (design 321, #1404).
    await coreDb()
      .update(outfitEntries)
      .set({ revision: 2 })
      .where(eq(outfitEntries.id, entryId));

    const { rows } = await verdictBacklog(userId);

    expect(rows).toHaveLength(1);
    expect(rows[0]?.kit).toStrictEqual({
      entryId,
      itemIds: [halfZip],
      itemNames: ["Janji half-zip"],
      revision: 2,
    });
    expect(rows[0]?.suggestion).toBeUndefined();
  });

  it("carries an entry saved with nothing on it as an empty kit", async () => {
    const userId = await makeUser();
    const kitted = await runAt(userId, NOW - DAY, 3);
    const entryId = await makeEntry({ userId, runId: kitted });

    const { rows } = await verdictBacklog(userId);

    expect(rows[0]?.kit).toStrictEqual({
      entryId,
      itemIds: [],
      itemNames: [],
      revision: 0,
    });
  });

  it("has no kit on a run with no entry", async () => {
    const userId = await makeUser();
    await runAt(userId, NOW - DAY, 3);

    const { rows } = await verdictBacklog(userId);

    expect(rows[0]?.kit).toBeUndefined();
  });

  it("carries each run's own entry's revision, not another row's", async () => {
    const userId = await makeUser();
    const older = await runAt(userId, NOW - 2 * DAY, 3);
    const newer = await runAt(userId, NOW - DAY, 3);
    const olderEntry = await makeEntry({ userId, runId: older });
    const newerEntry = await makeEntry({ userId, runId: newer });
    await coreDb()
      .update(outfitEntries)
      .set({ revision: 5 })
      .where(eq(outfitEntries.id, newerEntry));

    const { rows } = await verdictBacklog(userId);

    expect(
      rows.map((row) => [row.runId, row.kit?.entryId, row.kit?.revision]),
    ).toStrictEqual(
      expect.arrayContaining([
        [older, olderEntry, 0],
        [newer, newerEntry, 5],
      ]),
    );
    expect(rows).toHaveLength(2);
  });

  it("does not offer a kit judged between the queue's read and the kits' read (design 321)", async () => {
    // Its row's save is then a create over a run that has an entry, which
    // is refused, rather than a judgement over a verdict the table never
    // showed.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const kitted = await runAt(userId, NOW - DAY, 3);
    const entryId = await makeEntry({
      userId,
      runId: kitted,
      itemIds: [halfZip],
    });
    const window = beforeNextRead(
      /^select "run_id", "id", "revision" from "outfit_entries"/u,
      () =>
        coreDb()
          .update(outfitEntries)
          .set({ verdict: 2 })
          .where(eq(outfitEntries.id, entryId)),
    );

    const { rows } = await verdictBacklog(userId);

    expect(window.fired()).toBe(true);
    expect(rows.map((row) => row.runId)).toStrictEqual([kitted]);
    expect(rows[0]?.kit).toBeUndefined();
  });

  it("stores the verdict against the kit the row showed", async () => {
    const userId = await makeUser();
    const halfZip = await makeItem({ userId, name: "Janji half-zip" });
    const kitted = await runAt(userId, NOW - DAY, 3);
    const entryId = await makeEntry({
      userId,
      runId: kitted,
      itemIds: [halfZip],
    });
    const backlog = await verdictBacklog(userId);
    const [shown] = backlog.rows;

    // A row over a kit is judgeKit's (design 321, #1404): the verdict
    // alone, held to the revision the row carried.
    const saved = await judgeKit({
      userId,
      entryId: shown?.kit?.entryId ?? "",
      verdict: 1,
      seenRevision: shown?.kit?.revision ?? -1,
    });

    expect(saved.entryId).toBe(entryId);
    const stored = await coreDb()
      .select({ itemId: outfitEntryItems.itemId })
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, entryId));
    expect(stored.map((item) => item.itemId)).toStrictEqual(
      shown?.kit?.itemIds,
    );
    const [entry] = await coreDb()
      .select({ verdict: outfitEntries.verdict })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry?.verdict).toBe(1);
  });
});

describe("saving a row", () => {
  it("writes the verdict in the same row it creates, not after it", async () => {
    // **One transaction, because one keystroke.** This used to be
    // `attachKit` then `submitVerdict`, which left a window where the run
    // had an entry and no verdict. Reconciliation would have healed it —
    // but that is law 8c's answer for when you cannot batch, and here you
    // can: every read happens first, and a backlog row has no tags and no
    // flags, so what is left is two inserts.
    //
    // The proof is that the entry is never observable unjudged: it is
    // born with its verdict. Raised on PR #88.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const runId = await runAt(userId, NOW - DAY, 3);

    const { entryId } = await saveBacklogRow({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [halfZip],
      verdict: -1,
    });

    const [entry] = await coreDb()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry?.verdict).toBe(-1);
    // …and the kit landed with it, which is the other half of the batch.
    const items = await coreDb()
      .select({ itemId: outfitEntryItems.itemId })
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, entryId));
    expect(items.map((item) => item.itemId)).toStrictEqual([halfZip]);
  });

  it("is idempotent on a replayed Enter, and rewrites neither the kit nor the verdict", async () => {
    // Law 8b, by the row's key (design 321, #1404): a repeat answers the
    // entry the first call made and writes nothing.
    const userId = await makeUser();
    const first = await makeItem({ userId, name: "Janji half-zip" });
    const second = await makeItem({ userId, name: "Tracksmith tee" });
    const runId = await runAt(userId, NOW - DAY, 3);
    const idempotencyKey = newUlid();

    const one = await saveBacklogRow({
      idempotencyKey,
      userId,
      runId,
      itemIds: [first],
      verdict: -1,
    });
    const two = await saveBacklogRow({
      idempotencyKey,
      userId,
      runId,
      itemIds: [second],
      verdict: -1,
    });

    expect(two).toStrictEqual(one);
    const items = await coreDb()
      .select({ itemId: outfitEntryItems.itemId })
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, one.entryId));
    expect(items.map((item) => item.itemId)).toStrictEqual([first]);
  });

  it("refuses a repeat whose verdict the runner changed after its answer was lost, and writes nothing", async () => {
    // It used to write the repeat's verdict over the first, which let a
    // late duplicate undo a verdict changed since; then it answered the
    // first and the table said the new verdict was saved (design 321).
    const userId = await makeUser();
    const runId = await runAt(userId, NOW - DAY, 3);
    const idempotencyKey = newUlid();
    const one = await saveBacklogRow({
      idempotencyKey,
      userId,
      runId,
      itemIds: [],
      verdict: -1,
    });

    await expect(
      saveBacklogRow({
        idempotencyKey,
        userId,
        runId,
        itemIds: [],
        verdict: 2,
      }),
    ).rejects.toThrow(changedSinceLoaded());

    const [entry] = await coreDb()
      .select({
        verdict: outfitEntries.verdict,
        revision: outfitEntries.revision,
      })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, one.entryId));
    expect(entry).toStrictEqual({ verdict: -1, revision: 0 });
  });

  it("answers the revision the create made, not the one the kit is at now, for the row's next press (design 321)", async () => {
    const userId = await makeUser();
    const runId = await runAt(userId, NOW - DAY, 3);
    const press = {
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [],
      verdict: -1,
    };

    const made = await saveBacklogRow(press);
    expect(made).toStrictEqual({ entryId: made.entryId, revision: 0 });

    // Its pieces changed in another tab since, at the same verdict: a
    // repeat of the first press, its answer lost, still answers 0, so the
    // row's next press, over pieces it never showed, is refused.
    await coreDb()
      .update(outfitEntries)
      .set({ revision: 2 })
      .where(eq(outfitEntries.id, made.entryId));
    expect(await saveBacklogRow(press)).toStrictEqual({
      entryId: made.entryId,
      revision: 0,
    });
    await expect(
      judgeKit({ userId, entryId: made.entryId, verdict: 1, seenRevision: 0 }),
    ).rejects.toThrow(changedSinceLoaded());
  });

  it("refuses a row pressed with a new key over a run that has a kit since", async () => {
    // The row showed no kit, so its run gained one after the table
    // loaded: a judged create over it is refused, never written over it.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const runId = await runAt(userId, NOW - DAY, 3);
    const one = await saveBacklogRow({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [halfZip],
      verdict: -1,
    });

    await expect(
      saveBacklogRow({
        idempotencyKey: newUlid(),
        userId,
        runId,
        itemIds: [],
        verdict: 2,
      }),
    ).rejects.toThrow(changedSinceLoaded());

    const [entry] = await coreDb()
      .select({ verdict: outfitEntries.verdict })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, one.entryId));
    expect(entry?.verdict).toBe(-1);
  });

  it("makes nothing when a row's save repeats after its kit was retracted", async () => {
    // The key's row outlives the entry (design 321, #1404), so a late
    // duplicate after Retract does not put the kit back.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const runId = await runAt(userId, NOW - DAY, 3);
    const press = {
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [halfZip],
      verdict: 1,
    };
    const { entryId } = await saveBacklogRow(press);
    await retractEntry(
      primaryCoreDb(),
      userId,
      entryId,
      quiet,
      purgePublicPages,
    );

    const again = await saveBacklogRow(press);

    // An entry that is gone answers revision 0, which the row's next
    // press then finds gone.
    expect(again).toStrictEqual({ entryId, revision: 0 });
    expect(
      await coreDb()
        .select({ id: outfitEntries.id })
        .from(outfitEntries)
        .where(eq(outfitEntries.runId, runId)),
    ).toStrictEqual([]);
  });

  it("lands one entry with the kit and the verdict on it", async () => {
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const runId = await runAt(userId, NOW - DAY, 3);

    const { entryId } = await saveBacklogRow({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [halfZip],
      verdict: -1,
    });

    const [entry] = await coreDb()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry?.verdict).toBe(-1);
    expect(entry?.runId).toBe(runId);
    expect(entry?.audience).toBe("runners");

    const items = await coreDb()
      .select({ itemId: outfitEntryItems.itemId })
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, entryId));
    expect(items.map((item) => item.itemId)).toStrictEqual([halfZip]);
  });

  it("honours a runner who keeps their entries private", async () => {
    // The sharing default is `attachKit`'s to apply as it creates the
    // entry — the backlog neither asks for it nor carries it, which is
    // one read fewer per page and one fewer thing to keep in step.
    const quiet = await makeUser({ defaultAudience: "private" });
    const halfZip = await makeItem({ userId: quiet });
    const runId = await runAt(quiet, NOW - DAY, 3);

    const { entryId } = await saveBacklogRow({
      idempotencyKey: newUlid(),
      userId: quiet,
      runId,
      itemIds: [halfZip],
      verdict: 0,
    });

    const [entry] = await coreDb()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry?.audience).toBe("private");
  });

  it("saves the verdict and nothing else — no tags, no per-item flags", async () => {
    // "The table is the three inputs A3 leads with. Tags and per-item
    // flags stay on the sheet." A row that quietly wrote either would be
    // the table inventing signal the runner never gave it.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const runId = await runAt(userId, NOW - DAY, 3);

    const { entryId } = await saveBacklogRow({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [halfZip],
      verdict: 1,
    });

    const tags = await coreDb()
      .select()
      .from(entryTags)
      .where(eq(entryTags.entryId, entryId));
    expect(tags).toStrictEqual([]);

    const items = await coreDb()
      .select()
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, entryId));
    expect(items).toHaveLength(1);
    // SQL NULL, which is the absence of a per-item signal rather than a
    // signal of "none".
    expect(items[0]?.flag).toBeNull();
  });

  it("leaves a recoverable half-state if the verdict never lands", async () => {
    // The pair is two transactions and cannot be one: D1 has no
    // transaction across two calls, and both of these read before they
    // write. So it is law 8c's *reconciliation*, and this is the marker
    // and the driver it leans on — an entry with `verdict IS NULL` is
    // exactly what the S1 prompt looks for, which is also the state the
    // phone flow leaves whenever a runner attaches a kit and closes the
    // tab. Asserted rather than claimed in a comment.
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const runId = await runAt(userId, NOW - DAY, 3);

    // `attachKit` alone is the half-state a failure between the two
    // calls would leave.
    const entryId = await attachKit({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [halfZip],
    });

    const [entry] = await coreDb()
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.id, entryId));
    expect(entry?.verdict).toBeNull();
    expect(await shouldPromptForVerdict(userId, entryId)).toBe(true);
  });

  it("takes the run out of the backlog", async () => {
    const userId = await makeUser();
    const halfZip = await makeItem({ userId });
    const runId = await runAt(userId, NOW - DAY, 3);

    await saveBacklogRow({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [halfZip],
      verdict: 2,
    });

    // "It leaves the list on the next visit, not on save" — this is the
    // next visit.
    const { rows } = await verdictBacklog(userId);
    expect(rows).toStrictEqual([]);
  });
});

function quiet(): void {
  /*
   * Retract reports what it could not reach; nothing here is.
   */
}
