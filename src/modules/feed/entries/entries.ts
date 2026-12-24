/**
 * Outfit entries: attach-the-kit (A2/A2b), the verdict (A3), and entry
 * detail (D). Authorization is enforced here, not at the route layer:
 * every mutation re-checks ownership against the database, never trusts a
 * client-supplied userId beyond the session.
 *
 * Upstream seam: `wardrobe_items` and `runs` are queried directly because
 * lanes 101/102 don't exist yet on this branch (packet-directed). When
 * they land, item/run *lookups* here should move behind their index.ts —
 * the authz *logic* (who may attach to which run, using which items)
 * stays in this module regardless.
 */
import {
  and,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  ne,
  notExists,
  sql,
  type SQL,
} from "drizzle-orm";
import type { z } from "zod";

import {
  entryPhotos,
  entryTags as entryTagsTable,
  notifications,
  outfitEntries,
  outfitEntryItems,
  reactions,
  runs,
  userProfiles,
  wardrobeItems,
} from "../../../db/schema-core";
import { coreDb, primaryCoreDb, type PrimaryCoreDb } from "../../../env";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { pinPrimary } from "../../../lib/sql/d1-session";
import { columnQuery } from "../../../lib/sql/keyed-read";
import { rowWhere } from "../../../lib/sql/row-where";
import type {
  Audience,
  Effort,
  WritableAudience,
  entryTags,
  itemFlagSchema,
} from "../../../lib/contracts";
import { kitCacheTags, type PurgeTags } from "../../../lib/cache-tags";
import { WORLD_AUDIENCE } from "../../../lib/contracts";
import { ForbiddenError, NotFoundError } from "../../../lib/errors";
import { readInChunks } from "../../../lib/chunked";
import { forIds } from "../../../lib/for-ids";
import {
  entryVisibleTo,
  heldPhotoStatus,
  isUnderReviewForAuthor,
  publicPhotoStatus,
  publiclyVisibleEntry,
} from "../../safety/rules";
import { requireOwned, requireOwner } from "../../../lib/sql/owned";
import { allowedLinksOf, typeWordOf } from "../../closet";
import { runEffortStatement } from "../../runs/writes";
import { newUlid } from "../../../lib/ids";
import { bandFloorC } from "../../../lib/contracts/temperature";
import {
  type Conditions,
  observationsForEntries,
  observationsForRuns,
  entryHalfStatement,
  recentOwnEntries,
} from "../conditions";
import { judgedFeelsLikeC } from "../judged-conditions";
import { countedUsefulOf, hasReacted, usefulCount } from "./reactions";
import { audienceAsChosen, defaultAudienceFor } from "./share-default";
import { keyRow, keyedTarget } from "../../ops/create-keys";
import { nowSeconds } from "../../../lib/now";
import { changedSinceLoaded } from "../../../lib/seen-revision";

type EntryTag = (typeof entryTags)[number];
type ItemFlag = z.infer<typeof itemFlagSchema>;

function db() {
  return coreDb();
}

/**
Re-exported, not re-declared. These were a private pair here and a third,
incompatible `NotFoundError` in `closet/service.ts`; they live in
`lib/errors.ts` now. The re-export keeps `modules/feed`'s public surface
unchanged for its callers.
*/
export { ForbiddenError, NotFoundError } from "../../../lib/errors";

export interface AttachKitInput {
  userId: string;
  runId: string;
  itemIds: readonly string[];
  /**
   * Law 8b's key, minted when the screen mounts (design 321, #1404). Its
   * row (`idempotency_keys`) outlives the entry, so a repeat after Retract
   * finds it and makes nothing.
   */
  idempotencyKey: string;
  /**
   * The verdict to stamp as the entry is created, for a caller that has
   * the kit and the judgement at the same moment.
   *
   * The phone flow omits it: it asks for them on two screens (A2 then
   * A3), so the entry genuinely exists unjudged for as long as the runner
   * takes. **The verdict backlog does not** — one `Enter` is both, and a
   * runner who presses it expects both to land or neither. Passing it
   * here is what makes that one `batch()` instead of two transactions
   * with a half-state between them.
   */
  verdict?: number | undefined;
}

/**
 * A kit that names a garment it cannot hold: one the runner does not own,
 * or has retired. Apart from any other `ForbiddenError`, so the app's API
 * can say "this changed" of a stale picker, and nothing of another's run
 * (design 383).
 */
export class UnusablePieceError extends ForbiddenError {}

/**
 * Refuses a kit that names a garment the runner does not own, or one they
 * have retired.
 */
async function requireUsableItems(
  database: PrimaryCoreDb,
  userId: string,
  itemIds: readonly string[],
): Promise<void> {
  const owned = await database
    .select({
      id: wardrobeItems.id,
      userId: wardrobeItems.userId,
      retired: wardrobeItems.retired,
    })
    .from(wardrobeItems)
    // in-list-bounded -- a kit's pieces as its input names them, at most MAX_KIT_ITEMS
    .where(inArray(wardrobeItems.id, [...itemIds]));
  const ownedIds = new Set(
    owned.filter((row) => row.userId === userId).map((row) => row.id),
  );
  for (const itemId of itemIds) {
    if (!ownedIds.has(itemId)) {
      throw new UnusablePieceError("picker may only use the user's own items");
    }
  }
  // A retired garment is kept for the entries it is already on, never
  // put on a new one: the picker hides it, and a kit that names it anyway
  // — a stale suggestion, a replayed request — is refused here rather
  // than trusted to the screen.
  if (owned.some((row) => row.retired)) {
    throw new UnusablePieceError("a retired garment cannot join a new kit");
  }
}

