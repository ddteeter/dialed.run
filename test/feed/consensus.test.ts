import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { userProfiles } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import { compactConditions as compactConditionsUnsynced } from "../../src/modules/feed/consensus/compact-conditions";
import { conditionsHomeStatement } from "../../src/modules/feed/consensus/home";
import {
  countsInTotals,
  setCountInTotals,
} from "../../src/modules/onboarding/aggregate-prefs";
import { newUlid } from "../../src/lib/ids";
import { pointConditions } from "./conditions-fixture";
import {
  BAND_HALF_WIDTH_C,
  MIN_GROUP_RUNNERS,
  recentPublicEntriesStatement,
  shownGroups,
  WINDOW_DAYS,
} from "../../src/modules/feed/consensus/consensus";
import { MIN_RUNNERS } from "../../src/lib/contracts";
import {
  compactConditions,
  consensusAt,
  matchTally,
  yourConditionsConsensus,
} from "./synced-consensus";
import {
  makeEntry,
  makeItem,
  makeForecast,
  makeManualBand,
  makeObservation,
  makeRun,
  makeUser,
  NOW,
  resetTables,
} from "./helpers";

// The consensus scan is global (not scoped by user), and this pool shares
// one D1 instance across the `it()` blocks in a file, so every test starts
// from a clean slate.
const HOUR = 3600;

afterEach(() => {
  vi.restoreAllMocks();
});
const DAY = 24 * HOUR;
const THREE_DAYS_AGO = NOW - 3 * DAY;
const VIEWER = pointConditions({ tempC: 8, feelsLikeC: 7 });
/**
What `dialed` holds when no matched entry has a verdict yet.
*/
const NOBODY_DIALED = { runners: 0, types: [] };

type Category = "top" | "bottom" | "gloves" | "shoes";

/**
 * The type each category's garment gets, so the sentence's types are
 * countable (R49·137a′). `typed: false` leaves them untyped.
 */
const TYPE_OF = {
  top: "longSleeve",
  bottom: "shorts",
  gloves: "gloves",
  shoes: "shoes",
} as const satisfies Record<Category, string>;

/**
 * One runner, one public entry, logged `ago` seconds before NOW at a place
 * whose observation reads `feelsLikeC` — wearing one garment per category.
 * Each runner gets their own coordinates, so no two share a cache cell.
 */
const place = { next: 0 };
async function runner(
  options: {
    ago?: number;
    feelsLikeC?: number;
    precipMm?: number;
    categories?: Category[];
    userId?: string;
    verdict?: number;
    typed?: boolean;
    layer?: "base" | "outer";
    type?: "tee" | "singlet";
  } = {},
): Promise<string> {
  place.next += 1;
  const lat = (place.next % 80) + 0.5;
  const lng = Math.floor(place.next / 80) + 0.5;
  const at = NOW - (options.ago ?? HOUR);
  const userId = options.userId ?? (await makeUser());
  const itemIds = await Promise.all(
    (options.categories ?? ["top"]).map((category) =>
      makeItem({
        userId,
        category,
        ...(options.typed !== false && {
          type: options.type ?? TYPE_OF[category],
        }),
        ...(options.layer !== undefined && { layer: options.layer }),
      }),
    ),
  );
  const runId = await makeRun({ userId, lat, lng, startedAt: at });
  await makeEntry({
    userId,
    runId,
    createdAt: at,
    itemIds,
    ...(options.verdict !== undefined && { verdict: options.verdict }),
  });
  await makeObservation({
    lat,
    lng,
    startedAt: at,
    tempC: 8,
    feelsLikeC: options.feelsLikeC ?? 7,
    precipMm: options.precipMm ?? 0,
  });
  return userId;
}

/**
How many runners matched `VIEWER` over the last three days, and nothing else.
*/
async function runnersIn(viewerId?: string): Promise<number> {
  const tally = await matchTally(VIEWER, THREE_DAYS_AGO, viewerId);
  return tally.runners;
}

async function runners(count: number, ago = HOUR): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await runner({ ago });
  }
}

describe("the rules round 22 set", () => {
  it("are five runners, two per row, three days then fourteen, ±3°", () => {
    expect(MIN_RUNNERS).toBe(5);
    expect(MIN_GROUP_RUNNERS).toBe(2);
    expect(WINDOW_DAYS).toStrictEqual([3, 14]);
    expect(BAND_HALF_WIDTH_C).toBe(3);
  });
});

