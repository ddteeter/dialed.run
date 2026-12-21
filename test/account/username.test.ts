import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  accountDeletions,
  idempotencyKeys,
  rateLimits,
  userProfiles,
  usernameHistory,
} from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { beforeNextWriteBatch } from "../before-write-batch";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { HANDLE_CLAIMS_PER_HOUR } from "../../src/lib/contracts/rate-limits";
import {
  claimUsername,
  forceRename,
  isReservedHandle,
  keepPlaceholder,
  lookUpHandle,
  RENAME_WINDOW_S,
  renameNoticeOf,
  usernameOf,
} from "../../src/modules/account/handles/username";
import type { ScreenHandle } from "../../src/modules/account/handles/handle-screen";
import { handleGate } from "../../src/modules/account/ops";
import { acceptanceOf } from "../../src/modules/account/terms/terms-acceptance";
import { purgePublicPages } from "../operator-purge";
import { Counted } from "../../src/modules/ops/limits/rate-limit";

/**
 * The handle (task 126, ACC-1; round 26 #7), through the one writer on
 * real D1: the rule the server adds to the schema's (free, not reserved),
 * the suggestion, the history `/@old` reads, and the race the unique index
 * settles.
 */
const db = primaryCoreDb();

// One database for the whole file: every case starts with no handles.
beforeEach(async () => {
  await db.batch([
    db.delete(userProfiles),
    db.delete(usernameHistory),
    db.delete(rateLimits),
  ]);
});

/**
The moderation check, answering clear without a call.
*/
const CLEAR: ScreenHandle = () => Promise.resolve("clear");

/**
The moderation check, answering flagged without a call.
*/
const FLAGGED: ScreenHandle = () => Promise.resolve("flagged");

/**
The moderation check, answering unknown (fails open) without a call.
*/
const UNKNOWN: ScreenHandle = () => Promise.resolve("unknown");

async function runner(profile?: {
  username?: string;
  cityLabel?: string;
}): Promise<string> {
  const userId = newUlid();
  await db.insert(userProfiles).values({ userId, ...profile });
  return userId;
}

/**
 * `db`, with `before` run ahead of its second `batch()` — the moment between
 * the claim's reads and its write, which no ordinary interleaving reaches
 * on demand.
 */
function beforeBatch(before: () => Promise<void>): typeof db {
  let calls = 0;
  const batch = async (...args: Parameters<typeof db.batch>) => {
    calls += 1;
    if (calls === 2) await before();
    return db.batch(...args);
  };
  return new Proxy(db, {
    get(target, property, receiver): unknown {
      return property === "batch"
        ? batch
        : Reflect.get(target, property, receiver);
    },
  });
}

/**
 * `db`, recording the size of every `batch()` call made through it. The two
 * read batches (`isHeldByAnother`'s own check, `holdersNow`/`holdersBefore`
 * pairs used while building a suggestion) are always two statements; only
 * the write `claimUsername` attempts in its `try` block is five. Asserting
 * on that shape catches a guard whose *result* the unique index and D-56
 * end up reproducing anyway (so the final `HandleClaim` looks right either
 * way) but that still let a doomed write reach the database when it should
 * never have been attempted, and a repeat claim call the database at all
 * when it should short-circuit before ever doing so.
 */
function trackBatches(): { db: typeof db; sizes: () => number[] } {
  const sizes: number[] = [];
  const batch = (...args: Parameters<typeof db.batch>) => {
    sizes.push(args[0].length);
    return db.batch(...args);
  };
  const tracked = new Proxy(db, {
    get(target, property, receiver): unknown {
      return property === "batch"
        ? batch
        : Reflect.get(target, property, receiver);
    },
  });
  return { db: tracked, sizes: () => sizes };
}

async function handleOf(userId: string): Promise<string | null | undefined> {
  const [row] = await db
    .select({ username: userProfiles.username })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId));
  return row?.username;
}

async function historyOf(userId: string) {
  return db
    .select({ username: usernameHistory.username })
    .from(usernameHistory)
    .where(eq(usernameHistory.userId, userId));
}

