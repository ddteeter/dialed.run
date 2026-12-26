import { and, eq, inArray, or, sql } from "drizzle-orm";
import type { Column } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import type { Page } from "@playwright/test";

import {
  entryPhotos,
  entryTags,
  follows,
  notifications,
  outfitEntries,
  outfitEntryItems,
  runConditions,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../src/db/schema-core";
import { user } from "../../src/db/schema-auth";
import {
  weatherForecasts,
  weatherObservations,
} from "../../src/db/schema-weather";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { withLocalDb } from "../support/local-db";
import { isServerFnCall } from "../support/server-fn";
import { devVar } from "../support/dev-vars";
import { placeStamps } from "../../src/modules/onboarding/place-stamp";
import { userIdOf } from "./logging-fixtures";
import type { Audience } from "../../src/lib/contracts";
import {
  isStrangerAudience,
  pointSpan,
  weatherHalfOf,
} from "../../src/lib/contracts";

/**
 * What the feed lane's conformance specs share: who the signed-in runner
 * is, rows seeded for one spec and removed after it, and the two readings
 * the harness does not already take — a region's `data-part` order, and
 * one element's own fill.
 *
 * Every spec seeds with ids it generated and deletes exactly those, never
 * a bare table, because the local database is shared with every other
 * spec and demo in the run.
 */

/**
The `feed` demo account's user id — the runner these specs sign in as.
*/
export async function feedUserId(): Promise<string> {
  return userIdOf("feed");
}

/**
 * Leaves the runner following nobody and followed by nobody, which is what
 * "day one" and "no follows" mean — whatever an earlier spec or demo in
 * the same run left behind.
 */
export async function unfollowEveryone(userId: string): Promise<void> {
  await withLocalDb(async ({ core }) => {
    await core
      .delete(follows)
      .where(
        or(eq(follows.followerId, userId), eq(follows.followeeId, userId)),
      );
  });
}

/**
The ids one spec seeded, so it can remove exactly those.
*/
export interface Seeded {
  runners: string[];
  runs: string[];
  entries: string[];
  items: string[];
  photos: string[];
  observations: string[];
  /**
  The cells a viewer's reading for now was seeded at (design 306).
  */
  nowReadings: { latR: number; lngR: number; hourBucket: number }[];
  notifications: string[];
}

export function seeded(): Seeded {
  return {
    runners: [],
    runs: [],
    entries: [],
    items: [],
    photos: [],
    observations: [],
    nowReadings: [],
    notifications: [],
  };
}

/**
A new id, remembered under the table it is about to be written to.
*/
function minted(ids: string[]): string {
  const id = newUlid();
  ids.push(id);
  return id;
}

/**
 * Deletes every row of `table` whose `column` is one of `ids` — the one
 * shape every teardown statement in `removeSeeded` shares.
 *
 * An empty `ids` sends nothing: drizzle renders `inArray` over an empty
 * list as `where false`, which deletes nothing but still takes the
 * database's write lock, and so still meets the dev server's writes.
 */
async function deleteByIds(
  db: DrizzleD1Database,
  table: SQLiteTable,
  column: Column,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await db.delete(table).where(inArray(column, ids));
}

export async function removeSeeded(rows: Seeded): Promise<void> {
  // Children before parents: each table, the column that names the seeded
  // rows, and which of the seeded id lists those are.
  const coreTeardown: readonly [SQLiteTable, Column, readonly string[]][] = [
    [entryPhotos, entryPhotos.id, rows.photos],
    [entryTags, entryTags.entryId, rows.entries],
    [outfitEntryItems, outfitEntryItems.entryId, rows.entries],
    [outfitEntries, outfitEntries.id, rows.entries],
    [runs, runs.id, rows.runs],
    [wardrobeItems, wardrobeItems.id, rows.items],
    [follows, follows.followeeId, rows.runners],
    [userProfiles, userProfiles.userId, rows.runners],
    [user, user.id, rows.runners],
    [notifications, notifications.id, rows.notifications],
    // What the app wrote *about* a seeded entry: opening one's own sparse
    // entry records a `verdict_prompt` row (`recordVerdictPrompted`), and
    // left behind it sat unread among M's seeded rows, so M read three
    // rows as white where the board draws the third on the paper.
    [notifications, notifications.subjectId, rows.entries],
  ];
  await withLocalDb(async ({ core, weather }) => {
    // The copies of the seeded runs' conditions (D-175), which name only
    // the run.
    await deleteByIds(core, runConditions, runConditions.runId, rows.runs);
    for (const [table, column, ids] of coreTeardown) {
      await deleteByIds(core, table, column, ids);
    }
    await deleteByIds(
      weather,
      weatherObservations,
      weatherObservations.id,
      rows.observations,
    );
    for (const cell of rows.nowReadings) await forgetNowReading(weather, cell);
  });
}

/**
The reading for now at one cell, gone.
*/
async function forgetNowReading(
  weather: DrizzleD1Database,
  cell: Seeded["nowReadings"][number],
): Promise<void> {
  await weather.delete(weatherForecasts).where(cellIs(weatherForecasts, cell));
}

/**
The rows of a weather cache at one cell.
*/
function cellIs(
  cache: typeof weatherForecasts | typeof weatherObservations,
  cell: Seeded["nowReadings"][number],
) {
  return and(
    eq(cache.latR, cell.latR),
    eq(cache.lngR, cell.lngR),
    eq(cache.hourBucket, cell.hourBucket),
  );
}

/**
The columns both weather caches store for one seeded reading.
*/
function seededReadingColumns(reading: {
  feelsLikeC: number;
  precipMm?: number;
  condition?: string;
}) {
  return {
    tempC: reading.feelsLikeC + 1,
    feelsLikeC: reading.feelsLikeC,
    humidity: 60,
    windKph: 10,
    precipMm: reading.precipMm ?? 0,
    condition: reading.condition ?? "clear",
  };
}

/**
 * The viewer's reading for now at a place, as the forecast path stores one
 * (design 306): fetched a moment ago, so Conditions serves it rather than
 * asking the provider. `lat`/`lng` are taken as already rounded to the
 * cache's two places.
 *
 * Stored for the hour of `at` and the hour after it: the page looks under
 * the hour it is read in, and the clock can pass into the next one between
 * the seed and that read (#2200).
 */
export async function seedNowReading(
  rows: Seeded,
  place: { lat: number; lng: number },
  at: number,
  reading: { feelsLikeC: number; precipMm?: number; condition?: string },
): Promise<void> {
  const hour = Math.floor(at / 3600);
  const cells = [hour, hour + 1].map((hourBucket) => ({
    latR: place.lat,
    lngR: place.lng,
    hourBucket,
  }));
  rows.nowReadings.push(...cells);
  await withLocalDb(async ({ weather }) => {
    for (const cell of cells) {
      // A run killed mid-spec leaves its reading behind, and the key is the
      // primary key: take the cell back before claiming it.
      await forgetNowReading(weather, cell);
      await weather.insert(weatherForecasts).values({
        ...cell,
        ...seededReadingColumns(reading),
        fetchedAt: nowSeconds(),
      });
    }
  });
}

/**
 * A reading at a place and hour, exactly as the attach path caches one.
 * `lat`/`lng` are taken as already rounded to the cache's two places.
 */
async function seedObservation(
  rows: Seeded,
  place: { lat: number; lng: number },
  at: number,
  reading: { feelsLikeC: number; precipMm?: number; condition?: string },
  runId?: string,
): Promise<void> {
  const observation = {
    id: minted(rows.observations),
    runId,
    latR: place.lat,
    lngR: place.lng,
    hourBucket: Math.floor(at / 3600),
    ...seededReadingColumns(reading),
    source: "visualcrossing" as const,
    fetchedAt: nowSeconds(),
  };
  await withLocalDb(async ({ weather }) => {
    // A run killed mid-spec leaves its reading behind, and the cache key
    // is unique: take the cell back before claiming it.
    await weather
      .delete(weatherObservations)
      .where(cellIs(weatherObservations, observation));
    await weather.insert(weatherObservations).values(observation);
  });
}

export interface EntrySeed {
  userId: string;
  place: { lat: number; lng: number };
  startedAt: number;
  feelsLikeC?: number;
  verdict?: number;
  audience?: Audience;
  isIndoor?: boolean;
  category?: SeededCategory;
  itemName?: string;
  tags?: ("hands_cold" | "overheated_late" | "chafed")[];
  /**
  `hidden_pending_review` for an entry reports have hidden: its author
  alone still sees it, marked (D-67).
  */
  moderationStatus?: "ok" | "hidden_pending_review";
}

/**
 * The copy of a seeded run's conditions the consensus reads (D-175), as
 * settling the run and saving its entry would have written it: the one
 * reading seeded at its start, which is every hour the cache holds for it.
 * Built by the writer's own `weatherHalfOf`, not restated here.
 */
async function seedRunCopy(
  runId: string,
  params: EntrySeed,
  feelsLikeC: number,
): Promise<void> {
  const half = weatherHalfOf({
    tempC: feelsLikeC + 1,
    feelsLikeC,
    precipMm: 0,
    condition: "clear",
    windKph: 10,
    source: "visualcrossing",
    span: pointSpan(feelsLikeC + 1, feelsLikeC),
  });
  await withLocalDb(async ({ core }) => {
    await core.insert(runConditions).values({
      runId,
      userId: params.userId,
      ...half,
      verdict: params.verdict,
      entryCreatedAt: params.startedAt,
      entryShared: isStrangerAudience(params.audience ?? "runners"),
    });
  });
}

/**
 * A runner's run and its entry, public by default, with one garment worn
 * and, when `feelsLikeC` is given, the reading at its start.
 */
export async function seedEntry(
  rows: Seeded,
  params: EntrySeed,
): Promise<{ runId: string; entryId: string }> {
  const runId = minted(rows.runs);
  const entryId = minted(rows.entries);
  const itemId = minted(rows.items);
  await withLocalDb(async ({ core }) => {
    await core.insert(wardrobeItems).values({
      id: itemId,
      userId: params.userId,
      name: params.itemName ?? "Long sleeve",
      category: params.category ?? "top",
      // A type, so E2-lite's sentence can name it (R49·137a′).
      type: SEEDED_TYPE[params.category ?? "top"],
      origin: "manual",
      createdAt: params.startedAt,
    });
    await core.insert(runs).values({
      id: runId,
      userId: params.userId,
      title: "Conformance",
      source: "manual",
      startedAt: params.startedAt,
      durationS: 2600,
      distanceM: 8047,
      lat: params.place.lat,
      lng: params.place.lng,
      indoor: params.isIndoor ?? false,
      weatherStatus: "attached",
    });
    await core.insert(outfitEntries).values({
      id: entryId,
      userId: params.userId,
      runId,
      verdict: params.verdict,
      audience: params.audience ?? "runners",
      createdAt: params.startedAt,
      moderationStatus: params.moderationStatus ?? "ok",
    });
    await core.insert(outfitEntryItems).values({ entryId, itemId });
    const tags = params.tags ?? [];
    for (const tag of tags) {
      await core.insert(entryTags).values({ entryId, tag });
    }
  });
  if (params.feelsLikeC !== undefined) {
    await seedObservation(
      rows,
      params.place,
      params.startedAt,
      { feelsLikeC: params.feelsLikeC },
      runId,
    );
    await seedRunCopy(runId, params, params.feelsLikeC);
  }
  return { runId, entryId };
}

/**
 * Inserts one row through Drizzle — the shape every seed helper below
 * shares once the minted id and the table-specific fields are set.
 */
async function insertRow<TTable extends SQLiteTable>(
  table: TTable,
  values: TTable["$inferInsert"],
): Promise<void> {
  await withLocalDb(({ core }) => core.insert(table).values(values));
}

/**
 * A photo on an entry, passed by the screen, so strangers see it too. Its
 * key, for a spec that puts the file there (`putSamplePhotos`); without
 * one the photo draws as one that didn't load. The key ends in the
 * photo's id, as `entryPhotoKeyFor`'s does, because that is how serving
 * finds its row (`entryPhotoIdOf`).
 */
export async function seedPhoto(
  rows: Seeded,
  entryId: string,
): Promise<string> {
  const id = minted(rows.photos);
  const photoKey = `conformance/${entryId}/${id}`;
  await insertRow(entryPhotos, {
    id,
    entryId,
    photoKey,
    position: 0,
    screenStatus: "pass",
  });
  return photoKey;
}

/**
 * A runner with a public profile and a confirmed account, and nothing else
 * — no session. Confirmed, because search and H show only runners whose
 * address is (design 133, D-113 Q2).
 */
export async function seedRunner(
  rows: Seeded,
  username: string,
  timeZone?: string,
): Promise<string> {
  const userId = minted(rows.runners);
  const joined = new Date(nowSeconds() * 1000);
  await insertRow(user, {
    id: userId,
    name: username,
    email: `${username}-${userId.toLowerCase()}@example.com`,
    emailVerified: true,
    createdAt: joined,
    updatedAt: joined,
  });
  // A saved place's zone, which a run with none of its own is read in
  // (#925); none by default, as a runner who saved no place.
  await insertRow(userProfiles, { userId, username, timeZone });
  return userId;
}

/**
`followerId` follows `followeeId`, removed with the followee.
*/
export async function seedFollow(
  followerId: string,
  followeeId: string,
): Promise<void> {
  await insertRow(follows, {
    followerId,
    followeeId,
    createdAt: nowSeconds(),
  });
}

type SeededCategory = "top" | "bottom" | "gloves";

/**
The garment type a seeded piece of each category gets.
*/
const SEEDED_TYPE = {
  top: "longSleeve",
  bottom: "tights",
  gloves: "gloves",
} as const satisfies Record<SeededCategory, string>;

/**
 * The `data-part` names inside a region, in document order — the
 * composition question for a screen whose words are data: "is the photo
 * above the caption", not "does the caption say what the board's does".
 */
export async function partsIn(
  page: Page,
  selector: string,
): Promise<readonly string[]> {
  return page.$$eval(`${selector} [data-part]`, (elements) =>
    elements.map((element) => (element as HTMLElement).dataset.part ?? ""),
  );
}

/**
 * The board sets straight apostrophes; the app sets typographic ones. The
 * same word either way, so the comparison folds them.
 */
export function folded(cells: readonly string[]): string[] {
  return cells.map((cell) => cell.replaceAll("’", "'"));
}

/**
 * A route handler that never answers, for holding a screen in its waiting
 * state: the request stays in flight for as long as the spec looks.
 */
export function holdForever(): Promise<void> {
  return Promise.withResolvers<undefined>().promise;
}

/**
 * Answers Find (round 26 #12) in the browser, for the specs and demos that
 * type a city. E2e runs with no Visual Crossing key, so a real lookup
 * would always come back as the `NOT FOUND YET` band; this stands in for
 * the provider, and nothing past Find is faked — Use this still saves
 * through the real server function.
 *
 * The lookup is found by its server function's name (`support/server-fn`),
 * the same reading `a2-attach`'s `isPrefill` makes. A plain JSON body, not
 * the serialized framing, is read as it stands:
 * the client unwraps its `result`, as it does a real server function's.
 */
export async function answerFind(
  page: Page,
  answer:
    | { kind: "found"; address: string; lat: number; lng: number }
    | { kind: "not-found" }
    | { kind: "unavailable" },
): Promise<void> {
  // A found place is Find's one city (#967's answer is a list), carrying
  // the stamp the server would give it, so Use this saves it through the
  // real server function.
  const result =
    answer.kind === "found"
      ? {
          kind: "found",
          places: [
            {
              address: answer.address,
              lat: answer.lat,
              lng: answer.lng,
              stamp: await placeStamps(devVar("BETTER_AUTH_SECRET")).stamp(
                answer,
              ),
            },
          ],
        }
      : answer;
  await page.route("**/_serverFn/**", async (route) => {
    if (!isServerFnCall(route.request().url(), "lookUpCity")) {
      await route.fallback();
      return;
    }
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({ result, context: {} }),
    });
  });
}

/**
 * Forgets the runner's place, so Your conditions asks for a city again —
 * what a spec that saves one leaves behind for the next.
 */
export async function forgetPlace(userId: string): Promise<void> {
  await withLocalDb(({ core }) =>
    core
      .update(userProfiles)
      .set({ cityLabel: sql`NULL`, lat: sql`NULL`, lng: sql`NULL` })
      .where(eq(userProfiles.userId, userId)),
  );
}
