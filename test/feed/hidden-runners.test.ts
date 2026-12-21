import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { user } from "../../src/db/schema-auth";
import {
  accountDeletions,
  outfitEntries,
  usernameHistory,
} from "../../src/db/schema-core";
import { env } from "../../src/env";
import { entryDetailForViewer } from "../../src/modules/feed/entries/entries";
import { followingFeed } from "../../src/modules/feed/following/feed";
import { follow } from "../../src/modules/feed/following/follows";
import {
  otherProfile,
  profileAtHandle,
  recentPublicEntriesStatement,
  visibleRunnerHandle,
  visibleRunnerStatement,
} from "../../src/modules/feed/following/profiles";
import {
  searchRunners,
  searchStatement,
} from "../../src/modules/feed/following/search";
import { banUser } from "../../src/modules/safety/runners/bans";
import { blockRunner } from "../../src/modules/safety/reports/blocks";
import { fileReport } from "../../src/modules/safety/reports/reports";
import { noPurge } from "../purge-spy";
import {
  addAccount,
  makeEntry,
  makeRun,
  makeUser,
  makeVerifiedUser,
  resetTables,
  NOW,
} from "./helpers";
import { oweInCore } from "../queue-fakes";

/**
 * FEED-7 (R-107, R-108): a banned runner, and anyone in a block pair with
 * the viewer, leaves runner search and reads as not found on H — and H's
 * entries go through the viewer-aware visibility rule, so what the viewer
 * reported leaves too. FEED-10: `/@handle`'s answers. FEED-6: the author's
 * own under-review marker on D.
 */
beforeEach(resetTables);

/**
The answer a deleted account's old handle gets.
*/
const NOBODY_HERE = { kind: "gone" };

function db() {
  return drizzle(env.DIALED_CORE);
}

async function foundIds(viewer: string, prefix: string): Promise<string[]> {
  const found = await searchRunners(viewer, prefix);
  return found.map((row) => row.userId);
}

async function markerFor(entryId: string, viewer: string) {
  const detail = await entryDetailForViewer(entryId, viewer);
  return detail?.underReview;
}

async function entryIn(status: "ok" | "hidden_pending_review" | "removed") {
  const author = await makeVerifiedUser();
  const entryId = await postedBy(author);
  await db()
    .update(outfitEntries)
    .set({ moderationStatus: status })
    .where(eq(outfitEntries.id, entryId));
  return { author, entryId };
}

async function reportProfile(reporter: string, runner: string) {
  await fileReport(
    {
      reporterId: reporter,
      subjectType: "profile",
      subjectId: runner,
      reason: "spam",
    },
    oweInCore,
    noPurge,
  );
}

async function planOf(statement: {
  toSQL: () => { sql: string; params: unknown[] };
}): Promise<string> {
  const { sql, params } = statement.toSQL();
  const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...params)
    .all<{ detail: string }>();
  return plan.results.map((row) => row.detail).join("\n");
}

async function followingIds(viewer: string) {
  const page = await followingFeed(viewer);
  return page.items.map((item) => [item.entryId, item.underReview]);
}

async function postedBy(author: string): Promise<string> {
  return makeEntry({
    userId: author,
    runId: await makeRun({ userId: author }),
  });
}

