import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  entryTags,
  outfitEntries,
  outfitEntryItems,
  runs,
  wardrobeItems,
} from "../../src/db/schema-core";
import { coreDb } from "../../src/env";
import {
  changePieces,
  piecesContext,
} from "../../src/modules/feed/attach/pieces";
import { attachKit, submitVerdict } from "../../src/modules/feed/entries";
import {
  changePiecesInput,
  piecesEntryInput,
} from "../../src/modules/feed/inputs";
import { ForbiddenError, NotFoundError } from "../../src/lib/errors";
import { newUlid } from "../../src/lib/ids";
import { changedSinceLoaded } from "../../src/lib/seen-revision";
import {
  makeItem,
  makeObservation,
  makeRun,
  makeUser,
  NOW,
  resetTables,
} from "./helpers";
import { revisionOf } from "./helpers";

/**
 * Change pieces (Round 65 · 380, #1258): a logged kit's pieces change in
 * one batch. Kept pieces keep their flags, removed ones lose them, added
 * ones come with none, and nothing else about the entry moves.
 */

beforeEach(async () => {
  await resetTables();
});

const LAT = 44.98;
const LNG = -93.27;

/**
 * A runner's judged kit: the half-zip flagged TOO MUCH, the tights
 * NOT ENOUGH, the socks unflagged, with a tag and an effort; and a shell
 * in the closet that is not on it.
 */
async function judgedKit(
  audience: "private" | "runners" | "world" = "private",
) {
  const userId = await makeUser();
  const runId = await makeRun({ userId, lat: LAT, lng: LNG });
  const halfZip = await makeItem({ userId, name: "Merino half-zip" });
  const tights = await makeItem({
    userId,
    name: "Winter tights",
    category: "bottom",
  });
  const socks = await makeItem({
    userId,
    name: "Trail socks",
    category: "socks",
  });
  const shell = await makeItem({ userId, name: "Wind shell", layer: "outer" });
  const entryId = await attachKit({
    idempotencyKey: newUlid(),
    userId,
    runId,
    itemIds: [halfZip, tights, socks],
  });
  await submitVerdict(
    {
      seenRevision: await revisionOf(entryId),
      userId,
      entryId,
      verdict: 1,
      audience,
      tags: ["hands_cold"],
      itemFlags: [
        { itemId: halfZip, flag: "too_much" },
        { itemId: tights, flag: "not_enough" },
      ],
      effort: "steady",
    },
    () => {
      // Not what these tests watch.
    },
  );
  return { userId, runId, entryId, halfZip, tights, socks, shell };
}

/**
 * The kit's rows, by item id. `attachKit` puts a kit's first pieces on in
 * its index's order rather than the list's, so a kit is compared as a set;
 * the order a change keeps is `rowOrderOf`'s.
 */
async function kitOf(entryId: string) {
  const rows = await coreDb()
    .select({ itemId: outfitEntryItems.itemId, flag: outfitEntryItems.flag })
    .from(outfitEntryItems)
    .where(eq(outfitEntryItems.entryId, entryId))
    .orderBy(outfitEntryItems.itemId);
  return rows.map((row) => ({
    itemId: row.itemId,
    flag: row.flag ?? undefined,
  }));
}

/**
A kit as `kitOf` reads it back: by item id.
*/
function byItem<T extends { itemId: string }>(rows: T[]): T[] {
  return rows.toSorted((a, b) => a.itemId.localeCompare(b.itemId));
}

/**
The kit's item ids in the order they were put on it.
*/
async function rowOrderOf(entryId: string) {
  const rows = await coreDb()
    .select({ itemId: outfitEntryItems.itemId })
    .from(outfitEntryItems)
    .where(eq(outfitEntryItems.entryId, entryId))
    .orderBy(sql`${outfitEntryItems}.rowid`);
  return rows.map((row) => row.itemId);
}

function noPurge() {
  return vi.fn<(tags: readonly string[]) => void>();
}