/**
 * Idempotent by its key (law 8b, design 321): a repeat of a press whose
 * key has a row answers the entry that press made and writes nothing,
 * even after a Retract deleted it, so a late duplicate never makes the kit
 * again at the runner's default audience. The key's row is written in the
 * entry's own batch, guarded, so two copies racing past the read make one
 * entry between them.
 *
 * A run already has at most one entry (UNIQUE `entries_run`). A2 pressed
 * again over a run that has one, by a newer key, is answered with it, and
 * writes only its key's row naming it: this has never replaced a kit. A judged create (a
 * backlog row) over a run that has one is refused, since the row it was
 * pressed on showed no kit: it changed since the page loaded.
 */
export async function attachKit(input: AttachKitInput): Promise<string> {
  // fallow-ignore-next-line code-duplication -- two owner-scoped reads in one function, over runs and over entries; see the note on the second
  const database = primaryCoreDb();
  const keyed = {
    userId: input.userId,
    kind: "entry",
    key: input.idempotencyKey,
  } as const;
  const made = await keyedTarget(database, keyed);
  if (made !== undefined) return made;

  const [runRow] = await database
    // fallow-ignore-next-line code-duplication -- read-a-row-then-guard over two tables; these read by id and check the owner in code on purpose, so 404 and 403 stay distinct -- selectOwnedRow scopes in SQL and would collapse them
    .select({ id: runs.id, userId: runs.userId })
    .from(runs)
    .where(eq(runs.id, input.runId))
    .limit(1);
  requireOwned(runRow, input.userId, {
    missing: "run not found",
    forbidden: "cannot attach a kit to another user's run",
  });

  const existing = await entryOnRun(database, input.runId);
  if (existing) return await answeredOver(database, input, existing);

  // Equivalent mutant: with no items, the ownership read matches nothing
  // and the loop below has nothing to check, so removing the guard changes
  // no answer — it saves the query on a bare kit.
  // Stryker disable next-line ConditionalExpression,EqualityOperator
  if (input.itemIds.length > 0) {
    await requireUsableItems(database, input.userId, input.itemIds);
  }

  const audience = await defaultAudienceFor(database, input.userId);

  const entryId = newUlid();
  // One batch, not two awaits: the entry and the items it contains are the
  // same fact (CLAUDE.md "default to one batch"). Two statements left a
  // kit with no garments in it if the second failed, which renders as an
  // empty entry and cannot be told from a deliberate one.
  //
  // caption is a nullable-no-default column: omitting it here (rather
  // than writing a literal null) inserts SQL NULL either way. `verdict`
  // is the same, and is now written explicitly because a caller may have
  // it — see `AttachKitInput`.
  // Held to the run still being there as the batch runs (#1091), and
  // guarded: a run its runner deleted since the read stops the batch, so
  // no entry, copy or kit row is left naming it.
  // And to the run still having no entry: a press from another tab, by
  // another key, that made one since the read above is answered as the
  // read would have been, rather than failing on the run's UNIQUE index
  // with its key unwritten (design 321).
  const runIsThere = sql`${runStillThere(database, input.runId)} AND ${notExists(
    database
      .select({ one: sql`1` })
      .from(outfitEntries)
      .where(eq(outfitEntries.runId, input.runId)),
  )}`;
  const insertEntry = database.insert(outfitEntries).select(
    rowWhere(
      outfitEntries,
      {
        id: entryId,
        runId: input.runId,
        userId: input.userId,
        // **The runner's default, seeding this entry's own column.** Asked on
        // review, and the distinction is the product rule: sharing is
        // per-entry (`outfit_entries.audience`, which A3's toggle writes and
        // `submitVerdict` carries on every save) *with* a per-user default
        // that decides where a new one starts. This line is only that start.
        // Changing the preference later republishes nothing, and an entry
        // made private stays private. The run itself has no public flag —
        // see `./share-default`.
        audience,
        // Present only for a caller that has both at once. `undefined` is
        // what the phone flow passes and inserts SQL NULL, which is the
        // unjudged state `shouldPromptForVerdict` looks for.
        verdict: input.verdict,
        createdAt: nowSeconds(),
      },
      runIsThere,
    ),
  );
  // The entry's half of its run's copy (D-175) reads the row back, so it
  // follows the insert in the same batch.
  const copy = entryHalfStatement(database, entryId);
  const key = keyRow(database, { ...keyed, targetId: entryId, while: sql`1` });
  const attached = await runGuarded(database, [
    // First, so a copy of this press racing past the read above finds the
    // key taken and makes nothing.
    ...guarded(database, key, "kit-key"),
    ...guarded(database, insertEntry, "kit-run"),
    copy,
    // A bare kit selects no garments, so writes no row.
    kitRowsOf(database, entryId, [...input.itemIds]),
  ]);
  if (attached.ok) return entryId;
  if (attached.missed === "kit-run") {
    const since = await entryOnRun(database, input.runId);
    if (since === undefined) throw new NotFoundError("run not found");
    return await answeredOver(database, input, since);
  }
  return (await keyedTarget(database, keyed)) ?? entryId;
}

