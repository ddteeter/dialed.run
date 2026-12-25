/**
 * Draft pieces from a bulk paste (Design 390.4–390.5, design 319).
 *
 * A paste reads each link once, through enrichment's link read, and keeps
 * a `closet_drafts` row per link it drafted. A draft stores whose it is,
 * its link and its read, nothing more: what it is filled with and its
 * state are read from the read whenever the list loads, through the same
 * mapping that fills F, so a draft and the form cannot fill differently.
 *
 * The reads are handed in (`DraftReads`) rather than imported, so the
 * paths here are tested against a read that answers exactly as each case
 * needs, and the server functions hand in enrichment's.
 */
import { and, asc, eq, isNotNull, isNull, lte, sql } from "drizzle-orm";
import { monotonicFactory } from "ulidx";
import type { drizzle } from "drizzle-orm/d1";

import type { PrimaryCoreDb } from "../../../env";
import { closetDrafts } from "../../../db/schema-core";
import { chunked } from "../../../lib/chunked";
import { orSqlNull } from "../../../lib/sql/sql-null";
import type { ViewerZone } from "../../../lib/dates";
import { garmentSchema, type Garment } from "../../../lib/contracts";
import { genderOfName } from "../../../lib/contracts/product-genders";
import { ControlRefusal } from "../../../lib/control-refusal";
import { nowSeconds } from "../../../lib/now";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { keyRow, keyedTarget } from "../../ops/create-keys";
import { deniedLinksOf } from "../../safety/rules";
import {
  createItem,
  answeredBy,
  keyedItem,
  withResolvedProduct,
  type WardrobeItemRow,
} from "../service";
import type {
  LinkFill,
  LinkRead,
  ReadState,
  StartingValues,
} from "../../enrichment/link-reads";
import { linesOf, OPEN_DRAFTS_CAP } from "./lines";

type Db = ReturnType<typeof drizzle>;

/**
 * Drafts per insert: D1 refuses a statement with more than 100 bound
 * parameters, a draft binds five, and a paste can draft fifty.
 */
const DRAFTS_PER_INSERT = 16;

export interface DraftReads {
  /**
  Read one link for the runner: never throws, counted against their day.
  */
  readonly read: (url: string) => Promise<LinkRead>;
  /**
  Every read's fill at once, keyed by read id.
  */
  readonly fills: (
    readIds: readonly string[],
    now: number,
  ) => Promise<ReadonlyMap<string, StartingValues>>;
}

/**
 * What a paste did, and the lines that stay in the box, each list as
 * typed and in the order pasted.
 */
export interface PasteOutcome {
  readonly drafted: number;
  /**
  "We couldn't use these lines. Each one needs a full link, starting with https://."
  */
  readonly notLinks: readonly string[];
  /**
  Links past the paste's cap or the runner's open drafts.
  */
  readonly noRoom: readonly string[];
}

/**
 * A read's answer as a draft's columns: its read, or, past the runner's
 * reads, when they come back and no read.
 */
function readColumns(answer: LinkRead) {
  // A read has an id and no `until`; an answer with no read has no id,
  // and only the one past the runner's reads says when they come back.
  const { readId, until } = { until: undefined, ...answer };
  return { readId, readsBackAt: until };
}

/**
 * Read a paste into drafts.
 *
 * Each link not already a draft is read in turn, up to the room left
 * under `OPEN_DRAFTS_CAP`. A link the day's reads cannot cover is drafted
 * with no read and when the reads come back, NO READS LEFT, for the
 * runner to read later or add by hand (owner, 2026-12-02, Round 67's
 * 395.7); the rest are still read, since a catalogue hit costs no read. A
 * denied link, or a read that failed, is drafted with no read and needs
 * the runner.
 *
 * **Re-runnable** (law 1, law 8b). The reads come first and are each
 * idempotent on the link, and the drafts are one batch whose unique
 * (runner, link) pair makes a second paste of a link draft nothing new.
 * The press's key goes first in that batch and outlives its drafts
 * (#1407, design 325), so a retried or late copy reads nothing and drafts
 * nothing, even after its drafts were added or removed, and answers with
 * the count the first drafted. Two pastes at once can each fill the room
 * they read as free, so the cap holds to within one paste: a bound on the
 * table, not a promise.
 */