describe("runner search leaves out hidden runners", () => {
  it("drops a banned runner and keeps the one beside them", async () => {
    const viewer = await makeVerifiedUser();
    const banned = await makeVerifiedUser({ username: "kai_banned" });
    const kept = await makeVerifiedUser({ username: "kai_kept" });
    await banUser(
      {
        userId: banned,
        reason: "spam",
        rule: "spam",
        bannedBy: viewer,
      },
      noPurge,
    );

    const found = await searchRunners(viewer, "kai");

    expect(found.map((row) => row.userId)).toStrictEqual([kept]);
  });

  it("drops a runner the viewer blocked, and one who blocked the viewer", async () => {
    const viewer = await makeVerifiedUser();
    const blockedByViewer = await makeVerifiedUser({ username: "lee_one" });
    const blockedViewer = await makeVerifiedUser({ username: "lee_two" });
    const kept = await makeVerifiedUser({ username: "lee_three" });
    await blockRunner(viewer, blockedByViewer);
    await blockRunner(blockedViewer, viewer);

    const found = await searchRunners(viewer, "lee");

    expect(found.map((row) => row.userId)).toStrictEqual([kept]);
  });

  it("is not moved by a block between two other runners", async () => {
    // The pair is the viewer and the result, never any block that happens
    // to name the result.
    const viewer = await makeVerifiedUser();
    const bystander = await makeVerifiedUser();
    const found = await makeVerifiedUser({ username: "moe_found" });
    await blockRunner(bystander, found);
    await blockRunner(found, bystander);

    expect(await foundIds(viewer, "moe")).toStrictEqual([found]);
  });

  it("filters before the LIMIT, so twenty hidden matches cannot empty the page", async () => {
    const viewer = await makeVerifiedUser();
    for (let index = 0; index < 20; index += 1) {
      const hidden = await makeVerifiedUser({
        username: `nia_${String(index)}`,
      });
      await blockRunner(viewer, hidden);
    }
    const kept = await makeVerifiedUser({ username: "nia_kept" });

    expect(await foundIds(viewer, "nia")).toStrictEqual([kept]);
  });

  it("serves the prefix from the NOCASE index and each block probe from the primary key", async () => {
    // The statement searchRunners sends. The handle prefix is a range on
    // `user_profiles_username_nocase`; the block pair is two probes per
    // candidate, each a full-key seek on `blocks_pk` — both ends of the
    // pair are known, so neither needs `blocks_blocked`. Never a scan.
    const { sql, params } = searchStatement(
      drizzle(env.DIALED_CORE),
      "01VIEWER",
      "maya",
    ).toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    const details = plan.results.map((row) => row.detail).join("\n");

    expect(details).toMatch(
      /SEARCH user_profiles USING INDEX user_profiles_username_nocase \(username>\? AND username<\?\)/u,
    );
    expect(
      details.match(
        /SEARCH blocks USING COVERING INDEX blocks_pk \(blocker_id=\? AND blocked_id=\?\)/gu,
      ),
    ).toHaveLength(2);
    expect(details).not.toMatch(/SCAN/u);
  });
});