/**
 * The entry a run has, if any: at most one (UNIQUE `entries_run`).
 */
async function entryOnRun(database: PrimaryCoreDb, runId: string) {
  // fallow-ignore-next-line code-duplication -- read-a-row-then-guard; owned.ts records why each call site keeps its own columns and predicate -- one of those choices is a covering index
  const [entry] = await database
    .select({ id: outfitEntries.id, userId: outfitEntries.userId })
    .from(outfitEntries)
    .where(eq(outfitEntries.runId, runId))
    .limit(1);
  return entry;
}

/**
 * A create pressed over a run that has an entry: found by the read, or
 * made by another press while this one's batch waited.
 */
async function answeredOver(
  database: PrimaryCoreDb,
  input: AttachKitInput,
  entry: { id: string; userId: string },
): Promise<string> {
  requireOwner(entry, input.userId, "run already has another user's entry");
  const keyed = {
    userId: input.userId,
    kind: "entry",
    key: input.idempotencyKey,
  } as const;
  if (input.verdict !== undefined) {
    // A copy of this press may have made the entry since the key was
    // read: the entry and its key land in one batch, so with the entry
    // there, its key is too. Its answer is that entry; any other press
    // over a kit made since is refused.
    const racing = await keyedTarget(database, keyed);
    if (racing !== undefined) return racing;
    throw changedSinceLoaded();
  }
  // The press's key names the entry it was answered with, so a late
  // duplicate after that entry's Retract finds it and makes nothing.
  await keyRow(database, { ...keyed, targetId: entry.id, while: sql`1` });
  // Answered by the key, not the entry: a copy of this press that made a
  // kit since the key was read named that kit, and if the runner has
  // retracted it and made another, this press's answer is still the one
  // that copy made, so nothing pressed with it (a held photo) reaches
  // the new kit.
  return (await keyedTarget(database, keyed)) ?? entry.id;
}

/**
 * Whether the run is there when the statement runs.
 */
function runStillThere(database: ReturnType<typeof db>, runId: string) {
  return exists(
    database
      .select({ one: sql`1` })
      .from(runs)
      .where(eq(runs.id, runId)),
  );
}

/**
 * A kit row, with no flag, for each of `itemIds` still in the closet when
 * the batch runs (#1091): a garment its runner deleted since the read is
 * left off the kit rather than named by a row nothing can show. In the
 * table's column order, which is the order drizzle names them in.
 *
 * `heldTo` is a further condition the rows wait on, for a caller whose
 * entry was there before the batch rather than made in it: Change pieces
 * holds them to the entry still being there (#1258).
 */
export function kitRowsOf(
  database: ReturnType<typeof db>,
  entryId: string,
  itemIds: string[],
  heldTo?: SQL,
) {
  const rows = database
    .select({
      entryId: sql<string>`${entryId}`.as(outfitEntryItems.entryId.name),
      itemId: wardrobeItems.id,
      flag: sql<null>`null`.as(outfitEntryItems.flag.name),
    })
    .from(wardrobeItems)
    // in-list-bounded -- a kit's pieces as its input names them, at most MAX_KIT_ITEMS
    .where(and(inArray(wardrobeItems.id, itemIds), heldTo));
  // batch-unguarded -- it writes no row for a garment gone since the read,
  // for a bare kit, or past its caller's `heldTo`, and the kit stands
  // without them (#1091)
  return database.insert(outfitEntryItems).select(rows);
}

interface ItemFlagInput {
  itemId: string;
  flag?: ItemFlag | undefined;
}

export interface SubmitVerdictInput {
  userId: string;
  entryId: string;
  verdict: number;
  audience: WritableAudience;
  tags: readonly EntryTag[];
  itemFlags: readonly ItemFlagInput[];
  effort?: Effort | undefined;
  /**
  The entry's revision as A3 loaded it (design 321, #1404).
  */
  seenRevision: number;
}

/**
 * The entry, if the runner owns it: not found, or forbidden in the words
 * the caller's press is refused with. It authorizes a write's batch, so it
 * reads the primary (#1324): a replica a moment behind could still show an
 * entry its owner has just taken back. The verdict, the backlog's judgement,
 * a kit photo and Change pieces all open with it.
 */
export async function ownEntry(
  database: PrimaryCoreDb,
  entryId: string,
  userId: string,
  forbidden = "cannot modify another user's entry",
): Promise<{
  id: string;
  userId: string;
  runId: string;
  audience: Audience;
}> {
  // fallow-ignore-next-line code-duplication -- two different reads of outfit_entries that happen to select three columns each: this one gates ownership of a single entry by id, the other scans the user's last 200 for a band statistic
  const [entry] = await database
    .select({
      id: outfitEntries.id,
      userId: outfitEntries.userId,
      runId: outfitEntries.runId,
      audience: outfitEntries.audience,
    })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId))
    .limit(1);
  return requireOwned(entry, userId, { missing: "entry not found", forbidden });
}

