import { and, eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { runs } from "../../src/db/schema-core";
import { env, primaryCoreDb } from "../../src/env";
import {
  DUPLICATE_WINDOW_S,
  duplicateRunWhere,
  OVERLAP_LOOKBACK_S,
  overlappingRunWhere,
  type Span,
} from "../../src/modules/runs/overlap";
import { makeRun, NOW, resetTables } from "../feed/helpers";

/**
 * When two runs are one activity (design 379): half of the shorter one.
 * A stored run of an hour from `NOW`, asked about from either side.
 */
const db = primaryCoreDb();
const HOUR = 3600;
const RUNNER = "overlap-runner";

beforeEach(resetTables);

async function stored(span: Partial<Span>, source?: "health") {
  const id = await makeRun({
    userId: RUNNER,
    startedAt: NOW,
    durationS: HOUR,
    ...span,
  });
  if (source !== undefined) {
    await db.update(runs).set({ source }).where(eq(runs.id, id));
  }
  return id;
}

async function overlapping(startedAt: number, durationS: number, who = RUNNER) {
  const rows = await db
    .select({ id: runs.id })
    .from(runs)
    .where(overlappingRunWhere(who, { startedAt, durationS }));
  return rows.map(({ id }) => id);
}

async function duplicates(startedAt: number, durationS: number) {
  const rows = await db
    .select({ id: runs.id })
    .from(runs)
    .where(duplicateRunWhere(RUNNER, { startedAt, durationS }));
  return rows.map(({ id }) => id);
}

describe("overlappingRunWhere", () => {
  it("takes half of the shorter run, and not a second less, at either end", async () => {
    const id = await stored({});
    // As long as the stored one: half is 1800 seconds.
    expect(await overlapping(NOW + 1800, HOUR)).toStrictEqual([id]);
    expect(await overlapping(NOW + 1801, HOUR)).toStrictEqual([]);
    expect(await overlapping(NOW - 1800, HOUR)).toStrictEqual([id]);
    expect(await overlapping(NOW - 1801, HOUR)).toStrictEqual([]);
    // Shorter: half of its own 600.
    expect(await overlapping(NOW + HOUR - 300, 600)).toStrictEqual([id]);
    expect(await overlapping(NOW + HOUR - 299, 600)).toStrictEqual([]);
    // Longer: half of the stored one's.
    expect(await overlapping(NOW + 1800, 3 * HOUR)).toStrictEqual([id]);
    expect(await overlapping(NOW + 1801, 3 * HOUR)).toStrictEqual([]);
  });

  it("takes a run inside another, and none that only touches it", async () => {
    const id = await stored({});
    expect(await overlapping(NOW + 600, 60)).toStrictEqual([id]);
    expect(await overlapping(NOW - 600, 3 * HOUR)).toStrictEqual([id]);
    expect(await overlapping(NOW + HOUR, 1)).toStrictEqual([]);
    expect(await overlapping(NOW - 1, 1)).toStrictEqual([]);
  });

  it("looks seven days back, and no further", async () => {
    const id = await stored({ durationS: 30 * 24 * HOUR });
    expect(await overlapping(NOW + OVERLAP_LOOKBACK_S, 60)).toStrictEqual([id]);
    expect(await overlapping(NOW + OVERLAP_LOOKBACK_S + 1, 60)).toStrictEqual(
      [],
    );
  });

  it("asks only about the runner's own runs", async () => {
    await stored({});
    expect(await overlapping(NOW, HOUR, "someone-else")).toStrictEqual([]);
  });

  it("reads a range of the start's index", async () => {
    const { sql, params } = db
      .select({ id: runs.id })
      .from(runs)
      .where(
        and(overlappingRunWhere(RUNNER, { startedAt: NOW, durationS: 60 })),
      )
      .toSQL();
    const plan = await env.DIALED_CORE.prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .bind(...params)
      .all<{ detail: string }>();
    expect(plan.results.map(({ detail }) => detail).join("\n")).toMatch(
      /runs_user_started \(user_id=\? AND started_at>\? AND started_at<\?\)/,
    );
  });
});

describe("duplicateRunWhere", () => {
  it("takes a start within two minutes either side, whatever the durations", async () => {
    const id = await stored({});
    const window = DUPLICATE_WINDOW_S;
    expect(await duplicates(NOW + window, 60)).toStrictEqual([id]);
    expect(await duplicates(NOW - window, 1)).toStrictEqual([id]);
    expect(await duplicates(NOW + window + 1, 60)).toStrictEqual([]);
    expect(await duplicates(NOW - window - 1, 1)).toStrictEqual([]);
  });

  it("takes an overlap with a Health run, and with no other", async () => {
    await stored({});
    expect(await duplicates(NOW + 600, HOUR)).toStrictEqual([]);
    expect(await duplicates(NOW - 600, HOUR)).toStrictEqual([]);
    await resetTables();
    const id = await stored({}, "health");
    expect(await duplicates(NOW + 1800, HOUR)).toStrictEqual([id]);
    expect(await duplicates(NOW - 1800, HOUR)).toStrictEqual([id]);
    expect(await duplicates(NOW + 1801, HOUR)).toStrictEqual([]);
  });
});