describe("claimUsername", () => {
  it("claims a free handle, creating the profile row when O0 is the first write", async () => {
    const userId = newUlid();
    expect(
      await claimUsername(db, userId, "maya_runs", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "claimed",
      username: "maya_runs",
    });
    expect(await handleOf(userId)).toBe("maya_runs");
    expect(await historyOf(userId)).toStrictEqual([]);
  });

  it("changes a handle, keeping the old one in the history", async () => {
    const userId = await runner({ username: "maya_runs" });
    const before = nowSeconds();
    expect(
      await claimUsername(db, userId, "maya_trails", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "claimed",
    });
    expect(await handleOf(userId)).toBe("maya_trails");
    const [retired] = await db
      .select()
      .from(usernameHistory)
      .where(eq(usernameHistory.userId, userId));
    expect(retired?.username).toBe("maya_runs");
    expect(retired?.retiredAt).toBeGreaterThanOrEqual(before);
    expect(retired?.retiredAt).toBeLessThanOrEqual(before + 5);
  });

  it("keeps the rest of the profile when the handle changes", async () => {
    const userId = await runner({ username: "dee_k", cityLabel: "Duluth, MN" });
    await claimUsername(db, userId, "dee_runs", CLEAR, purgePublicPages);
    const [row] = await db
      .select({ cityLabel: userProfiles.cityLabel })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId));
    expect(row?.cityLabel).toBe("Duluth, MN");
  });

  it("claiming the handle you have is a success that writes nothing new", async () => {
    const userId = await runner({ username: "dee_k" });
    const { db: tracked, sizes } = trackBatches();
    expect(
      await claimUsername(tracked, userId, "dee_k", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "claimed",
      username: "dee_k",
    });
    expect(await historyOf(userId)).toStrictEqual([]);
    // Not just "nothing changed" — nothing was even asked of the database.
    // Writing the same value back would land unnoticed (SQLite is happy to
    // set a row to the value it already holds), so the early return itself,
    // not its downstream effect, is what a test of this line has to catch.
    expect(sizes()).toStrictEqual([]);
  });

  it("refuses a handle someone holds, in any case, with one free suggestion", async () => {
    await runner({ username: "maya_runs" });
    const userId = await runner({ cityLabel: "Portland, OR" });
    const { db: tracked, sizes } = trackBatches();
    expect(
      await claimUsername(
        tracked,
        userId,
        "maya_runs",
        CLEAR,
        purgePublicPages,
      ),
    ).toStrictEqual({
      kind: "taken",
      username: "maya_runs",
      suggestion: "maya_runs_runs",
    });
    expect(await handleOf(userId)).toBeNull();
    // Every batch this claim made was a read (two statements) — the
    // five-statement write is never reached. A handle already held live is
    // caught by the unique index too if the write is attempted anyway, so
    // the final "taken" answer alone can't tell a skipped write from a
    // doomed one; the shape of what ran can.
    expect(sizes().length).toBeGreaterThan(0);
    expect(sizes().every((size) => size === 2)).toBe(true);
  });

  it("refuses a handle another runner gave up, before any write is tried (D-56)", async () => {
    const previous = await runner({ username: "maya_runs" });
    await claimUsername(db, previous, "maya_trails", CLEAR, purgePublicPages);
    const userId = await runner();
    const { db: tracked, sizes } = trackBatches();
    expect(
      await claimUsername(
        tracked,
        userId,
        "maya_runs",
        CLEAR,
        purgePublicPages,
      ),
    ).toMatchObject({
      kind: "taken",
      username: "maya_runs",
    });
    expect(await handleOf(userId)).toBeNull();
    // The retired half of the read is what refuses this: D-56's own check
    // inside the write would refuse it too, so only the shape of what ran —
    // reads alone, never the five-statement write — tells the two apart.
    expect(sizes().length).toBeGreaterThan(0);
    expect(sizes().every((size) => size === 2)).toBe(true);
  });

  it("compares as the unique index does, whatever case a row was written in", async () => {
    // A writer that forgot to lowercase: NOCASE still finds it.
    await runner({ username: "Maya" });
    const userId = await runner();
    expect(
      await claimUsername(db, userId, "maya", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "taken",
    });
  });

  it("suggests a running word first", async () => {
    await runner({ username: "dee" });
    const userId = await runner();
    expect(
      await claimUsername(db, userId, "dee", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "dee",
      suggestion: "dee_runs",
    });
  });

  it("answers taken for a runner who has no profile row yet", async () => {
    await runner({ username: "dee" });
    expect(
      await claimUsername(db, newUlid(), "dee", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "dee",
      suggestion: "dee_runs",
    });
  });

  it("never suggests the city (owner, 2026-09-27)", async () => {
    await runner({ username: "dee" });
    const duluth = await runner({ cityLabel: "Duluth" });
    const result = await claimUsername(
      db,
      duluth,
      "dee",
      CLEAR,
      purgePublicPages,
    );
    expect(result).toMatchObject({ suggestion: "dee_runs" });
    expect(JSON.stringify(result)).not.toContain("duluth");
  });

  it("suggests miles when runs is taken, then a digit", async () => {
    await runner({ username: "dee" });
    await runner({ username: "dee_runs" });
    const userId = await runner();
    expect(
      await claimUsername(db, userId, "dee", CLEAR, purgePublicPages),
    ).toMatchObject({
      suggestion: "dee_miles",
    });
    await runner({ username: "dee_miles" });
    expect(
      await claimUsername(db, userId, "dee", CLEAR, purgePublicPages),
    ).toMatchObject({
      suggestion: "dee2",
    });
  });

  it("walks every digit, 2 to 9, before giving up", async () => {
    for (const taken of ["ana", "ana_runs", "ana_miles"]) {
      await runner({ username: taken });
    }
    for (const digit of ["2", "3", "4", "5", "6", "7", "8"]) {
      await runner({ username: `ana${digit}` });
    }
    const userId = await runner();
    expect(
      await claimUsername(db, userId, "ana", CLEAR, purgePublicPages),
    ).toMatchObject({
      suggestion: "ana9",
    });
    await runner({ username: "ana9" });
    expect(
      await claimUsername(db, userId, "ana", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "ana",
      suggestion: undefined,
    });
  });

  it("keeps a suggestion inside 20 characters by cutting the handle short", async () => {
    const long = "abcdefghijklmnopqrst";
    await runner({ username: long });
    const userId = await runner();
    const result = await claimUsername(
      db,
      userId,
      long,
      CLEAR,
      purgePublicPages,
    );
    expect(result).toMatchObject({ suggestion: "abcdefghijklmno_runs" });

    await runner({ username: "abcdefghijklmno_runs" });
    await runner({ username: "abcdefghijklmn_miles" });
    expect(
      await claimUsername(db, userId, long, CLEAR, purgePublicPages),
    ).toMatchObject({
      suggestion: "abcdefghijklmnopqrs2",
    });
  });

  it("refuses every reserved name in any case, and suggests nothing built on one", async () => {
    const userId = await runner();
    for (const reserved of ["admin", "dialed", "strava", "moderator"]) {
      expect(
        await claimUsername(db, userId, reserved, CLEAR, purgePublicPages),
      ).toStrictEqual({
        kind: "taken",
        username: reserved,
        suggestion: undefined,
      });
    }
    expect(await handleOf(userId)).toBeNull();
  });

  it("offers no suggestion for a reserved exact name, even when one is free (D-57)", async () => {
    // `support` is reserved as itself, not inside other handles, so
    // `support2` is free — and offering it would say `support` is on the
    // list rather than merely held.
    const userId = await runner({ cityLabel: "Portland, OR" });
    expect(
      await claimUsername(db, userId, "support2", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "claimed",
    });
    const other = await runner({ cityLabel: "Portland, OR" });
    expect(
      await claimUsername(db, other, "support", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "support",
      suggestion: undefined,
    });
    const third = await runner();
    expect(
      await claimUsername(db, third, "team", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "team",
      suggestion: undefined,
    });
    expect(await handleOf(third)).toBeNull();
  });

  it("skips a suggestion candidate that would itself be a reserved name", async () => {
    // "suppor7" reads back as "support", which is reserved — the
    // candidate's own reserved check, not just claimUsername's top-level
    // one, has to reject it before the suggester asks the database.
    for (const taken of ["suppor", "suppor_runs", "suppor_miles"]) {
      await runner({ username: taken });
    }
    for (const digit of ["2", "3", "4", "5", "6"]) {
      await runner({ username: `suppor${digit}` });
    }
    const userId = await runner();
    expect(
      await claimUsername(db, userId, "suppor", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "suppor",
      suggestion: "suppor8",
    });
  });

  it("refuses a handle on the word list as taken, with no suggestion", async () => {
    const userId = await runner();
    const screened: string[] = [];
    const screen: ScreenHandle = (_receipt, handle) => {
      screened.push(handle);
      return Promise.resolve("clear");
    };
    expect(
      await claimUsername(db, userId, "big_shit", screen, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "big_shit",
      suggestion: undefined,
    });
    expect(await handleOf(userId)).toBeNull();
    // The list answers first; moderation is not asked about a handle the
    // list has already refused.
    expect(screened).toStrictEqual([]);
  });

  it("refuses a handle moderation flags, as taken and with no suggestion", async () => {
    const userId = await runner();
    const { db: tracked, sizes } = trackBatches();
    expect(
      await claimUsername(
        tracked,
        userId,
        "quiet_menace",
        FLAGGED,
        purgePublicPages,
      ),
    ).toStrictEqual({
      kind: "taken",
      username: "quiet_menace",
      suggestion: undefined,
    });
    expect(await handleOf(userId)).toBeNull();
    expect(sizes()).toStrictEqual([]);
  });

  it("claims the handle when moderation cannot answer (fails open)", async () => {
    const userId = await runner();
    expect(
      await claimUsername(db, userId, "maya_runs", UNKNOWN, purgePublicPages),
    ).toStrictEqual({ kind: "claimed", username: "maya_runs" });
  });

  it("asks moderation about the handle as typed, and not about the one already held", async () => {
    const userId = await runner({ username: "dee_k" });
    const screened: string[] = [];
    const screen: ScreenHandle = (receipt, handle) => {
      const paid = receipt instanceof Counted ? receipt.kind : receipt.reason;
      screened.push(`${paid}:${handle}`);
      return Promise.resolve("clear");
    };
    await claimUsername(db, userId, "dee_k", screen, purgePublicPages);
    expect(screened).toStrictEqual([]);
    await claimUsername(db, userId, "dee_runs", screen, purgePublicPages);
    expect(screened).toStrictEqual(["handle-runner:dee_runs"]);
  });

  it("never lets another runner take a handle someone gave up", async () => {
    const maya = await runner({ username: "maya_runs" });
    await claimUsername(db, maya, "maya_trails", CLEAR, purgePublicPages);
    const other = await runner();
    expect(
      await claimUsername(db, other, "maya_runs", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "taken",
    });
  });

  it("lets a runner take their own old handle back, and forgets it was retired", async () => {
    const maya = await runner({ username: "maya_runs" });
    await claimUsername(db, maya, "maya_trails", CLEAR, purgePublicPages);
    expect(
      await claimUsername(db, maya, "maya_runs", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "claimed",
    });
    expect(await handleOf(maya)).toBe("maya_runs");
    const history = await historyOf(maya);
    expect(history.map((row) => row.username)).toStrictEqual(["maya_trails"]);
  });

  it("does not touch another runner's history when taking a handle back", async () => {
    const maya = await runner({ username: "maya_runs" });
    await claimUsername(db, maya, "maya_trails", CLEAR, purgePublicPages);
    const dee = await runner({ username: "dee" });
    await claimUsername(db, dee, "dee_k", CLEAR, purgePublicPages);
    await claimUsername(db, maya, "maya_runs", CLEAR, purgePublicPages);
    const history = await historyOf(dee);
    expect(history.map((row) => row.username)).toStrictEqual(["dee"]);
  });

  it("reads a race lost at the unique index as taken", async () => {
    const userId = await runner();
    // A rival claims the same handle after our free check and before our
    // write: the write batch is the claim's second batch.
    const racing = beforeBatch(async () => {
      await runner({ username: "sam_runs" });
    });
    expect(
      await claimUsername(racing, userId, "sam_runs", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "sam_runs",
      suggestion: "sam_runs_runs",
    });
    expect(await handleOf(userId)).toBeNull();
  });

  it("refuses a handle given up between its read and its write (D-56, in SQL)", async () => {
    const userId = await runner({ username: "me_now" });
    // A rival holds sam_runs and gives it up after our free check and
    // before our write: the read said free, the batch must still refuse.
    const racing = beforeBatch(async () => {
      const rival = await runner({ username: "sam_runs" });
      await claimUsername(db, rival, "sam_trails", CLEAR, purgePublicPages);
    });
    expect(
      await claimUsername(racing, userId, "sam_runs", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "sam_runs",
      suggestion: "sam_runs_runs",
    });
    // Nothing of the refused claim landed: the handle, and no history row
    // for the handle it would have replaced.
    expect(await handleOf(userId)).toBe("me_now");
    expect(await historyOf(userId)).toStrictEqual([]);
  });

  it("refuses it for a runner with no profile row yet, leaving no handle", async () => {
    const userId = newUlid();
    const racing = beforeBatch(async () => {
      const rival = await runner({ username: "sam_runs" });
      await claimUsername(db, rival, "sam_trails", CLEAR, purgePublicPages);
    });
    expect(
      await claimUsername(racing, userId, "sam_runs", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "taken",
    });
    expect(await handleOf(userId)).toBeNull();
  });

  it("answers a second submit of a change that already landed as claimed", async () => {
    const userId = await runner({ username: "maya_runs" });
    // The first submit lands between the second's read and its write.
    const doubled = beforeBatch(async () => {
      await claimUsername(db, userId, "maya_trails", CLEAR, purgePublicPages);
    });
    expect(
      await claimUsername(
        doubled,
        userId,
        "maya_trails",
        CLEAR,
        purgePublicPages,
      ),
    ).toStrictEqual({
      kind: "claimed",
      username: "maya_trails",
    });
    expect(await handleOf(userId)).toBe("maya_trails");
    const history = await historyOf(userId);
    expect(history.map((row) => row.username)).toStrictEqual(["maya_runs"]);
  });

  it("retires the handle held when the write runs, not the one the read saw", async () => {
    const userId = await runner({ username: "maya_runs" });
    // Two different changes racing: the first lands between the second's
    // read (which saw maya_runs) and its write.
    const racing = beforeBatch(async () => {
      await claimUsername(db, userId, "maya_trails", CLEAR, purgePublicPages);
    });
    expect(
      await claimUsername(
        racing,
        userId,
        "maya_roads",
        CLEAR,
        purgePublicPages,
      ),
    ).toMatchObject({
      kind: "claimed",
    });
    expect(await handleOf(userId)).toBe("maya_roads");
    const history = await historyOf(userId);
    expect(
      history.map((row) => row.username).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(["maya_runs", "maya_trails"]);
  });

  it("lets any other UNIQUE failure through, rather than calling it taken", async () => {
    const userId = await runner();
    const failing = beforeBatch(() => {
      throw new Error(
        "D1_ERROR: UNIQUE constraint failed: username_history.username: SQLITE_CONSTRAINT",
      );
    });
    await expect(
      claimUsername(failing, userId, "fine_handle", CLEAR, purgePublicPages),
    ).rejects.toThrow("username_history.username");
  });

  it("lets any other write failure through", async () => {
    const userId = await runner();
    const failing = beforeBatch(() => {
      throw new Error("D1_ERROR: the database is unavailable");
    });
    await expect(
      claimUsername(failing, userId, "fine_handle", CLEAR, purgePublicPages),
    ).rejects.toThrow("the database is unavailable");
  });

  describe("held to the handle the page showed (#1408)", () => {
    it("refuses a late claim after the runner moved to another handle, and takes nothing back", async () => {
      const userId = await runner({ username: "first_pick" });
      // Tab one showed first_pick; tab two claims second_pick.
      await claimUsername(db, userId, "second_pick", CLEAR, purgePublicPages);
      const screen = vi.fn<ScreenHandle>(CLEAR);

      await expect(
        claimUsername(db, userId, "first_pick", screen, purgePublicPages, {
          shown: "first_pick",
        }),
      ).rejects.toThrow("This changed since the page loaded.");
      expect(await handleOf(userId)).toBe("second_pick");
      // Refused before it costs a screening call.
      expect(screen).not.toHaveBeenCalled();
    });

    it("claims a first pick held to no handle, making the profile row", async () => {
      const userId = newUlid();

      expect(
        await claimUsername(db, userId, "first_held", CLEAR, purgePublicPages, {
          shown: undefined,
        }),
      ).toStrictEqual({ kind: "claimed", username: "first_held" });
      expect(await handleOf(userId)).toBe("first_held");
    });

    it("refuses a late first pick once a handle was picked since", async () => {
      const userId = await runner();
      await claimUsername(db, userId, "picked_first", CLEAR, purgePublicPages);

      await expect(
        claimUsername(db, userId, "picked_late", CLEAR, purgePublicPages, {
          shown: undefined,
        }),
      ).rejects.toThrow("This changed since the page loaded.");
      expect(await handleOf(userId)).toBe("picked_first");
    });

    it("claims as before on the handle shown, and answers a retry of a claim that landed as claimed", async () => {
      const userId = await runner({ username: "shown_one" });
      const press = { shown: "shown_one" };
      expect(
        await claimUsername(
          db,
          userId,
          "next_one",
          CLEAR,
          purgePublicPages,
          press,
        ),
      ).toStrictEqual({ kind: "claimed", username: "next_one" });
      expect(
        await claimUsername(
          db,
          userId,
          "next_one",
          CLEAR,
          purgePublicPages,
          press,
        ),
      ).toStrictEqual({ kind: "claimed", username: "next_one" });
    });

    it("writes nothing when the handle moves while the screen is asked, and refuses rather than call the handle taken", async () => {
      const userId = await runner({ username: "before_screen" });
      const movesDuringScreen: ScreenHandle = async () => {
        await db
          .update(userProfiles)
          .set({ username: "moved_meanwhile" })
          .where(eq(userProfiles.userId, userId));
        return "clear";
      };

      await expect(
        claimUsername(
          db,
          userId,
          "wanted_one",
          movesDuringScreen,
          purgePublicPages,
          { shown: "before_screen" },
        ),
      ).rejects.toThrow("This changed since the page loaded.");

      expect(await handleOf(userId)).toBe("moved_meanwhile");
      expect(await historyOf(userId)).toStrictEqual([]);
    });
  });

  describe("keyed by its press (#1408)", () => {
    it("answers a late duplicate as claimed after the runner went back to the handle it was pressed from, and moves nothing", async () => {
      const userId = await runner({ username: "alpha_one" });
      const first = { shown: "alpha_one", key: newUlid() };
      await claimUsername(
        db,
        userId,
        "bravo_one",
        CLEAR,
        purgePublicPages,
        first,
      );
      await claimUsername(db, userId, "alpha_one", CLEAR, purgePublicPages, {
        shown: "bravo_one",
        key: newUlid(),
      });

      // The first press again, days on: its page showed alpha_one, which
      // the runner holds again.
      const screen = vi.fn<ScreenHandle>(CLEAR);
      expect(
        await claimUsername(
          db,
          userId,
          "bravo_one",
          screen,
          purgePublicPages,
          first,
        ),
      ).toStrictEqual({ kind: "claimed", username: "bravo_one" });
      expect(await handleOf(userId)).toBe("alpha_one");
      // Answered by its key, before it costs a screening call.
      expect(screen).not.toHaveBeenCalled();
    });

    it("keeps the key of a claim that landed, naming nobody", async () => {
      const userId = await runner({ username: "keyed_from" });
      const key = newUlid();
      await claimUsername(db, userId, "keyed_to", CLEAR, purgePublicPages, {
        shown: "keyed_from",
        key,
      });

      expect(await keysOf(userId)).toStrictEqual([
        { kind: "handle_claim", idempotencyKey: key, targetId: "" },
      ]);
    });

    it("keeps no key for a claim refused, so the same press can land later", async () => {
      const userId = await runner({ username: "refused_from" });
      const holder = await runner({ username: "held_elsewhere" });
      const press = { shown: "refused_from", key: newUlid() };
      expect(
        await claimUsername(
          db,
          userId,
          "held_elsewhere",
          CLEAR,
          purgePublicPages,
          press,
        ),
      ).toMatchObject({ kind: "taken" });
      expect(await keysOf(userId)).toStrictEqual([]);

      await db
        .update(userProfiles)
        .set({ username: "gave_it_up" })
        .where(eq(userProfiles.userId, holder));
      await db
        .delete(usernameHistory)
        .where(eq(usernameHistory.userId, holder));
      expect(
        await claimUsername(
          db,
          userId,
          "held_elsewhere",
          CLEAR,
          purgePublicPages,
          press,
        ),
      ).toStrictEqual({ kind: "claimed", username: "held_elsewhere" });
    });

    it("writes nothing when a twin of the press keyed it first, and answers claimed", async () => {
      const userId = await runner({ username: "twin_from" });
      const key = newUlid();
      onTestFinished(() => {
        vi.restoreAllMocks();
      });
      // The twin's key lands after this press read none.
      const gap = beforeNextWriteBatch(() =>
        db.insert(idempotencyKeys).values({
          userId,
          kind: "handle_claim",
          idempotencyKey: key,
          targetId: "",
          createdAt: nowSeconds(),
        }),
      );

      expect(
        await claimUsername(db, userId, "twin_to", CLEAR, purgePublicPages, {
          shown: "twin_from",
          key,
        }),
      ).toStrictEqual({ kind: "claimed", username: "twin_to" });
      expect(gap.fired()).toBe(true);
      expect(await handleOf(userId)).toBe("twin_from");
      expect(await historyOf(userId)).toStrictEqual([]);
    });
  });
});