/**
 * The verdict, its tags and its per-item flags are one user action, so they
 * land as one D1 batch.
 *
 * They used to be a run of separately awaited statements, which is not a
 * transaction: a failure after the verdict update but before the tag insert
 * left an entry carrying a new verdict and the previous submission's tags,
 * with nothing to reconcile it. D1 has no interactive transactions
 * (CLAUDE.md §D1 query discipline), so `batch()` is the primitive — every
 * statement commits or none does.
 *
 * The entry's item ids still have to be read first: which flags are
 * legitimate depends on what the entry contains, and a batch cannot branch
 * on its own results.
 */
export async function submitVerdict(
  input: SubmitVerdictInput,
  purge: PurgeTags,
): Promise<void> {
  const database = primaryCoreDb();
  const owned = await ownEntry(database, input.entryId, input.userId);

  const entryItemRows = await database
    .select({ itemId: outfitEntryItems.itemId })
    .from(outfitEntryItems)
    .where(eq(outfitEntryItems.entryId, input.entryId));
  const entryItemIds = new Set(entryItemRows.map((row) => row.itemId));
  // Equivalent mutant on the filter: each flag's update is also scoped by
  // `entryId` in SQL, so a flag for an item the entry does not contain
  // matches no row either way. Filtering first keeps the batch the size of
  // the real work.
  // Stryker disable next-line MethodExpression
  const applicableFlags = input.itemFlags.filter((itemFlag) =>
    entryItemIds.has(itemFlag.itemId),
  );
  // One statement per item however often a flag repeats it (SA-M17): the
  // last flag for an item wins, as the statements in order would have.
  const flagOf = new Map(
    applicableFlags.map((itemFlag) => [itemFlag.itemId, itemFlag.flag]),
  );
  // One row per tag however often it is sent: the table takes a tag once an
  // entry, and a second would roll the whole save back.
  const tags = [...new Set(input.tags)];

  // Decision D-50: an unconfirmed runner's entry stays private whatever
  // the toggle said (task 126; `./share-default`).
  const audience = await audienceAsChosen(
    database,
    input.userId,
    input.audience,
  );

  // Held to the revision A3 loaded (design 321, #1404), and guarded: a
  // late duplicate of an older save finds a newer revision, and nothing in
  // this batch lands, so it cannot re-share a kit made PRIVATE since, or
  // put back the verdict, tags, flags or effort it had.
  // `caption` is not written: cut for v1 (D-167), column kept.
  const held = heldTo(input);
  const heldUpdate = database
    .update(outfitEntries)
    .set({ verdict: input.verdict, audience, revision: held.revision })
    .where(held.where);
  const statements = [
    ...guarded(database, heldUpdate, "kit-revision"),
    // The verdict and audience into the run's copy (D-175), read back
    // from the row the statement above just wrote.
    entryHalfStatement(database, input.entryId),
    database
      .delete(entryTagsTable)
      .where(eq(entryTagsTable.entryId, input.entryId)),
    ...(tags.length > 0
      ? [
          database
            .insert(entryTagsTable)
            .values(tags.map((tag) => ({ entryId: input.entryId, tag }))),
        ]
      : []),
    ...[...flagOf].map(([itemId, flag]) =>
      database
        .update(outfitEntryItems)
        .set({ flag: flag ?? sql`NULL` })
        .where(
          and(
            eq(outfitEntryItems.entryId, input.entryId),
            eq(outfitEntryItems.itemId, itemId),
          ),
        ),
    ),
    // The runner's own pick of effort (G5), in the verdict's batch because
    // it is the same Log it: `runs`' write, on their own run.
    ...(input.effort === undefined
      ? []
      : [
          // batch-unguarded -- the run is the entry's own, read as the runner's
          // above; a miss is the runner deleting that run in between, and then
          // the effort has no run to land on
          runEffortStatement(
            database,
            { runId: owned.runId, userId: input.userId },
            input.effort,
          ),
        ]),
  ];

  // `batch` needs a non-empty tuple; the first two statements always exist.
  const [first, ...rest] = statements;
  // Unreachable: the verdict update and the tag delete are always in the
  // list. It is here because `batch` needs a non-empty tuple and an array
  // cannot promise one.
  // Stryker disable next-line ConditionalExpression
  if (first === undefined) return;
  const saved = await runGuarded(database, [first, ...rest]);
  if (
    !saved.ok &&
    !(await doesHoldAlready(database, {
      entryId: input.entryId,
      verdict: input.verdict,
      audience,
      tags: input.tags,
      flags: flagOf,
      effort: input.effort,
    }))
  ) {
    throw changedSinceLoaded();
  }
  // Design 163: a PUBLIC kit's page shows its verdict, and a
  // kit leaving PUBLIC is a retraction; one coming to it replaces the
  // not-public page cached at its path. Either way the edge is told, and
  // a kit that was never PUBLIC has nothing there to purge.
  if (audience === WORLD_AUDIENCE || owned.audience === WORLD_AUDIENCE) {
    purge(kitCacheTags(input.userId, input.entryId));
  }
}

