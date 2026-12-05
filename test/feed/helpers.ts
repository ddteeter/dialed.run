/**
 * Shared fixtures for feed-lane tests. Better Auth's `users` table isn't
 * FK-enforced from app tables yet (schema-core.ts comment), so tests use
 * plain ULIDs as user ids without creating real auth users.
 */
import { drizzle } from "drizzle-orm/d1";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";

import { user } from "../../src/db/schema-auth";
import {
  entryTags,
  follows,
  idempotencyKeys,
  notifications,
  outfitEntries,
  outfitEntryItems,
  reactions,
  runConditions,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import {
  manualConditions,
  weatherForecasts,
  weatherObservations,
} from "../../src/db/schema-weather";
import { env } from "../../src/env";
import { entryHalfStatement } from "../../src/modules/feed/conditions/run-conditions-entry";
import { cacheKeyFor } from "../../src/modules/weather/store";
import { weatherHalfStatements } from "../../src/modules/weather/run-conditions-copy";
import type { Audience, ManualSky } from "../../src/lib/contracts";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";

export const NOW = 1_757_000_000;

function coreDb() {
  return drizzle(env.DIALED_CORE);
}

function weatherDb() {
  return drizzle(env.DIALED_WEATHER);
}

export async function makeUser(overrides?: {
  username?: string;
  defaultAudience?: Audience;
  /** Left unset by default, which is what a profile predating R-6 looks
   *  like: the columns exist and hold NULL. */
  tempUnit?: "f" | "c";
  distanceUnit?: "mi" | "km";
}): Promise<string> {
  const userId = newUlid();
  await coreDb()
    .insert(userProfiles)
    .values({
      userId,
      // A real handle (lowercase, the rule's alphabet), since the column
      // is unique regardless of case.
      username:
        overrides?.username ?? `runner_${userId.slice(-8).toLowerCase()}`,
      defaultAudience: overrides?.defaultAudience ?? "runners",
      tempUnit: overrides?.tempUnit,
      distanceUnit: overrides?.distanceUnit,
    });
  return userId;
}

/**
 * A runner with an account whose address is confirmed — what Useful and
 * report wait for (round 26 #11; seam 7). `makeUser` alone leaves no
 * `user` row, which `isVerified` reads as a runner who is gone.
 */
export async function makeVerifiedUser(
  overrides?: Parameters<typeof makeUser>[0],
): Promise<string> {
  const userId = await makeUser(overrides);
  await addAccount(userId, true);
  return userId;
}

/**
 * Better Auth's `user` row for a runner `makeUser` made, confirmed or
 * not, as sign-up and the confirm link leave it.
 */
export async function addAccount(
  userId: string,
  isVerified: boolean,
): Promise<void> {
  const now = new Date();
  await coreDb()
    .insert(user)
    .values({
      id: userId,
      name: "",
      email: `${userId.toLowerCase()}@example.test`,
      emailVerified: isVerified,
      createdAt: now,
      updatedAt: now,
    });
}

export async function makeRun(params: {
  // fallow-ignore-next-line code-duplication -- the shape of a test factory, twice: params -> newUlid -> insert -> return id. The tables, columns and defaults differ, and merging them would mean one factory generic over its own row
  userId: string;
  lat?: number;
  lng?: number;
  startedAt?: number;
  /**
  Default 1800s. Set it longer to span more than one hour bucket.
  */
  durationS?: number;
  /**
  Default the column's own, "none".
  */
  weatherStatus?: "none" | "pending" | "attached" | "manual" | "failed";
}): Promise<string> {
  const runId = newUlid();
  await coreDb()
    .insert(runs)
    .values({
      id: runId,
      userId: params.userId,
      source: "manual",
      startedAt: params.startedAt ?? NOW,
      durationS: params.durationS ?? 1800,
      distanceM: 5000,
      lat: params.lat ?? 44.98,
      lng: params.lng ?? -93.27,
      title: "Test run",
      ...(params.weatherStatus !== undefined && {
        weatherStatus: params.weatherStatus,
      }),
    });
  return runId;
}

export async function makeItem(params: {
  userId: string;
  name?: string;
  category?:
    | "top"
    | "bottom"
    | "headwear"
    | "neckwear"
    | "gloves"
    | "socks"
    | "shoes"
    | "accessory";
  layer?: "base" | "mid" | "outer";
  /**
  The garment's type, as the contract stores it. None by default.
  */
  type?: string;
}): Promise<string> {
  const itemId = newUlid();
  await coreDb()
    .insert(wardrobeItems)
    .values({
      id: itemId,
      userId: params.userId,
      category: params.category ?? "top",
      layer: params.layer,
      type: params.type,
      name: params.name ?? "Test garment",
      origin: "manual",
      createdAt: NOW,
    });
  return itemId;
}

/**
 * Directly inserts an outfit_entries (+ items) row with a controllable
 * `createdAt` — read-path tests (feed windows, consensus windows) need
 * precise timestamps that the real `attachKit` (which stamps `Date.now()`)
 * can't give them.
 */
export async function makeEntry(params: {
  userId: string;
  runId: string;
  audience?: Audience;
  verdict?: number;
  createdAt?: number;
  itemIds?: string[];
}): Promise<string> {
  const entryId = newUlid();
  await coreDb()
    .insert(outfitEntries)
    .values({
      id: entryId,
      runId: params.runId,
      userId: params.userId,
      verdict: params.verdict,
      audience: params.audience ?? "runners",
      createdAt: params.createdAt ?? NOW,
    });
  const itemIds = params.itemIds ?? [];
  if (itemIds.length > 0) {
    await coreDb()
      .insert(outfitEntryItems)
      .values(itemIds.map((itemId) => ({ entryId, itemId })));
  }
  return entryId;
}

/**
 * Deletes every row from each table, in order — the shared shape behind
 * every lane's table reset (`resetTables` below, `test/safety/helpers.ts`'s
 * `resetSafetyTables`). Sequential rather than `db.batch()`: these run once
 * per test file in `beforeEach`, not on a request path, so the batching
 * discipline that matters for production writes buys nothing here, and
 * `batch`'s non-empty-tuple typing would only get in the way of a plain
 * array a lane can freely add tables to.
 */
export async function deleteAllFrom(
  database: DrizzleD1Database,
  tables: readonly SQLiteTable[],
): Promise<void> {
  for (const table of tables) {
    await database.delete(table);
  }
}

/**
 * Storage persists across `it()` blocks within one test file (only the
 * whole file is isolated) — tests whose assertions depend on a global,
 * unscoped scan (consensus's "N of M" counts) need a clean slate rather
 * than relying on per-test-unique fixture data to avoid collisions.
 */
/**
 * The copy of every run's conditions the consensus reads (D-175), written
 * by the real writers: what settling each run and saving each entry would
 * have written. The seeds here put runs, entries and observations straight
 * into their tables, past both writers, so a test that reads the
 * consensus calls this after seeding.
 */
export async function syncRunConditions(): Promise<void> {
  const db = coreDb();
  const everyRun = await db.select({ id: runs.id }).from(runs);
  for (const run of everyRun) {
    const statements = await weatherHalfStatements(db, run.id);
    for (const statement of statements) await statement;
  }
  const everyEntry = await db
    .select({ id: outfitEntries.id })
    .from(outfitEntries);
  for (const entry of everyEntry) await entryHalfStatement(db, entry.id);
}

/**
 * The entry's revision as a screen loading it now would see it (design
 * 321, #1404): what a save sends back as `seenRevision`. Zero for an
 * entry that is not there, as a page that never loaded one would send.
 */
export async function revisionOf(entryId: string): Promise<number> {
  const [row] = await coreDb()
    .select({ revision: outfitEntries.revision })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId));
  return row?.revision ?? 0;
}

