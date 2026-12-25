import { and, desc, eq, inArray, isNull, type SQL } from "drizzle-orm";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  wardrobeItems,
} from "../../../db/schema-core";
import { coreDb, primaryCoreDb } from "../../../env";
import { observationsForEntries, observationsForRuns } from "../conditions";
import { attachKit } from "../entries";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { pinPrimary } from "../../../lib/sql/d1-session";
import { firstColumnWhere } from "../../../lib/sql/keyed-read";
import { nearestMatch, type BestMatch, type HistoryEntry } from "./prefill";
import type {
  Backlog,
  BacklogOwnKit,
  BacklogSuggestion,
} from "../../../lib/contracts";
import { readInChunks } from "../../../lib/chunked";
import { viewerZone } from "../../notifications";
import { countAwaitingVerdict, runsAwaitingVerdict } from "../../runs/awaiting";

/**
 * DS2 — the verdict backlog's reads.
 *
 * *"A row per imported run with no outfit. Each row is A3's three inputs
 * laid flat — outfit, verdict, save — **not a new form**."* So nothing
 * here writes: saving a row is `attachKit` followed by `submitVerdict`,
 * the same two calls the phone flow makes, and this module only assembles
 * what the table needs to show.
 *
 * It lives in `modules/feed` because outfit entries, verdicts and the
 * prefill are the feed's; the table that renders it is
 * `modules/runs/components/VerdictBacklog`, which is the packet's
 * ownership. The two meet at the module barrel.
 */

/**
 * How many rows the table will show.
 *
 * A backlog is by definition old news, and a runner with two hundred
 * unjudged runs is not going to clear them in one sitting — the contract's
 * own example is six. The cap is here so the LIMIT is in SQL rather than
 * in a `.slice()` over rows D1 has already scanned and billed for.
 */
const BACKLOG_LIMIT = 50;

/**
 * How much history the suggestion looks back over — the same window
 * `nearestPriorEntry` uses, and for the same reason: own history is small
 * at MVP scale and the read is index-backed via `entries_user_created`.
 */
const HISTORY_LIMIT = 200;

/**
 * Runs this runner has logged that still await a verdict, oldest first —
 * read through `runsAwaitingVerdict`, which owns the query and its index
 * notes.
 *
 * **No filter on `source`.** DS2 calls these "imported from Strava",
 * which is where a backlog comes from in practice, but a run without an
 * outfit is a run without an outfit however it arrived — and a manual run
 * abandoned halfway through the flow leaves exactly this row. Filtering
 * on source would hide it with nothing to say so.
 */
async function unjudgedRuns(userId: string) {
  // The set is the runs module's one definition (owner's ruling: DS2 and
  // the bell count the same runs) — no entry, or an entry with no verdict,
  // at any age. A row that already has a kit saves through `attachKit`'s
  // existing-entry path, which writes the verdict and leaves the kit.
  return runsAwaitingVerdict(coreDb(), userId, BACKLOG_LIMIT);
}

/**
 * The runner's own recent entries, with the run each was worn on.
 *
 * One read for the whole table. `nearestMatch` is then asked once per row
 * against this one history, which is the reason it is a pure function
 * separate from `nearestPriorEntry`'s scan.
 */
async function ownHistory(userId: string): Promise<
  (HistoryEntry & {
    wornAt: number;
  })[]
> {
  return coreDb()
    .select({
      id: outfitEntries.id,
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; ownHistory is the same window as own-history.ts's recentOwnEntries plus each run's start (wornAt), which needs the join to runs that recentOwnEntries does not make
      runId: outfitEntries.runId,
      verdict: outfitEntries.verdict,
      createdAt: outfitEntries.createdAt,
      wornAt: runs.startedAt,
    })
    .from(outfitEntries)
    .innerJoin(runs, eq(runs.id, outfitEntries.runId))
    .where(eq(outfitEntries.userId, userId))
    .orderBy(desc(outfitEntries.createdAt))
    .limit(HISTORY_LIMIT);
}