describe("matchTally: who matched", () => {
  beforeEach(resetTables);

  it("counts a runner inside the band, the precip class and the window", async () => {
    await runner();
    const tally = await matchTally(VIEWER, THREE_DAYS_AGO);
    expect(tally).toStrictEqual({
      runners: 1,
      groups: { tops: 1 },
      dialed: NOBODY_DIALED,
    });
  });

  it("counts a runner exactly at the band's edge, and not one degree past it", async () => {
    // `<=`: three degrees away is inside a ±3 band.
    await runner({ feelsLikeC: 7 - 3 });
    await runner({ feelsLikeC: 7 + 3 });
    await runner({ feelsLikeC: 7 + 4 });
    expect(await runnersIn()).toBe(2);
  });

  it("leaves out a run whose only conditions are its own band (B1)", async () => {
    // R2b's band is the run's conditions on its own screens, and nowhere
    // an aggregate reads — it is one runner's pick, not the weather.
    const author = await makeUser();
    const itemIds = [await makeItem({ userId: author, category: "top" })];
    const runId = await makeRun({
      userId: author,
      lat: 88,
      lng: 88,
      startedAt: NOW - HOUR,
    });
    await makeEntry({ userId: author, runId, createdAt: NOW - HOUR, itemIds });
    await makeManualBand(runId, 7);

    expect(await runnersIn()).toBe(0);
  });

  it("leaves out a different precip class and an unresolved one", async () => {
    await runner({ precipMm: 5 });
    const author = await makeUser();
    const runId = await makeRun({
      userId: author,
      lat: 89,
      lng: 89,
      startedAt: NOW,
    });
    await makeEntry({ userId: author, runId, createdAt: NOW });

    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 0,
      groups: {},
      dialed: NOBODY_DIALED,
    });
  });

  it("leaves out an entry from before the window", async () => {
    await runner({ ago: 3 * DAY + 1 });
    expect(await runnersIn()).toBe(0);
  });

  it("counts runners, not entries — and a runner once per group", async () => {
    const userId = await runner({ categories: ["top", "bottom"] });
    await runner({ userId, categories: ["top", "top"] });
    await runner({ categories: ["top"] });

    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 2,
      groups: { tops: 2, bottoms: 1 },
      dialed: NOBODY_DIALED,
    });
  });

  it("answers an empty tally, nobody dialed, when nobody logged anything", async () => {
    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 0,
      groups: {},
      dialed: NOBODY_DIALED,
    });
  });

  it("counts the dialed runners apart, with the types they wore when dialed (round 47 #114, R49·137)", async () => {
    await runner({ verdict: 0, categories: ["top", "bottom"] });
    await runner({ verdict: 0, categories: ["top", "bottom"], ago: 2 * HOUR });
    await runner({ verdict: 0, categories: ["top", "gloves"], ago: 3 * HOUR });
    await runner({ verdict: -1, categories: ["top", "gloves"] });
    await runner({ categories: ["bottom"] });

    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 5,
      groups: { tops: 4, bottoms: 3, hands_head: 2 },
      // Two or more to a type, so the one dialed runner's gloves are not
      // here; each type carries its rail group and its last dialed time.
      dialed: {
        runners: 3,
        types: [
          {
            type: "longSleeve",
            runners: 3,
            group: "tops",
            lastDialedAt: NOW - HOUR,
          },
          {
            type: "shorts",
            runners: 2,
            group: "bottoms",
            lastDialedAt: NOW - HOUR,
          },
        ],
      },
    });
  });

  it("counts a runner dialed once, with only their dialed entry's kit", async () => {
    const userId = await runner({ verdict: 0, categories: ["top"] });
    await runner({ userId, verdict: 1, categories: ["shoes"] });
    await runner({ verdict: 0, categories: ["top"], ago: 2 * HOUR });

    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 2,
      groups: { tops: 2, shoes: 1 },
      dialed: {
        runners: 2,
        types: [
          {
            type: "longSleeve",
            runners: 2,
            group: "tops",
            lastDialedAt: NOW - HOUR,
          },
        ],
      },
    });
  });

  it("gives a type the earliest rail group it was worn in, and its latest dialed time", async () => {
    // Worn as an outer layer and as a top: C's rail puts tops first. And
    // dialed at three times: the tie-break reads the latest, whichever
    // order the rows arrive in.
    await runner({ verdict: 0, layer: "outer", ago: 3 * HOUR });
    await runner({ verdict: 0, layer: "base", ago: 5 * HOUR });
    await runner({ verdict: 0, layer: "outer", ago: 2 * HOUR });
    await runner({ verdict: 0, layer: "base", ago: 4 * HOUR });

    const tally = await matchTally(VIEWER, THREE_DAYS_AGO);
    expect(tally.dialed.types).toStrictEqual([
      {
        type: "longSleeve",
        runners: 4,
        group: "tops",
        lastDialedAt: NOW - 2 * HOUR,
      },
    ]);
  });

  it("orders types in one rail group by count, then by name, whatever order they are read in", async () => {
    // Read newest first: tee, then singlet, then long sleeve. All tops, and
    // neither the read order nor the names alone give the answer.
    await runner({ verdict: 0, type: "tee" });
    await runner({ verdict: 0, type: "tee" });
    await runner({ verdict: 0, type: "tee" });
    await runner({ verdict: 0, type: "singlet", ago: 2 * HOUR });
    await runner({ verdict: 0, type: "singlet", ago: 2 * HOUR });
    await runner({ verdict: 0, ago: 3 * HOUR });
    await runner({ verdict: 0, ago: 3 * HOUR });

    const tally = await matchTally(VIEWER, THREE_DAYS_AGO);
    expect(
      tally.dialed.types.map(({ type, runners }) => [type, runners]),
    ).toStrictEqual([
      ["tee", 3],
      ["longSleeve", 2],
      ["singlet", 2],
    ]);
  });

  it("orders types by rail group before count", async () => {
    // Gloves outnumber the long sleeve, and sort first by name, but C's
    // rail puts tops first.
    await runner({ verdict: 0, categories: ["gloves"] });
    await runner({ verdict: 0, categories: ["gloves"] });
    await runner({ verdict: 0, categories: ["gloves"] });
    await runner({ verdict: 0, ago: 2 * HOUR });
    await runner({ verdict: 0, ago: 2 * HOUR });

    const tally = await matchTally(VIEWER, THREE_DAYS_AGO);
    expect(
      tally.dialed.types.map(({ type, runners }) => [type, runners]),
    ).toStrictEqual([
      ["longSleeve", 2],
      ["gloves", 3],
    ]);
  });

  it("counts no type for a piece that has none (R49·137a′)", async () => {
    await runner({ verdict: 0, categories: ["top"], typed: false });
    await runner({ verdict: 0, categories: ["top"], typed: false });

    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 2,
      groups: { tops: 2 },
      dialed: { runners: 2, types: [] },
    });
  });

  it("counts a matching runner who wore nothing in the closet", async () => {
    await runner({ categories: [] });
    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 1,
      groups: {},
      dialed: NOBODY_DIALED,
    });
  });

  it("leaves the viewer's own entries out of what other runners wore", async () => {
    const viewerId = await runner();
    await runner();
    expect(await runnersIn(viewerId)).toBe(1);
    // And only with a viewer to leave out.
    expect(await runnersIn()).toBe(2);
  });

  it("aggregates more entries and garments than D1 binds in one statement", async () => {
    // D1 refuses more than 100 bound parameters in one statement. The scan
    // reads up to 200 entries, and every garment on them is a second list:
    // here 150 of each, so both reads cross the cap.
    const author = await makeUser();
    await makeObservation({
      lat: 11,
      lng: 11,
      startedAt: NOW,
      tempC: 8,
      feelsLikeC: 6,
    });
    for (let index = 0; index < 150; index += 1) {
      const item = await makeItem({ userId: author, category: "top" });
      const runId = await makeRun({
        userId: author,
        lat: 11,
        lng: 11,
        startedAt: NOW,
      });
      await makeEntry({
        userId: author,
        runId,
        createdAt: NOW - index,
        itemIds: [item],
      });
    }

    const tally = await matchTally(VIEWER, THREE_DAYS_AGO);

    expect(tally).toStrictEqual({
      runners: 1,
      groups: { tops: 1 },
      dialed: NOBODY_DIALED,
    });
  });

  it("finds a match behind two hundred newer entries that do not match", async () => {
    // PR #102 review: the window was read `LIMIT 200` newest-first and then
    // filtered, so it answered "the matches among the newest 200" — a busy
    // afternoon somewhere hot hid every runner in the viewer's conditions.
    await runner({ ago: 2 * DAY });
    const author = await makeUser();
    await makeObservation({
      lat: 12,
      lng: 12,
      startedAt: NOW,
      tempC: 30,
      feelsLikeC: 30,
    });
    for (let index = 0; index < 200; index += 1) {
      const runId = await makeRun({
        userId: author,
        lat: 12,
        lng: 12,
        startedAt: NOW,
      });
      await makeEntry({ userId: author, runId, createdAt: NOW - index });
    }

    expect(await runnersIn()).toBe(1);
  });

  it("resolves the recent-public-entries scan with an index seek, no table scan", async () => {
    const database = drizzle(env.DIALED_CORE);
    const { sql, params } = recentPublicEntriesStatement(
      database,
      THREE_DAYS_AGO,
      "01VIEWER",
    ).toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    const details = plan.results.map((row) => row.detail).join("\n");
    expect(details).not.toMatch(/SCAN\s+outfit_entries/i);
    // On the audience's index (design 131, PR B): two equalities, then
    // the window as a range. The boolean's index stays until C2 drops it.
    expect(details).toMatch(
      /SEARCH outfit_entries USING INDEX entries_shared_created \(moderation_status=\? AND created_at>\?\)/u,
    );
    expect(details).not.toMatch(/entries_public_created/u);
  });
});