/**
 * Whether a refused save asked for what the kit already holds: its
 * verdict, audience, tags, the flags it named and its effort. Such a
 * press is a retry of one that landed, its answer lost, and is answered
 * as saved, as a switch's is (design 321), rather than refused for as
 * long as its form holds the revision it opened with.
 */
async function doesHoldAlready(
  database: PrimaryCoreDb,
  asked: Readonly<{
    entryId: string;
    verdict: number;
    audience: WritableAudience;
    tags: readonly EntryTag[];
    flags: ReadonlyMap<string, ItemFlag | undefined>;
    effort: Effort | undefined;
  }>,
): Promise<boolean> {
  const [[entry], tagRows, flagRows] = await database.batch([
    database
      .select({
        verdict: outfitEntries.verdict,
        audience: outfitEntries.audience,
        effort: runs.effort,
      })
      .from(outfitEntries)
      .innerJoin(runs, eq(runs.id, outfitEntries.runId))
      .where(eq(outfitEntries.id, asked.entryId))
      .limit(1),
    columnQuery(
      database,
      entryTagsTable,
      entryTagsTable.tag,
      eq(entryTagsTable.entryId, asked.entryId),
    ),
    database
      .select({ itemId: outfitEntryItems.itemId, flag: outfitEntryItems.flag })
      .from(outfitEntryItems)
      .where(eq(outfitEntryItems.entryId, asked.entryId)),
  ]);
  const tags = new Set(tagRows.map((row) => row.value));
  const flags = new Map(flagRows.map((row) => [row.itemId, row.flag]));
  return (
    entry?.verdict === asked.verdict &&
    entry.audience === asked.audience &&
    tags.size === new Set(asked.tags).size &&
    asked.tags.every((tag) => tags.has(tag)) &&
    [...asked.flags].every(
      ([itemId, flag]) => (flags.get(itemId) ?? undefined) === flag,
    ) &&
    (asked.effort === undefined || entry.effort === asked.effort)
  );
}

/**
 * What holds an entry's write to the revision its screen loaded (design
 * 321, #1404): the revision it moves on to, and the WHERE that lets it
 * move only from the one seen. Guarded at each write, a late duplicate of
 * an older press finds a newer revision and its batch lands nothing. Each
 * write names its own columns beside it, so a write of the verdict or the
 * audience still reads as one where it is made (D-175's copy).
 */
export function heldTo(
  held: Readonly<{ entryId: string; seenRevision: number }>,
) {
  return {
    revision: sql<number>`${outfitEntries.revision} + 1`,
    where: and(
      eq(outfitEntries.id, held.entryId),
      eq(outfitEntries.revision, held.seenRevision),
    ),
  };
}

/**
 * A judgement alone on a kit the runner already has: the verdict backlog's
 * row over a run with an entry (design 321, #1404). Held to the entry's
 * revision as the table loaded it, and guarded, so a late duplicate after
 * the verdict changed (on A3, or another row press) writes nothing and is
 * refused. The run's copy of the verdict (D-175) lands in the same batch.
 */
export async function judgeKit(input: {
  userId: string;
  entryId: string;
  verdict: number;
  seenRevision: number;
}): Promise<{ entryId: string; revision: number }> {
  const database = primaryCoreDb();
  await ownEntry(database, input.entryId, input.userId);
  const held = heldTo(input);
  const heldUpdate = database
    .update(outfitEntries)
    .set({ verdict: input.verdict, revision: held.revision })
    .where(held.where);
  const judged = await runGuarded(database, [
    ...guarded(database, heldUpdate, "kit-revision"),
    entryHalfStatement(database, input.entryId),
  ]);
  // The revision it left, which the row's next press holds.
  if (judged.ok) {
    return { entryId: input.entryId, revision: input.seenRevision + 1 };
  }
  // A retry of a press that landed, its answer lost, finds the verdict it
  // asked for, and is answered with the revision that holds it, as a
  // switch's is (design 321).
  const [stored] = await database
    .select({
      verdict: outfitEntries.verdict,
      revision: outfitEntries.revision,
    })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, input.entryId));
  if (stored?.verdict !== input.verdict) throw changedSinceLoaded();
  return { entryId: input.entryId, revision: stored.revision };
}

interface OwnEntryRow {
  id: string;
  runId: string;
  verdict: number | null;
}

function hasVerdict(
  entry: OwnEntryRow,
): entry is OwnEntryRow & { verdict: number } {
  // Equivalent mutant: the query above filters `isNotNull(verdict)`, so
  // nothing reaching here has a null one. The guard is what narrows the
  // type for the counter below.
  // Stryker disable next-line ConditionalExpression
  return entry.verdict !== null;
}

/**
 * One of a runner's verdicted entries in a band, with the conditions that
 * placed it there: the A2/A3 rails show them (round 25), and reading them
 * again would be a second cross-database walk for what this one had.
 */
export interface InBandEntry {
  id: string;
  runId: string;
  verdict: number;
  conditions: Conditions;
}

