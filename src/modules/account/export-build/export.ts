/**
 * "Export your data" (task 126, ACC-10; D-79): everything a runner has put
 * in, read for the ZIP (`export-files.ts` shapes it, `export-build.ts`
 * writes it).
 *
 * **What it reads**: the account and profile, the closet (retired garments
 * too), the links pasted and not yet added (#1442), every run with its
 * conditions, every entry with its kit, tags and photos, every upload, and
 * every version of the terms they accepted, and every read token they
 * made (design 346), revoked ones too, never its value or its hash.
 * **Derived conditions only** — the reading the
 * app shows for the run, never a raw Visual Crossing row (its licence,
 * §1.8): no cache key, no place, no fetch time.
 */
import { asc, eq, inArray } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { user } from "../../../db/schema-auth";
import {
  apiTokens,
  closetDrafts,
  entryPhotos,
  entryTags,
  imports,
  outfitEntries,
  outfitEntryItems,
  runs,
  termsAcceptances,
  userProfiles,
  wardrobeItems,
} from "../../../db/schema-core";
import { readInChunks } from "../../../lib/chunked";
import { ulidSchema, type Ulid } from "../../../lib/ids";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import { manualReadingsForRuns, observationsForRuns } from "../../weather";
import type { WeatherReading } from "../../weather";

type Db = ReturnType<typeof drizzle>;

/**
 * Each run's conditions: the band the runner set, else the observation
 * at its place and hour. Two databases, so assembled here (CLAUDE.md's
 * one exception to "filter in SQL"); both reads chunk themselves under
 * D1's parameter cap (R-117).
 */
async function conditionsFor(
  runIds: readonly Ulid[],
): Promise<Map<string, WeatherReading>> {
  const bands = await manualReadingsForRuns(runIds);
  const readings = new Map<string, WeatherReading>();
  const observed = await observationsForRuns(runIds);
  for (const [runId, observation] of observed) {
    readings.set(runId, { ...observation, source: "visualcrossing" });
  }
  for (const [runId, band] of bands) readings.set(runId, band);
  return readings;
}

/**
 * The runner's rows, as the ZIP needs them: each list in the order a
 * reader expects (oldest first), each entry's kit, tags and photos
 * grouped under it, and each run's reading beside it.
 */
export async function exportData(db: Db, userId: string) {
  const account = await firstRowWhere(db, user, eq(user.id, userId));
  const profile = await firstRowWhere(
    db,
    userProfiles,
    eq(userProfiles.userId, userId),
  );
  const [garments, drafts, runRows, entries, uploads, terms] = await db.batch([
    db
      .select()
      .from(wardrobeItems)
      .where(eq(wardrobeItems.userId, userId))
      .orderBy(asc(wardrobeItems.createdAt)),
    // Each draft's link and when it was pasted, oldest first: its fill and
    // state are derived from its read (design 319), not the runner's.
    db
      .select({ url: closetDrafts.url, createdAt: closetDrafts.createdAt })
      .from(closetDrafts)
      .where(eq(closetDrafts.userId, userId))
      .orderBy(asc(closetDrafts.createdAt)),
    db
      .select()
      .from(runs)
      .where(eq(runs.userId, userId))
      .orderBy(asc(runs.startedAt)),
    db
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; exportData reads each table a runner owns once, in turn, for their data export; each read is a different sheet
      .select()
      .from(outfitEntries)
      .where(eq(outfitEntries.userId, userId))
      .orderBy(asc(outfitEntries.createdAt)),
    db
      .select({
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; exportData reads each table a runner owns once, in turn, for their data export; each read is a different sheet
        id: imports.id,
        r2Key: imports.r2Key,
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; exportData reads each table a runner owns once, in turn, for their data export; each read is a different sheet
        status: imports.status,
        runId: imports.runId,
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; exportData reads each table a runner owns once, in turn, for their data export; each read is a different sheet
      })
      .from(imports)
      .where(eq(imports.userId, userId))
      .orderBy(asc(imports.createdAt)),
    // Every version of the terms they accepted, oldest first (D-95).
    db
      .select({
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; exportData reads each table a runner owns once, in turn, for their data export; each read is a different sheet
        version: termsAcceptances.version,
        acceptedAt: termsAcceptances.acceptedAt,
        how: termsAcceptances.how,
      })
      .from(termsAcceptances)
      .where(eq(termsAcceptances.userId, userId))
      .orderBy(asc(termsAcceptances.version)),
  ]);
  const entryIds = entries.map((entry) => entry.id);
  const [items, tags, photos, tokens] = await Promise.all([
    readInChunks(entryIds, (chunk) =>
      db
        .select()
        .from(outfitEntryItems)
        .where(inArray(outfitEntryItems.entryId, chunk)),
    ),
    readInChunks(entryIds, (chunk) =>
      db.select().from(entryTags).where(inArray(entryTags.entryId, chunk)),
    ),
    readInChunks(entryIds, (chunk) =>
      db
        .select()
        .from(entryPhotos)
        .where(inArray(entryPhotos.entryId, chunk))
        .orderBy(asc(entryPhotos.position)),
    ),
    // Every read token they made, oldest first (design 346); two made in
    // one second in the order they were made. The sheet writes what each
    // is called, what it reads and when: never the hash, which is not
    // read at all.
    db
      .select({
        name: apiTokens.name,
        scope: apiTokens.scope,
        // fallow-ignore-next-line code-duplication -- the export's read of api_tokens and closet drafts' read of closet_drafts are two tables' oldest-first reads in two modules that change with their own sheets; fallow 3.34 matches drizzle builders across tables
        createdAt: apiTokens.createdAt,
        lastUsedAt: apiTokens.lastUsedAt,
        expiresAt: apiTokens.expiresAt,
        revokedAt: apiTokens.revokedAt,
      })
      .from(apiTokens)
      .where(eq(apiTokens.userId, userId))
      .orderBy(asc(apiTokens.createdAt), asc(apiTokens.id)),
  ]);
  const conditions = await conditionsFor(
    runRows.map((run) => ulidSchema.parse(run.id)),
  );
  // Grouped, not filtered: every row read is an entry's, and belongs in
  // the ZIP.
  const kitOf = Map.groupBy(items, (item) => item.entryId);
  const tagsOf = Map.groupBy(tags, (tag) => tag.entryId);
  const photosOf = Map.groupBy(photos, (photo) => photo.entryId);
  return {
    account,
    profile,
    garments,
    drafts,
    runs: runRows.map((run) => ({
      ...run,
      conditions: conditions.get(run.id),
    })),
    entries: entries.map((entry) => ({
      ...entry,
      kit: kitOf.get(entry.id) ?? [],
      tags: (tagsOf.get(entry.id) ?? []).map((tag) => tag.tag),
      photos: photosOf.get(entry.id) ?? [],
    })),
    uploads,
    terms,
    tokens,
  };
}

export type ExportData = Awaited<ReturnType<typeof exportData>>;