export async function pasteDrafts(
  db: PrimaryCoreDb,
  userId: string,
  press: Readonly<{ text: string; idempotencyKey: string }>,
  reads: Pick<DraftReads, "read">,
  now = nowSeconds(),
): Promise<PasteOutcome> {
  const keyed = { userId, kind: "paste", key: press.idempotencyKey } as const;
  const answered = await keyedTarget(db, keyed);
  if (answered !== undefined) {
    return repeatedPaste(db, userId, press.text, Number(answered));
  }
  const { links } = linesOf(press.text);
  const { fresh, room } = await roomFor(db, userId, links);

  // Monotonic, so one paste's drafts, which share a second, list in the
  // order pasted (`listDrafts` breaks a tie in age by id).
  const nextId = monotonicFactory();
  const rows: (typeof closetDrafts.$inferInsert)[] = [];
  for (const url of fresh.slice(0, room)) {
    const answer = await reads.read(url);
    rows.push({
      id: nextId(),
      userId,
      url,
      ...readColumns(answer),
      createdAt: now,
    });
  }
  const inserts = chunked(rows, DRAFTS_PER_INSERT).map((chunk) =>
    // batch-unguarded -- a link another paste drafted first is that paste's draft, so skipping it is the idempotent answer
    db.insert(closetDrafts).values(chunk).onConflictDoNothing(),
  );
  const targetId = String(rows.length);
  await runGuarded(db, [
    // First, so a copy of this press racing past the read above finds the
    // key taken and drafts nothing.
    ...guarded(
      db,
      keyRow(db, { ...keyed, targetId, while: sql`1` }),
      "paste-key",
    ),
    ...inserts,
  ]);
  // Answered through the key whether this press drafted or a copy of it
  // did first (a miss rolled this one back): its count, and the lines
  // that stay in the box as they stand now.
  return repeatedPaste(
    db,
    userId,
    press.text,
    Number(await keyedTarget(db, keyed)),
  );
}

/**
 * The links of a paste not yet drafts, and the room left for them under
 * `OPEN_DRAFTS_CAP`.
 */
async function roomFor(
  db: PrimaryCoreDb,
  userId: string,
  links: readonly string[],
): Promise<{ fresh: string[]; room: number }> {
  const held = await db
    .select({ url: closetDrafts.url })
    .from(closetDrafts)
    .where(eq(closetDrafts.userId, userId));
  const drafted = new Set(held.map((row) => row.url));
  return {
    fresh: links.filter((link) => !drafted.has(link)),
    room: Math.max(0, OPEN_DRAFTS_CAP - held.length),
  };
}

/**
 * A paste's answer to a repeat of its press, which writes nothing: the
 * count the first drafted, kept as its key's target, and the lines that
 * stay in the box, as they stand now.
 */
async function repeatedPaste(
  db: PrimaryCoreDb,
  userId: string,
  text: string,
  drafted: number,
): Promise<PasteOutcome> {
  const { links, notLinks, overCap } = linesOf(text);
  const { fresh } = await roomFor(db, userId, links);
  return {
    drafted,
    notLinks,
    noRoom: [...fresh, ...overCap],
  };
}

/**
 * "Read N links" under the NO READS LEFT drafts: each one whose reads
 * have come back is read now, as a paste would read it. One the reads
 * still cannot cover keeps NO READS LEFT, with the new time.
 *
 * **Re-runnable** (law 1). Each read is idempotent on its link, and each
 * draft's update is its own answer, so a second press, or two at once,
 * reads nothing twice and lands each draft on its read.
 */
export async function readWaitingDrafts(
  db: PrimaryCoreDb,
  userId: string,
  reads: Pick<DraftReads, "read">,
  now = nowSeconds(),
): Promise<{ read: number }> {
  const waiting = await db
    .select({ id: closetDrafts.id, url: closetDrafts.url })
    .from(closetDrafts)
    .where(
      and(
        eq(closetDrafts.userId, userId),
        isNull(closetDrafts.readId),
        isNotNull(closetDrafts.readsBackAt),
        lte(closetDrafts.readsBackAt, now),
      ),
    )
    .orderBy(asc(closetDrafts.createdAt), asc(closetDrafts.id));
  const updates = [];
  let read = 0;
  for (const draft of waiting) {
    const columns = readColumns(await reads.read(draft.url));
    if (columns.readId !== undefined) read += 1;
    const theirs = and(
      eq(closetDrafts.id, draft.id),
      eq(closetDrafts.userId, userId),
    );
    updates.push(
      // batch-unguarded -- a draft added or removed since the select has nothing left to read into, so a miss is a no-op
      db
        .update(closetDrafts)
        .set({
          readId: orSqlNull(columns.readId),
          readsBackAt: orSqlNull(columns.readsBackAt),
        })
        .where(theirs),
    );
  }
  const [first, ...rest] = updates;
  if (first !== undefined) await db.batch([first, ...rest]);
  return { read };
}