describe("changePiecesInput", () => {
  it("takes an entry and a kit of at least one piece, in the picker's words", () => {
    const entryId = newUlid();
    expect(
      changePiecesInput.safeParse({
        entryId,
        itemIds: [newUlid()],
        seenRevision: 0,
      }).success,
    ).toBe(true);
    const empty = changePiecesInput.safeParse({
      entryId,
      itemIds: [],
      seenRevision: 0,
    });
    expect(empty.error?.issues.map((issue) => issue.message)).toStrictEqual([
      "Pick at least one piece.",
    ]);
    expect(
      changePiecesInput.safeParse({
        entryId: "nope",
        itemIds: [newUlid()],
        seenRevision: 0,
      }).success,
    ).toBe(false);
    expect(
      changePiecesInput.safeParse({
        entryId,
        itemIds: ["nope"],
        seenRevision: 0,
      }).success,
    ).toBe(false);
  });

  it("caps the kit at the picker's cap, in the picker's words", () => {
    const itemIds = Array.from({ length: 41 }, () => newUlid());
    const over = changePiecesInput.safeParse({
      entryId: newUlid(),
      itemIds,
      seenRevision: 0,
    });
    expect(over.error?.issues.map((issue) => issue.message)).toStrictEqual([
      "Pick 40 pieces or fewer.",
    ]);
    expect(
      changePiecesInput.safeParse({
        entryId: newUlid(),
        itemIds: itemIds.slice(0, 40),
        seenRevision: 0,
      }).success,
    ).toBe(true);
  });

  it("holds the revision the screen saw, a whole number from 0", () => {
    const press = { entryId: newUlid(), itemIds: [newUlid()] };
    expect(changePiecesInput.safeParse(press).success).toBe(false);
    expect(
      changePiecesInput.safeParse({ ...press, seenRevision: -1 }).success,
    ).toBe(false);
    expect(
      changePiecesInput.parse({ ...press, seenRevision: 3 }).seenRevision,
    ).toBe(3);
  });

  it("reads the entry alone for the context", () => {
    expect(
      piecesEntryInput.parse({
        entryId: "01HQA00000000000000000000A",
        itemIds: [],
      }),
    ).toStrictEqual({
      entryId: "01HQA00000000000000000000A",
    });
    expect(piecesEntryInput.safeParse({ entryId: "nope" }).success).toBe(false);
  });
});