/**
 * The kits behind a set of suggested entries, and the kits already on a set
 * of runs, as ids and as names — keyed by entry either way.
 *
 * Reads for the whole table rather than per row: the entries are asked for
 * together, `IN_LIST_CHUNK` at a time, and the garments they name are asked
 * for together after that. The runs' own kits are found by run rather than
 * by entry, so a run with no entry needs no filtering out: it simply joins
 * nothing. Each list is read on its own, never both in one statement: each
 * holds up to `BACKLOG_LIMIT`, and two of those together are D1's whole
 * hundred parameters (#491).
 */
interface Kit {
  itemIds: string[];
  itemNames: string[];
}

/**
A kit as it was worn, and what of it a new kit may still hold.
*/
interface WornKit {
  worn: Kit;
  wearable: Kit;
}

async function kitsFor(ask: {
  entryIds: readonly string[];
  runIds: readonly string[];
}): Promise<Map<string, WornKit>> {
  const database = coreDb();
  const kitRows = (where: SQL) =>
    database
      .select({
        entryId: outfitEntryItems.entryId,
        itemId: outfitEntryItems.itemId,
        name: wardrobeItems.name,
        retired: wardrobeItems.retired,
      })
      .from(outfitEntryItems)
      .innerJoin(outfitEntries, eq(outfitEntries.id, outfitEntryItems.entryId))
      .leftJoin(wardrobeItems, eq(wardrobeItems.id, outfitEntryItems.itemId))
      .where(where);
  const [suggested, onRuns] = await Promise.all([
    readInChunks(ask.entryIds, (chunk) =>
      kitRows(inArray(outfitEntryItems.entryId, chunk)),
    ),
    readInChunks(ask.runIds, (chunk) =>
      kitRows(inArray(outfitEntries.runId, chunk)),
    ),
  ]);
  // A suggested entry on a run still awaiting its verdict is named by both
  // lists; its pieces are kept once, from the first read.
  const named = new Set(ask.entryIds);
  const rows = [
    ...suggested,
    ...onRuns.filter((row) => !named.has(row.entryId)),
  ];

  const kits = new Map<string, WornKit>();
  for (const row of rows) {
    const kit = kits.get(row.entryId) ?? {
      worn: { itemIds: [], itemNames: [] },
      wearable: { itemIds: [], itemNames: [] },
    };
    kits.set(row.entryId, kit);
    kit.worn.itemIds.push(row.itemId);
    // A garment the runner has since deleted leaves its id on the entry
    // with no row to name it: the chip is dropped rather than drawn empty.
    if (row.name === null) continue;
    kit.worn.itemNames.push(row.name);
    // The save refuses a new kit with a retired or deleted piece, so a
    // suggestion never holds one (#2242).
    if (row.retired === true) continue;
    kit.wearable.itemIds.push(row.itemId);
    kit.wearable.itemNames.push(row.name);
  }
  return kits;
}

/**
 * How many runs are waiting, for the feed's "Clear the queue ›".
 *
 * A count rather than the rows: the link needs one number and the table
 * needs everything, and running the full assembly to decide whether to
 * draw a link would cost three reads and a weather round trip on every
 * feed load.
 *
 * Every run that waits, past the table's cap (#2293; a guess, pending the
 * owner's answer): the table shows its first fifty at a time, and the
 * number capped there read as all of them.
 */
export async function unjudgedRunCount(userId: string): Promise<number> {
  return countAwaitingVerdict(coreDb(), userId);
}

