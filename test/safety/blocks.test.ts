import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import {
  blocks,
  follows,
  idempotencyKeys,
  userProfiles,
} from "../../src/db/schema-core";
import { coreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import {
  blockRunner,
  blockedAmong,
  blockedCount,
  blockedRunners,
  hiddenCounterpartIds,
  isBlocked,
  SelfBlockError,
  unblockRunner,
} from "../../src/modules/safety/reports/blocks";

import { makeUser, resetSafetyTables } from "./helpers";
import { nowSeconds } from "../../src/lib/now";

describe("blocking", () => {
  beforeEach(resetSafetyTables);

  it("blocks and unblocks", async () => {
    const me = await makeUser();
    const them = await makeUser();

    expect(await isBlocked(me, them)).toBe(false);
    await blockRunner(me, them);
    expect(await isBlocked(me, them)).toBe(true);

    await unblockRunner(me, await asListed(me, them));
    expect(await isBlocked(me, them)).toBe(false);
  });

  it("unblocks only the pair it names", async () => {
    const me = await makeUser();
    const them = await makeUser();
    const other = await makeUser();
    await blockRunner(me, them);
    await blockRunner(me, other);
    await blockRunner(them, me);

    await unblockRunner(me, await asListed(me, them));

    expect(await isBlocked(me, them)).toBe(false);
    expect(await isBlocked(me, other)).toBe(true);
    expect(await isBlocked(them, me)).toBe(true);
  });

  it("is idempotent, because the UI offers no way to tell", async () => {
    const me = await makeUser();
    const them = await makeUser();

    await blockRunner(me, them);
    await blockRunner(me, them);

    const roster = await blockedRunners(me);
    expect(roster).toHaveLength(1);
  });

  it("blocks nothing and ends no follow on a late duplicate of a keyed Block after an Unblock (#1405)", async () => {
    const me = await makeUser();
    const them = await makeUser();
    await blockRunner(me, them, "block-key");
    await unblockRunner(me, await asListed(me, them));
    // They follow each other again since.
    await coreDb()
      .insert(follows)
      .values([
        { followerId: me, followeeId: them, createdAt: nowSeconds() },
        { followerId: them, followeeId: me, createdAt: nowSeconds() },
      ]);

    await blockRunner(me, them, "block-key");

    expect(await isBlocked(me, them)).toBe(false);
    expect(await followCount(me, them)).toBe(2);
    // The key names nobody, so the blocked runner's purge leaves nothing
    // of them in it.
    expect(await keysOf(me)).toStrictEqual([
      { kind: "block", idempotencyKey: "block-key", targetId: "" },
    ]);
    expect(JSON.stringify(await keysOf(me))).not.toContain(them);
  });

  it("keeps a keyed Block's key only where the block was made", async () => {
    const me = await makeUser();
    // An invented id blocks nobody (design 232), so its key names nothing.
    await blockRunner(me, newUlid(), "nobody-key");
    expect(await keysOf(me)).toStrictEqual([]);
  });

  it("refuses a late Unblock after the runner blocked again since, and keeps the new block (#1405)", async () => {
    const me = await makeUser();
    const them = await makeUser();
    await blockRunner(me, them, "first");
    const first = await asListed(me, them);
    await unblockRunner(me, first);
    await blockRunner(me, them, "second");
    // The second block, made after the page listed the first.
    await coreDb()
      .update(blocks)
      .set({ createdAt: first.blockedAt + 60 })
      .where(eq(blocks.blockerId, me));

    await expect(unblockRunner(me, first)).rejects.toThrow(
      "This changed since the page loaded.",
    );
    expect(await isBlocked(me, them)).toBe(true);
  });

  it("answers an Unblock that finds no block as done", async () => {
    const me = await makeUser();
    const them = await makeUser();
    await blockRunner(me, them);
    const listed = await asListed(me, them);
    await unblockRunner(me, listed);
    await unblockRunner(me, listed);
    expect(await isBlocked(me, them)).toBe(false);
  });

  it("refuses a self-block", async () => {
    const me = await makeUser();
    await expect(blockRunner(me, me)).rejects.toThrow(SelfBlockError);
    // The sentence too: this one reaches a log rather than a screen, and
    // "Error" tells whoever reads it nothing about what was attempted.
    await expect(blockRunner(me, me)).rejects.toThrow(
      /cannot block themselves/u,
    );
  });

  it("is one-directional as stored, even though it hides both ways", async () => {
    const me = await makeUser();
    const them = await makeUser();
    await blockRunner(me, them);

    // `isBlocked` asks "did A block B", which is a different question from
    // "can A and B see each other" — that one is hiddenCounterpartIds.
    expect(await isBlocked(me, them)).toBe(true);
    expect(await isBlocked(them, me)).toBe(false);
  });
});

describe("blockedAmong", () => {
  beforeEach(resetSafetyTables);

  it("returns only the blocked ids that were actually asked about", async () => {
    const me = await makeUser();
    const blockedOnThisPage = await makeUser();
    const blockedElsewhere = await makeUser();
    const notBlocked = await makeUser();
    await blockRunner(me, blockedOnThisPage);
    await blockRunner(me, blockedElsewhere);

    const result = await blockedAmong(me, [blockedOnThisPage, notBlocked]);

    // The regression guard for a real bug: a refactor dropped the
    // membership clause, so this returned EVERY runner the blocker had
    // ever blocked. Nothing failed, because a superset still contains the
    // ids a weaker test expects — only asserting the exact set catches it,
    // and `blockedElsewhere` is the id that makes the difference visible.
    expect(result).toEqual(new Set([blockedOnThisPage]));
    expect(result.has(blockedElsewhere)).toBe(false);
  });

  it("does not leak another blocker's list", async () => {
    const me = await makeUser();
    const someoneElse = await makeUser();
    const target = await makeUser();
    await blockRunner(someoneElse, target);

    expect(await blockedAmong(me, [target])).toEqual(new Set());
  });

  it("answers an empty candidate list without asking the database", async () => {
    const me = await makeUser();
    await blockRunner(me, await makeUser());
    expect(await blockedAmong(me, [])).toEqual(new Set());
  });
});

describe("hiddenCounterpartIds", () => {
  beforeEach(resetSafetyTables);

  it("covers both directions from one row", async () => {
    const me = await makeUser();
    const iBlocked = await makeUser();
    const blockedMe = await makeUser();
    const unrelated = await makeUser();

    await blockRunner(me, iBlocked);
    await blockRunner(blockedMe, me);
    await blockRunner(unrelated, await makeUser());

    const hidden = await hiddenCounterpartIds(me);

    // W2 promises both: "They can't see your entries" AND "You won't see
    // them". One row, read from both ends.
    expect(new Set(hidden)).toEqual(new Set([iBlocked, blockedMe]));
  });

  it("never returns the viewer themselves", async () => {
    const me = await makeUser();
    await blockRunner(me, await makeUser());
    expect(await hiddenCounterpartIds(me)).not.toContain(me);
  });

  it("is empty for someone with no blocks either way", async () => {
    const me = await makeUser();
    const other = await makeUser();
    await blockRunner(other, await makeUser());
    expect(await hiddenCounterpartIds(me)).toEqual([]);
  });
});

describe("the W2 roster", () => {
  beforeEach(resetSafetyTables);

  it("lists who I blocked, with their names and when", async () => {
    const me = await makeUser();
    const them = await makeUser({ username: "j_holloway" });
    await blockRunner(me, them);

    const roster = await blockedRunners(me);

    expect(roster).toHaveLength(1);
    expect(roster[0]?.userId).toBe(them);
    expect(roster[0]?.username).toBe("j_holloway");
    // In seconds, bounded both ways — the roster is ordered by it, and a
    // millisecond value sorts one block above every other forever.
    const now = nowSeconds();
    expect(roster[0]?.blockedAt).toBeGreaterThanOrEqual(now - 5);
    expect(roster[0]?.blockedAt).toBeLessThanOrEqual(now + 5);
  });

  it("does not list people who blocked ME", async () => {
    const me = await makeUser();
    const blockedMe = await makeUser();
    await blockRunner(blockedMe, me);

    // "Nothing here is a list anyone else can see" — and equally, nothing
    // here tells me who has blocked me. Blocking is quiet in both
    // directions.
    expect(await blockedRunners(me)).toEqual([]);
  });

  it("is empty for most people, which is the normal case", async () => {
    expect(await blockedRunners(await makeUser())).toEqual([]);
  });

  it("lists a runner who blocked me back without their handle (SA-M8)", async () => {
    const me = await makeUser({ username: "me_runner" });
    const them = await makeUser({ username: "old_name" });
    const other = await makeUser({ username: "still_named" });
    await blockRunner(them, me);
    await blockRunner(me, them);
    await blockRunner(me, other);
    await coreDb()
      .update(userProfiles)
      .set({ username: "new_name" })
      .where(eq(userProfiles.userId, them));

    const roster = await blockedRunners(me);

    expect(roster).toHaveLength(2);
    const theirRow = roster.find((row) => row.userId === them);
    expect(theirRow).toStrictEqual({
      userId: them,
      username: undefined,
      blockedAt: theirRow?.blockedAt,
    });
    expect(typeof theirRow?.blockedAt).toBe("number");
    expect(roster.find((row) => row.userId === other)?.username).toBe(
      "still_named",
    );
    // Mutual: neither roster names the other.
    const theirRoster = await blockedRunners(them);
    expect(theirRoster).toStrictEqual([
      { userId: me, username: undefined, blockedAt: theirRoster[0]?.blockedAt },
    ]);
    expect(typeof theirRoster[0]?.blockedAt).toBe("number");
  });
});

describe("a block and the pair's follows (SA-L02)", () => {
  beforeEach(resetSafetyTables);

  it("ends follows in both directions and leaves others alone", async () => {
    const me = await makeUser();
    const them = await makeUser();
    const bystander = await makeUser();
    await coreDb().delete(follows);
    await coreDb()
      .insert(follows)
      .values([
        { followerId: me, followeeId: them, createdAt: 1 },
        { followerId: them, followeeId: me, createdAt: 1 },
        { followerId: bystander, followeeId: me, createdAt: 1 },
        { followerId: me, followeeId: bystander, createdAt: 1 },
      ]);

    await blockRunner(me, them);

    const left = await coreDb()
      .select({ from: follows.followerId, to: follows.followeeId })
      .from(follows);
    expect(left).toHaveLength(2);
    expect(left).toEqual(
      expect.arrayContaining([
        { from: bystander, to: me },
        { from: me, to: bystander },
      ]),
    );
    expect(await isBlocked(me, them)).toBe(true);
  });
});

describe("what a block may name (design 232)", () => {
  beforeEach(resetSafetyTables);

  it("writes nothing for an id that is not a runner", async () => {
    const me = await makeUser();

    await blockRunner(me, newUlid());

    expect(await blockedCount(me)).toBe(0);
  });

  it("ends no follows for an id that is not a runner", async () => {
    const me = await makeUser();
    const nobody = newUlid();
    await coreDb().delete(follows);
    await coreDb()
      .insert(follows)
      .values([{ followerId: me, followeeId: nobody, createdAt: 1 }]);

    await blockRunner(me, nobody);

    expect(await isBlocked(me, nobody)).toBe(false);
    expect(await coreDb().select().from(follows)).toHaveLength(1);
  });

  it("counts a runner's blocks for Settings", async () => {
    const me = await makeUser();
    await blockRunner(me, await makeUser());
    await blockRunner(me, await makeUser());
    await blockRunner(await makeUser(), me);

    expect(await blockedCount(me)).toBe(2);
  });
});

/**
The block as W2 lists it: the runner, and when the block was made.
*/
async function asListed(
  blockerId: string,
  blockedId: string,
): Promise<{ userId: string; blockedAt: number }> {
  const roster = await blockedRunners(blockerId);
  const listed = roster.find((runner) => runner.userId === blockedId);
  if (listed === undefined) throw new Error("not listed");
  return { userId: listed.userId, blockedAt: listed.blockedAt };
}

/**
How many follows run between the pair, either way.
*/
async function followCount(one: string, other: string): Promise<number> {
  const rows = await coreDb().select().from(follows);
  return rows.filter(
    (row) =>
      (row.followerId === one && row.followeeId === other) ||
      (row.followerId === other && row.followeeId === one),
  ).length;
}

/**
The keys a runner's creates left.
*/
async function keysOf(userId: string) {
  return coreDb()
    .select({
      kind: idempotencyKeys.kind,
      idempotencyKey: idempotencyKeys.idempotencyKey,
      targetId: idempotencyKeys.targetId,
    })
    .from(idempotencyKeys)
    .where(eq(idempotencyKeys.userId, userId));
}