describe("H reads as not found for a hidden runner", () => {
  it("answers nothing for a banned runner", async () => {
    const viewer = await makeVerifiedUser();
    const banned = await makeVerifiedUser();
    await banUser(
      {
        userId: banned,
        reason: "spam",
        rule: "spam",
        bannedBy: viewer,
      },
      noPurge,
    );

    expect(await otherProfile(banned, viewer)).toBeUndefined();
  });

  it("answers nothing across a block, from either end", async () => {
    const viewer = await makeVerifiedUser();
    const blockedByViewer = await makeVerifiedUser();
    const blockedViewer = await makeVerifiedUser();
    await blockRunner(viewer, blockedByViewer);
    await blockRunner(blockedViewer, viewer);

    expect(await otherProfile(blockedByViewer, viewer)).toBeUndefined();
    expect(await otherProfile(blockedViewer, viewer)).toBeUndefined();
  });

  it("still shows the runner to someone outside the pair", async () => {
    const viewer = await makeVerifiedUser();
    const bystander = await makeVerifiedUser();
    const runner = await makeVerifiedUser();
    await blockRunner(bystander, runner);

    const profile = await otherProfile(runner, viewer);
    expect(profile?.userId).toBe(runner);
  });

  it("leaves out the entry the viewer reported, and only for them", async () => {
    const reporter = await makeVerifiedUser();
    const bystander = await makeVerifiedUser();
    const author = await makeVerifiedUser();
    const reported = await postedBy(author);
    await fileReport(
      {
        reporterId: reporter,
        subjectType: "entry",
        subjectId: reported,
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );

    const seenBy = async (viewer: string) => {
      const profile = await otherProfile(author, viewer);
      return profile?.recentPublicEntries.map((entry) => entry.entryId);
    };
    expect(await seenBy(reporter)).toStrictEqual([]);
    expect(await seenBy(bystander)).toStrictEqual([reported]);
  });
});

describe("profileAtHandle", () => {
  it("finds the runner holding the handle, and whether the viewer follows them", async () => {
    const viewer = await makeVerifiedUser();
    const runner = await makeVerifiedUser({ username: "pia_runs" });
    const followedAt = await follow(viewer, runner);

    const found = await profileAtHandle(viewer, "pia_runs");

    expect(found).toMatchObject({
      kind: "runner",
      followedAt,
      profile: { userId: runner, username: "pia_runs" },
    });
  });

  it("says when the viewer does not follow them yet", async () => {
    const viewer = await makeVerifiedUser();
    await makeVerifiedUser({ username: "quin_runs" });

    expect(await profileAtHandle(viewer, "quin_runs")).toMatchObject({
      kind: "runner",
      followedAt: undefined,
    });
  });

  it("answers `own` for the viewer's own handle", async () => {
    const viewer = await makeVerifiedUser({ username: "rae_self" });

    expect(await profileAtHandle(viewer, "rae_self")).toStrictEqual({
      kind: "own",
    });
  });

  it("answers `changed` for a handle somebody used to hold, and names nobody", async () => {
    const viewer = await makeVerifiedUser();
    const runner = await makeVerifiedUser({ username: "sol_new" });
    await db()
      .insert(usernameHistory)
      .values({ username: "sol_old", userId: runner, retiredAt: NOW });

    expect(await profileAtHandle(viewer, "sol_old")).toStrictEqual({
      kind: "changed",
    });
  });

  it("answers `gone` for a handle nobody has held, or one no handle could be", async () => {
    const viewer = await makeVerifiedUser();

    expect(await profileAtHandle(viewer, "tia_nobody")).toStrictEqual(
      NOBODY_HERE,
    );
    expect(await profileAtHandle(viewer, "_not a handle")).toStrictEqual(
      NOBODY_HERE,
    );
  });

  it("answers `gone` for a banned holder or one in a block pair", async () => {
    const viewer = await makeVerifiedUser();
    const banned = await makeVerifiedUser({ username: "uma_banned" });
    const blocked = await makeVerifiedUser({ username: "uma_blocked" });
    await banUser(
      {
        userId: banned,
        reason: "spam",
        rule: "spam",
        bannedBy: viewer,
      },
      noPurge,
    );
    await blockRunner(blocked, viewer);

    expect(await profileAtHandle(viewer, "uma_banned")).toStrictEqual(
      NOBODY_HERE,
    );
    expect(await profileAtHandle(viewer, "uma_blocked")).toStrictEqual(
      NOBODY_HERE,
    );
  });

  it("gives one answer for every handle with nobody the viewer may see behind it (round 28 #11)", async () => {
    // "so no one can tell them apart": a prober calling the server
    // function gets the same value for each, not a `gone` here and an
    // `undefined` there.
    const viewer = await makeVerifiedUser();
    await db()
      .insert(usernameHistory)
      .values({ username: "vic_deleted", userId: "01DELETED", retiredAt: NOW });
    const banned = await makeVerifiedUser({ username: "vic_banned" });
    await banUser(
      {
        userId: banned,
        reason: "spam",
        rule: "spam",
        bannedBy: viewer,
      },
      noPurge,
    );
    const waiting = await makeUser({ username: "vic_waiting" });
    await addAccount(waiting, false);
    const blocking = await makeVerifiedUser({ username: "vic_blocking" });
    await blockRunner(blocking, viewer);
    const leaving = await makeVerifiedUser({ username: "vic_leaving" });
    await db()
      .insert(accountDeletions)
      .values({ userId: leaving, requestedAt: NOW, purgeAfter: NOW + 1 });

    const answers = await Promise.all(
      [
        "vic_neverheld",
        "vic_deleted",
        "vic_banned",
        "vic_waiting",
        "vic_blocking",
        "vic_leaving",
      ].map((handle) => profileAtHandle(viewer, handle)),
    );

    expect(answers).toStrictEqual(Array.from({ length: 6 }, () => NOBODY_HERE));
  });
});

describe("D's under-review marker", () => {
  it("is set for the author of an entry hidden pending review", async () => {
    const { author, entryId } = await entryIn("hidden_pending_review");

    expect(await markerFor(entryId, author)).toBe(true);
  });

  it("is not set on an entry nobody hid, or one a person removed", async () => {
    const shown = await entryIn("ok");
    const removed = await entryIn("removed");

    expect(await markerFor(shown.entryId, shown.author)).toBe(false);
    expect(await markerFor(removed.entryId, removed.author)).toBe(false);
  });
});

describe("a runner whose profile the viewer reported (D-68)", () => {
  it("leaves the reporter's search, and nobody else's", async () => {
    const reporter = await makeVerifiedUser();
    const bystander = await makeVerifiedUser();
    const reported = await makeVerifiedUser({ username: "vic_reported" });
    const kept = await makeVerifiedUser({ username: "vic_kept" });
    await reportProfile(reporter, reported);

    expect(await foundIds(reporter, "vic")).toStrictEqual([kept]);
    const seenByBystander = await foundIds(bystander, "vic");
    expect(seenByBystander).toHaveLength(2);
    expect(seenByBystander).toContain(reported);
  });

  it("is not moved by a report against one of their entries", async () => {
    // A profile report and an entry report are different subjects, and
    // the entry's id is not the runner's.
    const reporter = await makeVerifiedUser();
    const runner = await makeVerifiedUser({ username: "wen_runs" });
    await fileReport(
      {
        reporterId: reporter,
        subjectType: "entry",
        subjectId: await postedBy(runner),
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );

    expect(await foundIds(reporter, "wen")).toStrictEqual([runner]);
    const profile = await otherProfile(runner, reporter);
    expect(profile?.userId).toBe(runner);
  });

  it("reads as not found on the reporter's H, by id and by handle, and nobody else's", async () => {
    const reporter = await makeVerifiedUser();
    const bystander = await makeVerifiedUser();
    const reported = await makeVerifiedUser({ username: "xan_reported" });
    await reportProfile(reporter, reported);

    expect(await otherProfile(reported, reporter)).toBeUndefined();
    expect(await profileAtHandle(reporter, "xan_reported")).toStrictEqual(
      NOBODY_HERE,
    );
    expect(await visibleRunnerHandle(reported, reporter)).toBeUndefined();
    const seenByBystander = await otherProfile(reported, bystander);
    expect(seenByBystander?.userId).toBe(reported);
    expect(await visibleRunnerHandle(reported, bystander)).toMatchObject({
      username: "xan_reported",
    });
  });

  it("probes the report on its unique index, and H reads the runner by primary key", async () => {
    const details = await planOf(
      visibleRunnerStatement(db(), "01RUNNER", "01VIEWER"),
    );

    expect(details).toMatch(
      /SEARCH user_profiles USING INDEX sqlite_autoindex_user_profiles_1 \(user_id=\?\)/u,
    );
    expect(details).toMatch(
      /SEARCH reports USING COVERING INDEX reports_one_per_reporter \(reporter_id=\? AND subject_type=\? AND subject_id=\?\)/u,
    );
    expect(details).not.toMatch(/SCAN/u);
  });

  it("keeps search's probe on the same index", async () => {
    const details = await planOf(searchStatement(db(), "01VIEWER", "maya"));

    expect(details).toMatch(
      /SEARCH reports USING COVERING INDEX reports_one_per_reporter \(reporter_id=\? AND subject_type=\? AND subject_id=\?\)/u,
    );
  });
});

describe("H's entries", () => {
  it("seek the runner's shared, settled entries newest first, the viewer's rule as probes", async () => {
    const details = await planOf(
      recentPublicEntriesStatement(db(), "01RUNNER", "01VIEWER"),
    );

    expect(details).toMatch(
      /SEARCH outfit_entries USING INDEX entries_user_shared_created \(user_id=\? AND moderation_status=\?\)/u,
    );
    expect(
      details.match(
        /SEARCH blocks USING COVERING INDEX blocks_pk \(blocker_id=\? AND blocked_id=\?\)/gu,
      ),
    ).toHaveLength(2);
    expect(details).toMatch(
      /SEARCH reports USING COVERING INDEX reports_one_per_reporter \(reporter_id=\? AND subject_type=\? AND subject_id=\?\)/u,
    );
    expect(details).not.toMatch(/SCAN|TEMP B-TREE/u);
  });
});

describe("the author's own under-review entry on Following (D-67)", () => {
  it("stays in the author's feed, marked", async () => {
    const { author, entryId } = await entryIn("hidden_pending_review");
    const shown = await postedBy(author);

    // Both at the same instant, so their order is the ids' — not this
    // test's business.
    const ids = await followingIds(author);
    expect(ids).toHaveLength(2);
    expect(ids).toContainEqual([shown, false]);
    expect(ids).toContainEqual([entryId, true]);
  });

  it("is gone from a follower's feed, whose own entries are unmarked", async () => {
    const { author, entryId } = await entryIn("hidden_pending_review");
    const shown = await postedBy(author);
    const follower = await makeVerifiedUser();
    await follow(follower, author);
    const theirs = await postedBy(follower);

    const ids = await followingIds(follower);

    expect(ids).toContainEqual([shown, false]);
    expect(ids).toContainEqual([theirs, false]);
    expect(ids.map(([id]) => id)).not.toContain(entryId);
    // Only the viewer's own post says YOU (the Feed board's own card).
    const page = await followingFeed(follower);
    expect(page.items.map((item) => [item.entryId, item.isOwn])).toStrictEqual(
      page.items.map((item) => [item.entryId, item.entryId === theirs]),
    );
    expect(page.items.some((item) => item.isOwn)).toBe(true);
  });

  it("does not bring back an entry a person removed, or one the author keeps private", async () => {
    const { author } = await entryIn("removed");
    await db()
      .update(outfitEntries)
      .set({
        audience: "private",
        moderationStatus: "hidden_pending_review",
      })
      .where(eq(outfitEntries.id, await postedBy(author)));

    expect(await followingIds(author)).toStrictEqual([]);
  });

  it("still leaves out a followee blocked or reported by the viewer, and a banned one", async () => {
    const viewer = await makeVerifiedUser();
    const blocked = await makeVerifiedUser();
    const reported = await makeVerifiedUser();
    const banned = await makeVerifiedUser();
    for (const runner of [blocked, reported, banned]) {
      await follow(viewer, runner);
    }
    await postedBy(blocked);
    const reportedEntry = await postedBy(reported);
    await postedBy(banned);
    await blockRunner(viewer, blocked);
    await fileReport(
      {
        reporterId: viewer,
        subjectType: "entry",
        subjectId: reportedEntry,
        reason: "spam",
      },
      oweInCore,
      noPurge,
    );
    await banUser(
      {
        userId: banned,
        reason: "spam",
        rule: "spam",
        bannedBy: viewer,
      },
      noPurge,
    );

    expect(await followingIds(viewer)).toStrictEqual([]);
  });
});

describe("an unconfirmed runner is not findable (design 133, D-113 Q2)", () => {
  it("leaves search, H and the old redirect until the address is confirmed", async () => {
    const viewer = await makeVerifiedUser();
    const waiting = await makeUser({ username: "nia_waiting" });
    await addAccount(waiting, false);
    const confirmed = await makeVerifiedUser({ username: "nia_confirmed" });

    expect(await foundIds(viewer, "nia_")).toStrictEqual([confirmed]);
    expect(await otherProfile(waiting, viewer)).toBeUndefined();
    expect(await visibleRunnerHandle(waiting, viewer)).toBeUndefined();
    expect(await profileAtHandle(viewer, "nia_waiting")).toStrictEqual(
      NOBODY_HERE,
    );

    await db()
      .update(user)
      .set({ emailVerified: true })
      .where(eq(user.id, waiting));

    const found = await foundIds(viewer, "nia_");
    expect(found).toHaveLength(2);
    expect(found).toStrictEqual(expect.arrayContaining([confirmed, waiting]));
    expect(await visibleRunnerHandle(waiting, viewer)).toMatchObject({
      username: "nia_waiting",
    });
  });

  it("is not found with no account at all, a runner who is gone", async () => {
    const viewer = await makeVerifiedUser();
    const gone = await makeUser({ username: "oli_gone" });

    expect(await foundIds(viewer, "oli_")).toStrictEqual([]);
    expect(await otherProfile(gone, viewer)).toBeUndefined();
  });
});