export async function verdictBacklog(userId: string): Promise<Backlog> {
  const database = coreDb();
  const unjudged = await unjudgedRuns(userId);

  // **No early return for an empty backlog**, deliberately. One would
  // save `ownHistory` a query — the two weather reads already guard
  // themselves — but it cannot change the answer, because an empty list
  // produces no rows through every step below. That is an equivalent
  // mutant by construction, and the guard is not worth a suppression for
  // one indexed read on a page nobody reaches empty: the queue is only
  // linked from the feed when `isBacklogWorthOpening` says two or more.
  //
  // Conditions for the rows, and conditions for the history the
  // suggestion is drawn from. Two batched reads against DIALED_WEATHER,
  // assembled in code because it is a separate database from DIALED_CORE
  // and D1 cannot join across them (CLAUDE.md law 8c).
  // The runner's saved zone is read beside them: a row with no observed
  // zone is dated in it, as every other screen dates such a run (#1578).
  const history = await ownHistory(userId);
  // The runner's own runs, whose weather they may have just set (#2248).
  pinPrimary("weather");
  const [rowConditions, historyConditions, home] = await Promise.all([
    observationsForRuns(unjudged),
    observationsForEntries(database, history),
    viewerZone(database, userId),
  ]);

  const matched = unjudged.map((run) => {
    const conditions = rowConditions.get(run.id);
    return {
      run,
      conditions,
      // A run that already has a kit is offered no other: it saves its
      // verdict against the kit it has.
      best:
        conditions === undefined || run.entryId !== null
          ? undefined
          : nearestMatch(history, historyConditions, conditions),
    };
  });

  // `best ?? []` rather than a ternary with an empty-array arm: flatMap
  // drops the empty and keeps the match, and — unlike the ternary — every
  // mutant of it is observable. Emptying the arm strands a row's
  // suggestion; replacing it puts a non-match into the id list and the
  // `.map` below throws on it.
  //
  // The kits already on the rows are read in the same pass as the
  // suggested ones: one read for every entry the table names.
  // The revisions before the kits (design 321): the pieces a row shows
  // are then never older than the revision it sends back, so a change in
  // between is refused rather than judged.
  const owned = await ownEntriesOf(unjudged.map((run) => run.id));
  const kits = await kitsFor({
    entryIds: matched
      .flatMap(({ best }) => best ?? [])
      .map((best) => best.entry.id),
    runIds: unjudged.map((run) => run.id),
  });

  return {
    rows: matched.map(({ run, conditions, best }) => ({
      runId: run.id,
      startedAt: run.startedAt,
      durationS: run.durationS,
      distanceM: run.distanceM,
      conditions,
      kit: existingKit(owned.get(run.id), kits),
      suggestion: suggestionFrom(best, kits),
    })),
    runnerZone: home.homeZone,
  };
}

/**
 * The kit a row's run already has, or none when it has no entry.
 *
 * An entry with no garments is still a kit the runner chose — nothing —
 * and the row draws it as such rather than offering to replace it, which
 * `attachKit` would not do.
 */
function existingKit(
  own: OwnEntry | undefined,
  kits: ReadonlyMap<string, WornKit>,
): BacklogOwnKit | undefined {
  if (own === undefined) return undefined;
  const kit = kits.get(own.entryId)?.worn ?? { itemIds: [], itemNames: [] };
  return {
    entryId: own.entryId,
    itemIds: kit.itemIds,
    itemNames: kit.itemNames,
    revision: own.revision,
  };
}

interface OwnEntry {
  entryId: string;
  revision: number;
}

/**
 * The entry each row's run already has, with its revision (design 321,
 * #1404): what a row over a kit sends back with its verdict, so a late
 * duplicate of it cannot undo a verdict changed since. By run, so a run
 * with no entry simply has none here, and unjudged only: one judged since
 * the queue was read is not offered, so its row's save is refused rather
 * than written over a verdict the table never showed. One read for the
 * table.
 */