/**
 * The user's own verdicted entries whose runs fall in one 5°C band — the
 * walk every "your history in this band" answer is built on.
 *
 * One walk, shared, because there are now two answers built on it — the
 * verdict counts under A3's row, and the band record the generated chips
 * read (design round 20) — and a second copy of a cross-database walk is
 * a rival that drifts: the WHERE-before-LIMIT fix below had to be made
 * once, and would have had to be remembered twice.
 *
 * `excludeEntryId` keeps a not-yet-verdicted entry from counting itself.
 */
export async function verdictedEntriesInBand(
  userId: string,
  targetBandFloorC: number,
  excludeEntryId?: string,
): Promise<InBandEntry[]> {
  // Both filters belong in the WHERE clause, and not only to save a scan:
  // filtering after LIMIT 200 returns "the verdicted rows among the first
  // 200", not "the first 200 verdicted rows". A user whose 200 most recent
  // entries are all unverdicted got an all-zero distribution that looked
  // like real data.
  const own = await db()
    .select({
      id: outfitEntries.id,
      runId: outfitEntries.runId,
      verdict: outfitEntries.verdict,
    })
    .from(outfitEntries)
    .where(
      and(
        eq(outfitEntries.userId, userId),
        isNotNull(outfitEntries.verdict),
        excludeEntryId === undefined
          ? undefined
          : ne(outfitEntries.id, excludeEntryId),
      ),
    )
    .orderBy(desc(outfitEntries.createdAt))
    .limit(200);
  // Two equivalent mutants: the filter cannot drop a row the SQL already
  // excluded, and an empty list yields an empty answer either way. The
  // second saves a cross-database walk.
  // Stryker disable next-line MethodExpression
  const verdicted = own.filter(hasVerdict);
  // Stryker disable next-line ConditionalExpression
  if (verdicted.length === 0) return [];
  // The band filter genuinely cannot move into SQL: the band comes from a
  // weather observation in DIALED_WEATHER, and DIALED_CORE cannot join
  // across databases (CLAUDE.md §D1 query discipline).
  const observations = await observationsForEntries(db(), verdicted);
  const placed = verdicted.map((entry) => ({
    ...entry,
    conditions: observations.get(entry.runId),
  }));
  return placed.filter(
    (entry): entry is InBandEntry =>
      entry.conditions !== undefined &&
      bandFloorC(judgedFeelsLikeC(entry.conditions, entry.verdict)) ===
        targetBandFloorC,
  );
}

/**
 * Distribution of the user's own past verdicts within a 5°C band —
 * calibration context shown under the A3 choices (R-97).
 */
export async function verdictBandCounts(
  userId: string,
  targetBandFloorC: number,
  excludeEntryId?: string,
): Promise<Record<number, number>> {
  const counts: Record<number, number> = {
    "-2": 0,
    "-1": 0,
    "0": 0,
    "1": 0,
    "2": 0,
  };
  const inBand = await verdictedEntriesInBand(
    userId,
    targetBandFloorC,
    excludeEntryId,
  );
  for (const entry of inBand) {
    counts[entry.verdict] = (counts[entry.verdict] ?? 0) + 1;
  }
  return counts;
}

/**
 * "Half-zip is now 8 of 9 in 38–46°" — how often a specific item shows up
 * in the user's own entries within its band, out of entries logged in that
 * band at all.
 */
export async function itemBandWearStat(
  userId: string,
  itemId: string,
  targetBandFloorC: number,
): Promise<{ worn: number; total: number }> {
  // The band filter below genuinely cannot move into SQL: the band comes
  // from a weather observation in DIALED_WEATHER, and DIALED_CORE cannot
  // join across databases (CLAUDE.md §D1 query discipline). So the walk
  // is over the runner's last HISTORY_LIMIT entries, the same window the
  // prefill and the conditions history read.
  const own = await recentOwnEntries(db(), userId);
  // Equivalent mutant: no entries means no observations and an empty
  // band, so the zeroes come out either way. The return saves the walk.
  // Stryker disable next-line ConditionalExpression
  if (own.length === 0) return { worn: 0, total: 0 };
  const observations = await observationsForEntries(db(), own);
  const inBand = own.filter((entry) => {
    const observation = observations.get(entry.runId);
    // `own` here is not filtered to rated entries, so an unrated one
    // bands at its starting hour — see `judgedFeelsLikeC`.
    return (
      observation !== undefined &&
      bandFloorC(judgedFeelsLikeC(observation, entry.verdict)) ===
        targetBandFloorC
    );
  });
  // In chunks, under D1's parameter cap: the band can hold all 200.
  const wearingItem = await readInChunks(
    inBand.map((entry) => entry.id),
    (entryIds) =>
      db()
        .select({ entryId: outfitEntryItems.entryId })
        .from(outfitEntryItems)
        .where(
          and(
            eq(outfitEntryItems.itemId, itemId),
            inArray(outfitEntryItems.entryId, entryIds),
          ),
        ),
  );
  return { worn: wearingItem.length, total: inBand.length };
}