/**
 * The press keys this runner keeps.
 */
async function keysOf(userId: string) {
  return db
    .select({
      kind: idempotencyKeys.kind,
      idempotencyKey: idempotencyKeys.idempotencyKey,
      targetId: idempotencyKeys.targetId,
    })
    .from(idempotencyKeys)
    .where(eq(idempotencyKeys.userId, userId));
}

describe("isReservedHandle", () => {
  it("refuses the list's names and their obvious disguises", () => {
    for (const handle of [
      "admin",
      "administrator",
      "dialed",
      "dialedrun",
      "support",
      "strava",
      "moderator",
      "mod",
      "staff",
      "official",
      "system",
      "root",
      "help",
      "team",
      "security",
      "abuse",
      "privacy",
      "legal",
      "api",
      "operator",
      "mods",
      "moderators",
      // inside a handle
      "dialed_team",
      "the_admin",
      "strava_help",
      "moderator2",
      // disguised
      "d_i_a_l_e_d",
      "dia1ed",
      "adm1n",
      "5trava",
      "m0derator",
      "4dmin",
      "dial3d",
      "s7rava",
      "adm_in",
      "support_",
      "s_upport",
    ]) {
      expect(isReservedHandle(handle), handle).toBe(true);
    }
  });

  it("lets ordinary handles through, including ones near a reserved word", () => {
    for (const handle of [
      "maya_runs",
      "support2",
      "dee_k",
      "mod_squad",
      "teamwork",
      "rooted",
      "r2d2",
      "l1ly",
    ]) {
      expect(isReservedHandle(handle), handle).toBe(false);
    }
  });
});