async function ownEntriesOf(
  runIds: readonly string[],
): Promise<Map<string, OwnEntry>> {
  const database = coreDb();
  const columns = {
    runId: outfitEntries.runId,
    entryId: outfitEntries.id,
    revision: outfitEntries.revision,
  };
  const rows = await readInChunks(runIds, (chunk) => {
    const unjudged = isNull(outfitEntries.verdict);
    return database
      .select(columns)
      .from(outfitEntries)
      .where(and(inArray(outfitEntries.runId, chunk), unjudged));
  });
  return new Map(
    rows.map((row) => [
      row.runId,
      { entryId: row.entryId, revision: row.revision },
    ]),
  );
}

/**
 * A suggestion, or nothing — separate so the row builder above reads as
 * one shape rather than as a nested conditional.
 *
 * A match whose kit came back empty is no suggestion at all: an entry with
 * no garments on it is one the runner saved without attaching anything,
 * and offering "same as that" offers nothing. So is one whose pieces are
 * all retired or deleted since.
 */
function suggestionFrom(
  best: BestMatch<HistoryEntry & { wornAt: number }> | undefined,
  kits: ReadonlyMap<string, WornKit>,
): BacklogSuggestion | undefined {
  if (best === undefined) return undefined;
  const kit = kits.get(best.entry.id)?.wearable;
  if (kit === undefined || kit.itemIds.length === 0) return undefined;
  return {
    entryId: best.entry.id,
    itemIds: kit.itemIds,
    itemNames: kit.itemNames,
    // The day the kit was worn, carried through the match rather than
    // looked up again — which is why `nearestMatch` hands back the
    // caller's own row instead of a copy of three of its fields.
    wornAt: best.entry.wornAt,
  };
}

/**
 * Save one row: the kit and the verdict, together.
 *
 * **One transaction, because one keystroke.** This began as `attachKit`
 * followed by `submitVerdict` — the same two calls the phone makes — on
 * the argument that a failure between them lands the run in the unjudged
 * state the phone flow produces anyway, which the S1 prompt heals. That
 * argument is true and it is the wrong one: reconciliation is law 8c's
 * answer for when you *cannot* batch, and here you can. Every read
 * `attachKit` needs happens before it writes anything, and a backlog row
 * has no tags and no per-item flags — so `submitVerdict`'s other three
 * statements are all no-ops and what is left is two inserts that belong
 * in one `batch()`.
 *
 * The user's expectation is the deciding argument, and it was the
 * owner's: pressing `Enter` once on a row is submitting a kit *and* a
 * judgement, and half of that landing is not a state anybody asked for.
 * Raised on PR #88.
 *
 * So the verdict rides on `attachKit`, which is still the only function
 * in the codebase that creates an outfit entry — there is no second write
 * path, only an entry that can be born judged. It carries the row's key
 * (law 8b, design 321), so a late duplicate after a Retract makes nothing;
 * a row over a run that has a kit is `judgeKit`'s instead.
 */
export async function saveBacklogRow(input: {
  userId: string;
  runId: string;
  itemIds: readonly string[];
  verdict: number;
  idempotencyKey: string;
}): Promise<{ entryId: string; revision: number }> {
  const entryId = await attachKit(input);
  // The revision the row's next press holds: a row saved once is judged
  // over its kit from then on (design 321), never created again. It is
  // the one the create made, 0, not the entry's revision now: a repeat
  // answered after another tab changed the kit must not hand the row a
  // revision for pieces and a verdict it never showed. A repeat after a
  // Retract answers an entry that is gone, which its next press finds gone.
  const stored = await firstColumnWhere(
    primaryCoreDb(),
    outfitEntries,
    outfitEntries.verdict,
    eq(outfitEntries.id, entryId),
  );
  // A repeat by the row's key whose verdict the runner changed after its
  // answer was lost: the first press stands, and this one is refused
  // rather than said saved, so the table never shows a verdict the kit
  // does not hold.
  if (stored !== undefined && stored !== input.verdict) {
    throw changedSinceLoaded();
  }
  return { entryId, revision: CREATED_REVISION };
}

/**
The revision an entry is made at (`outfit_entries.revision`'s default).
*/
const CREATED_REVISION = 0;
