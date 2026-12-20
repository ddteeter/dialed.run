import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  userProfiles,
} from "../../src/db/schema-core";
import { coreDb, primaryCoreDb } from "../../src/env";
import type { Audience } from "../../src/lib/contracts/audience";
import { PAGE_MAX } from "../../src/lib/contracts/api-v1/reads";
import { runCursorOf } from "../../src/lib/contracts/api-v1/runs";
import { newUlid } from "../../src/lib/ids";
import { kitSelect, runDeps, runsPage } from "../../src/modules/api/runs";
import { UpstreamUnavailable } from "../../src/modules/api/unavailable";
import {
  makeItem,
  makeManualBand,
  makeObservation,
  makeRun,
  makeVerifiedUser,
  resetTables,
} from "../feed/helpers";
import {
  holderOf,
  readApi,
  runIdsOf,
  runnerWithToken,
  runReads,
  runsPageOf,
  runWithKit,
} from "./helpers";

/**
 * `/v1/runs` (design 346 §Endpoints) on real D1 and the real weather
 * database, through the Worker's own deps: each scope, each run's
 * visibility, band and kit, the window and the cursor.
 */
const NULL = z.null().parse(JSON.parse("null"));

const db = primaryCoreDb();

// 2026-03-03T00:00:00Z.
const DAY = 1_772_496_000;

beforeEach(async () => {
  await resetTables();
});

function everything(path: string, token: string) {
  return runsPageOf(path, token, "everything");
}