describe("yourConditionsConsensus: the floor and the window", () => {
  beforeEach(resetTables);

  const band = { feelsC: 7, minC: 4, maxC: 10, precip: "dry" };

  it("shows the block at five runners in three days, and says three days", async () => {
    await runners(5);
    const result = await yourConditionsConsensus(VIEWER, NOW);
    expect(result).toStrictEqual({
      status: "matched",
      runners: 5,
      groups: [{ group: "tops", runners: 5 }],
      dialed: { runners: 0, types: [] },
      windowDays: 3,
      band,
    });
  });

  it("gives the sentence the dialed runners' types, two runners or more to a type", async () => {
    await runner({ verdict: 0, categories: ["top", "bottom"] });
    await runner({ verdict: 0, categories: ["top", "bottom"] });
    await runner({ verdict: 0, categories: ["top", "shoes"] });
    await runners(2);
    const result = await yourConditionsConsensus(VIEWER, NOW);
    expect(result).toMatchObject({
      status: "matched",
      runners: 5,
      dialed: {
        runners: 3,
        types: [
          expect.objectContaining({ type: "longSleeve", runners: 3 }),
          expect.objectContaining({ type: "shorts", runners: 2 }),
        ],
      },
    });
  });

  it("widens once to fourteen days when three have fewer than five", async () => {
    await runners(4);
    await runners(1, 10 * DAY);
    const result = await yourConditionsConsensus(VIEWER, NOW);
    expect(result).toMatchObject({
      status: "matched",
      runners: 5,
      windowDays: 14,
    });
  });

  it("has nothing to show at four runners, after looking back fourteen days", async () => {
    await runners(4);
    await runners(1, 15 * DAY);
    expect(await yourConditionsConsensus(VIEWER, NOW)).toStrictEqual({
      status: "too-few",
      windowDays: 14,
      band,
    });
  });

  it("never widens the band — only the window", async () => {
    // Five runners four degrees off: a wider band would find them all.
    for (let index = 0; index < 5; index += 1) {
      await runner({ feelsLikeC: 7 + 4, ago: 5 * DAY });
    }
    expect(await yourConditionsConsensus(VIEWER, NOW)).toMatchObject({
      status: "too-few",
    });
  });

  it("names its band from the viewer's feels-like and precip", async () => {
    const wet = pointConditions({ tempC: 1, feelsLikeC: -2, precipMm: 4 });
    expect(await yourConditionsConsensus(wet, NOW)).toStrictEqual({
      status: "too-few",
      windowDays: 14,
      band: { feelsC: -2, minC: -5, maxC: 1, precip: "wet" },
    });
  });

  it("does not count the viewer as one of the five", async () => {
    const viewerId = await runner();
    await runners(4);
    expect(await yourConditionsConsensus(VIEWER, NOW, viewerId)).toMatchObject({
      status: "too-few",
    });
  });
});

