/**
 * `/v1/pieces/{pieceId}/runs` and `/v1/runs` (design 346 §Endpoints):
 * the holder's runs, newest first, by their token's scope.
 *
 * - `everything` reads every run; `shared_and_public` only the runs
 *   whose kit passes `publiclyVisibleEntry()`.
 * - A `garmin` run is read only by the account the Garmin import is for
 *   (D-149's phase 1): any other holder's statement leaves them out.
 * - Scope, the `garmin` clause, the dates and the cursor are all SQL,
 *   before `LIMIT`: a filter after it would answer the survivors of a
 *   page, not a page.
 *
 * Each run says who may see its kit (`visibility`), computed in SQL from
 * `safety`'s two rules: `public` when its kit passes
 * `worldVisibleEntry()`, `shared` when it passes `publiclyVisibleEntry()`
 * and not that, `private` otherwise (no kit, a private or groups one, or
 * one hidden or removed).
 *
 * A page is one core batch, then the page's kits and the weather's
 * reads, met by run id in code: `DIALED_WEATHER` is a second database, so
 * no SQL join can put a run beside its reading (the one exception to
 * "filter in SQL", `.claude/rules/server.md`). A weather read that fails
 * is the row's 503, never a run answered without its band. The bands
 * runners set are read under `everything` alone: `shared_and_public`
 * answers none, as no screen another runner sees does.
 */
import {
  and,
  desc,
  eq,
  exists,
  gte,
  inArray,
  lt,
  lte,
  ne,
  or,
  sql,
  type SQL,
} from "drizzle-orm";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../db/schema-core";
import { coreDb } from "../../env";
import { readInChunks } from "../../lib/chunked";
import { pinPrimary } from "../../lib/sql/d1-session";
import type { WeatherObservation } from "../../lib/contracts";
import { PAGE_MAX } from "../../lib/contracts/api-v1/reads";
import { runCursorOf, type ApiRun } from "../../lib/contracts/api-v1/runs";
import { homeZoneOf } from "../../lib/dates";
import { ulidSchema, type Ulid } from "../../lib/ids";
import type { TokenHolder } from "../auth/api-tokens";
import { garminConfigFor } from "../runs/garmin";
import { publiclyVisibleEntry, worldVisibleEntry } from "../safety/rules";
import { manualReadingsForRuns, observationsForRuns } from "../weather";
import { piecesSelect } from "./pieces";
import {
  kitIdsOf,
  runOf,
  type KitRow,
  type RunRow,
  type ShapedRun,
} from "./run-shape";
import { UpstreamUnavailable } from "./unavailable";

type Db = ReturnType<typeof coreDb>;

/**
 * What a page reads beyond core: whether this holder's `garmin` runs are
 * served, and the weather's two reads. Handed in, so a test can fail a
 * read and name the Garmin account.
 */
export interface RunDeps {
  readonly servesGarmin: boolean;
  readonly observations: (
    runIds: readonly Ulid[],
  ) => Promise<ReadonlyMap<string, WeatherObservation>>;
  readonly bands: (
    runIds: readonly string[],
  ) => Promise<ReadonlyMap<string, WeatherObservation>>;
}

/**
 * The Worker's own: `garmin` runs for the account `garminConfigFor`
 * names and no other, and the weather barrel's reads, from the weather
 * primary, since every run here is the holder's own (#2248).
 */
export function runDeps(
  vars: Parameters<typeof garminConfigFor>[0],
  userId: string,
): RunDeps {
  pinPrimary("weather");
  return {
    servesGarmin: garminConfigFor(vars, userId) !== undefined,
    observations: observationsForRuns,
    bands: manualReadingsForRuns,
  };
}

/**
The runs a query asks for: from, through, and the page's first run.
*/
export interface RunWindow {
  readonly from?: number | undefined;
  readonly since?: number | undefined;
  readonly through?: number | undefined;
  readonly cursor?:
    { readonly startedAt: number; readonly id: string } | undefined;
  readonly limit?: number | undefined;
}

/**
 * `window` as SQL over `runs`. The cursor is the page's first run by the
 * sort key, `started_at` then `id`, newest first: written as a bound on
 * `started_at` and then the tie, so the start's index takes it as a
 * range.
 */
function inWindow({
  from,
  since,
  through,
  cursor,
}: RunWindow): (SQL | undefined)[] {
  return [
    from === undefined ? [] : [gte(runs.startedAt, from)],
    since === undefined ? [] : [gte(runs.startedAt, since)],
    through === undefined ? [] : [lte(runs.startedAt, through)],
    cursor === undefined
      ? []
      : [
          lte(runs.startedAt, cursor.startedAt),
          or(lt(runs.startedAt, cursor.startedAt), lte(runs.id, cursor.id)),
        ],
  ].flat();
}

