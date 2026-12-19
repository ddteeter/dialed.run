import { asc, eq, inArray } from "drizzle-orm";
import { z } from "zod";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  wardrobeItems,
} from "../../../db/schema-core";
import { coreDb } from "../../../env";
import { monthDayLabel, runDayOf } from "../../../lib/dates";
import { ulidSchema } from "../../../lib/ids";
import { celsius } from "../../../lib/sized";
import { viewerZone } from "../../notifications";
import { verdictedEntriesInBand } from "./entries";
import type { InBandEntry } from "./entries";

/**
 * The band history on A2's and A3's desk rails (round 25): the runner's
 * last runs in this band, each with its day, its conditions, its verdict
 * and what was worn. On A2 it is *"the evidence behind MOST LIKELY"*
 * (`LAST 3 IN 38–46° DAMP`); on A3 the same rows sit under the kit being
 * judged (`BEFORE, IN 38–46° DAMP`).
 *
 * **The same band as A3's history line and its chips**: the rows are
 * `verdictedEntriesInBand`'s, newest first, so the rail, the line beneath
 * the verdict row and the chips can never disagree about what "this band"
 * holds. The board's own rows mix DAMP and RAIN under one heading, so the
 * band is the temperature band alone, as everywhere else.
 *
 * Read-only, and only the runner's own: the walk is scoped to `userId` in
 * SQL, and the kit rows are read only for the entries it returned.
 */
export const BAND_RUNS_SHOWN = 3;

export const bandRunsInput = z.object({
  bandFloorC: celsius(),
  /**
  A3's entry, kept out of its own history; A2 has no entry yet.
  */
  excludeEntryId: ulidSchema.optional(),
});

export interface BandRun extends InBandEntry {
  /**
  "Aug 14", in the run's own zone (R-96).
  */
  day: string;
  /**
  The pieces worn, by their own names, in the order of their ids.
  */
  pieces: { itemId: string; name: string }[];
}

export async function recentRunsInBand(
  userId: string,
  bandFloorC: number,
  excludeEntryId?: string,
): Promise<BandRun[]> {
  // The runner's own zone, for a run whose conditions carry none (an
  // indoor run, one with no weather, a band they set): A2's card then
  // dates it as the runs list does, not a day off in UTC (P2a-02).
  const [inBand, home] = await Promise.all([
    verdictedEntriesInBand(userId, bandFloorC, excludeEntryId),
    viewerZone(coreDb(), userId),
  ]);
  const shown = inBand.slice(0, BAND_RUNS_SHOWN);
  const rows = await shownRunsAndKits(shown.map((entry) => entry.id));
  // Every entry has its run, so every shown entry has a row here: a kit
  // of no pieces still joins its run, with no garment beside it.
  const startedAt = new Map(rows.map((row) => [row.entryId, row.startedAt]));
  return shown.map((entry) => ({
    ...entry,
    day: runDayOf(
      startedAt.get(entry.id) ?? 0,
      entry.conditions.timeZone,
      home.homeZone,
      monthDayLabel,
    ),
    pieces: rows.filter(pieceOf(entry.id)).map(({ itemId, name }) => ({
      itemId,
      name,
    })),
  }));
}

/**
 * A row that is one of this entry's pieces. The LEFT joins' empty row, for
 * a kit of no pieces, has neither a garment id nor a name: the two are
 * NULL together, since a kit row's garment always exists and is always
 * named, so the id alone decides.
 */
function pieceOf(entryId: string) {
  type ShownRow = Awaited<ReturnType<typeof shownRunsAndKits>>[number];
  return (row: ShownRow): row is ShownRow & { itemId: string; name: string } =>
    row.entryId === entryId && row.itemId !== null;
}

/**
 * Each shown entry's run start and its pieces' names, in one read: the
 * entry to its run by primary key, then out to its kit and the garments,
 * LEFT so an entry with no pieces still answers with its run.
 */
function shownRunsAndKits(entryIds: string[]) {
  return coreDb()
    .select({
      entryId: outfitEntries.id,
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; shownRunsAndKits reads each shown band run's start and its pieces' names for the A2/A3 desk rails
      startedAt: runs.startedAt,
      itemId: wardrobeItems.id,
      name: wardrobeItems.name,
    })
    .from(outfitEntries)
    .innerJoin(runs, eq(runs.id, outfitEntries.runId))
    .leftJoin(outfitEntryItems, eq(outfitEntryItems.entryId, outfitEntries.id))
    .leftJoin(wardrobeItems, eq(wardrobeItems.id, outfitEntryItems.itemId))
    .where(inArray(outfitEntries.id, entryIds))
    .orderBy(asc(outfitEntryItems.itemId));
}