describe("lookUpHandle", () => {
  it("finds the runner who holds a handle, whatever case it is asked in", async () => {
    const userId = await runner({ username: "maya_runs" });
    expect(await lookUpHandle(db, "maya_runs")).toStrictEqual({
      kind: "current",
      userId,
    });
    expect(await lookUpHandle(db, "@Maya_Runs")).toStrictEqual({
      kind: "current",
      userId,
    });
  });

  it("says an old handle changed, and never who it became", async () => {
    const userId = await runner({ username: "maya_runs" });
    await claimUsername(db, userId, "maya_trails", CLEAR, purgePublicPages);
    expect(await lookUpHandle(db, "maya_runs")).toStrictEqual({
      kind: "changed",
    });
  });

  it("says a deleted account's handle, and the one it gave up before, is nobody's — never that it changed", async () => {
    const userId = await runner({ username: "maya_runs" });
    await claimUsername(db, userId, "maya_trails", CLEAR, purgePublicPages);
    // What the purge leaves (ACC-9): both handles in the history, no
    // profile.
    await db.batch([
      db
        .insert(usernameHistory)
        .values({ username: "maya_trails", userId, retiredAt: 1 }),
      db.delete(userProfiles).where(eq(userProfiles.userId, userId)),
    ]);
    expect(await lookUpHandle(db, "maya_trails")).toStrictEqual({
      kind: "gone",
    });
    expect(await lookUpHandle(db, "maya_runs")).toStrictEqual({
      kind: "gone",
    });
  });

  it("knows nothing of a handle nobody held, or one that is not a handle", async () => {
    expect(await lookUpHandle(db, "nobody_here")).toBeUndefined();
    expect(await lookUpHandle(db, "no")).toBeUndefined();
  });
});