describe("changePieces", () => {
  it("takes a piece off with its flag, adds one with none, and keeps the rest as they were", async () => {
    const kit = await judgedKit();

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.halfZip, kit.socks, kit.shell],
      },
      noPurge(),
    );

    expect(await kitOf(kit.entryId)).toStrictEqual(
      byItem([
        { itemId: kit.halfZip, flag: "too_much" },
        { itemId: kit.socks, flag: undefined },
        { itemId: kit.shell, flag: undefined },
      ]),
    );
  });

  it("leaves the verdict, the audience, the tags and the effort as they were", async () => {
    const kit = await judgedKit("runners");

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.shell],
      },
      noPurge(),
    );

    const [entry] = await coreDb()
      .select({
        verdict: outfitEntries.verdict,
        audience: outfitEntries.audience,
      })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, kit.entryId));
    expect(entry).toStrictEqual({ verdict: 1, audience: "runners" });
    const tags = await coreDb()
      .select({ tag: entryTags.tag })
      .from(entryTags)
      .where(eq(entryTags.entryId, kit.entryId));
    expect(tags).toStrictEqual([{ tag: "hands_cold" }]);
    const [run] = await coreDb()
      .select({ effort: runs.effort })
      .from(runs)
      .where(eq(runs.id, kit.runId));
    expect(run?.effort).toBe("steady");
  });

  it("writes nothing on a replay of the same kit, and names a piece once however often it is sent", async () => {
    const kit = await judgedKit("world");
    const purge = noPurge();
    const next = [kit.halfZip, kit.shell, kit.shell];
    // Both hold the revision the page opened with: the second is a retry
    // of the first, which landed.
    const seenRevision = await revisionOf(kit.entryId);

    await changePieces(
      { userId: kit.userId, entryId: kit.entryId, seenRevision, itemIds: next },
      purge,
    );
    await changePieces(
      { userId: kit.userId, entryId: kit.entryId, seenRevision, itemIds: next },
      purge,
    );

    expect(await kitOf(kit.entryId)).toStrictEqual(
      byItem([
        { itemId: kit.halfZip, flag: "too_much" },
        { itemId: kit.shell, flag: undefined },
      ]),
    );
    // The first purged the public page; the replay changed nothing.
    expect(purge).toHaveBeenCalledTimes(1);
  });

  it("purges a PUBLIC kit's page, by the kit and its runner", async () => {
    const kit = await judgedKit("world");
    const purge = noPurge();

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.halfZip],
      },
      purge,
    );

    expect(purge).toHaveBeenCalledExactlyOnceWith([
      `entry:${kit.entryId}`,
      `runner:${kit.userId}`,
    ]);
  });

  it("purges a PUBLIC kit that only gained a piece", async () => {
    const kit = await judgedKit("world");
    const purge = noPurge();

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.halfZip, kit.tights, kit.socks, kit.shell],
      },
      purge,
    );

    expect(purge).toHaveBeenCalledOnce();
  });

  it("purges nothing for a kit that is not PUBLIC, whose page the edge never held", async () => {
    const kit = await judgedKit("runners");
    const purge = noPurge();

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.shell],
      },
      purge,
    );

    expect(purge).not.toHaveBeenCalled();
    expect(await kitOf(kit.entryId)).toStrictEqual(
      byItem([{ itemId: kit.shell, flag: undefined }]),
    );
  });

  it("refuses another runner's entry, and changes nothing", async () => {
    const kit = await judgedKit();
    const stranger = await makeUser();

    const attempt = changePieces(
      {
        userId: stranger,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.shell],
      },
      noPurge(),
    );
    await expect(attempt).rejects.toThrow(ForbiddenError);
    await expect(attempt).rejects.toThrow(
      /^cannot change another user's kit$/u,
    );
    expect(await kitOf(kit.entryId)).toHaveLength(3);
  });

  it("answers an entry that is not there as not found", async () => {
    const userId = await makeUser();
    const itemId = await makeItem({ userId });

    const attempt = changePieces(
      { userId, entryId: newUlid(), seenRevision: 0, itemIds: [itemId] },
      noPurge(),
    );
    await expect(attempt).rejects.toThrow(NotFoundError);
    await expect(attempt).rejects.toThrow(/^entry not found$/u);
  });

  it("refuses to add another runner's piece, or one that is not there", async () => {
    const kit = await judgedKit();
    const stranger = await makeUser();
    const theirs = await makeItem({ userId: stranger });

    for (const itemId of [theirs, newUlid()]) {
      const attempt = changePieces(
        {
          userId: kit.userId,
          entryId: kit.entryId,
          seenRevision: await revisionOf(kit.entryId),
          itemIds: [kit.halfZip, itemId],
        },
        noPurge(),
      );
      await expect(attempt).rejects.toThrow(ForbiddenError);
      await expect(attempt).rejects.toThrow(
        /^a kit may take only the runner's own pieces still in the closet$/u,
      );
    }
    expect(await kitOf(kit.entryId)).toHaveLength(3);
  });

  it("refuses to add a retired piece, but lets one already on the kit stay", async () => {
    const kit = await judgedKit();
    await coreDb()
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, kit.halfZip));
    const retiredSpare = await makeItem({ userId: kit.userId });
    await coreDb()
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, retiredSpare));

    await expect(
      changePieces(
        {
          userId: kit.userId,
          entryId: kit.entryId,
          seenRevision: await revisionOf(kit.entryId),
          itemIds: [kit.halfZip, retiredSpare],
        },
        noPurge(),
      ),
    ).rejects.toThrow(ForbiddenError);

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.halfZip, kit.shell],
      },
      noPurge(),
    );
    expect(await kitOf(kit.entryId)).toStrictEqual(
      byItem([
        { itemId: kit.halfZip, flag: "too_much" },
        { itemId: kit.shell, flag: undefined },
      ]),
    );
  });

  it("writes no row for an entry its runner deleted while the batch ran", async () => {
    // The insert is held to the entry in its own WHERE. Forced here by a
    // trigger that deletes the entry as the batch's first statement takes
    // the tights off, so the entry is gone by the time the shell's row
    // would be written — and an orphan row naming no entry is not left.
    const kit = await judgedKit();
    await coreDb().run(
      sql`CREATE TRIGGER entry_gone_mid_batch AFTER DELETE ON outfit_entry_items BEGIN DELETE FROM outfit_entries WHERE id = OLD.entry_id; END`,
    );
    onTestFinished(async () => {
      await coreDb().run(sql`DROP TRIGGER IF EXISTS entry_gone_mid_batch`);
    });

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.halfZip, kit.socks, kit.shell],
      },
      noPurge(),
    );

    expect(await kitOf(kit.entryId)).toStrictEqual(
      byItem([
        { itemId: kit.halfZip, flag: "too_much" },
        { itemId: kit.socks, flag: undefined },
      ]),
    );
  });
});

