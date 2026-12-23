import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { outfitEntries, runs, userProfiles } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { runCursorOf } from "../../src/lib/contracts/api-v1/runs";
import { newUlid } from "../../src/lib/ids";
import { operationRows } from "../../src/modules/api/operation-rows";
import { pieceRunsPage } from "../../src/modules/api/runs";
import { UpstreamUnavailable } from "../../src/modules/api/unavailable";
import {
  makeItem,
  makeManualBand,
  makeRun,
  makeVerifiedUser,
  resetTables,
} from "../feed/helpers";
import {
  BARE,
  holderOf,
  readApi,
  runIdsOf,
  runnerWithToken,
  runReads,
  runsPageOf,
  runWithKit,
} from "./helpers";

/**
 * `/v1/pieces/{pieceId}/runs` (design 346 §Endpoints) on real D1: the
 * runs one piece was worn on, by scope, and a piece outside the holder's
 * view answering as a made-up id does.
 */
const NULL = z.null().parse(JSON.parse("null"));

const AN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

const db = primaryCoreDb();

// 2026-03-03T00:00:00Z.
const DAY = 1_772_496_000;

beforeEach(async () => {
  await resetTables();
});

describe("/v1/pieces/{pieceId}/runs", () => {
  it("reads the runs the piece was worn on, newest first, the piece in each kit", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const piece = await makeItem({ userId, name: "Half-zip" });
    const tights = await makeItem({ userId, name: "Tights" });
    const older = await runWithKit(userId, "private", DAY, [piece]);
    const newer = await runWithKit(userId, "world", DAY + 60, [tights, piece]);
    await runWithKit(userId, "runners", DAY + 120, [tights]);
    await makeRun({ userId, startedAt: DAY + 180 });
    const page = await runsPageOf(
      `/v1/pieces/${piece}/runs`,
      token,
      "everything",
    );
    expect(page.scope).toBe("everything");
    expect(
      page.data.map(({ id, visibility, kit }) => [
        id,
        visibility,
        kit.map(({ name }) => name),
      ]),
    ).toStrictEqual([
      [newer.runId, "public", ["Tights", "Half-zip"]],
      [older.runId, "private", ["Half-zip"]],
    ]);
    expect(page.data[0]).toMatchObject({
      title: "Test run",
      entryUrl: `https://app.dialed.run/kit/${newer.entryId}`,
    });
    expect(page.next).toBeUndefined();
  });

  it("answers a piece never worn with an empty page", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const piece = await makeItem({ userId });
    expect(
      await runsPageOf(`/v1/pieces/${piece}/runs`, token, "everything"),
    ).toStrictEqual({ data: [], scope: "everything" });
  });

  it("reads only the piece's shared and public runs under shared_and_public, with no title", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const piece = await makeItem({ userId });
    const shared = await runWithKit(userId, "runners", DAY, [piece]);
    const open = await runWithKit(userId, "world", DAY + 1, [piece]);
    await runWithKit(userId, "private", DAY + 2, [piece]);
    await runWithKit(userId, "groups", DAY + 3, [piece]);
    const hidden = await runWithKit(userId, "runners", DAY + 4, [piece]);
    const removed = await runWithKit(userId, "world", DAY + 5, [piece]);
    await db
      .update(outfitEntries)
      .set({ moderationStatus: "hidden_pending_review" })
      .where(eq(outfitEntries.id, hidden.entryId));
    await db
      .update(outfitEntries)
      .set({ moderationStatus: "removed" })
      .where(eq(outfitEntries.id, removed.entryId));
    const page = await runsPageOf(
      `/v1/pieces/${piece}/runs`,
      token,
      "shared_and_public",
    );
    expect(page.scope).toBe("shared_and_public");
    expect(page.data.map(({ id }) => id)).toStrictEqual([
      open.runId,
      shared.runId,
    ]);
    for (const run of page.data) {
      expect(Object.keys(run)).not.toContain("title");
    }
  });

  it("answers another runner's piece, one outside a capped token's view, and a made-up id alike", async () => {
    const { userId, token } = await runnerWithToken("shared_and_public");
    const other = await makeVerifiedUser();
    const theirs = await makeItem({ userId: other });
    await runWithKit(other, "world", DAY, [theirs]);
    const kept = await makeItem({ userId });
    await runWithKit(userId, "private", DAY, [kept]);
    const responses = await Promise.all(
      [theirs, kept, AN_ID].map((id) =>
        readApi(`/v1/pieces/${id}/runs`, token),
      ),
    );
    expect(responses.map(({ status }) => status)).toStrictEqual([
      404, 404, 404,
    ]);
    const bodies = await Promise.all(
      responses.map((response) => response.text()),
    );
    expect(new Set(bodies).size).toBe(1);
    expect(JSON.parse(String(bodies[0]))).toMatchObject({ code: "NOT_FOUND" });
  });

  it("answers an id that is no id as not found", async () => {
    const { token } = await runnerWithToken("everything");
    const response = await readApi("/v1/pieces/half-zip/runs", token);
    expect(response.status).toBe(404);
  });

  it("reads none of another runner's runs for a piece of the holder's on their kit", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const other = await makeVerifiedUser();
    const piece = await makeItem({ userId });
    await runWithKit(other, "world", DAY, [piece]);
    expect(await runIdsOf(`/v1/pieces/${piece}/runs`, token)).toStrictEqual([]);
  });

  it("is the row's own answer, read from a table built for this test", async () => {
    const userId = await makeVerifiedUser();
    const piece = await makeItem({ userId });
    const worn = await runWithKit(userId, "runners", DAY, [piece]);
    const row = operationRows().find(({ id }) => id === "pieceRuns");
    const holder = holderOf(userId, "everything");
    const handle = async (pieceId: string, query: Record<string, string>) =>
      row?.scheme === "apiToken"
        ? row.handle({ ...BARE, params: { pieceId }, query, holder })
        : undefined;
    expect(await handle(piece, {})).toMatchObject({
      answer: "body",
      body: { data: [{ id: worn.runId }], scope: "everything" },
    });
    expect(await handle(piece, { asOf: "2026-03-02" })).toMatchObject({
      answer: "body",
      body: { data: [] },
    });
    expect(await handle(newUlid(), {})).toStrictEqual({ answer: "not-found" });
  });
});

