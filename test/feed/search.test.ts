import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { userProfiles } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { follow } from "../../src/modules/feed/following/follows";
import { searchRunners } from "../../src/modules/feed/following/search";
import { blockRunner } from "../../src/modules/safety/reports/blocks";
import {
  makeEntry,
  makeRun,
  makeVerifiedUser,
  NOW,
  resetTables,
} from "./helpers";

/**
 * Runner search (round 22, item 15): a prefix on the handle, never
 * the viewer, and each row knowing whether the viewer already follows —
 * because the Follow pill sits inline on it.
 */
beforeEach(resetTables);

describe("searchRunners", () => {
  it("answers with nothing for a blank query", async () => {
    // Including one that is only spaces: an untrimmed blank becomes
    // `LIKE ' %'`, which is a full scan for nothing.
    const viewer = await makeVerifiedUser();
    await makeVerifiedUser({ username: "somebody" });
    expect(await searchRunners(viewer, "")).toStrictEqual([]);
    expect(await searchRunners(viewer, " ".repeat(3))).toStrictEqual([]);
  });

  it("matches on a trimmed prefix", async () => {
    const viewer = await makeVerifiedUser();
    const userId = await makeVerifiedUser({ username: "tracksmith_runner" });

    expect(await searchRunners(viewer, "  Tracksmith ")).toStrictEqual([
      {
        userId,
        username: "tracksmith_runner",
        followedAt: undefined,
        sharedRuns: 0,
        sharedSince: undefined,
      },
    ]);
  });

  it("matches a prefix, not a substring", async () => {
    const viewer = await makeVerifiedUser();
    await makeVerifiedUser({ username: "fast_runner" });
    expect(await searchRunners(viewer, "runner")).toStrictEqual([]);
  });

  it("never offers the viewer themself", async () => {
    const viewer = await makeVerifiedUser({ username: "dana_kim" });
    const other = await makeVerifiedUser({ username: "dana_lee" });

    const results = await searchRunners(viewer, "dana");

    expect(results.map((result) => result.userId)).toStrictEqual([other]);
  });

  it("says which results the viewer already follows, and only the viewer's follows", async () => {
    const viewer = await makeVerifiedUser();
    const someoneElse = await makeVerifiedUser();
    const followed = await makeVerifiedUser({ username: "ana_followed" });
    const notYet = await makeVerifiedUser({ username: "ana_stranger" });
    const at = await follow(viewer, followed);
    await follow(someoneElse, notYet);

    const results = await searchRunners(viewer, "ana");
    const byId = new Map(results.map((row) => [row.userId, row.followedAt]));

    expect(byId.get(followed)).toBe(at);
    expect(byId.get(notYet)).toBeUndefined();
    expect(byId.has(notYet)).toBe(true);
  });

  it("leaves out a profile that has no handle", async () => {
    // The result type promises a name. A row with none is not a person you
    // can offer to follow.
    const viewer = await makeVerifiedUser();
    await drizzle(env.DIALED_CORE)
      .insert(userProfiles)
      .values({ userId: newUlid(), defaultAudience: "runners" });

    expect(await searchRunners(viewer, "runner")).toStrictEqual([]);
  });

  it("reads `_`, `%` and `\\` as themselves, never as LIKE wildcards", async () => {
    const viewer = await makeVerifiedUser();
    const maya = await makeVerifiedUser({ username: "maya_" });
    await makeVerifiedUser({ username: "mayax" });
    await makeVerifiedUser({ username: "maya_x" });
    const found = await searchRunners(viewer, "maya_");
    expect(
      found.map((row) => row.username).toSorted((a, b) => a.localeCompare(b)),
    ).toStrictEqual(["maya_", "maya_x"]);
    expect(found.map((row) => row.userId)).toContain(maya);
    // None of these is a handle character, so each finds nothing rather than
    // everything.
    expect(await searchRunners(viewer, "%")).toStrictEqual([]);
    expect(await searchRunners(viewer, "m%")).toStrictEqual([]);
    expect(await searchRunners(viewer, "\\")).toStrictEqual([]);
  });

  it("finds the longest handle typed whole, and nobody for one character more", async () => {
    // #1524: D1 refuses a LIKE pattern over 50 bytes, and the field takes
    // 60 characters. Past a handle's 20 the search finds nobody without a
    // query, so the pattern never grows past 41 bytes.
    const viewer = await makeVerifiedUser();
    const longest = "a_".repeat(10);
    const userId = await makeVerifiedUser({ username: longest });

    const found = await searchRunners(viewer, longest);
    expect(found.map((row) => row.userId)).toStrictEqual([userId]);
    expect(await searchRunners(viewer, `${longest}a`)).toStrictEqual([]);
    expect(await searchRunners(viewer, "a".repeat(60))).toStrictEqual([]);
  });

  it("finds a handle typed with the @ the field shows in front of it", async () => {
    const viewer = await makeVerifiedUser();
    const maya = await makeVerifiedUser({ username: "maya" });
    expect(await searchRunners(viewer, " @Maya")).toStrictEqual([
      {
        userId: maya,
        username: "maya",
        followedAt: undefined,
        sharedRuns: 0,
        sharedSince: undefined,
      },
    ]);
  });

  it("is still served by the NOCASE index with the ESCAPE clause", async () => {
    // Rows scanned are what D1 bills: an ESCAPE that cost the LIKE
    // optimisation would scan the table on every keystroke.
    // The pattern bound as a parameter, the way the query sends it.
    const plan = await env.DIALED_CORE.prepare(
      String.raw`EXPLAIN QUERY PLAN SELECT user_id FROM user_profiles WHERE username LIKE ? ESCAPE '\'`,
    )
      .bind(String.raw`maya\_%`)
      .all();
    expect(JSON.stringify(plan.results)).toContain(
      "USING INDEX user_profiles_username_nocase",
    );
  });

  it.each([
    ["the longest prefix the input takes", "a".repeat(60)],
    ["one that is all escapes", "_".repeat(60)],
    [
      "one past D1's pattern limit beside a real handle",
      `maya${"_".repeat(26)}`,
    ],
  ])("answers %s with nothing, not an error", async (_name, typed) => {
    // D1 refuses to compare a row with a LIKE pattern over 50 bytes
    // (`test/platform/d1-statement-limits.test.ts`), and the input takes
    // 60 characters, each of which may be escaped to two. The index read
    // is what keeps that from ever happening: no handle is long enough to
    // fall in such a prefix's range, so no row is compared.
    const viewer = await makeVerifiedUser();
    await makeVerifiedUser({ username: "aaaaaaaaaaaaaaaaaaaa" });
    await makeVerifiedUser({ username: "maya_" });
    expect(await searchRunners(viewer, typed)).toStrictEqual([]);
  });
});