/**
 * The terms' version in these tests, as if published: the shipped draft
 * is not, and while it is not nobody is asked (D-93).
 */
const PUBLISHED = 3;

/**
A runner who has accepted the published terms (ACC-6).
*/
async function accepted(userId: string): Promise<string> {
  await acceptanceOf(db, userId, PUBLISHED, nowSeconds(), "page");
  return userId;
}

describe("usernameOf and handleGate", () => {
  it("reads the handle, and nothing before O0", async () => {
    expect(await usernameOf(db, await runner({ username: "dee" }))).toBe("dee");
    expect(await usernameOf(db, await runner())).toBeUndefined();
    expect(await usernameOf(db, newUlid())).toBeUndefined();
  });

  it("sends a signed-in runner with no handle to O0, and nobody else", async () => {
    const newcomer = await accepted(await runner());
    expect(await handleGate(db, newcomer, PUBLISHED)).toStrictEqual({
      gate: "needs-handle",
      userId: newcomer,
    });
    const nobody = await accepted(newUlid());
    expect(await handleGate(db, nobody, PUBLISHED)).toStrictEqual({
      gate: "needs-handle",
      userId: nobody,
    });
    const dee = await accepted(await runner({ username: "dee" }));
    expect(await handleGate(db, dee, PUBLISHED)).toStrictEqual({
      gate: "has-handle",
      userId: dee,
    });
    expect(await handleGate(db, undefined, PUBLISHED)).toStrictEqual({
      gate: "signed-out",
      userId: undefined,
    });
  });

  it("answers leaving for a runner whose account is being deleted, handle or not (ACC-9)", async () => {
    const dee = await runner({ username: "dee" });
    const newcomer = await runner();
    await db.insert(accountDeletions).values([
      { userId: dee, requestedAt: 1, purgeAfter: 2 },
      { userId: newcomer, requestedAt: 1, purgeAfter: 2 },
    ]);
    expect(await handleGate(db, dee, PUBLISHED)).toStrictEqual({
      gate: "leaving",
      userId: dee,
    });
    expect(await handleGate(db, newcomer, PUBLISHED)).toStrictEqual({
      gate: "leaving",
      userId: newcomer,
    });
    await db.delete(accountDeletions);
    await accepted(dee);
    const { gate } = await handleGate(db, dee, PUBLISHED);
    expect(gate).toBe("has-handle");
  });

  it("answers needs-terms for a runner behind on the terms, before O0 and after leaving (ACC-6)", async () => {
    const dee = await runner({ username: "dee" });
    const newcomer = await runner();
    expect(await handleGate(db, dee, PUBLISHED)).toStrictEqual({
      gate: "needs-terms",
      userId: dee,
    });
    expect(await handleGate(db, newcomer, PUBLISHED)).toStrictEqual({
      gate: "needs-terms",
      userId: newcomer,
    });
    // A version behind is behind too.
    await acceptanceOf(db, dee, PUBLISHED - 1, nowSeconds(), "page");
    expect(await handleGate(db, dee, PUBLISHED)).toMatchObject({
      gate: "needs-terms",
    });
    await db
      .insert(accountDeletions)
      .values({ userId: dee, requestedAt: 1, purgeAfter: 2 });
    expect(await handleGate(db, dee, PUBLISHED)).toMatchObject({
      gate: "leaving",
    });
    await accepted(newcomer);
    expect(await handleGate(db, newcomer, PUBLISHED)).toMatchObject({
      gate: "needs-handle",
    });
  });

  it("answers renamed for a runner owed a re-pick, after the terms and before the handle answers (ACC-12)", async () => {
    const renamed = await accepted(await runner({ username: "runner_0042" }));
    await db
      .update(userProfiles)
      .set({ usernameResetReason: "Advertising" })
      .where(eq(userProfiles.userId, renamed));
    expect(await handleGate(db, renamed, PUBLISHED)).toStrictEqual({
      gate: "renamed",
      userId: renamed,
    });
    await keepPlaceholder(db, renamed, "runner_0042");
    expect(await handleGate(db, renamed, PUBLISHED)).toMatchObject({
      gate: "has-handle",
    });
    expect(await usernameOf(db, renamed)).toBe("runner_0042");
  });

  it("asks nothing about the terms while none are published, as today (D-93)", async () => {
    const dee = await runner({ username: "dee" });
    const newcomer = await runner();
    expect(await handleGate(db, dee)).toStrictEqual({
      gate: "has-handle",
      userId: dee,
    });
    expect(await handleGate(db, newcomer)).toStrictEqual({
      gate: "needs-handle",
      userId: newcomer,
    });
  });
});