async function wornThreeDays(userId: string) {
  const piece = await makeItem({ userId });
  const worn = [
    await runWithKit(userId, "private", DAY - 86_400 + 3600, [piece]),
    await runWithKit(userId, "private", DAY + 3600, [piece]),
    await runWithKit(userId, "private", DAY + 86_400 + 3600, [piece]),
  ] as const;
  const [before, on, after] = worn.map(({ runId }) => runId);
  return { piece, before, on, after };
}

describe("/v1/pieces/{pieceId}/runs' window and cursor", () => {
  it("caps the runs at asOf's own day, and starts them at since", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const { piece, before, on, after } = await wornThreeDays(userId);
    const path = `/v1/pieces/${piece}/runs`;
    expect(await runIdsOf(`${path}?asOf=2026-03-03`, token)).toStrictEqual([
      on,
      before,
    ]);
    expect(await runIdsOf(`${path}?since=2026-03-03`, token)).toStrictEqual([
      after,
      on,
    ]);
    expect(
      await runIdsOf(
        `${path}?since=2026-03-03T01:00:00Z&asOf=2026-03-03T01:00:00Z`,
        token,
      ),
    ).toStrictEqual([on]);
    expect(
      await runIdsOf(
        `${path}?since=2026-03-03T01:00:01Z&asOf=2026-03-03`,
        token,
      ),
    ).toStrictEqual([]);
  });

  it("walks to the end by its cursor, keeping its place among runs of one second", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const piece = await makeItem({ userId });
    const same: string[] = [];
    for (let index = 0; index < 3; index += 1) {
      const { runId } = await runWithKit(userId, "private", DAY, [piece]);
      same.push(runId);
    }
    const { runId: older } = await runWithKit(userId, "private", DAY - 1, [
      piece,
    ]);
    const newestFirst = [
      ...same.toSorted((left, right) => right.localeCompare(left, "en")),
      older,
    ];
    const path = `/v1/pieces/${piece}/runs?limit=2`;
    const first = await runsPageOf(path, token, "everything");
    expect(first.data.map(({ id }) => id)).toStrictEqual(
      newestFirst.slice(0, 2),
    );
    expect(first.next).toBe(runCursorOf(DAY, String(newestFirst[2])));
    const second = await runsPageOf(
      `${path}&cursor=${String(first.next)}`,
      token,
      "everything",
    );
    expect(second.data.map(({ id }) => id)).toStrictEqual(newestFirst.slice(2));
    expect(second.next).toBeUndefined();
  });

  it.each([
    ["an asOf that is no date", "asOf=soon", "asOf"],
    ["a since that is no date", "since=soon", "since"],
    ["a limit of 0", "limit=0", "limit"],
    ["a cursor the API did not make", `cursor=${"A".repeat(50)}`, "cursor"],
  ])("refuses %s as a 400 naming it", async (_, query, name) => {
    const { userId, token } = await runnerWithToken("everything");
    const piece = await makeItem({ userId });
    const response = await readApi(`/v1/pieces/${piece}/runs?${query}`, token);
    expect(response.status).toBe(400);
    const problem: unknown = await response.json();
    expect(problem).toMatchObject({
      detail: `${name} isn’t a value we can read.`,
    });
  });

  it("refuses the window's from and to, which it does not take", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const piece = await makeItem({ userId });
    const response = await readApi(
      `/v1/pieces/${piece}/runs?from=2026-03-03`,
      token,
    );
    expect(response.status).toBe(400);
  });
});