/**
Turned off through Settings › Privacy's one writer.
*/
async function optOut(userId: string): Promise<void> {
  const { revision } = await countsInTotals(primaryCoreDb(), userId);
  await setCountInTotals(primaryCoreDb(), userId, {
    countInTotals: false,
    seenRevision: revision,
  });
}

describe("the totals switch covers the block (U2 folded into count_in_totals)", () => {
  beforeEach(resetTables);

  it("leaves out a runner who turned totals off, and the floor counts without them", async () => {
    const optedOut = await runner();
    await runners(4);
    expect(await runnersIn()).toBe(5);

    await optOut(optedOut);
    expect(await matchTally(VIEWER, THREE_DAYS_AGO)).toStrictEqual({
      runners: 4,
      groups: { tops: 4 },
      dialed: NOBODY_DIALED,
    });
    expect(await yourConditionsConsensus(VIEWER, NOW)).toMatchObject({
      status: "too-few",
    });
  });

  it("counts a runner who turned totals back on, and one with no profile row", async () => {
    const back = await runner();
    await optOut(back);
    const { revision } = await countsInTotals(primaryCoreDb(), back);
    await setCountInTotals(primaryCoreDb(), back, {
      countInTotals: true,
      seenRevision: revision,
    });
    // Nothing creates a profile at signup: no row is counted, as the
    // column's default says.
    await runner({ userId: newUlid() });
    expect(await runnersIn()).toBe(2);
  });

  it("still shows the block to a viewer who turned totals off", async () => {
    const viewerId = await runner();
    await optOut(viewerId);
    await runners(5);
    expect(await yourConditionsConsensus(VIEWER, NOW, viewerId)).toMatchObject({
      status: "matched",
      runners: 5,
    });
  });

  it("looks each entry's runner up by the profile's primary key, never a scan", async () => {
    const { sql, params } = recentPublicEntriesStatement(
      drizzle(env.DIALED_CORE),
      THREE_DAYS_AGO,
      "01VIEWER",
    ).toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    const details = plan.results.map((row) => row.detail).join("\n");
    expect(details).toMatch(
      /SEARCH user_profiles USING INDEX sqlite_autoindex_user_profiles_1 \(user_id=\?\)/u,
    );
    expect(details).not.toMatch(/SCAN\s+user_profiles/iu);
  });
});