/**
 * A draft's state on the list (390.4): FILLED when its read is done and
 * its fill is a whole garment with a type, READING while its read is out,
 * NEEDS YOU otherwise: no read, a read that missed, a fill the runner has
 * to finish, or a link denied since it was read, which F's save refuses.
 */
export type DraftState = "filled" | "reading" | "needs-you";

export interface DraftRow {
  readonly id: string;
  readonly url: string;
  /**
   * Its read, and the read's own state, which opens F with the right
   * tags and its poll while READING (24a's `link`); none for a draft
   * unread, whose F opens with the miss band.
   */
  readonly read?: Readonly<{ id: string; state: ReadState }>;
  readonly state: DraftState;
  readonly values: LinkFill;
  /**
  The fill as a garment, for "Add N filled pieces"; FILLED drafts only.
  */
  readonly garment?: Garment;
  /**
   * NO READS LEFT (395.7): a draft pasted past the runner's reads, and
   * when they come back (epoch seconds). It counts as NEEDS YOU.
   */
  readonly readsBackAt?: number;
  /**
   * The link is not allowed here, at paste or since (#2292): F's save
   * refuses it, so F opens saying so on the link, as Edit does.
   */
  readonly isLinkDenied?: boolean;
}

/**
 * The list as the page gets it: the drafts, and the runner's clock zone,
 * which the server function adds, for when NO READS LEFT ends.
 */
export interface DraftList {
  readonly drafts: readonly DraftRow[];
  readonly viewer: ViewerZone;
}

/**
 * The runner's drafts, oldest first, each with its state and its fill:
 * one read of the drafts and one of their reads.
 */
export async function listDrafts(
  db: Db,
  userId: string,
  reads: Pick<DraftReads, "fills">,
  now = nowSeconds(),
): Promise<DraftRow[]> {
  const drafts = await db
    .select({
      id: closetDrafts.id,
      url: closetDrafts.url,
      readId: closetDrafts.readId,
      readsBackAt: closetDrafts.readsBackAt,
    })
    .from(closetDrafts)
    .where(eq(closetDrafts.userId, userId))
    .orderBy(asc(closetDrafts.createdAt), asc(closetDrafts.id));
  const readIds: string[] = [];
  for (const draft of drafts) {
    if (draft.readId !== null) readIds.push(draft.readId);
  }
  const [fills, denied] = await Promise.all([
    readIds.length === 0
      ? new Map<string, StartingValues>()
      : reads.fills(readIds, now),
    deniedLinksOf(
      db,
      drafts.map((draft) => draft.url),
    ),
  ]);
  // Each read with a fill, by its id. A draft with no read, or whose read
  // has no fill, finds none.
  const found = new Map<string | null, FoundRead>(
    [...fills].map(([id, fill]) => [id, { id, fill }]),
  );
  return drafts.map((draft) => ({
    id: draft.id,
    url: draft.url,
    ...stateOf(draft.url, found.get(draft.readId), denied.has(draft.url)),
    ...(draft.readsBackAt !== null && { readsBackAt: draft.readsBackAt }),
    ...(denied.has(draft.url) && { isLinkDenied: true }),
  }));
}

/**
 * How many drafts the runner has waiting, for the add's "Paste several
 * links · 3 drafts" (the owner's yes, 2026-12-24): one count, on the
 * drafts' runner index.
 */
export async function draftCount(db: Db, userId: string): Promise<number> {
  return db.$count(closetDrafts, eq(closetDrafts.userId, userId));
}

type FoundRead = Readonly<{ id: string; fill: StartingValues }>;

function stateOf(
  url: string,
  found: FoundRead | undefined,
  isDenied: boolean,
): Pick<DraftRow, "state" | "values" | "garment" | "read"> {
  if (found === undefined) return { state: "needs-you", values: {} };
  const { fill } = found;
  const read = { id: found.id, state: fill.state };
  if (fill.state === "pending") {
    return { state: "reading", values: fill.values, read };
  }
  // FILLED is "category and type known" (390.4), on a fill that is a
  // whole garment: one that also names it, as F's save requires. The link
  // goes with it, so the save applies the read as F's does.
  const garment =
    fill.state === "filled" ? garmentOf(fill.values, url) : undefined;
  return isDenied || garment?.type === undefined
    ? { state: "needs-you", values: fill.values, read }
    : { state: "filled", values: fill.values, garment, read };
}