describe("searchRunners: the second line (R55·217)", () => {
  it("counts a runner's shared runs the viewer may see, and the first one's time", async () => {
    const viewer = await makeVerifiedUser();
    const rae = await makeVerifiedUser({ username: "runner_rae" });
    const quiet = await makeVerifiedUser({ username: "runner_quiet" });
    for (const [createdAt, audience] of [
      [NOW - 86_400 * 30, "runners"],
      [NOW - 86_400, "runners"],
      [NOW - 86_400 * 90, "private"],
    ] as const) {
      await makeEntry({
        userId: rae,
        runId: await makeRun({ userId: rae, startedAt: createdAt }),
        createdAt,
        audience,
      });
    }
    // Only private runs: a private run is nobody's number.
    await makeEntry({
      userId: quiet,
      runId: await makeRun({ userId: quiet }),
      audience: "private",
    });

    const results = await searchRunners(viewer, "runner");
    const byId = new Map(results.map((row) => [row.userId, row]));

    expect(byId.get(rae)).toMatchObject({
      sharedRuns: 2,
      sharedSince: NOW - 86_400 * 30,
    });
    expect(byId.get(quiet)).toMatchObject({
      sharedRuns: 0,
      sharedSince: undefined,
    });
  });

  it("counts nothing the viewer could not open: a runner they blocked is not found at all", async () => {
    const viewer = await makeVerifiedUser();
    const blocked = await makeVerifiedUser({ username: "runner_gone" });
    await makeEntry({
      userId: blocked,
      runId: await makeRun({ userId: blocked }),
    });
    await blockRunner(viewer, blocked);

    expect(await searchRunners(viewer, "runner")).toStrictEqual([]);
  });
});