/**
A runner a moderator renamed from `handle` to `@runner_4821`.
*/
async function renamedFrom(
  handle: string,
  placeholder = "runner_4821",
): Promise<string> {
  const userId = await runner({ username: handle });
  const renamed = await forceRename(db, {
    userId,
    shown: handle,
    typed: placeholder,
    reason: "Offensive or sexual",
    recordedAs: () => db.select().from(userProfiles).limit(0),
  });
  expect(renamed).toMatchObject({ kind: "renamed" });
  return userId;
}

describe("the moderator's placeholder shape (SA-L12)", () => {
  it.each(["runner_4821", "runner_000042"])(
    "is not a runner's to claim: %s",
    async (handle) => {
      const squatter = await runner();
      expect(
        await claimUsername(db, squatter, handle, CLEAR, purgePublicPages),
      ).toStrictEqual({
        kind: "taken",
        username: handle,
        suggestion: undefined,
      });
      expect(await usernameOf(db, squatter)).toBeUndefined();
    },
  );

  it("is refused before the handle is screened", async () => {
    const squatter = await runner();
    let screened = 0;
    await claimUsername(
      db,
      squatter,
      "runner_4821",
      () => {
        screened += 1;
        return Promise.resolve("clear");
      },
      purgePublicPages,
    );
    expect(screened).toBe(0);
  });

  it("is kept by the runner a moderator gave it to", async () => {
    const userId = await renamedFrom("quadzilla_69", "runner_482105");
    expect(
      await claimUsername(db, userId, "runner_482105", CLEAR, purgePublicPages),
    ).toStrictEqual({ kind: "claimed", username: "runner_482105" });
  });

  it("is never offered as a suggestion", async () => {
    await runner({ username: "runner_" });
    await runner({ username: "runner__runs" });
    await runner({ username: "runner__miles" });
    const userId = await runner();
    expect(
      await claimUsername(db, userId, "runner_", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "taken",
      username: "runner_",
      suggestion: undefined,
    });
  });
});

describe("the rename notice (ACC-12; round 27 #16)", () => {
  it("says the handle taken away, the placeholder and why", async () => {
    const userId = await renamedFrom("quadzilla_69");
    expect(await renameNoticeOf(db, userId)).toStrictEqual({
      previous: "quadzilla_69",
      current: "runner_4821",
      reason: "Offensive or sexual",
    });
  });

  it("names the latest handle taken away, not an older one", async () => {
    const userId = await runner({ username: "first_pick" });
    await claimUsername(db, userId, "second_pick", CLEAR, purgePublicPages);
    await db
      .update(usernameHistory)
      .set({ lockedAt: 10 })
      .where(eq(usernameHistory.username, "first_pick"));
    await forceRename(db, {
      userId,
      shown: "second_pick",
      typed: "runner_4821",
      reason: "Advertising",
      recordedAs: () => db.select().from(userProfiles).limit(0),
    });
    expect(await renameNoticeOf(db, userId)).toMatchObject({
      previous: "second_pick",
    });
  });

  it("is nothing once no re-pick is owed, for anyone never renamed, or nobody", async () => {
    const kept = await renamedFrom("quadzilla_69");
    await keepPlaceholder(db, kept, "runner_4821");
    expect(await renameNoticeOf(db, kept)).toBeUndefined();
    expect(
      await renameNoticeOf(db, await runner({ username: "dee" })),
    ).toBeUndefined();
    expect(await renameNoticeOf(db, newUlid())).toBeUndefined();
  });

  it("is nothing, not a throw, for a handle taken away from a runner with no profile row", async () => {
    // `username_history` has no foreign key to the profile, so a lock can
    // outlive the row it was taken from.
    const userId = await renamedFrom("quadzilla_69");
    await db.delete(userProfiles).where(eq(userProfiles.userId, userId));
    expect(await renameNoticeOf(db, userId)).toBeUndefined();
  });

  it("is nothing for a reason with no handle taken away on record", async () => {
    const userId = await runner({ username: "runner_0042" });
    await db
      .update(userProfiles)
      .set({ usernameResetReason: "Advertising" })
      .where(eq(userProfiles.userId, userId));
    expect(await renameNoticeOf(db, userId)).toBeUndefined();
  });

  it("never answers from another runner's locked handle", async () => {
    // Someone else has a locked history row — the most recent one on the
    // table, if the lookup forgot to filter by userId.
    await renamedFrom("quadzilla_69");
    const userId = await runner({ username: "runner_9999" });
    await db
      .update(userProfiles)
      .set({ usernameResetReason: "Advertising" })
      .where(eq(userProfiles.userId, userId));
    expect(await renameNoticeOf(db, userId)).toBeUndefined();
  });

  it("is settled by Save: a claim clears the reason", async () => {
    const userId = await renamedFrom("quadzilla_69");
    expect(
      await claimUsername(db, userId, "quiet_mile", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "claimed",
    });
    expect(await renameNoticeOf(db, userId)).toBeUndefined();
  });

  it("is settled by saving the placeholder itself, which keeps it", async () => {
    const userId = await renamedFrom("quadzilla_69");
    const screen = vi.fn(CLEAR);
    expect(
      await claimUsername(db, userId, "runner_4821", screen, purgePublicPages),
    ).toStrictEqual({ kind: "claimed", username: "runner_4821" });
    expect(screen).not.toHaveBeenCalled();
    expect(await renameNoticeOf(db, userId)).toBeUndefined();
    expect(await usernameOf(db, userId)).toBe("runner_4821");
  });

  it("settles only the runner who saved", async () => {
    const userId = await renamedFrom("quadzilla_69");
    const other = await renamedFrom("other_name", "runner_7777");
    await claimUsername(db, userId, "runner_4821", CLEAR, purgePublicPages);
    expect(await renameNoticeOf(db, other)).toBeDefined();
  });

  it("keeps the placeholder on Keep", async () => {
    const userId = await renamedFrom("quadzilla_69");
    await keepPlaceholder(db, userId, "runner_4821");
    expect(await usernameOf(db, userId)).toBe("runner_4821");
  });

  it("refuses a late Keep after a second rename, and leaves the new reason owed (#1408)", async () => {
    const userId = await renamedFrom("quadzilla_69");
    await forceRename(db, {
      userId,
      shown: "runner_4821",
      typed: "runner_5555",
      reason: "Advertising",
      recordedAs: () => db.select().from(userProfiles).limit(0),
    });

    await expect(keepPlaceholder(db, userId, "runner_4821")).rejects.toThrow(
      "This changed since the page loaded.",
    );
    expect(await renameNoticeOf(db, userId)).toMatchObject({
      reason: "Advertising",
    });
  });

  it("answers a retried Keep as done", async () => {
    const userId = await renamedFrom("quadzilla_69");
    await keepPlaceholder(db, userId, "runner_4821");
    await keepPlaceholder(db, userId, "runner_4821");
    expect(await renameNoticeOf(db, userId)).toBeUndefined();
  });
});