/**
What the holder may read of their runs, beyond the window.
*/
function inView(holder: TokenHolder, deps: RunDeps): (SQL | undefined)[] {
  return [
    holder.scope === "everything" ? undefined : publiclyVisibleEntry(),
    deps.servesGarmin ? undefined : ne(runs.source, "garmin"),
  ];
}

/**
 * The columns a run answers from, its kit's among them. `visibility`
 * reads the kit's row, so a run with none is `private`.
 */
// fallow-ignore-next-line code-duplication -- a drizzle column list; runColumns rhymes with safety's takedown list only in the shape of an object of one table's columns
function runColumns() {
  return {
    id: runs.id,
    startedAt: runs.startedAt,
    durationS: runs.durationS,
    distanceM: runs.distanceM,
    indoor: runs.indoor,
    effort: runs.effort,
    title: runs.title,
    movingS: runs.movingS,
    elevationGainM: runs.elevationGainM,
    source: runs.source,
    deviceName: runs.deviceName,
    // The `+` changes nothing but the column's name: D1 keys a row by
    // column name, so a second `id` would overwrite the run's own.
    entryId: sql<string | null>`+${outfitEntries.id}`,
    verdict: sql<number | null>`${outfitEntries.verdict}`,
    visibility: sql<
      ApiRun["visibility"]
    >`case when ${worldVisibleEntry()} then 'public' when ${publiclyVisibleEntry()} then 'shared' else 'private' end`,
  };
}

/**
 * The runs `pieceId` was worn on, newest first, at most `limit`. It
 * seeks `entry_items_item` by the piece, then each kit by its id and
 * each kit's run by its id. `CROSS JOIN` fixes that order, as
 * `./pieces` says. Built apart from its run so a test can read its plan.
 */
export function pieceRunsSelect(
  db: Db,
  holder: TokenHolder,
  pieceId: string,
  window: RunWindow,
  deps: RunDeps,
) {
  return db
    .select(runColumns())
    .from(outfitEntryItems)
    .crossJoin(outfitEntries)
    .crossJoin(runs)
    .where(
      and(
        eq(outfitEntryItems.itemId, pieceId),
        eq(outfitEntries.id, outfitEntryItems.entryId),
        eq(outfitEntries.userId, holder.userId),
        eq(runs.id, outfitEntries.runId),
        ...inView(holder, deps),
        ...inWindow(window),
      ),
    )
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(limitOf(window) + 1);
}

/**
 * The holder's runs in `window`, newest first, at most `limit`, each
 * with its kit's row when it has one. It reads `runs_user_started`, then
 * each run's kit by `entries_run`.
 *
 * Under `everything` the kit is a `LEFT JOIN`: a run with none is still
 * read. Under `shared_and_public` every run read has a kit, and a
 * `LEFT JOIN` whose `WHERE` asks about the kit is an inner join the
 * planner may start from either end: left to itself it starts from the
 * site's shared kits. `CROSS JOIN` keeps it at the holder's runs, as
 * `./pieces` says.
 */
export function runsSelect(
  db: Db,
  holder: TokenHolder,
  window: RunWindow,
  deps: RunDeps,
) {
  const kitOfRun = eq(outfitEntries.runId, runs.id);
  const asked = and(
    eq(runs.userId, holder.userId),
    ...inView(holder, deps),
    ...inWindow(window),
  );
  const theRuns = db.select(runColumns()).from(runs);
  return holder.scope === "everything"
    ? theRuns
        .leftJoin(outfitEntries, kitOfRun)
        .where(asked)
        .orderBy(desc(runs.startedAt), desc(runs.id))
        .limit(limitOf(window) + 1)
    : theRuns
        .crossJoin(outfitEntries)
        .where(and(kitOfRun, asked))
        .orderBy(desc(runs.startedAt), desc(runs.id))
        .limit(limitOf(window) + 1);
}

function limitOf(window: RunWindow): number {
  return window.limit ?? PAGE_MAX;
}

/**
The runner's own zone, as their profile holds it.
*/
function zoneSelect(db: Db, userId: string) {
  return db
    .select({ timeZone: userProfiles.timeZone })
    .from(userProfiles)
    .where(eq(userProfiles.userId, userId));
}

/**
 * Whether the kit in the outer row still passes the capped scope's rule.
 * The page's runs and their kits' pieces are two reads, and a batch
 * cannot hand one statement's rows to the next: a kit made private
 * between them, with a piece added, is not read by its id alone.
 */
function onKitInView(db: Db) {
  const kit = db
    .select({ one: sql`1` })
    .from(outfitEntries)
    .where(
      and(
        eq(outfitEntries.id, outfitEntryItems.entryId),
        publiclyVisibleEntry(),
      ),
    );
  return exists(kit);
}