describe("changePieces and the entry's revision (design 321)", () => {
  it("refuses a late duplicate of an older press after the kit changed back, and writes nothing", async () => {
    // Off and on again: the first press's list is not the kit now, and
    // its revision is two behind (#1404's ABA).
    const kit = await judgedKit();
    const opened = await revisionOf(kit.entryId);
    const first = [kit.halfZip, kit.shell];
    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: opened,
        itemIds: first,
      },
      noPurge(),
    );
    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: opened + 1,
        itemIds: [kit.halfZip, kit.tights, kit.socks],
      },
      noPurge(),
    );
    const before = await kitOf(kit.entryId);
    const purge = noPurge();

    await expect(
      changePieces(
        {
          userId: kit.userId,
          entryId: kit.entryId,
          seenRevision: opened,
          itemIds: first,
        },
        purge,
      ),
    ).rejects.toThrow(changedSinceLoaded());

    expect(await kitOf(kit.entryId)).toStrictEqual(before);
    expect(await revisionOf(kit.entryId)).toBe(opened + 2);
    expect(purge).not.toHaveBeenCalled();
  });

  it("answers a press whose list is the kit as it stands as saved, whatever revision it holds", async () => {
    const kit = await judgedKit();
    const opened = await revisionOf(kit.entryId);
    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: opened,
        itemIds: [kit.shell],
      },
      noPurge(),
    );

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: opened,
        itemIds: [kit.shell],
      },
      noPurge(),
    );

    expect(await kitOf(kit.entryId)).toStrictEqual(
      byItem([{ itemId: kit.shell, flag: undefined }]),
    );
    expect(await revisionOf(kit.entryId)).toBe(opened + 1);
  });

  it("bumps the revision of a kit whose pieces changed, and of no other kit", async () => {
    const kit = await judgedKit();
    const other = await judgedKit();
    const before = await revisionOf(kit.entryId);

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.shell],
      },
      noPurge(),
    );

    expect(await revisionOf(kit.entryId)).toBe(before + 1);
    expect(await revisionOf(other.entryId)).toBe(before);
  });

  it("leaves the revision where it was on a replay of the same kit", async () => {
    const kit = await judgedKit();
    const before = await revisionOf(kit.entryId);

    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.halfZip, kit.tights, kit.socks],
      },
      noPurge(),
    );

    expect(await revisionOf(kit.entryId)).toBe(before);
  });

  it("refuses a verdict held to the revision before the pieces changed, and keeps the verdict", async () => {
    const kit = await judgedKit();
    const seen = await revisionOf(kit.entryId);
    await changePieces(
      {
        userId: kit.userId,
        entryId: kit.entryId,
        seenRevision: await revisionOf(kit.entryId),
        itemIds: [kit.shell],
      },
      noPurge(),
    );

    await expect(
      submitVerdict(
        {
          seenRevision: seen,
          userId: kit.userId,
          entryId: kit.entryId,
          verdict: -2,
          audience: "private",
          tags: [],
          itemFlags: [],
        },
        noPurge(),
      ),
    ).rejects.toThrow(changedSinceLoaded());

    const [entry] = await coreDb()
      .select({ verdict: outfitEntries.verdict })
      .from(outfitEntries)
      .where(eq(outfitEntries.id, kit.entryId));
    expect(entry?.verdict).toBe(1);
  });
});