describe("/v1/runs", () => {
  it("reads every run under everything, newest first, each run's facts", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const itemId = await makeItem({ userId, name: "Half-zip" });
    const older = await makeRun({ userId, startedAt: DAY });
    const newer = await runWithKit(userId, "world", DAY + 3600, [itemId]);
    await db
      .update(runs)
      .set({
        title: "Morning loop",
        distanceM: 10_000,
        durationS: 3120,
        movingS: 3045,
        elevationGainM: 48,
        effort: "easy",
        lat: NULL,
        lng: NULL,
      })
      .where(eq(runs.id, newer.runId));
    await db
      .update(outfitEntries)
      .set({ verdict: -1 })
      .where(eq(outfitEntries.id, newer.entryId));
    await db
      .update(outfitEntryItems)
      .set({ flag: "too_much" })
      .where(eq(outfitEntryItems.entryId, newer.entryId));
    const page = await everything("/v1/runs", token);
    expect(page).toStrictEqual({
      data: [
        {
          id: newer.runId,
          startedAt: "2026-03-03T01:00:00Z",
          timeZone: NULL,
          title: "Morning loop",
          distance: { mi: 6.21, km: 10 },
          durationS: 3120,
          movingS: 3045,
          elevation: { m: 48, ft: 157 },
          indoor: false,
          effort: "easy",
          band: NULL,
          verdict: "a_bit_cold",
          kit: [{ id: itemId, name: "Half-zip", flag: "too_much" }],
          visibility: "public",
          entryUrl: `https://app.dialed.run/kit/${newer.entryId}`,
          source: "manual",
          device: NULL,
        },
        {
          id: older,
          startedAt: "2026-03-03T00:00:00Z",
          timeZone: NULL,
          title: "Test run",
          distance: { mi: 3.11, km: 5 },
          durationS: 1800,
          movingS: NULL,
          elevation: NULL,
          indoor: false,
          effort: NULL,
          band: NULL,
          verdict: NULL,
          kit: [],
          visibility: "private",
          source: "manual",
          device: NULL,
        },
      ],
      scope: "everything",
    });
  });

  it("reads none of another runner's runs", async () => {
    const { token } = await runnerWithToken("everything");
    const other = await makeVerifiedUser();
    await runWithKit(other, "world", DAY);
    expect(await everything("/v1/runs", token)).toStrictEqual({
      data: [],
      scope: "everything",
    });
  });

  it.each<
    [string, Audience, "ok" | "hidden_pending_review" | "removed", string]
  >([
    ["a private kit", "private", "ok", "private"],
    ["a groups kit", "groups", "ok", "private"],
    ["a shared kit", "runners", "ok", "shared"],
    ["a public kit", "world", "ok", "public"],
    [
      "a shared kit that is hidden",
      "runners",
      "hidden_pending_review",
      "private",
    ],
    [
      "a public kit that is hidden",
      "world",
      "hidden_pending_review",
      "private",
    ],
    ["a shared kit that was removed", "runners", "removed", "private"],
    ["a public kit that was removed", "world", "removed", "private"],
  ])(
    "says a run with %s is %4$s, and links only a public one",
    async (_, audience, moderationStatus, visibility) => {
      const { userId, token } = await runnerWithToken("everything");
      const { entryId } = await runWithKit(userId, audience, DAY);
      await db
        .update(outfitEntries)
        .set({ moderationStatus })
        .where(eq(outfitEntries.id, entryId));
      const { data } = await everything("/v1/runs", token);
      expect(data.map((run) => run.visibility)).toStrictEqual([visibility]);
      expect(data.map((run) => run.entryUrl)).toStrictEqual([
        visibility === "public"
          ? `https://app.dialed.run/kit/${entryId}`
          : undefined,
      ]);
    },
  );

  it("reads only shared and public runs under shared_and_public, with no title", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const shared = await runWithKit(userId, "runners", DAY);
    const open = await runWithKit(userId, "world", DAY + 1);
    await runWithKit(userId, "private", DAY + 2);
    await runWithKit(userId, "groups", DAY + 3);
    await makeRun({ userId, startedAt: DAY + 4 });
    const hidden = await runWithKit(userId, "runners", DAY + 5);
    const removed = await runWithKit(userId, "world", DAY + 6);
    await db
      .update(outfitEntries)
      .set({ moderationStatus: "hidden_pending_review" })
      .where(eq(outfitEntries.id, hidden.entryId));
    await db
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, removed.entryId));
    const page = await runsPageOf("/v1/runs", token, "shared_and_public");
    expect(page.scope).toBe("shared_and_public");
    expect(page.data.map(({ id }) => id)).toStrictEqual([
      open.runId,
      shared.runId,
    ]);
    expect(page.data.map(({ visibility }) => visibility)).toStrictEqual([
      "public",
      "shared",
    ]);
    for (const run of page.data) {
      expect(Object.keys(run)).not.toContain("title");
    }
  });

  it("answers a shared run under shared_and_public as another runner sees it: no title, effort or flag, no moving time or climb", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const itemId = await makeItem({ userId, name: "Half-zip" });
    const { runId, entryId } = await runWithKit(userId, "runners", DAY, [
      itemId,
    ]);
    await db
      .update(runs)
      .set({
        title: "Morning loop",
        effort: "workout",
        durationS: 3120,
        movingS: 3045,
        elevationGainM: 48,
        lat: NULL,
        lng: NULL,
      })
      .where(eq(runs.id, runId));
    await db
      .update(outfitEntryItems)
      .set({ flag: "too_much" })
      .where(eq(outfitEntryItems.entryId, entryId));
    const response = await readApi("/v1/runs", token);
    const run = z.record(z.string(), z.unknown());
    const body = z.object({ data: z.array(run) }).parse(await response.json());
    expect(body.data).toHaveLength(1);
    expect(Object.keys(body.data[0] ?? {})).toStrictEqual([
      "id",
      "startedAt",
      "timeZone",
      "distance",
      "durationS",
      "movingS",
      "elevation",
      "indoor",
      "band",
      "verdict",
      "kit",
      "visibility",
      "source",
      "device",
    ]);
    expect(body.data[0]).toMatchObject({
      id: runId,
      durationS: 3120,
      movingS: NULL,
      elevation: NULL,
      kit: [{ id: itemId, name: "Half-zip" }],
    });
  });

  it("answers a public run's moving time and climb under everything alone", async () => {
    const userId = await makeVerifiedUser();
    const { runId } = await runWithKit(userId, "world", DAY);
    await db
      .update(runs)
      .set({ movingS: 3045, elevationGainM: 48 })
      .where(eq(runs.id, runId));
    const own = await runsPage(
      holderOf(userId, "everything"),
      {},
      runReads(false),
    );
    expect(own.data).toMatchObject([
      { visibility: "public", movingS: 3045, elevation: { m: 48, ft: 157 } },
    ]);
    const capped = await runsPage(
      holderOf(userId, "shared_and_public"),
      {},
      runReads(false),
    );
    expect(capped.data).toMatchObject([
      { visibility: "public", movingS: NULL, elevation: NULL },
    ]);
  });

  it("finds one shared run under 250 private ones: the scope is asked before the limit", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const shared = await runWithKit(userId, "runners", DAY);
    // Ten rows a statement: D1 binds at most 100 values to one.
    for (let index = 0; index < 250; index += 10) {
      await db.insert(runs).values(
        Array.from({ length: 10 }, (_, offset) => ({
          id: newUlid(),
          userId,
          source: "manual" as const,
          startedAt: DAY + 60 + index + offset,
          durationS: 1800,
          distanceM: 5000,
          title: "Private",
        })),
      );
    }
    const page = await runsPageOf(
      "/v1/runs?limit=1",
      token,
      "shared_and_public",
    );
    expect(page.data.map(({ id }) => id)).toStrictEqual([shared.runId]);
    expect(page.next).toBeUndefined();
  });

  it("holds a page to 200 when no limit is given, and says where the next starts", async () => {
    const { userId, token } = await runnerWithToken("everything");
    for (let index = 0; index <= PAGE_MAX; index += 10) {
      await db.insert(runs).values(
        Array.from(
          { length: Math.min(10, PAGE_MAX + 1 - index) },
          (_, offset) => ({
            id: newUlid(),
            userId,
            source: "manual" as const,
            startedAt: DAY + index + offset,
            durationS: 1800,
            distanceM: 5000,
            title: "Run",
          }),
        ),
      );
    }
    const page = await everything("/v1/runs", token);
    expect(page.data).toHaveLength(PAGE_MAX);
    expect(page.data.at(-1)?.startedAt).toBe("2026-03-03T00:00:01Z");
    const rest = await everything(
      `/v1/runs?cursor=${String(page.next)}`,
      token,
    );
    expect(rest.data.map(({ startedAt }) => startedAt)).toStrictEqual([
      "2026-03-03T00:00:00Z",
    ]);
    expect(rest.next).toBeUndefined();
  });
});

