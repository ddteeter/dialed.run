/**
 * `/v1/pieces` and `/v1/pieces/{pieceId}` (design 346 §Endpoints): the
 * holder's closet, by their token's scope.
 *
 * - `everything` reads the whole closet.
 * - `shared_and_public` reads only the pieces on at least one run whose
 *   kit passes `publiclyVisibleEntry()`; any other piece answers as a
 *   made-up id does.
 *
 * Each piece says whether it is on a `shared` run (one that passes
 * `publiclyVisibleEntry()` but not `worldVisibleEntry()`), on a `public`
 * one, and whether the runner's closet is public on the web
 * (`feed/public-web`'s own rule). Each is an `EXISTS` seeking
 * `entry_items_item`; the scope's filter is SQL, before `LIMIT`.
 *
 * The page's ids are chosen first, in a subquery: the closet read by its
 * owner's index, the scope's filter, sorted by id and limited. Only those
 * rows are then read whole and given their indicators, so a page costs
 * the closet once plus its own rows, not three `EXISTS` a piece owned.
 * A closet is pieces a runner owns, hundreds at most, and no index orders
 * one by id.
 */
import { and, desc, eq, exists, lte, sql, type SQL } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import {
  outfitEntries,
  outfitEntryItems,
  products,
  userProfiles,
  wardrobeItems,
} from "../../db/schema-core";
import { coreDb } from "../../env";
import {
  apiInstant,
  cursorOf,
  PAGE_MAX,
  type ApiPiece,
} from "../../lib/contracts/api-v1/reads";
import type { TokenHolder } from "../auth/api-tokens";
import { publicClosetShown } from "../feed/public-web";
import { publiclyVisibleEntry, worldVisibleEntry } from "../safety/rules";

type Db = ReturnType<typeof coreDb>;

/**
 * Whether the piece in the outer row is on a kit that `rule` admits. It
 * seeks `entry_items_item` by the piece, then each kit by its id: a kit
 * holds only its runner's own pieces, so the piece names the runner.
 *
 * `CROSS JOIN` is load-bearing, not style: it is SQLite's one way of
 * fixing the join order (`feed/following`'s page does the same). Without
 * it the planner may start from the site-wide index of shared kits and
 * probe each for the piece.
 */
function onKitWhere(db: Db, piece: SQLiteColumn, rule: SQL | undefined) {
  const thePiece = eq(outfitEntryItems.itemId, piece);
  const itsKit = eq(outfitEntries.id, outfitEntryItems.entryId);
  const kits = db
    .select({ one: sql`1` })
    .from(outfitEntryItems)
    .crossJoin(outfitEntries)
    .where(and(thePiece, itsKit, rule));
  return exists(kits);
}

/**
`shared`: seen by signed-in runners, and not by the open web.
*/
function sharedOnly(): SQL | undefined {
  return and(publiclyVisibleEntry(), sql`not (${worldVisibleEntry()})`);
}

function asFlag(condition: SQL) {
  return sql<boolean>`${condition}`.mapWith(Boolean);
}

/**
 * The piece's own columns, read from the closet in the page's subquery
 * and from the page outside it.
 */
type PieceColumn =
  | "id"
  | "name"
  | "brand"
  | "category"
  | "type"
  | "retired"
  | "retiredAt"
  | "createdAt";

function pieceColumns<Source extends Readonly<Record<PieceColumn, unknown>>>(
  source: Source,
): Pick<Source, PieceColumn> {
  const { id, name, brand, category, type, retired, retiredAt, createdAt } =
    source;
  return { id, name, brand, category, type, retired, retiredAt, createdAt };
}

/**
 * The page: the holder's pieces that `where` and their scope admit,
 * newest first, at most `limit`, with the columns the answer reads. A
 * subquery, so the indicators are computed for the page alone.
 */
function pageOf(db: Db, holder: TokenHolder, where: SQL, limit: number) {
  const { userId, scope } = holder;
  const inScope =
    scope === "everything"
      ? undefined
      : onKitWhere(db, wardrobeItems.id, publiclyVisibleEntry());
  return db
    .select({
      ...pieceColumns(wardrobeItems),
      productId: wardrobeItems.productId,
    })
    .from(wardrobeItems)
    .where(and(eq(wardrobeItems.userId, userId), where, inScope))
    .orderBy(desc(wardrobeItems.id))
    .limit(limit)
    .as("page");
}

/**
 * The read of the holder's pieces that `where` admits, newest first, at
 * most `limit`, each with its indicators. Built apart from its run so a
 * test can read its query plan.
 */
export function piecesSelect(
  db: Db,
  holder: TokenHolder,
  where: SQL,
  limit: number,
) {
  const theRunner = eq(userProfiles.userId, holder.userId);
  const profile = db
    .select({ one: sql`1` })
    .from(userProfiles)
    .where(and(theRunner, publicClosetShown()));
  const page = pageOf(db, holder, where, limit);
  const onSharedRun = onKitWhere(db, page.id, sharedOnly());
  const onPublicRun = onKitWhere(db, page.id, worldVisibleEntry());
  return db
    .select({
      ...pieceColumns(page),
      model: products.name,
      onSharedRun: asFlag(onSharedRun),
      onPublicRun: asFlag(onPublicRun),
      closetPublic: asFlag(exists(profile)),
    })
    .from(page)
    .leftJoin(products, eq(products.id, page.productId))
    .orderBy(desc(page.id));
}

async function pieceRows(holder: TokenHolder, where: SQL, limit: number) {
  const rows = await piecesSelect(coreDb(), holder, where, limit);
  return rows.map(({ createdAt, retiredAt, ...row }): ApiPiece => ({
    ...row,
    // The column's own NULL while the piece is in use.
    retiredAt: retiredAt === null ? retiredAt : apiInstant(retiredAt),
    addedAt: apiInstant(createdAt),
  }));
}

/**
 * `/v1/pieces`: a page of the closet, newest first (by id: a ULID is
 * when the piece was added, to the millisecond), and `next`, the
 * following page's cursor, absent on the last.
 */
export async function piecesPage(
  holder: TokenHolder,
  query: {
    readonly cursor?: string | undefined;
    readonly limit?: number | undefined;
  },
) {
  const limit = query.limit ?? PAGE_MAX;
  const rows = await pieceRows(
    holder,
    query.cursor === undefined ? sql`1` : lte(wardrobeItems.id, query.cursor),
    limit + 1,
  );
  // The row past the page, read only to say there is one, is where the
  // next page starts: its cursor names it, and that page reads from it.
  const [following] = rows.slice(limit);
  return {
    data: rows.slice(0, limit),
    ...(following !== undefined && { next: cursorOf(following.id) }),
    scope: holder.scope,
  };
}

/**
`/v1/pieces/{pieceId}`: one piece, or nothing for an id this holder may not read.
*/
export async function onePiece(holder: TokenHolder, pieceId: string) {
  const [piece] = await pieceRows(holder, eq(wardrobeItems.id, pieceId), 1);
  return piece === undefined ? undefined : { data: piece, scope: holder.scope };
}
