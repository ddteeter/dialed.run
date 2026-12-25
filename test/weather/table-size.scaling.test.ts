import { beforeEach, describe, expect, it } from "vitest";

import { imports, runs } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { retryPendingWeather } from "../../src/modules/weather";
import { queriesDuring } from "../d1-spy";
import { measure } from "../feed/feed-scaling";
import { NOW } from "../feed/helpers";
import { insertInChunks, resetForTableSize } from "../feed/table-size";

/**
 * #1566, in #565's migration: the hourly weather retry reads only the
 * runs still waiting for weather (`runs_weather_pending`, partial) and
 * seeks each one's import (`imports_run`). Before them it scanned every
 * run and built an automatic index over every import, each hour.
 * Each test was checked once with each index dropped, and failed.
 */

beforeEach(resetForTableSize);

/**
Runs a history grows by between the two measurements.
*/
const HISTORY_STEP = 500;

/**
 * `HISTORY_STEP` runs that have their weather, each with the import it
 * came from: the history the retry must not read.
 */
async function settledHistory(): Promise<void> {
  const userId = newUlid();
  const runRows = Array.from({ length: HISTORY_STEP }, (_, index) => ({
    id: newUlid(),
    userId,
    source: "file" as const,
    startedAt: NOW - index * 3600,
    durationS: 1800,
    distanceM: 5000,
    title: "Run",
    weatherStatus: "attached" as const,
  }));
  await insertInChunks(runs, runRows);
  await insertInChunks(
    imports,
    runRows.map((run) => ({
      id: newUlid(),
      userId,
      r2Key: `imports/${run.id}`,
      status: "done" as const,
      runId: run.id,
      createdAt: NOW,
    })),
  );
}

function nothing(): void {
  // The retry reports nothing worth keeping here.
}

async function retry() {
  return retryPendingWeather(nothing);
}

/**
The plan SQLite chooses for `sql`, bound to `params`, one step a line.
*/
async function planOf(sql: string, params: unknown[]): Promise<string[]> {
  const { results } = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .bind(...params)
    .all<{ detail: string }>();
  return results.map((row) => row.detail);
}

describe("the hourly weather retry beside a long history", () => {
  it("reads the same rows beside one and two steps of settled history (runs_weather_pending)", async () => {
    await settledHistory();
    const half = await measure(retry);
    await settledHistory();
    const beside = await measure(retry);

    expect(beside.result).toStrictEqual({ claimed: 0, attached: 0, failed: 0 });
    expect(beside.counts.core).toBe(half.counts.core);
    expect(beside.counts.coreRowsRead).toBe(half.counts.coreRowsRead);
  });

  it("seeks the pending runs and each one's import and key, scanning no table (runs_weather_pending, imports_run, idempotency_keys_pk)", async () => {
    const { statements } = await queriesDuring(retry);
    const [candidates] = statements;
    expect(candidates).toContain("weather_status");
    // Its four parameters: the import's status in the join (#1199), the
    // kind of the key a Health run was sent under (design 379), the run's
    // weather status, and the batch's limit, whose value the plan does not
    // depend on.
    const plan = await planOf(candidates ?? "", ["done", "run", "pending", 1]);

    expect(plan).toContain("SCAN runs USING INDEX runs_weather_pending");
    expect(plan).toContainEqual(
      expect.stringMatching(
        /^SEARCH imports USING (COVERING )?INDEX imports_run /u,
      ),
    );
    expect(plan).toContainEqual(
      expect.stringMatching(
        /^SEARCH idempotency_keys USING (COVERING )?INDEX idempotency_keys_pk /u,
      ),
    );
    expect(plan.join("\n")).not.toMatch(/AUTOMATIC/u);
  });
});