/**
Three runs a day apart, oldest first.
*/
async function threeDays(userId: string) {
  return [
    await makeRun({ userId, startedAt: DAY - 86_400 + 3600 }),
    await makeRun({ userId, startedAt: DAY + 3600 }),
    await makeRun({ userId, startedAt: DAY + 86_400 + 3600 }),
  ] as const;
}

describe("/v1/runs' window and cursor", () => {
  it("reads from a date's first second through a date's last", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const [before, on, after] = await threeDays(userId);
    expect(await runIdsOf("/v1/runs?from=2026-03-03", token)).toStrictEqual([
      after,
      on,
    ]);
    expect(await runIdsOf("/v1/runs?to=2026-03-03", token)).toStrictEqual([
      on,
      before,
    ]);
    expect(
      await runIdsOf("/v1/runs?from=2026-03-03&to=2026-03-03", token),
    ).toStrictEqual([on]);
    expect(await runIdsOf("/v1/runs?since=2026-03-04", token)).toStrictEqual([
      after,
    ]);
  });

  it("counts a run that starts at the window's own edge, to the second", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const [, on] = await threeDays(userId);
    const at = "2026-03-03T01:00:00Z";
    expect(await runIdsOf(`/v1/runs?from=${at}&to=${at}`, token)).toStrictEqual(
      [on],
    );
    expect(
      await runIdsOf(`/v1/runs?since=${at}&to=${at}`, token),
    ).toStrictEqual([on]);
    expect(
      await runIdsOf("/v1/runs?from=2026-03-03T01:00:01Z&to=2026-03-03", token),
    ).toStrictEqual([]);
    expect(
      await runIdsOf("/v1/runs?from=2026-03-03&to=2026-03-03T00:59:59Z", token),
    ).toStrictEqual([]);
  });

  it("starts at the later of from and since", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const [, on, after] = await threeDays(userId);
    expect(
      await runIdsOf("/v1/runs?from=2026-03-02&since=2026-03-03", token),
    ).toStrictEqual([after, on]);
    expect(
      await runIdsOf("/v1/runs?from=2026-03-04&since=2026-03-02", token),
    ).toStrictEqual([after]);
  });

  it("walks to the end by its cursor, a run on no two pages", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const [oldest, middle, newest] = await threeDays(userId);
    const first = await everything("/v1/runs?limit=2", token);
    expect(first.data.map(({ id }) => id)).toStrictEqual([newest, middle]);
    expect(first.next).toBe(runCursorOf(DAY - 86_400 + 3600, oldest));
    const second = await everything(
      `/v1/runs?limit=2&cursor=${String(first.next)}`,
      token,
    );
    expect(second.data.map(({ id }) => id)).toStrictEqual([oldest]);
    expect(second.next).toBeUndefined();
    const exact = await everything("/v1/runs?limit=3", token);
    expect(exact.next).toBeUndefined();
  });

  it("keeps its place among runs that started in one second, by id", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const ids: string[] = [];
    for (let index = 0; index < 4; index += 1) {
      ids.push(await makeRun({ userId, startedAt: DAY }));
    }
    const older = await makeRun({ userId, startedAt: DAY - 1 });
    const newestFirst = [
      ...ids.toSorted((left, right) => right.localeCompare(left, "en")),
      older,
    ];
    const walked: string[] = [];
    let path = "/v1/runs?limit=2";
    for (let pages = 0; pages < 3; pages += 1) {
      const page = await everything(path, token);
      walked.push(...page.data.map(({ id }) => id));
      path = `/v1/runs?limit=2&cursor=${String(page.next)}`;
    }
    expect(walked).toStrictEqual(newestFirst);
  });

  it("holds the window while it walks", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const [, on, after] = await threeDays(userId);
    const first = await everything("/v1/runs?from=2026-03-03&limit=1", token);
    expect(first.data.map(({ id }) => id)).toStrictEqual([after]);
    const second = await everything(
      `/v1/runs?from=2026-03-03&limit=1&cursor=${String(first.next)}`,
      token,
    );
    expect(second.data.map(({ id }) => id)).toStrictEqual([on]);
    expect(second.next).toBeUndefined();
  });

  it.each([
    ["a from that is no date", "from=soon", "from"],
    ["a to that is no date", "to=2026-13-01", "to"],
    ["a since that is no date", "since=1772496000", "since"],
    ["a limit past the page", "limit=201", "limit"],
    ["a cursor the API did not make", `cursor=${"A".repeat(50)}`, "cursor"],
  ])("refuses %s as a 400 naming it", async (_, query, name) => {
    const { token } = await runnerWithToken("everything");
    const response = await readApi(`/v1/runs?${query}`, token);
    expect(response.status).toBe(400);
    const problem: unknown = await response.json();
    expect(problem).toMatchObject({
      code: "INVALID_REQUEST",
      detail: `${name} isn’t a value we can read.`,
    });
  });

  it("refuses a piece's asOf, which it does not take", async () => {
    const { token } = await runnerWithToken("everything");
    const response = await readApi("/v1/runs?asOf=2026-03-03", token);
    expect(response.status).toBe(400);
  });
});