/**
 * The law 8b key rows a runner's creates left (design 321, #1404), with
 * what each names.
 */
export async function keyRowsOf(userId: string) {
  return coreDb()
    .select({
      kind: idempotencyKeys.kind,
      key: idempotencyKeys.idempotencyKey,
      targetId: idempotencyKeys.targetId,
    })
    .from(idempotencyKeys)
    .where(eq(idempotencyKeys.userId, userId));
}

export async function resetTables(): Promise<void> {
  await deleteAllFrom(coreDb(), [
    idempotencyKeys,
    outfitEntryItems,
    entryTags,
    notifications,
    reactions,
    outfitEntries,
    runConditions,
    runs,
    wardrobeItems,
    follows,
    userProfiles,
  ]);
  await deleteAllFrom(weatherDb(), [
    weatherObservations,
    weatherForecasts,
    manualConditions,
  ]);
}

/**
A band a runner set for this run in R2b: the run's own, never a cache cell.
*/
export async function makeManualBand(
  runId: string,
  tempC: number,
  sky?: ManualSky,
): Promise<void> {
  await weatherDb()
    .insert(manualConditions)
    .values({ runId, tempC, setAt: NOW, sky });
}

/**
 * The reading for a place now (design 306), as `weather`'s forecast path
 * stores it: in `weather_forecasts`, fetched a moment ago by the real
 * clock, so the path serves it rather than asking the provider. `at` is
 * the hour it is for, in the test's own time.
 */
export async function makeForecast(
  params: CachedReading & { at: number },
): Promise<void> {
  await weatherDb()
    .insert(weatherForecasts)
    .values({
      ...cachedReadingRow(params, params.at),
      fetchedAt: nowSeconds(),
    });
}

interface CachedReading {
  lat: number;
  lng: number;
  tempC: number;
  feelsLikeC: number;
  precipMm?: number;
  timeZone?: string;
}

/**
The cache key and the columns both weather caches store for one reading.
*/
function cachedReadingRow(params: CachedReading, at: number) {
  return {
    ...cacheKeyFor(params.lat, params.lng, new Date(at * 1000)),
    tempC: params.tempC,
    feelsLikeC: params.feelsLikeC,
    humidity: 50,
    windKph: 10,
    precipMm: params.precipMm ?? 0,
    condition: "clear",
    timeZone: params.timeZone,
  };
}

export async function makeObservation(
  params: CachedReading & { startedAt: number },
): Promise<void> {
  await weatherDb()
    .insert(weatherObservations)
    .values({
      id: newUlid(),
      ...cachedReadingRow(params, params.startedAt),
      source: "visualcrossing",
      fetchedAt: NOW,
    });
}