describe("changePieces keeps the kit's order", () => {
  it("leaves a kept piece where it was, and puts an added one on after it", async () => {
    const userId = await makeUser();
    const runId = await makeRun({ userId });
    const first = await makeItem({ userId, name: "First" });
    const gone = await makeItem({ userId, name: "Gone" });
    const added = await makeItem({ userId, name: "Added" });
    const entryId = await attachKit({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [first],
    });
    await changePieces(
      {
        userId,
        entryId,
        seenRevision: await revisionOf(entryId),
        itemIds: [first, gone],
      },
      noPurge(),
    );

    await changePieces(
      {
        userId,
        entryId,
        seenRevision: await revisionOf(entryId),
        itemIds: [added, first],
      },
      noPurge(),
    );

    expect(await rowOrderOf(entryId)).toStrictEqual([first, added]);
  });
});

describe("piecesContext", () => {
  it("returns the run's conditions, the closet with the kit's retired pieces, the kit's flags and its audience", async () => {
    const kit = await judgedKit("runners");
    await makeObservation({
      lat: LAT,
      lng: LNG,
      startedAt: NOW,
      tempC: 5,
      feelsLikeC: 2,
      precipMm: 0,
    });
    await coreDb()
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, kit.tights));
    const retiredElsewhere = await makeItem({ userId: kit.userId });
    await coreDb()
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, retiredElsewhere));

    const context = await piecesContext(kit.userId, kit.entryId);

    expect(context?.entryId).toBe(kit.entryId);
    expect(context?.audience).toBe("runners");
    expect(context?.conditions?.feelsLikeC).toBe(2);
    expect(byItem(context?.pieces ?? [])).toStrictEqual(
      byItem([
        { itemId: kit.halfZip, flag: "too_much" },
        { itemId: kit.tights, flag: "not_enough" },
        { itemId: kit.socks, flag: undefined },
      ]),
    );
    const shown = context?.groups.flatMap((group) =>
      group.items.map((item) => item.id),
    );
    expect(shown).toContain(kit.tights);
    expect(shown).toContain(kit.shell);
    expect(shown).not.toContain(retiredElsewhere);
  });

  it("lists the kit's pieces in the order they were put on it, not by id", async () => {
    // Made first, so its id sorts first; put on the kit last.
    const userId = await makeUser();
    const late = await makeItem({ userId, name: "Late" });
    const early = await makeItem({ userId, name: "Early" });
    const runId = await makeRun({ userId });
    const entryId = await attachKit({
      idempotencyKey: newUlid(),
      userId,
      runId,
      itemIds: [early],
    });
    await changePieces(
      {
        userId,
        entryId,
        seenRevision: await revisionOf(entryId),
        itemIds: [early, late],
      },
      noPurge(),
    );

    const context = await piecesContext(userId, entryId);

    expect(context?.pieces.map((piece) => piece.itemId)).toStrictEqual([
      early,
      late,
    ]);
  });

  it("answers nothing for another runner's entry, as for one that is not there", async () => {
    const kit = await judgedKit();
    const stranger = await makeUser();

    expect(await piecesContext(stranger, kit.entryId)).toBeUndefined();
    expect(await piecesContext(kit.userId, newUlid())).toBeUndefined();
  });

  it("reads no conditions from a run that is not the runner's, though the entry names it", async () => {
    const kit = await judgedKit();
    const stranger = await makeUser();
    const theirRun = await makeRun({ userId: stranger, lat: LAT, lng: LNG });
    await makeObservation({
      lat: LAT,
      lng: LNG,
      startedAt: NOW,
      tempC: 5,
      feelsLikeC: 2,
      precipMm: 0,
    });
    await coreDb()
      .update(outfitEntries)
      .set({ runId: theirRun })
      .where(eq(outfitEntries.id, kit.entryId));

    const context = await piecesContext(kit.userId, kit.entryId);

    expect(context?.entryId).toBe(kit.entryId);
    expect(context?.conditions).toBeUndefined();
  });

  it("has no conditions for a run with no reading", async () => {
    const kit = await judgedKit();

    const context = await piecesContext(kit.userId, kit.entryId);

    expect(context?.conditions).toBeUndefined();
    expect(context?.groups.flatMap((group) => group.items)).toHaveLength(4);
  });
});
