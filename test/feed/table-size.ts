/**
 * Scaling against the table (design 334, part 2; #565): a page's read
 * measured alone, then again beside `OTHER_RUNNERS` other runners' rows in
 * the tables it touches, rows it must not return. A read on an index reads
 * the same rows either way; one that scans reads each other row too.
 *
 * The 1-vs-25 tests beside these (design 182) grow the reading runner's own
 * rows, which a missing index passes: here the table grows instead.
 */
import { getTableColumns } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect } from "vitest";

import { user } from "../../src/db/schema-auth";
import {
  entryPhotos,
  entryTags,
  follows,
  outfitEntries,
  outfitEntryItems,
  reactions,
  runConditions,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { inBatches } from "../../e2e/audit/batching";
import { core, measure, type Measured } from "./feed-scaling";
import { deleteAllFrom, NOW, resetTables } from "./helpers";
import { HOUR } from "./scaling-fixture";

/**
How many other runners a table-size test seeds beside the reading runner.
*/
const OTHER_RUNNERS = 1000;

/**
 * D1's cap on bound parameters in one statement
 * (`test/platform/d1-statement-limits.test.ts` pins it), which a
 * multi-row insert spends one a column a row.
 */
const D1_BOUND_PARAMETERS = 100;

/**
 * Writes `rows` into `table` as multi-row inserts, each under D1's
 * parameter cap counted at every column the table has, sent in batches:
 * a thousand rows is about a hundred statements, not a thousand awaits.
 */
export async function insertInChunks<TTable extends SQLiteTable>(
  table: TTable,
  rows: readonly TTable["$inferInsert"][],
): Promise<void> {
  const perStatement = Math.floor(
    D1_BOUND_PARAMETERS / Object.keys(getTableColumns(table)).length,
  );
  const database = core();
  const statements: BatchItem<"sqlite">[] = [];
  for (let start = 0; start < rows.length; start += perStatement) {
    statements.push(
      database.insert(table).values(rows.slice(start, start + perStatement)),
    );
  }
  await inBatches(database, statements);
}

/**
 * Where the other runners ran: far from `PLACE`, in another band, so no
 * read of the reading runner's place or conditions matches them.
 */
const ELSEWHERE = { lat: -33.87, lng: 151.21, feelsLikeC: 30 };

/**
What `seedOtherRunners` made, for a test that points something at them.
*/
interface OtherRunners {
  userIds: string[];
  entryIds: string[];
}

/**
 * `count` other runners, each a confirmed account with a handle under
 * `handlePrefix`, one garment, and one PUBLIC kit (inside every shared
 * and public index's partial condition) on a run an hour before
 * `NOW` at `ELSEWHERE`, judged in its band (`run_conditions`) — with a tag,
 * a passed photo, a Useful from the next runner, and a follow of the next
 * runner. Every table a feed, profile or consensus read touches grows by
 * `count`, and none of it is the reading runner's or their followees'.
 */
export async function seedOtherRunners(
  count = OTHER_RUNNERS,
  handlePrefix = "zz_other_",
): Promise<OtherRunners> {
  const at = NOW - HOUR;
  const joined = new Date(NOW * 1000);
  const people = Array.from({ length: count }, () => {
    const userId = newUlid();
    return {
      userId,
      itemId: newUlid(),
      runId: newUlid(),
      entryId: newUlid(),
      // Unique however many times this is called: the id's random tail.
      handle: `${handlePrefix}${userId.slice(-10).toLowerCase()}`,
    };
  });
  const next = (index: number) => people[(index + 1) % count]?.userId ?? "";
  await insertInChunks(
    user,
    people.map((p) => ({
      id: p.userId,
      name: "",
      email: `${p.userId.toLowerCase()}@example.test`,
      emailVerified: true,
      createdAt: joined,
      updatedAt: joined,
    })),
  );
  await insertInChunks(
    userProfiles,
    people.map((p) => ({
      userId: p.userId,
      username: p.handle,
      defaultAudience: "runners" as const,
    })),
  );
  await insertInChunks(
    wardrobeItems,
    people.map((p) => ({
      id: p.itemId,
      userId: p.userId,
      category: "top" as const,
      name: "Other top",
      origin: "manual" as const,
      createdAt: at,
    })),
  );
  await insertInChunks(
    runs,
    people.map((p) => ({
      id: p.runId,
      userId: p.userId,
      source: "manual" as const,
      startedAt: at,
      durationS: 1800,
      distanceM: 5000,
      lat: ELSEWHERE.lat,
      lng: ELSEWHERE.lng,
      title: "Other run",
    })),
  );
  await insertInChunks(
    outfitEntries,
    people.map((p) => ({
      id: p.entryId,
      runId: p.runId,
      userId: p.userId,
      verdict: 0,
      audience: "world" as const,
      createdAt: at,
    })),
  );
  await insertInChunks(
    outfitEntryItems,
    people.map((p) => ({ entryId: p.entryId, itemId: p.itemId })),
  );
  await insertInChunks(
    runConditions,
    people.map((p) => ({
      runId: p.runId,
      userId: p.userId,
      feelsLikeC: ELSEWHERE.feelsLikeC,
      minFeelsLikeC: ELSEWHERE.feelsLikeC,
      maxFeelsLikeC: ELSEWHERE.feelsLikeC,
      precipClass: "dry" as const,
      source: "visualcrossing" as const,
      verdict: 0,
      entryCreatedAt: at,
      entryShared: true,
    })),
  );
  await insertInChunks(
    entryTags,
    people.map((p) => ({ entryId: p.entryId, tag: "easy" })),
  );
  await insertInChunks(
    entryPhotos,
    people.map((p) => ({
      id: newUlid(),
      entryId: p.entryId,
      photoKey: `entries/${p.userId}/${p.entryId}/0`,
      position: 0,
      screenStatus: "pass" as const,
    })),
  );
  await insertInChunks(
    reactions,
    people.map((p, index) => ({
      entryId: p.entryId,
      userId: next(index),
      createdAt: at,
    })),
  );
  await insertInChunks(
    follows,
    people.map((p, index) => ({
      followerId: p.userId,
      followeeId: next(index),
      createdAt: at,
    })),
  );
  return {
    userIds: people.map((p) => p.userId),
    entryIds: people.map((p) => p.entryId),
  };
}

/**
 * `resetTables`, and the two tables it leaves that the other runners
 * write: confirmed accounts and photos. Storage lasts the whole file, so
 * without this each test would start beside the last one's thousand.
 */
export async function resetForTableSize(): Promise<void> {
  await resetTables();
  await deleteAllFrom(core(), [entryPhotos, user]);
}

/**
 * `read` on the world as the test seeded it, then beside half of
 * `OTHER_RUNNERS` other runners' rows (`others` writes them), then beside
 * all of them: the same read, by the same reader, each time.
 */
export async function aloneThenBeside<T>(
  read: () => Promise<T>,
  others: (count: number) => Promise<unknown> = seedOtherRunners,
): Promise<{ alone: Measured<T>; half: Measured<T>; beside: Measured<T> }> {
  const alone = await measure(read);
  await others(OTHER_RUNNERS / 2);
  const half = await measure(read);
  await others(OTHER_RUNNERS / 2);
  const beside = await measure(read);
  return { alone, half, beside };
}

/**
 * The bound a table-size test states: beside other runners' rows the read
 * answers what it answered alone, in the same statements, and the rows it
 * reads beside a thousand of them are the rows it read beside five
 * hundred. Not "the rows it read alone": a range seek reads the one row
 * just past its range, which exists only once the table has neighbours,
 * so the first other rows can add one row a seek, and no more after that.
 * A scan of any table the read touches reads every other row: five
 * hundred more.
 */
export function expectUnmoved<T>(measured: {
  alone: Measured<T>;
  half: Measured<T>;
  beside: Measured<T>;
}) {
  const { alone, half, beside } = measured;
  expect(beside.result).toStrictEqual(alone.result);
  expect(half.result).toStrictEqual(alone.result);
  expect(beside.counts.core).toBe(alone.counts.core);
  expect(beside.counts.weather).toBe(alone.counts.weather);
  expect(beside.counts.coreRowsRead).toBe(half.counts.coreRowsRead);
  expect(beside.counts.weatherRowsRead).toBe(half.counts.weatherRowsRead);
}
