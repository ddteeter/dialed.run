/**
 * The runner's own runs, as the Call's personal layer reads them (design
 * 303): every run with a verdict and settled weather, each with what
 * was worn on it.
 *
 * Read from `run_conditions`, the copy of each run's judged conditions in
 * core (D-175), so nothing here crosses to the weather database and
 * `judged_feels_like_c` is the schema's own column: `judgedFeelsLikeC` in
 * SQL, pinned to the function by `test/feed/run-conditions-pin.test.ts`.
 * The copy holds a run's weather once every hour of it has settled
 * (D-156). The Call tab's ladder counts the same runs through the same
 * clause, `countedConditionsOf` (#1164).
 *
 * The runner's own layer: typed-weather runs count (owner, 2026-11-26,
 * #1103), private runs count, and nothing here reads an audience or a
 * moderation state. The cohort is counted elsewhere.
 */
import { and, asc, desc, eq, isNotNull } from "drizzle-orm";
import { z } from "zod";

import type { coreDb } from "../../../env";
import {
  outfitEntries,
  outfitEntryItems,
  runConditions,
  runs,
  wardrobeItems,
} from "../../../db/schema-core";
import {
  CONDITIONS_SOURCES,
  uiGroupFor,
  verdictScale,
} from "../../../lib/contracts";
import { PRECIP_LEVELS } from "../../../lib/contracts/temperature";
import { celsius } from "../../../lib/sized";
import { countedConditionsOf, countWhere } from "../../feed/conditions";
import type { PersonalRun, WornPiece } from "../contract";

type CoreDb = ReturnType<typeof coreDb>;

function countedColumns() {
  return {
    runId: runConditions.runId,
    startedAt: runs.startedAt,
    effort: runs.effort,
    judgedFeelsLikeC: runConditions.judgedFeelsLikeC,
    precip: runConditions.precipClass,
    source: runConditions.source,
    verdict: runConditions.verdict,
  };
}

function wornColumns() {
  return {
    runId: outfitEntries.runId,
    pieceId: wardrobeItems.id,
    category: wardrobeItems.category,
    layer: wardrobeItems.layer,
    flag: outfitEntryItems.flag,
  };
}

/**
 * The runs that count, newest first: the copy holds a verdict and a judged
 * feel (`countedConditionsOf`). A verdict with no settled weather has no band to be counted in,
 * and settled weather with no verdict has told the Call nothing.
 *
 * `source` is the copy's: where the conditions came from. `runs.source`
 * is how the run was logged, and is not read.
 */
export function countedRunsOf(db: CoreDb, runnerId: string) {
  return db
    .select(countedColumns())
    .from(runConditions)
    .innerJoin(runs, eq(runs.id, runConditions.runId))
    .where(countedConditionsOf(runnerId))
    .orderBy(desc(runs.startedAt), asc(runConditions.runId));
}

/**
 * Every piece on every kit of the runner's, by run, with the garment's
 * category and layer as they are today (design 303, Q6). Retired
 * garments are here: retiring a piece does not unwear it. A kit row whose
 * garment is gone joins to nothing and is left out.
 *
 * The piece's id is the garment's, the one `id` this reads: two joined
 * `id` columns would come back as one.
 */
export function wornPiecesOf(db: CoreDb, runnerId: string) {
  return wornJoined(db)
    .where(eq(outfitEntries.userId, runnerId))
    .orderBy(asc(wardrobeItems.id));
}

/**
 * Whether the runner has given any verdict at all, counted or not, on
 * `entries_user_created`. C0b asks it only of a runner with nothing
 * counted, to say why none counts (Round 62, 362; design 361).
 */
export async function hasAnyVerdict(
  db: CoreDb,
  runnerId: string,
): Promise<boolean> {
  const verdicts = await countWhere(
    db,
    outfitEntries,
    and(eq(outfitEntries.userId, runnerId), isNotNull(outfitEntries.verdict)),
  );
  return verdicts > 0;
}

function wornJoined(db: CoreDb) {
  return db
    .select(wornColumns())
    .from(outfitEntries)
    .innerJoin(outfitEntryItems, eq(outfitEntryItems.entryId, outfitEntries.id))
    .innerJoin(wardrobeItems, eq(wardrobeItems.id, outfitEntryItems.itemId));
}

type CountedRunRow = Awaited<ReturnType<typeof countedRunsOf>>[number];
type WornPieceRow = Awaited<ReturnType<typeof wornPiecesOf>>[number];

/**
 * What a counted run's copy must hold. The statement's filters make each
 * of these present for every row the app's writers wrote, and the columns
 * are nullable all the same, so the row is parsed: a copy with half its
 * weather, or a verdict off the scale, is left out of the history and
 * reported, and the Call is built from the rest (owner, 2026-11-27).
 */
function judged() {
  return z.object({
    judgedFeelsLikeC: celsius(),
    precip: z.enum(PRECIP_LEVELS),
    source: z.enum(CONDITIONS_SOURCES),
    verdict: z.literal(verdictScale.map((step) => step.value)),
  });
}

function wornByRun(
  pieces: readonly WornPieceRow[],
): ReadonlyMap<string, WornPiece[]> {
  const byRun = new Map<string, WornPiece[]>();
  for (const piece of pieces) {
    const worn = byRun.get(piece.runId) ?? [];
    worn.push({
      pieceId: piece.pieceId,
      group: uiGroupFor(piece.category, piece.layer),
      flag: piece.flag ?? undefined,
    });
    byRun.set(piece.runId, worn);
  }
  return byRun;
}

/**
 * A counted run left out because its copy failed `judged`: the run's id
 * and the fields that failed, never what any field held.
 */
export interface DroppedRun {
  runId: string;
  fields: readonly string[];
}

/**
 * The history, in the order the runs came: each counted run with the
 * pieces worn on it, in the order the pieces came. A run with no pieces
 * is still a verdict in its band.
 *
 * A run whose copy fails its parse is not a verdict the Call can count:
 * it is left out, `report` is told, and the rest are the history. One
 * broken row costs the runner one run, not the Call (law 5), and is seen
 * where the caller reports it (law 6).
 */
export function historyFrom(
  counted: readonly CountedRunRow[],
  pieces: readonly WornPieceRow[],
  report: (dropped: DroppedRun) => void,
): PersonalRun[] {
  const worn = wornByRun(pieces);
  const history: PersonalRun[] = [];
  // One schema for the request, not one a row: building it costs more
  // than parsing with it (design 373).
  const schema = judged();
  for (const row of counted) {
    const parsed = schema.safeParse(row);
    if (parsed.success) {
      history.push({
        runId: row.runId,
        startedAt: row.startedAt,
        ...parsed.data,
        effort: row.effort ?? undefined,
        worn: worn.get(row.runId) ?? [],
      });
    } else {
      report({
        runId: row.runId,
        fields: parsed.error.issues.flatMap((issue) => issue.path.map(String)),
      });
    }
  }
  return history;
}