describe("/v1/runs' bands, zones and kits", () => {
  it("names the band of the weather at the run, on that place's clock", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const runId = await makeRun({ userId, startedAt: DAY + 42_120 });
    await makeObservation({
      lat: 44.98,
      lng: -93.27,
      startedAt: DAY + 42_120,
      tempC: 5,
      feelsLikeC: -17,
      timeZone: "America/New_York",
    });
    const { data } = await everything("/v1/runs", token);
    expect(data).toMatchObject([
      {
        id: runId,
        startedAt: "2026-03-03T06:42:00-05:00",
        timeZone: "America/New_York",
        band: { id: "-20--15c", source: "observed" },
      },
    ]);
    const answered = JSON.stringify(data);
    for (const member of ["temp", "feelsLike", "wind", "sky", "humidity"]) {
      expect(answered).not.toContain(member);
    }
  });

  it("keeps the band a runner set on a run with no place, on the runner's own clock", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const runId = await makeRun({ userId, startedAt: DAY });
    await db
      .update(runs)
      .set({ lat: NULL, lng: NULL, weatherStatus: "manual" })
      .where(eq(runs.id, runId));
    await db
      .update(userProfiles)
      .set({ timeZone: "Asia/Kolkata" })
      .where(eq(userProfiles.userId, userId));
    await makeManualBand(runId, 7.5, "rain");
    const { data } = await everything("/v1/runs", token);
    expect(data).toMatchObject([
      {
        startedAt: "2026-03-03T05:30:00+05:30",
        timeZone: "Asia/Kolkata",
        band: { id: "5-10c", source: "manual" },
      },
    ]);
  });

  it("reads a runner with no profile row in UTC", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const runId = await makeRun({ userId, startedAt: DAY });
    await db.delete(userProfiles).where(eq(userProfiles.userId, userId));
    const { data } = await everything("/v1/runs", token);
    expect(data).toMatchObject([
      { id: runId, startedAt: "2026-03-03T00:00:00Z", timeZone: NULL },
    ]);
  });

  it("lets the band a runner set win over the weather at the run", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const runId = await makeRun({ userId, startedAt: DAY });
    await makeObservation({
      lat: 44.98,
      lng: -93.27,
      startedAt: DAY,
      tempC: 20,
      feelsLikeC: 21,
      timeZone: "America/New_York",
    });
    await makeManualBand(runId, 2.5);
    const { data } = await everything("/v1/runs", token);
    expect(data).toMatchObject([
      { timeZone: NULL, band: { id: "0-5c", source: "manual" } },
    ]);
  });

  it("answers the weather's band under shared_and_public, never the one a runner set", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const both = await runWithKit(userId, "runners", DAY + 42_120);
    await makeObservation({
      lat: 44.98,
      lng: -93.27,
      startedAt: DAY + 42_120,
      tempC: 20,
      feelsLikeC: 21,
      timeZone: "America/New_York",
    });
    await makeManualBand(both.runId, 2.5);
    const set = await runWithKit(userId, "runners", DAY);
    await db
      .update(runs)
      .set({ lat: NULL, lng: NULL, weatherStatus: "manual" })
      .where(eq(runs.id, set.runId));
    await makeManualBand(set.runId, 7.5, "rain");
    const { data } = await runsPageOf("/v1/runs", token, "shared_and_public");
    expect(data).toMatchObject([
      {
        id: both.runId,
        startedAt: "2026-03-03T06:42:00-05:00",
        timeZone: "America/New_York",
        band: { id: "20-25c", source: "observed" },
      },
      { id: set.runId, band: NULL },
    ]);
  });

  it("gives each run its own kit, in the order its pieces were put on", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const [first, second, third] = [
      await makeItem({ userId, name: "Tights" }),
      await makeItem({ userId, name: "Half-zip" }),
      await makeItem({ userId, name: "Gloves" }),
    ];
    // Attached newest id first, so the kit's order is not the ids'.
    const [high, , low] = [first, second, third].toSorted((left, right) =>
      right.localeCompare(left, "en"),
    );
    const worn = await runWithKit(userId, "private", DAY + 1, [
      String(high),
      String(low),
    ]);
    const other = await runWithKit(userId, "runners", DAY, [second]);
    const { data } = await everything("/v1/runs", token);
    expect(
      data.map(({ id, kit }) => [id, kit.map((piece) => piece.id)]),
    ).toStrictEqual([
      [worn.runId, [high, low]],
      [other.runId, [second]],
    ]);
  });

  it("reads a kit's pieces by the holder's own id: another runner's piece on it is not answered", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const other = await makeVerifiedUser();
    const mine = await makeItem({ userId, name: "Mine" });
    const theirs = await makeItem({ userId: other, name: "Theirs" });
    await runWithKit(userId, "runners", DAY, [mine, theirs]);
    const { data } = await everything("/v1/runs", token);
    expect(data.map(({ kit }) => kit.map(({ name }) => name))).toStrictEqual([
      ["Mine"],
    ]);
  });

  it("reads a kit's pieces under shared_and_public only while that scope reads the kit", async () => {
    // The page's runs and their kits are two reads. A kit made private
    // between them is asked for by its id, and answers no piece.
    const userId = await makeVerifiedUser();
    const itemId = await makeItem({ userId, name: "Half-zip" });
    const hidden = await runWithKit(userId, "private", DAY + 1, [itemId]);
    const shared = await runWithKit(userId, "runners", DAY, [itemId]);
    const kitsOf = async (scope: "everything" | "shared_and_public") => {
      const rows = await kitSelect(coreDb(), holderOf(userId, scope), [
        hidden.entryId,
        shared.entryId,
      ]);
      return new Set(rows.map(({ entryId }) => entryId));
    };
    expect(await kitsOf("shared_and_public")).toStrictEqual(
      new Set([shared.entryId]),
    );
    expect(await kitsOf("everything")).toStrictEqual(
      new Set([hidden.entryId, shared.entryId]),
    );
  });

  it("reads the kits of a page of 200 runs, past one statement's parameters", async () => {
    const userId = await makeVerifiedUser();
    const itemId = await makeItem({ userId });
    for (let index = 0; index < 90; index += 1) {
      await runWithKit(userId, "private", DAY + index, [itemId]);
    }
    const page = await runsPage(
      holderOf(userId, "everything"),
      {},
      runReads(false),
    );
    expect(page.data).toHaveLength(90);
    expect(page.data.filter(({ kit }) => kit.length === 1)).toHaveLength(90);
  });
});