describe("the rename cap (SA-L02)", () => {
  it("retires at most three new handles in thirty days, then refuses", async () => {
    const userId = await runner({ username: "walk_start" });
    for (const handle of ["walk_one", "walk_two", "walk_three"]) {
      expect(
        await claimUsername(db, userId, handle, CLEAR, purgePublicPages),
      ).toStrictEqual({
        kind: "claimed",
        username: handle,
      });
    }

    expect(
      await claimUsername(db, userId, "walk_four", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "too_often",
    });
    expect(await handleOf(userId)).toBe("walk_three");
    expect(await historyOf(userId)).toHaveLength(3);
  });

  it("names when the next change is allowed, on the runner's clock (R60, #820)", async () => {
    const now = 1_800_000_000;
    const clock = vi.spyOn(Date, "now").mockReturnValue(now * 1000);
    onTestFinished(() => {
      clock.mockRestore();
    });
    const userId = newUlid();
    await db.insert(userProfiles).values({
      userId,
      username: "when_current",
      timeZone: "America/Chicago",
    });
    const DAY = 24 * 60 * 60;
    await db.insert(usernameHistory).values([
      // Counted, newest first: the third is the one whose expiry frees a
      // change, so its day plus thirty is the answer.
      { username: "when_a", userId, retiredAt: now - 1 * DAY },
      { username: "when_b", userId, retiredAt: now - 2 * DAY },
      { username: "when_c", userId, retiredAt: now - 5 * DAY },
      { username: "when_d", userId, retiredAt: now - 9 * DAY },
      // Not counted: a moderator's lock, one past the window, and the
      // handle being typed, each newer than when_c.
      { username: "when_lock", userId, retiredAt: now - 3, lockedAt: now },
      { username: "when_old", userId, retiredAt: now - RENAME_WINDOW_S },
      { username: "when_back", userId, retiredAt: now - 4 },
    ]);

    expect(
      await claimUsername(db, userId, "when_back", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "too_often",
      until: now - 5 * DAY + RENAME_WINDOW_S,
      viewer: { homeZone: "America/Chicago" },
    });
  });

  it("holds against claims made in parallel", async () => {
    const userId = await runner({ username: "race_start" });
    const claims = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        claimUsername(
          db,
          userId,
          `race_${String(index)}`,
          CLEAR,
          purgePublicPages,
        ),
      ),
    );

    expect(claims.filter((claim) => claim.kind === "claimed")).toHaveLength(3);
    expect(await historyOf(userId)).toHaveLength(3);
  });

  it("counts only the last thirty days, and not a moderator's lock", async () => {
    const userId = await runner({ username: "old_current" });
    const now = nowSeconds();
    await db.insert(usernameHistory).values([
      { username: "long_ago_a", userId, retiredAt: now - 31 * 24 * 60 * 60 },
      { username: "long_ago_b", userId, retiredAt: now - 31 * 24 * 60 * 60 },
      { username: "recent_a", userId, retiredAt: now - 60 },
      { username: "recent_b", userId, retiredAt: now - 60 },
      { username: "locked_one", userId, retiredAt: now - 60, lockedAt: now },
    ]);

    expect(
      await claimUsername(db, userId, "fresh_one", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "claimed",
    });
    expect(
      await claimUsername(db, userId, "fresh_two", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "too_often",
    });
  });

  it("is thirty days long, counting a handle retired within them", async () => {
    expect(RENAME_WINDOW_S).toBe(2_592_000);
    const userId = await runner({ username: "window_current" });
    const now = nowSeconds();
    await db.insert(usernameHistory).values(
      ["in_a", "in_b", "in_c"].map((username) => ({
        username,
        userId,
        retiredAt: now - 29 * 24 * 60 * 60,
      })),
    );

    expect(
      await claimUsername(db, userId, "window_new", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "too_often",
    });
  });

  it("refuses a runner at the cap before it attempts a write", async () => {
    const userId = await runner({ username: "gate_current" });
    const now = nowSeconds();
    await db.insert(usernameHistory).values(
      ["gate_a", "gate_b", "gate_c"].map((username) => ({
        username,
        userId,
        retiredAt: now - 60,
      })),
    );
    const tracked = trackBatches();

    expect(
      await claimUsername(
        tracked.db,
        userId,
        "gate_new",
        CLEAR,
        purgePublicPages,
      ),
    ).toMatchObject({ kind: "too_often" });
    // The write batch is five statements; a refusal ahead of it makes none.
    expect(tracked.sizes()).not.toContain(5);
  });

  it("refuses a claim whose cap is spent between the read and the write", async () => {
    const userId = await runner({ username: "late_current" });
    const now = nowSeconds();
    await db.insert(usernameHistory).values(
      ["late_a", "late_b"].map((username) => ({
        username,
        userId,
        retiredAt: now - 60,
      })),
    );
    const racing = beforeBatch(async () => {
      await db
        .insert(usernameHistory)
        .values({ username: "late_c", userId, retiredAt: now - 30 });
    });

    // The newest three now are late_c, late_a and late_b: late_a's expiry
    // frees the next change. No home zone yet, so no zone.
    expect(
      await claimUsername(racing, userId, "late_new", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "too_often",
      until: now - 60 + RENAME_WINDOW_S,
      viewer: { homeZone: undefined },
    });
    expect(await handleOf(userId)).toBe("late_current");
  });

  it("keeps an old handle in the history when another change refuses taking it back", async () => {
    const userId = await runner({ username: "back_current" });
    const now = nowSeconds();
    await db.insert(usernameHistory).values([
      { username: "back_a", userId, retiredAt: now - 60 },
      { username: "back_b", userId, retiredAt: now - 60 },
      // Retired before the window, so taking it back would fit the cap.
      { username: "back_old", userId, retiredAt: now - RENAME_WINDOW_S - 60 },
    ]);
    // Another change of the runner's own lands just before the take-back's
    // write, and spends the last rename.
    const landing = beforeBatch(async () => {
      expect(
        await claimUsername(db, userId, "back_new", CLEAR, purgePublicPages),
      ).toMatchObject({
        kind: "claimed",
      });
    });

    expect(
      await claimUsername(landing, userId, "back_old", CLEAR, purgePublicPages),
    ).toMatchObject({ kind: "too_often" });
    expect(await handleOf(userId)).toBe("back_new");
    const history = await historyOf(userId);
    expect(
      history.map((row) => row.username).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(["back_a", "back_b", "back_current", "back_old"]);
  });

  it("refuses, rather than fails, when the profile is gone after it was read", async () => {
    const userId = await runner({ username: "gone_current" });
    const vanishing: ScreenHandle = async () => {
      await db.delete(userProfiles).where(eq(userProfiles.userId, userId));
      return "clear";
    };

    const before = nowSeconds();
    const claim = await claimUsername(
      db,
      userId,
      "gone_new",
      vanishing,
      purgePublicPages,
    );
    // Nothing counts without a profile, so the answer is now.
    expect(claim).toMatchObject({ kind: "too_often" });
    expect(claim.kind === "too_often" && claim.until).toBeGreaterThanOrEqual(
      before,
    );
    expect(claim.kind === "too_often" && claim.until).toBeLessThanOrEqual(
      nowSeconds(),
    );
  });

  it("asks the screen about at most the hour's claims, then says when to try again and asks nothing", async () => {
    const userId = await runner({ username: "side_a" });
    await db
      .update(userProfiles)
      .set({ timeZone: "America/Chicago" })
      .where(eq(userProfiles.userId, userId));
    const screen = vi.fn(CLEAR);
    // Switching between two own handles is never capped by the rename
    // cap, so only the count stops these.
    for (let attempt = 0; attempt < HANDLE_CLAIMS_PER_HOUR; attempt += 1) {
      const handle = attempt % 2 === 0 ? "side_b" : "side_a";
      expect(
        await claimUsername(db, userId, handle, screen, purgePublicPages),
      ).toMatchObject({
        kind: "claimed",
      });
    }
    expect(screen).toHaveBeenCalledTimes(HANDLE_CLAIMS_PER_HOUR);
    screen.mockClear();
    const before = nowSeconds();

    const claim = await claimUsername(
      db,
      userId,
      "side_c",
      screen,
      purgePublicPages,
    );

    expect(claim).toStrictEqual({
      kind: "busy",
      until: expect.any(Number) as unknown,
      viewer: { homeZone: "America/Chicago" },
    });
    expect(claim.kind === "busy" && claim.until).toBeGreaterThan(before);
    expect(claim.kind === "busy" && claim.until).toBeLessThanOrEqual(
      nowSeconds() + 3600,
    );
    expect(screen).not.toHaveBeenCalled();
    // Nothing written: the runner keeps the handle they had.
    const [profile] = await db
      .select({ username: userProfiles.username })
      .from(userProfiles)
      .where(eq(userProfiles.userId, userId));
    expect(profile?.username).toBe("side_a");
  });

  it("counts claims the screen refuses too, and each runner on their own", async () => {
    const userId = await runner();
    const flagged = vi.fn(FLAGGED);
    for (let attempt = 0; attempt < HANDLE_CLAIMS_PER_HOUR; attempt += 1) {
      await claimUsername(db, userId, "rude_one", flagged, purgePublicPages);
    }
    expect(flagged).toHaveBeenCalledTimes(HANDLE_CLAIMS_PER_HOUR);
    expect(
      await claimUsername(db, userId, "rude_one", flagged, purgePublicPages),
    ).toMatchObject({
      kind: "busy",
    });
    expect(flagged).toHaveBeenCalledTimes(HANDLE_CLAIMS_PER_HOUR);

    const other = await runner();
    expect(
      await claimUsername(db, other, "kind_one", CLEAR, purgePublicPages),
    ).toMatchObject({
      kind: "claimed",
    });
  });

  it("tells a runner with no profile yet when to try again, on no home zone", async () => {
    // No profile row: refused claims write none, so the count still runs.
    const userId = newUlid();
    for (let attempt = 0; attempt < HANDLE_CLAIMS_PER_HOUR; attempt += 1) {
      await claimUsername(db, userId, "rude_one", FLAGGED, purgePublicPages);
    }
    expect(
      await claimUsername(db, userId, "kind_one", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "busy",
      until: expect.any(Number) as unknown,
      viewer: { homeZone: undefined },
    });
  });

  it("does not count what is answered before the screen: a reserved word, the handle held, a placeholder", async () => {
    const userId = await runner({ username: "side_a" });
    const screen = vi.fn(CLEAR);
    for (let attempt = 0; attempt < HANDLE_CLAIMS_PER_HOUR + 1; attempt += 1) {
      await claimUsername(db, userId, "side_a", screen, purgePublicPages);
      await claimUsername(db, userId, "admin", screen, purgePublicPages);
    }
    expect(screen).not.toHaveBeenCalled();
    expect(
      await claimUsername(db, userId, "side_b", screen, purgePublicPages),
    ).toMatchObject({
      kind: "claimed",
    });
  });

  it("lets a runner switch back and forth between two handles", async () => {
    const userId = await runner({ username: "side_a" });
    for (const handle of ["side_b", "side_a", "side_b", "side_a", "side_b"]) {
      expect(
        await claimUsername(db, userId, handle, CLEAR, purgePublicPages),
      ).toMatchObject({
        kind: "claimed",
      });
    }
    expect(await historyOf(userId)).toStrictEqual([{ username: "side_a" }]);
  });

  it("never caps a first handle", async () => {
    const userId = await runner();
    const now = nowSeconds();
    await db.insert(usernameHistory).values(
      ["gone_a", "gone_b", "gone_c"].map((username) => ({
        username,
        userId,
        retiredAt: now - 60,
      })),
    );

    expect(
      await claimUsername(db, userId, "first_pick", CLEAR, purgePublicPages),
    ).toStrictEqual({
      kind: "claimed",
      username: "first_pick",
    });
  });
});