// fallow-ignore-next-line code-duplication -- same read shape, different question: one asks whether to prompt for a verdict, the other whether a viewer may react at all
export async function shouldPromptForVerdict(
  userId: string,
  entryId: string,
): Promise<boolean> {
  const [entry] = await db()
    .select({ verdict: outfitEntries.verdict, userId: outfitEntries.userId })
    .from(outfitEntries)
    .where(eq(outfitEntries.id, entryId))
    .limit(1);
  if (entry?.userId !== userId || entry.verdict !== null) return false;
  const [prompted] = await db()
    .select({ id: notifications.id })
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.kind, "verdict_prompt"),
        eq(notifications.subjectId, entryId),
      ),
    )
    .limit(1);
  return prompted === undefined;
}

/**
 * Idempotent (UNIQUE dedupe key) — safe to call every time the prompt shows.
 * Lands only for the runner's own kit with no verdict yet, read by the
 * statement itself (SA-L15): the same test `shouldPromptForVerdict` makes.
 */
export async function recordVerdictPrompted(
  userId: string,
  entryId: string,
): Promise<void> {
  const ownUnjudged = sql`EXISTS (SELECT 1 FROM ${outfitEntries} WHERE ${outfitEntries.id} = ${entryId} AND ${outfitEntries.userId} = ${userId} AND ${outfitEntries.verdict} IS NULL)`;
  // The table's columns in order, as one row; not a bell kind, so not
  // `notificationInsertWhere`'s draft.
  await db()
    .insert(notifications)
    .select(
      sql`SELECT ${newUlid()}, ${userId}, 'verdict_prompt', ${entryId}, ${VERDICT_PROMPT_BODY}, NULL, 0, ${nowSeconds()} WHERE ${ownUnjudged}`,
    )
    .onConflictDoNothing();
}

const VERDICT_PROMPT_BODY = "You didn't log a verdict for this run.";

interface EntryDetailItem {
  itemId: string;
  name: string;
  brand: string | undefined;
  category: string;
  layer: string | undefined;
  /**
   * What kind of piece it is, the public kit's type word ("Jacket"), for
   * the right end of D's kit row (R55·212). None for a removed piece.
   */
  kind?: string | undefined;
  flag: ItemFlag | undefined;
  /**
   * The piece's product link, when closet's one read lets it show (round
   * 43 #96: D in, as /kit). Shown to anyone who can see the kit, as it is.
   */
  url: string | undefined;
}

/**
What a feed card and the entry detail both say about the run behind an
entry: one shape, so the two cannot drift apart.
*/
export interface EntryRunFields {
  authorUsername: string | undefined;
  /**
  The author's saved-place zone: a run with no observed zone reads its
  day and clock in it (`runZoneOf`; owner, 2026-11-20, #925).
  */
  runnerZone: string | undefined;
  runId: string;
  distanceM: number;
  durationS: number;
  startedAt: number;
  /**
  The run says it was indoors — the strip reads "INDOOR" rather than
  dropping its conditions cell (round 22, E1).
  */
  indoor: boolean;
  /**
  Who to credit for the run's data (G1); only a Garmin run has one.
  */
  deviceName: string | undefined;
  verdict: number | undefined;
}

export interface EntryDetail extends EntryRunFields {
  id: string;
  userId: string;
  audience: Audience;
  createdAt: number;
  items: EntryDetailItem[];
  photoKeys: string[];
  tags: string[];
  usefulCount: number;
  conditions: Conditions | undefined;
  /**
  R-62: hidden pending review, and the viewer is its author — the one
  person who still sees it, so the one who needs telling why nobody else
  does (FEED-6, from 128's predicate).
  */
  underReview: boolean;
  /**
  A3's effort row (G5): the author's only, like the per-item flags.
  */
  effort: RunEffort | undefined;
  /**
   * The entry's revision, which A3's save sends back as the state it saw
   * (design 321, #1404): the author's only, since how often a kit was
   * changed is nobody else's.
   */
  revision: number | undefined;
}

/**
The run's effort and, while the watch's rating is what chose it, that
rating — the two things A3's effort row draws (G5).
*/
export interface RunEffort {
  chosen: Effort | undefined;
  watchRpe: number | undefined;
}

function runEffortOf(run: typeof runs.$inferSelect): RunEffort {
  return {
    chosen: run.effort ?? undefined,
    watchRpe: run.effortSource === "watch" ? (run.rpe ?? undefined) : undefined,
  };
}