async function withGarminRun(userId: string) {
  const plain = await makeRun({ userId, startedAt: DAY });
  const garmin = await makeRun({ userId, startedAt: DAY + 60 });
  await db
    .update(runs)
    .set({ source: "garmin", deviceName: "Garmin" })
    .where(eq(runs.id, garmin));
  return { plain, garmin };
}

describe("/v1/runs and Garmin", () => {
  it("leaves garmin runs out for any holder but the Garmin account, before the limit", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const { plain } = await withGarminRun(userId);
    const page = await everything("/v1/runs?limit=1", token);
    expect(page.data.map(({ id }) => id)).toStrictEqual([plain]);
    expect(page.next).toBeUndefined();
    const read = await runsPage(
      holderOf(userId, "everything"),
      { limit: 1 },
      runReads(false),
    );
    expect(read.data.map(({ id }) => id)).toStrictEqual([plain]);
  });

  it("serves the Garmin account its garmin runs, with the device to credit", async () => {
    const userId = await makeVerifiedUser();
    const { plain, garmin } = await withGarminRun(userId);
    const page = await runsPage(
      holderOf(userId, "everything"),
      {},
      runReads(true),
    );
    expect(
      page.data.map(({ id, source, device }) => [id, source, device]),
    ).toStrictEqual([
      [garmin, "garmin", "Garmin"],
      [plain, "manual", NULL],
    ]);
  });

  it("names the Garmin account from the import's own configuration", () => {
    const vars = { GARMIN_API_KEY: "key", GARMIN_OWNER_USER_ID: "owner" };
    expect(runDeps(vars, "owner").servesGarmin).toBe(true);
    expect(runDeps(vars, "another").servesGarmin).toBe(false);
    expect(runDeps({}, "owner").servesGarmin).toBe(false);
  });
});