/**
 * The fill as F's save takes it: only the fields its category has, as F
 * shows only those, so a shoe read that also named a fabric is as filled
 * here as it is in F. None without a category. Its gender is the one F's
 * save stores for a choice of none (design 369 §4): the name's gender
 * word, if it has one.
 */
function garmentOf(values: LinkFill, productUrl: string): Garment | undefined {
  const variant = garmentSchema.options.find(
    (option) => option.shape.category.value === values.category,
  );
  if (variant === undefined) return undefined;
  // No name reads as the text "undefined", which has no gender word.
  const { gender } = genderOfName(String(values.name));
  const fields = Object.entries({
    ...values,
    productUrl,
    ...(gender !== undefined && { gender }),
  }).filter(([key]) => Object.hasOwn(variant.shape, key));
  return garmentSchema.safeParse(Object.fromEntries(fields)).data;
}

/**
F's band, for a draft removed before its save (owner, 2026-12-01).
*/
const DRAFT_REMOVED = "This draft was removed.";

/**
 * A draft added to the closet: F's save, then the draft gone.
 *
 * The save is closet's create path (`withResolvedProduct`, `createItem`)
 * with the draft's id as its idempotency key (law 8b), so the piece links
 * its product and takes its read exactly as F's save does. Two steps, in
 * the order that fails safely (law 1): a save whose delete failed leaves
 * the draft, and adding it again returns the same piece and deletes it.
 * The delete is scoped to the runner, so another runner's draft id
 * deletes nothing.
 *
 * A draft that is gone saves nothing: the piece its add made, when a
 * retry finds the add already done, and otherwise the refusal, since it
 * was removed (in another tab, say) and a stale F must not bring it back.
 */
export async function addDraft(
  db: PrimaryCoreDb,
  userId: string,
  draftId: string,
  submitted: Garment,
): Promise<WardrobeItemRow> {
  const held = await db.$count(
    closetDrafts,
    and(eq(closetDrafts.id, draftId), eq(closetDrafts.userId, userId)),
  );
  if (held === 0) {
    const added = await keyedItem(db, userId, draftId);
    if (added === undefined) throw new ControlRefusal(DRAFT_REMOVED);
    return added;
  }
  const keyed = { userId, kind: "garment", key: draftId } as const;
  const target = await keyedTarget(db, keyed);
  if (target !== undefined) {
    // Its add landed and its delete did not: the delete is all that is
    // owed, then the piece answers, or the refusal when it has gone
    // since. Before the product is resolved, so a late add of a deleted
    // piece publishes nothing, and a stuck draft cannot stop the bulk add
    // twice.
    await deleteDraft(db, userId, draftId);
    return answeredBy(db, userId, target);
  }
  const garment = await withResolvedProduct(db, submitted, userId, {
    idempotencyKey: draftId,
  });
  const item = await createItem(db, userId, garment, "manual", draftId);
  await deleteDraft(db, userId, draftId);
  return item;
}

/**
The most drafts one "Add N filled pieces" call adds; the page asks again.
*/
export const FILLED_ADDS_PER_CALL = 10;

/**
 * "Add N filled pieces" (390.4): each FILLED draft added as its fill
 * stands, size and colour empty and the closet's default visibility.
 * NEEDS YOU is never added without the runner. Bounded per call, so one
 * request's work stays small; `remaining` is how many FILLED drafts are
 * left for the page's next call.
 */
export async function addFilledDrafts(
  db: PrimaryCoreDb,
  userId: string,
  reads: Pick<DraftReads, "fills">,
  now = nowSeconds(),
): Promise<{ added: number; remaining: number }> {
  const drafts = await listDrafts(db, userId, reads, now);
  const filled: { id: string; garment: Garment }[] = [];
  for (const draft of drafts) {
    if (draft.garment !== undefined) {
      filled.push({ id: draft.id, garment: draft.garment });
    }
  }
  const batch = filled.slice(0, FILLED_ADDS_PER_CALL);
  for (const draft of batch) {
    await addDraft(db, userId, draft.id, draft.garment);
  }
  return { added: batch.length, remaining: filled.length - batch.length };
}

/**
 * The draft gone: added, or removed by its runner (Design 392, a guess).
 * Deleting a draft that is already gone, or another runner's, deletes
 * nothing, so a second press is the success the first was.
 */
export async function deleteDraft(
  db: Db,
  userId: string,
  draftId: string,
): Promise<void> {
  await db
    .delete(closetDrafts)
    .where(and(eq(closetDrafts.id, draftId), eq(closetDrafts.userId, userId)));
}