describe("shownGroups", () => {
  it("drops a group worn by fewer than two, and puts the most-worn first", () => {
    expect(
      shownGroups({ tops: 2, bottoms: 5, shoes: 1, outer: 2 }),
    ).toStrictEqual([
      { group: "bottoms", runners: 5 },
      // Equals keep the closet's own group order.
      { group: "tops", runners: 2 },
      { group: "outer", runners: 2 },
    ]);
  });

  it("shows nothing when nothing reaches two", () => {
    expect(shownGroups({ tops: 1 })).toStrictEqual([]);
  });
});

describe("consensusAt", () => {
  beforeEach(resetTables);

  it("shows no block at all when the viewer's conditions are unknown", async () => {
    // Law 5: an empty consensus claims nobody nearby ran in these
    // conditions. "We do not know what they are" is a different statement.
    const viewerId = await runner();
    await runners(5);
    const unknown = {
      fetch: () => Promise.reject(new Error("provider down")),
      report: vi.fn(),
    };

    expect(await consensusAt(80, 80, NOW, viewerId, unknown)).toBeUndefined();
  });

  it("answers once the viewer's reading for now resolves, leaving the viewer out", async () => {
    await makeForecast({ lat: 81, lng: 81, at: NOW, tempC: 8, feelsLikeC: 7 });
    const viewerId = await runner();
    await runners(4);

    expect(await consensusAt(81, 81, NOW, viewerId)).toMatchObject({
      status: "too-few",
    });
    expect(await consensusAt(81, 81, NOW, "01SOMEONE")).toMatchObject({
      status: "matched",
      runners: 5,
    });
  });

  it("never matches on a settled observation where no reading for now is", async () => {
    // The newest hour the observation cache can hold (D-156); the owner
    // declined reading it as "now" (#1354).
    await makeObservation({
      lat: 79,
      lng: 79,
      startedAt: NOW - 3 * HOUR,
      tempC: 8,
      feelsLikeC: 7,
    });
    await runners(5);
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(() =>
        Promise.resolve(new Response("down", { status: 503 })),
      );

    expect(await consensusAt(79, 79, NOW, "01SOMEONE")).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});

describe("compactConditions: E1's line at the saved place (FEED-9)", () => {
  beforeEach(resetTables);

  it("is the matched consensus at the profile's place, leaving the viewer out", async () => {
    await makeForecast({ lat: 82, lng: 82, at: NOW, tempC: 8, feelsLikeC: 7 });
    const viewerId = await viewerAt(82, 82);
    await runners(5);

    expect(await compactConditions(viewerId, NOW)).toMatchObject({
      status: "matched",
      runners: 5,
      windowDays: 3,
    });
  });

  it("is nothing with too few runners, or no saved place", async () => {
    await makeForecast({ lat: 83, lng: 83, at: NOW, tempC: 8, feelsLikeC: 7 });
    await runners(4);

    expect(
      await compactConditions(await viewerAt(83, 83), NOW),
    ).toBeUndefined();
    expect(await compactConditions(await viewerAt(), NOW)).toBeUndefined();
  });

  it("draws no line, and reports, when the conditions read fails", async () => {
    const viewerId = await viewerAt(85, 85);
    const failure = new Error("weather down");
    const report = vi.fn();

    expect(
      await compactConditions(
        viewerId,
        NOW,
        () => Promise.reject(failure),
        report,
      ),
    ).toBeUndefined();
    expect(report).toHaveBeenCalledExactlyOnceWith(failure, {
      userId: viewerId,
      surface: "compact-conditions",
    });
  });

  it("asks the consensus at the saved place, for the viewer", async () => {
    const viewerId = await viewerAt(87, 88);
    const consensus = vi.fn(() => Promise.resolve(undefined));

    await compactConditions(viewerId, NOW, consensus);

    expect(consensus).toHaveBeenCalledExactlyOnceWith(87, 88, NOW, viewerId);
  });

  it("asks nothing and reports nothing when there is no saved place", async () => {
    const consensus = vi.fn();
    const report = vi.fn();

    expect(
      await compactConditions(await viewerAt(), NOW, consensus, report),
    ).toBeUndefined();
    expect(consensus).not.toHaveBeenCalled();
    expect(report).not.toHaveBeenCalled();
  });

  it("draws no line, and does not report, when there is no reading at the place", async () => {
    const report = vi.fn();

    expect(
      await compactConditions(
        await viewerAt(86, 86),
        NOW,
        () => Promise.resolve(undefined),
        report,
      ),
    ).toBeUndefined();
    expect(report).not.toHaveBeenCalled();
  });

  it("reports a failed read of the saved place too, and never rejects", async () => {
    const report = vi.fn();
    const consensus = vi.fn();
    vi.spyOn(env.DIALED_CORE, "prepare").mockImplementation(() => {
      throw new Error("core down");
    });

    expect(
      await compactConditionsUnsynced("01VIEWER", NOW, consensus, report),
    ).toBeUndefined();
    vi.restoreAllMocks();
    expect(consensus).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
      userId: "01VIEWER",
      surface: "compact-conditions",
    });
  });

  it("reads the saved place by the profile's primary key", async () => {
    const { sql, params } = conditionsHomeStatement(
      drizzle(env.DIALED_CORE),
      "01VIEWER",
    ).toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    const details = plan.results.map((row) => row.detail).join("\n");
    expect(details).toMatch(
      /SEARCH user_profiles USING INDEX sqlite_autoindex_user_profiles_1 \(user_id=\?\)/u,
    );
    expect(details).not.toMatch(/SCAN\s+user_profiles/iu);
  });
});

/**
A viewer whose profile saved this place, or none.
*/
async function viewerAt(lat?: number, lng?: number): Promise<string> {
  const viewerId = await makeUser();
  if (lat !== undefined) {
    await drizzle(env.DIALED_CORE)
      .update(userProfiles)
      .set({ lat, lng })
      .where(eq(userProfiles.userId, viewerId));
  }
  return viewerId;
}