describe("/v1/runs when the weather cannot be read", () => {
  it.each(["observations", "bands"] as const)(
    "fails as upstream unavailable, with its cause, when the %s read fails",
    async (read) => {
      const userId = await makeVerifiedUser();
      await makeRun({ userId, startedAt: DAY });
      const cause = new Error("D1 is away");
      const page = runsPage(
        holderOf(userId, "everything"),
        {},
        { ...runReads(false), [read]: () => Promise.reject(cause) },
      );
      await expect(page).rejects.toBeInstanceOf(UpstreamUnavailable);
      await expect(page).rejects.toMatchObject({
        name: "UpstreamUnavailable",
        message: "a weather read failed",
        cause,
      });
    },
  );

  it("reads no band a runner set under shared_and_public, so that read cannot fail it", async () => {
    const userId = await makeVerifiedUser();
    const { runId } = await runWithKit(userId, "runners", DAY);
    const page = await runsPage(
      holderOf(userId, "shared_and_public"),
      {},
      {
        ...runReads(false),
        bands: () => Promise.reject(new Error("D1 is away")),
      },
    );
    expect(page.data).toMatchObject([{ id: runId, band: NULL }]);
  });

  it("fails under shared_and_public too when the observations cannot be read", async () => {
    const userId = await makeVerifiedUser();
    await runWithKit(userId, "runners", DAY);
    const page = runsPage(
      holderOf(userId, "shared_and_public"),
      {},
      {
        ...runReads(false),
        observations: () => Promise.reject(new Error("D1 is away")),
      },
    );
    await expect(page).rejects.toBeInstanceOf(UpstreamUnavailable);
  });
});