export async function getEntryDetail(
  entryId: string,
  // fallow-ignore-next-line code-duplication -- the same four-line read of two different entities; merging would couple an entry's detail to a profile's
  viewerId: string | undefined,
): Promise<EntryDetail | undefined> {
  const database = db();
  // Through the one visibility rule (task 128): the owner sees their own
  // entry whatever its state, and anyone else only what the rule allows —
  // shared, `ok`, an author who is not banned, no block between the two
  // and nothing the viewer reported. It used to read the sharing flag alone, so
  // an entry three people reported stayed open here to anyone with its link.
  const [entry] = await database
    .select()
    .from(outfitEntries)
    .where(
      and(
        eq(outfitEntries.id, entryId),
        viewerId === undefined
          ? publiclyVisibleEntry()
          : entryVisibleTo(viewerId),
      ),
    )
    .limit(1);
  if (!entry) return undefined;

  const [run] = await database
    .select()
    .from(runs)
    .where(eq(runs.id, entry.runId))
    .limit(1);
  if (!run) return undefined;

  const [author] = await database
    .select({
      username: userProfiles.username,
      timeZone: userProfiles.timeZone,
    })
    .from(userProfiles)
    .where(eq(userProfiles.userId, entry.userId))
    .limit(1);

  // The item and its flag only: the per-item note is not read back (D-160).
  const entryItemRows = await database
    .select({ itemId: outfitEntryItems.itemId, flag: outfitEntryItems.flag })
    .from(outfitEntryItems)
    .where(eq(outfitEntryItems.entryId, entryId));
  // in-list-bounded -- the pieces on one kit, at most MAX_KIT_ITEMS (feed/inputs.ts)
  const itemIds = entryItemRows.map((row) => row.itemId);
  const garments = await forIds(itemIds, () =>
    database
      .select()
      .from(wardrobeItems)
      .where(inArray(wardrobeItems.id, itemIds)),
  );
  const garmentsById = new Map(garments.map((g) => [g.id, g]));
  const links = await allowedLinksOf(database, garments);

  // Screened photos only, unless the viewer is the author. In the WHERE
  // rather than filtered after: a stranger must not be billed for rows
  // they may not see, and an `<img>` pointing at a key the photo route
  // will refuse renders as a broken image rather than as nothing.
  const photos = await database
    .select()
    .from(entryPhotos)
    .where(
      and(
        eq(entryPhotos.entryId, entryId),
        // The author sees all but a photo a copyright takedown holds.
        entry.userId === viewerId
          ? ne(entryPhotos.screenStatus, heldPhotoStatus)
          : eq(entryPhotos.screenStatus, publicPhotoStatus),
      ),
    )
    .orderBy(entryPhotos.position);

  const tags = await database
    .select()
    .from(entryTagsTable)
    .where(eq(entryTagsTable.entryId, entryId));

  const usefulRows = await database
    .select({ userId: reactions.userId })
    .from(reactions)
    .where(countedUsefulOf(eq(reactions.entryId, entryId)));

  // Per-item flags are never public (docs/contracts.md): only the
  // entry's own owner sees them, regardless of the entry's share state.
  // Equivalent mutant on the first operand: `undefined === entry.userId`
  // is already false, so the explicit check changes no answer. It is here
  // because "no viewer" and "a viewer who is not the owner" are different
  // things to a reader.
  // Stryker disable next-line ConditionalExpression
  const isOwner = viewerId !== undefined && viewerId === entry.userId;

  // Their own run's weather may be what they just set, so it is never read
  // from a replica that lags (#2248). Anyone else may read a stale one.
  if (isOwner) pinPrimary("weather");
  const observations = await observationsForRuns([run]);

  return {
    id: entry.id,
    userId: entry.userId,
    authorUsername: author?.username ?? undefined,
    runnerZone: author?.timeZone ?? undefined,
    runId: run.id,
    distanceM: run.distanceM,
    durationS: run.durationS,
    startedAt: run.startedAt,
    indoor: run.indoor,
    deviceName: run.deviceName ?? undefined,
    verdict: entry.verdict ?? undefined,
    audience: entry.audience,
    createdAt: entry.createdAt,
    items: entryItemRows.map((row) => {
      const garment = garmentsById.get(row.itemId);
      return {
        itemId: row.itemId,
        name: garment?.name ?? "[removed item]",
        brand: garment?.brand ?? undefined,
        category: garment?.category ?? "accessory",
        layer: garment?.layer ?? undefined,
        kind:
          garment === undefined
            ? undefined
            : typeWordOf(garment.category, garment.type),
        flag: isOwner ? (row.flag ?? undefined) : undefined,
        url: links.get(row.itemId),
      };
    }),
    photoKeys: photos.map((p) => p.photoKey),
    tags: tags.map((t) => t.tag),
    usefulCount: usefulRows.length,
    conditions: observations.get(run.id),
    underReview: isUnderReviewForAuthor(entry, viewerId),
    effort: isOwner ? runEffortOf(run) : undefined,
    revision: isOwner ? entry.revision : undefined,
  };
}

/**
 * The entry detail a viewer sees, with the social counts folded in.
 *
 * The reaction lookup is skipped for a signed-out viewer rather than asked
 * with an undefined id, and a missing entry answers with nothing rather
 * than a half-built card. Both are decisions, which is why they are here
 * and not in `functions.ts` (R-41).
 */
export async function entryDetailForViewer(
  entryId: string,
  viewerId: string | undefined,
): Promise<
  (EntryDetail & { usefulCount: number; viewerHasReacted: boolean }) | undefined
> {
  const entry = await getEntryDetail(entryId, viewerId);
  if (entry === undefined) return undefined;
  const [useful, viewerHasReacted] = await Promise.all([
    usefulCount(entryId),
    viewerId === undefined
      ? Promise.resolve(false)
      : hasReacted(entryId, viewerId),
  ]);
  return { ...entry, usefulCount: useful, viewerHasReacted };
}