/**
 * The pieces on these kits, each kit's in the order they were put on it
 * (`safety/rules/kit-pieces.ts` says why that is the row's own order),
 * read by the kit and the holder: a piece is the holder's or not read,
 * and under `shared_and_public` its kit is one that scope reads now.
 * Built apart from its run so a test can read its plan.
 */
export function kitSelect(
  db: Db,
  holder: Pick<TokenHolder, "userId" | "scope">,
  entryIds: string[],
) {
  return db
    .select({
      entryId: outfitEntryItems.entryId,
      id: wardrobeItems.id,
      name: wardrobeItems.name,
      flag: outfitEntryItems.flag,
      // fallow-ignore-next-line code-duplication -- drizzle's from/innerJoin/where grammar; kitSelect reads a page's kit pieces and rhymes with safety's review-queue read only in query shape, other tables
    })
    .from(outfitEntryItems)
    .innerJoin(
      wardrobeItems,
      and(
        eq(wardrobeItems.id, outfitEntryItems.itemId),
        eq(wardrobeItems.userId, holder.userId),
      ),
    )
    .where(
      and(
        inArray(outfitEntryItems.entryId, entryIds),
        holder.scope === "everything" ? undefined : onKitInView(db),
      ),
    )
    .orderBy(outfitEntryItems.entryId, sql`${outfitEntryItems}.rowid`);
}

async function kitOf(
  holder: TokenHolder,
  page: readonly RunRow[],
): Promise<KitRow[]> {
  return readInChunks(kitIdsOf(page), (chunk) =>
    kitSelect(coreDb(), holder, chunk),
  );
}

/**
 * The weather's reads for the page: the observations, and under
 * `everything` the bands its runner set, which the capped scope answers
 * none of and so does not read. A read failing is the row's 503: a run
 * is never answered as if it had no band.
 */
async function readingsOf(
  holder: TokenHolder,
  page: readonly RunRow[],
  deps: RunDeps,
) {
  const ids = page.map((run) => ulidSchema.parse(run.id));
  try {
    return await Promise.all([
      deps.observations(ids),
      holder.scope === "everything"
        ? deps.bands(ids)
        : new Map<string, WeatherObservation>(),
    ]);
  } catch (error) {
    throw new UpstreamUnavailable(error);
  }
}

interface RunsPage {
  readonly data: readonly ShapedRun[];
  readonly next?: string;
  readonly scope: TokenHolder["scope"];
}

/**
 * The page `rows` hold: at most `limit` of them as runs, and `next`,
 * the following page's cursor, absent on the last. The row past the
 * page, read only to say there is one, is where the next page starts.
 */
async function pageOf(
  holder: TokenHolder,
  rows: readonly RunRow[],
  window: RunWindow,
  timeZone: string | null | undefined,
  deps: RunDeps,
): Promise<RunsPage> {
  const limit = limitOf(window);
  const page = rows.slice(0, limit);
  const [following] = rows.slice(limit);
  const [kit, [observations, bands]] = await Promise.all([
    kitOf(holder, page),
    readingsOf(holder, page, deps),
  ]);
  const facts = {
    kit,
    observations,
    bands,
    homeZone: homeZoneOf(timeZone).homeZone,
  };
  return {
    data: page.map((run) => runOf(run, facts, holder.scope)),
    ...(following !== undefined && {
      next: runCursorOf(following.startedAt, following.id),
    }),
    scope: holder.scope,
  };
}

/**
 * `/v1/pieces/{pieceId}/runs`: a page of the runs the piece was worn on,
 * or nothing for a piece this holder may not read, which is `/v1/pieces/
 * {pieceId}`'s own read: one outside the scope answers as a made-up id.
 */
export async function pieceRunsPage(
  holder: TokenHolder,
  pieceId: string,
  window: RunWindow,
  deps: RunDeps,
): Promise<RunsPage | undefined> {
  const db = coreDb();
  const [pieces, rows, zones] = await db.batch([
    piecesSelect(db, holder, eq(wardrobeItems.id, pieceId), 1),
    pieceRunsSelect(db, holder, pieceId, window, deps),
    zoneSelect(db, holder.userId),
  ]);
  return pieces.length === 0
    ? undefined
    : pageOf(holder, rows, window, zones[0]?.timeZone, deps);
}

/**
`/v1/runs`: a page of the holder's runs in the window.
*/
export async function runsPage(
  holder: TokenHolder,
  window: RunWindow,
  deps: RunDeps,
): Promise<RunsPage> {
  const db = coreDb();
  const [rows, zones] = await db.batch([
    runsSelect(db, holder, window, deps),
    zoneSelect(db, holder.userId),
  ]);
  return pageOf(holder, rows, window, zones[0]?.timeZone, deps);
}