describe("/v1/pieces/{pieceId}/runs' bands and Garmin", () => {
  it("names each run's band and the runner's zone, as /v1/runs does", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const piece = await makeItem({ userId });
    const { runId } = await runWithKit(userId, "private", DAY, [piece]);
    await makeManualBand(runId, 7.5);
    const { data } = await runsPageOf(
      `/v1/pieces/${piece}/runs`,
      token,
      "everything",
    );
    expect(data).toMatchObject([
      { timeZone: NULL, band: { id: "5-10c", source: "manual" } },
    ]);
  });

  it("reads a runner with no profile row in UTC", async () => {
    const { userId, token } = await runnerWithToken("everything");
    const piece = await makeItem({ userId });
    const { runId } = await runWithKit(userId, "private", DAY, [piece]);
    await db.delete(userProfiles).where(eq(userProfiles.userId, userId));
    const { data } = await runsPageOf(
      `/v1/pieces/${piece}/runs`,
      token,
      "everything",
    );
    expect(data).toMatchObject([
      { id: runId, startedAt: "2026-03-03T00:00:00Z", timeZone: NULL },
    ]);
  });

  it("leaves garmin runs out for any holder but the Garmin account, before the limit", async () => {
    const userId = await makeVerifiedUser();
    const piece = await makeItem({ userId });
    const plain = await runWithKit(userId, "private", DAY, [piece]);
    const garmin = await runWithKit(userId, "private", DAY + 60, [piece]);
    await db
      .update(runs)
      .set({ source: "garmin", deviceName: "Garmin" })
      .where(eq(runs.id, garmin.runId));
    const holder = holderOf(userId, "everything");
    const without = await pieceRunsPage(
      holder,
      piece,
      { limit: 1 },
      runReads(false),
    );
    expect(without?.data.map(({ id }) => id)).toStrictEqual([plain.runId]);
    expect(without?.next).toBeUndefined();
    const withGarmin = await pieceRunsPage(holder, piece, {}, runReads(true));
    expect(
      withGarmin?.data.map(({ id, device }) => [id, device]),
    ).toStrictEqual([
      [garmin.runId, "Garmin"],
      [plain.runId, NULL],
    ]);
  });

  it("fails as upstream unavailable when a weather read fails, but not for a piece it may not read", async () => {
    const userId = await makeVerifiedUser();
    const piece = await makeItem({ userId });
    await runWithKit(userId, "private", DAY, [piece]);
    const cause = new Error("D1 is away");
    const failing = {
      ...runReads(false),
      observations: () => Promise.reject(cause),
    };
    const holder = holderOf(userId, "everything");
    await expect(
      pieceRunsPage(holder, piece, {}, failing),
    ).rejects.toBeInstanceOf(UpstreamUnavailable);
    expect(await pieceRunsPage(holder, AN_ID, {}, failing)).toBeUndefined();
  });
});
