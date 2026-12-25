/**
 * Brand + product identity resolution (D-26/D-30/D-34): create-if-missing on
 * normalized identity, and prefix autocomplete. Products are shared
 * canonical rows — two users typing "Janji" + "Rover Half-Zip" land on the
 * same product row. The enrichment pipeline that fetches/extracts product
 * pages is lane 107's; this module only owns identity + the fields a user
 * can type directly.
 */
import {
  and,
  desc,
  eq,
  getTableName,
  gte,
  inArray,
  lt,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";

import type { PrimaryCoreDb } from "../../env";

import {
  brands,
  productLinks,
  productMatchDecisions,
  products,
  productSnapshots,
  wardrobeItems,
} from "../../db/schema-core";
import { fabricPartsSchema, type FabricPart } from "../../lib/contracts";
import {
  genderOfName,
  type ProductGender,
} from "../../lib/contracts/product-genders";
import { readInChunks } from "../../lib/chunked";
import { firstRowWhere } from "../../lib/sql/keyed-read";
import { qualified } from "../../lib/sql/qualified";
import { hasWrittenSpecs, ledgerPage } from "./apply-extraction";
import { addProductLink } from "./links";
import {
  brandNamed,
  cleanName,
  identityName,
  matchProduct,
  ofGender,
  saveDecisionId,
  type MatchDeps,
  type SaveKey,
} from "./matching";
import { domainOf } from "../../lib/domain";
import { newUlid } from "../../lib/ids";
import { normalizeIdentity } from "../../lib/normalize";
import { nowSeconds } from "../../lib/now";

type Db = ReturnType<typeof drizzle>;
export type BrandRow = typeof brands.$inferSelect;
export type ProductRow = typeof products.$inferSelect;

const AUTOCOMPLETE_LIMIT = 8;

/**
 * The UNIQUE indexes two callers racing on the same identity collide on.
 *
 * Hoisted out of the insert chains, and named, for two reasons: a Stryker
 * directive cannot attach to an object literal buried mid-chain, and the
 * mutant it suppresses is genuinely equivalent — emptying the target leaves
 * a bare `ON CONFLICT DO NOTHING`, which swallows this collision and every
 * other one too. Naming the index is what says which collision is expected;
 * no query can tell the two apart.
 */
// Stryker disable next-line ObjectLiteral
const BRAND_IDENTITY_CONFLICT = { target: brands.normalized };
/**
 * The product identity's conflict target (design 369 §6): the unique
 * index `products_brand_name_gender`, never `products_brand_name`, so a
 * Worker rolled back to this code still works once the contract step has
 * dropped the old one. The gender's expression is written with the bare
 * column name, as the index's is, or SQLite does not take it for the
 * index's. Built on use, not at module scope (the client bundle).
 */
function productIdentityConflict() {
  return {
    target: [
      products.brandId,
      products.normalizedName,
      sql`coalesce(${sql.identifier(products.gender.name)}, '')`,
    ],
  };
}

/**
 * Above every code point a key can hold. SQLite's default BINARY collation
 * compares UTF-8 bytes, so the sentinel must sort after any continuation:
 * U+FFFF would not (a supplementary letter such as 𠀋 starts with byte
 * F0, after U+FFFF's EF), and U+10FFFF does. It is a noncharacter, never a
 * letter or digit, so no normalized key ever contains it.
 */
const PREFIX_UPPER_SENTINEL = "\u{10FFFF}";

/**
 * The autocomplete prefix as an index range on `column`, or undefined when
 * there is nothing to search for.
 *
 * A range and not `LIKE 'prefix%'`, because SQLite's `LIKE` is
 * case-insensitive and the `normalized` indexes use the binary collation,
 * so a `LIKE` cannot use them and every keystroke scanned the table — and
 * rows scanned are what D1 bills. The key is already lowercase, so the
 * case-insensitivity bought nothing.
 *
 * No escaping either: a range has no wildcards, and `normalizeIdentity`
 * keeps only letters and digits (in any script, R-137) anyway.
 */
function prefixMatch(column: SQLiteColumn, prefix: string): SQL | undefined {
  const normalized = normalizeIdentity(prefix);
  return normalized === ""
    ? undefined
    : and(
        gte(column, normalized),
        lt(column, normalized + PREFIX_UPPER_SENTINEL),
      );
}

/**
 * Create-if-missing, then read back whichever row is now there.
 *
 * Both identity resolvers do exactly this and both wrote out the same
 * unreachable guard afterwards. The read is the part that makes it
 * converge: two callers inserting the same identity concurrently both see
 * whichever insert won, and neither has to know which.
 */
async function insertThenRead<Row>(
  insert: () => Promise<unknown>,
  read: () => Promise<Row[]>,
): Promise<Row> {
  await insert();
  const [row] = await read();
  // Unreachable: the insert either wrote the row or conflicted with one
  // already there, so the read that follows always finds something. It
  // narrows `Row | undefined` for the caller and nothing else.
  // Stryker disable next-line ConditionalExpression,BooleanLiteral,StringLiteral,CallExpression
  if (!row) throw new Error("create-if-missing failed to resolve");
  return row;
}

/**
 * Create-if-missing on normalized brand name (D-30). Concurrent callers
 * typing the same brand converge on one row via the UNIQUE(normalized)
 * index + onConflictDoNothing — no read-then-write race.
 */
export async function createOrGetBrand(
  db: Db,
  name: string,
): Promise<BrandRow> {
  const normalized = normalizeIdentity(name);
  if (normalized === "") {
    throw new Error("Brand name must contain at least one letter or digit.");
  }
  return insertThenRead(
    () =>
      // batch-unguarded -- `insertThenRead` awaits it alone, then reads the
      // brand whichever caller made it
      db
        .insert(brands)
        // `seeded` marks the curated list the data migration wrote; a brand
        // a user typed is not part of it.
        .values({ id: newUlid(), name: name.trim(), normalized, seeded: false })
        .onConflictDoNothing(BRAND_IDENTITY_CONFLICT),
    () =>
      db
        .select()
        .from(brands)
        .where(eq(brands.normalized, normalized))
        .limit(1),
  );
}

/**
 * Prefix autocomplete over all brands (curated seed + user additions) —
 * not user-scoped, brands are global.
 */
export async function searchBrands(
  db: Db,
  prefix: string,
  limit = AUTOCOMPLETE_LIMIT,
): Promise<BrandRow[]> {
  const matches = prefixMatch(brands.normalized, prefix);
  return matches === undefined
    ? []
    : db
        .select()
        .from(brands)
        .where(matches)
        // The curated brands first (design 232): a typed brand that sorts
        // ahead of a seeded one cannot push it off the list.
        .orderBy(desc(brands.seeded), brands.name)
        .limit(limit);
}

export interface CreateProductInput {
  brandId: string;
  /**
   * The display name: the cleaned name as the brand or runner wrote it,
   * its gender word included. The identity is read from it without the
   * word (`identityName`).
   */
  name: string;
  /**
The product's gender (design 369): none is undefined.
*/
  gender?: ProductGender | undefined;
  sourceUrl?: string | undefined;
  createdBy: string;
  /**
   * The save's match decision id, which a `gender_held` fallback logs
   * under (with a prefix), so a save repeated logs it once. Undefined logs
   * each call's own.
   */
  decisionId?: string | undefined;
}

/**
 * Create-if-missing on UNIQUE(brand_id, normalized_name, gender) (D-30,
 * design 369), and the caller's link tied to the product, new or found
 * (design 364 §2).
 *
 * **While the old identity index stands** (design 369 §6), a second cut
 * of a name ("Rover Tee" when a women's "Rover Tee" exists) is refused by
 * `products_brand_name`, which the insert does not target, so the insert
 * throws. The save then falls back to the product the old index refuses
 * for, today's product, and logs it `gender_held`, so nothing fails. Any
 * other failure is thrown.
 *
 * **Every link is kept, and `source_url` is the `reads` pick.** It used to
 * be the first link ever pasted (`coalesce`), often a retailer's, and the
 * brand's own page could never take over. Now each link joins
 * `product_links` (`addProductLink`), and `source_url` follows the pick,
 * so `requestEnrichment`, which needs one, reads the page `linkRoles`
 * chose. A product made before its first link gets it here, as it did.
 */
export async function createOrGetProduct(
  db: PrimaryCoreDb,
  input: CreateProductInput,
): Promise<ProductRow> {
  const normalizedName = identityName(input.name);
  if (normalizedName === "") {
    throw new Error("Product name must contain at least one letter or digit.");
  }
  const named = and(
    eq(products.brandId, input.brandId),
    eq(products.normalizedName, normalizedName),
  );
  // The product's own cut, or the one the old index held it to.
  let which = ofGender(input.gender);
  const row = await insertThenRead(
    async () => {
      try {
        // batch-unguarded -- `insertThenRead` reads the product after it,
        // whichever caller made it, or the held one when the catch below
        // takes it, and the link is written to the row that read found
        await db
          .insert(products)
          .values({
            id: newUlid(),
            brandId: input.brandId,
            name: input.name.trim(),
            normalizedName,
            gender: input.gender,
            extractionStatus: "none",
            status: "active",
            createdBy: input.createdBy,
            createdAt: nowSeconds(),
          })
          .onConflictDoNothing(productIdentityConflict());
      } catch (error) {
        which = eq(products.id, await heldForGender(db, named, input, error));
      }
    },
    () => db.select().from(products).where(and(named, which)).limit(1),
  );
  if (input.sourceUrl === undefined) return row;
  // Null only where the row had none either: a link not kept (not https)
  // on a product with no other.
  const sourceUrl = await addProductLink(db, row, input.sourceUrl);
  return { ...row, sourceUrl: sourceUrl ?? row.sourceUrl };
}

/**
 * A refused insert, while the old identity index stands (design 369 §6):
 * when the refusal is that index's, the brand has a product of the name,
 * of another cut, and the save takes that product, logged `gender_held`;
 * its id is the answer. Any other failure is thrown.
 */
async function heldForGender(
  db: PrimaryCoreDb,
  named: SQL | undefined,
  input: CreateProductInput,
  error: unknown,
): Promise<string> {
  if (!isOldIdentityRefusal(error)) throw error;
  const [held] = await db
    .select({ id: products.id })
    .from(products)
    .where(named)
    .limit(1);
  if (held === undefined) throw error;
  await db
    .insert(productMatchDecisions)
    .values({
      id:
        input.decisionId === undefined
          ? newUlid()
          : `gender_held:${input.decisionId}`,
      createdAt: nowSeconds(),
      brandId: input.brandId,
      path: "save",
      facts: JSON.stringify({ name: input.name, gender: input.gender }),
      candidates: "[]",
      rule: "gender_held",
      productId: held.id,
    })
    // A repeated save's fallback is logged already.
    .onConflictDoNothing();
  return held.id;
}

/**
 * D1's answer to an insert the old identity index (`products_brand_name`)
 * refused, anywhere in the error's `cause` chain, since drizzle wraps the
 * database's error in its own. SQLite names the index's columns, read
 * here from the schema. Only that index: any other failure, a unique one
 * included, is a fault, and taking a product of another cut for it would
 * link the wrong one.
 */
function isOldIdentityRefusal(error: unknown): boolean {
  const table = getTableName(products);
  const columns = [products.brandId, products.normalizedName]
    .map((column) => `${table}.${column.name}`)
    .join(", ");
  const refusal = `UNIQUE constraint failed: ${columns}`;
  for (let at = error; at instanceof Error; at = at.cause) {
    if (at.message.includes(refusal)) return true;
  }
  return false;
}

export interface ResolveProductInput {
  brandName: string;
  productName: string;
  /**
   * The runner's choice on F (design 369 §4), undefined for none: a typed
   * name's gender word stands in for none.
   */
  gender?: ProductGender | undefined;
  sourceUrl?: string | undefined;
  createdBy: string;
  /**
   * The save this is, so a save logs one match decision however often it
   * is sent (`saveDecisionId`). Undefined logs each call's own.
   */
  save?: SaveKey | undefined;
}

/**
 * A brand's known products, for P2.5's model suggestions.
 *
 * **Not a prefix search.** Design §AC asks for "a suggestion chip row
 * from that brand's known products, typed only if none fit" — chips a
 * runner reads *before* typing, so there is no prefix to match on.
 *
 * Resolves the brand by its normalized name and **does not create it**:
 * this runs while someone is still typing, and a lookup that created a
 * brand per keystroke would fill the shared vocabulary with fragments.
 * An unknown brand simply has no products yet.
 *
 * A chip is a name, so each product is read as its id and name only: any
 * signed-in runner can ask this on every keystroke, and nothing else a
 * product row holds is theirs to be sent.
 */
export async function productsForBrand(
  db: Db,
  brandName: string,
  limit = AUTOCOMPLETE_LIMIT,
): Promise<{ id: string; name: string }[]> {
  const brand = await brandNamed(db, brandName);
  return brand === undefined
    ? []
    : db
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(
          and(eq(products.brandId, brand.id), eq(products.status, "active")),
        )
        .orderBy(desc(wornBeyondItsMaker()), products.name)
        .limit(limit);
}

/**
 * Whether a runner other than the one who made the product wears it
 * (design 232): what puts a model on the brand's chips ahead of ones only
 * their maker typed, so a few typed rows that sort first cannot fill the
 * list. One `wardrobe_product` probe a product, stopping at the first
 * other runner, rather than a count of every garment.
 */
function wornBeyondItsMaker(): SQL {
  return sql`exists (select 1 from ${wardrobeItems} where ${qualified(wardrobeItems, wardrobeItems.productId)} = ${qualified(products, products.id)} and ${qualified(wardrobeItems, wardrobeItems.userId)} <> ${qualified(products, products.createdBy)})`;
}

/**
 * The products a runner added, when their account is deleted: the product
 * stays, shared, and `created_by` stops naming them. Each becomes
 * `deleted:<product id>`, as a deleted runner's reports are rewritten, so
 * it names no runner and no two products share it. Unsent: the purge
 * runs it in its last batch.
 */
export function forgetMaker(db: Db, userId: string) {
  return (
    db
      .update(products)
      // fallow-ignore-next-line code-duplication -- forgetMaker's update and newRowsFor's signature and first read; they rhyme with feed's bandSignals only in shape
      .set({ createdBy: sql`'deleted:' || ${products.id}` })
      .where(eq(products.createdBy, userId))
  );
}

/**
 * How many new shared rows a save naming this brand and (when given) this
 * model would make: the brand row if no brand normalizes the same, and
 * the product row if the brand has no product that normalizes the same.
 * Two reads on the identity indexes, and no write.
 *
 * **The model as the save would look it up** (design 364 §6): its cleaned
 * name (`cleanName`), under which `resolveProduct` matches and makes, so
 * "Janji Rover Tee" costs nothing where "Rover Tee" exists; and the name
 * as given, which a product made before the cleaning still holds. Each
 * without its gender word, and of the save's gender (design 369 §4): a
 * second cut of a name is a new row.
 */
export async function newRowsFor(
  db: Db,
  brandName: string,
  productName?: string,
  gender?: ProductGender,
): Promise<number> {
  const brand = await firstRowWhere(
    db,
    brands,
    eq(brands.normalized, normalizeIdentity(brandName)),
  );
  const productRow = productName === undefined ? 0 : 1;
  if (brand === undefined) return 1 + productRow;
  if (productName === undefined) return 0;
  const cleaned = cleanName(productName, brand.name);
  const names = [identityName(cleaned), identityName(productName)] as const;
  const ofTheSave = ofGender(saveGender(cleaned, gender));
  const product = await firstRowWhere(
    db,
    products,
    and(
      eq(products.brandId, brand.id),
      inArray(products.normalizedName, names),
      ofTheSave,
    ),
  );
  return product === undefined ? 1 : 0;
}

/**
 * The screen-F identity step in one call: resolve (create-if-missing) the
 * brand, then the product under it. Garment save always has both ids ready
 * to link `product_id`, or the caller skips this entirely for a generic
 * entry (category only).
 *
 * **Matched before it is made** (design 364 §5): `matchProduct` finds the
 * existing product a save means, by its cleaned name today and by the
 * model once it is switched on; only new makes a row, under the cleaned
 * name. `match` is the save's (`SAVE_MATCH`) but for tests. A save that
 * names its garment or key (`input.save`) logs its decision under one id
 * for that save.
 */
export async function resolveProduct(
  db: PrimaryCoreDb,
  input: ResolveProductInput,
  match: MatchDeps = SAVE_MATCH,
): Promise<{ brand: BrandRow; product: ProductRow }> {
  const brand = await createOrGetBrand(db, input.brandName);
  const deps =
    input.save === undefined
      ? match
      : {
          ...match,
          decisionId: await saveDecisionId(input.createdBy, input.save),
        };
  const name = cleanName(input.productName, brand.name);
  const gender = saveGender(name, input.gender);
  const { product: matched } = await matchProduct(
    db,
    {
      brandId: brand.id,
      brandName: brand.name,
      name: input.productName,
      domain: domainOf(input.sourceUrl),
      // A save carries no page's codes, so which site it is trusts nothing.
      isBrandPage: false,
      codes: [],
      gender,
    },
    deps,
  );
  const product =
    matched === undefined
      ? await createOrGetProduct(db, {
          brandId: brand.id,
          name,
          gender,
          sourceUrl: input.sourceUrl,
          createdBy: input.createdBy,
          decisionId: deps.decisionId,
        })
      : await withSavedLink(db, matched, input.sourceUrl);
  return { brand, product };
}

/**
 * A save's gender (design 369 §4): the runner's choice, or, left at none,
 * the cleaned name's gender word.
 */
function saveGender(
  cleaned: string,
  chosen: ProductGender | undefined,
): ProductGender | undefined {
  return chosen ?? genderOfName(cleaned).gender;
}

/**
 * How a save matches (design 364 §5): the model has 3 s at most (owner,
 * call 7), and is switched off until its eval passes.
 */
const SAVE_MATCH: MatchDeps = {
  path: "save",
  model: undefined,
  timeoutMs: 3000,
};

/**
 * The product a garment already links, for an edit that names the garment
 * as it was named (#2277): read by its id and never matched again by the
 * typed name, since a brand's page or the Desk may have renamed it since
 * and the old name would make a second product. The edit's link is added
 * as any save's is. Undefined for a product that is not there.
 */
export async function keptProduct(
  db: PrimaryCoreDb,
  productId: string,
  sourceUrl: string | undefined,
): Promise<ProductRow | undefined> {
  const row = await firstRowWhere(db, products, eq(products.id, productId));
  return row === undefined ? undefined : withSavedLink(db, row, sourceUrl);
}

/**
The product a save matched, with the save's link added as any save's is.
*/
async function withSavedLink(
  db: PrimaryCoreDb,
  row: ProductRow,
  sourceUrl: string | undefined,
): Promise<ProductRow> {
  if (sourceUrl === undefined) return row;
  const followed = await addProductLink(db, row, sourceUrl);
  return { ...row, sourceUrl: followed ?? row.sourceUrl };
}

export interface ProductAttributeDefaults {
  weight: ProductRow["weight"];
  fabric: ProductRow["fabric"];
  windResistant: boolean | undefined;
  waterResistant: boolean | undefined;
  categoryHint: ProductRow["categoryHint"];
}

/**
 * What a product is made of, for garment detail and nowhere else.
 *
 * Deliberately **not** folded into `ProductAttributeDefaults`: that shape
 * is read in bulk for the closet grid, and §AG's whole point is that
 * composition does not appear there. Widening the bulk read would ship the
 * text to a screen forbidden to render it, one careless `.map` away from
 * the spec sheet design refused.
 */
export interface ProductComposition {
  /**
   * As published, character for character.
   */
  readonly verbatim: string | undefined;
  /**
   * In the brand's order, never re-sorted by percentage.
   */
  readonly parts: readonly FabricPart[];
}

/**
 * Everything garment detail needs from a product, in one read.
 *
 * Two functions asking the same primary key for the same row is two round
 * trips for one answer — and it was also a second `productId === null`
 * branch at the call site, which is a mutant nothing can kill twice for
 * the same reason it cannot kill it once (a null lookup answers nothing
 * either way). One read, one branch.
 *
 * Still not the bulk shape: §AG keeps composition off the closet grid, and
 * the grid reads `getProductAttributeDefaultsBulk`, which does not select
 * it.
 */
export interface ProductForDetail {
  readonly defaults: ProductAttributeDefaults;
  readonly composition: ProductComposition;
  /**
   * What enrichment has made of the product, for E's outcome line (design
   * 163, round 43 #94): its status, whether it wrote anything, when the
   * product was made and how many tries have failed (the sweep retries a
   * failure inside its first day and under a cap, #881), and the page it
   * read, whose domain E names once the denylist allows it: the page its
   * facts last came from, or the one it is reading.
   */
  readonly extraction: Readonly<{
    status: ProductRow["extractionStatus"];
    hasSpecs: boolean;
    createdAt: number;
    tries: number | undefined;
    sourceUrl: string | undefined;
    /**
    The link it reads, when that page was read and is another product's.
    */
    setAsideUrl: string | undefined;
  }>;
}

// fallow-ignore-next-line code-duplication -- a product and the page it last read, batched; it rhymes with linkRolesOf's batch only in query shape
export async function getProductForDetail(
  db: Db,
  productId: string,
): Promise<ProductForDetail | undefined> {
  // Its own link, when that read did not go to the product (`read_ok`
  // false). On a `done` product that is a page that didn't agree with it
  // (`pageAgreement`), since a page that could not be read fails the
  // product instead. One link at most: a product holds a url once.
  const itsLinkSetAside = and(
    eq(productLinks.productId, products.id),
    eq(productLinks.url, products.sourceUrl),
    eq(productLinks.readOk, false),
  );
  const [[found], [applied]] = await db.batch([
    db
      .select({ row: products, setAsideUrl: productLinks.url })
      .from(products)
      .leftJoin(productLinks, itsLinkSetAside)
      .where(eq(products.id, productId))
      .limit(1),
    lastReadPage(db, productId),
  ]);
  if (found === undefined) return;
  const { row, setAsideUrl } = found;
  return {
    defaults: {
      weight: row.weight,
      fabric: row.fabric,
      // Null means "not stated"; the columns read as booleans otherwise.
      windResistant: row.windResistant ?? undefined,
      waterResistant: row.waterResistant ?? undefined,
      categoryHint: row.categoryHint,
    },
    composition: {
      verbatim: row.fabricComposition ?? undefined,
      parts: parseParts(row.fabricParts),
    },
    extraction: {
      status: row.extractionStatus,
      hasSpecs: hasWrittenSpecs(row.extracted),
      createdAt: row.createdAt,
      tries: row.extractionTries ?? undefined,
      sourceUrl:
        ledgerPage(row.extracted) ?? applied?.url ?? row.sourceUrl ?? undefined,
      setAsideUrl: setAsideUrl ?? undefined,
    },
  };
}

/**
 * The page the product's facts last came from: its newest snapshot a rung
 * read (design 364 §3). Not `source_url`, which moves to a brand's link as
 * it arrives, before it is read: F names the page that said what it shows,
 * and while a brand's page is still to be read that is the retailer's.
 * For a product whose ledger does not name its page (`ledgerPage`).
 */
function lastReadPage(db: Db, productId: string) {
  return db
    .select({ url: productSnapshots.url })
    .from(productSnapshots)
    .where(
      and(
        eq(productSnapshots.productId, productId),
        ne(productSnapshots.rung, "none"),
      ),
    )
    .orderBy(desc(productSnapshots.fetchedAt))
    .limit(1);
}

/**
 * The column is `text`, so this is a trust boundary even though we wrote
 * it: a row from an older deploy, or one edited by hand against the local
 * D1, is `unknown` until the schema says otherwise.
 *
 * A row that fails to parse reads as "no parts" rather than throwing.
 * Composition is reading material beside a garment; a malformed cache of
 * someone else's hang tag must not be what stops the screen rendering.
 * `verbatim` is a separate column and still shows.
 */
function parseParts(raw: string | null): readonly FabricPart[] {
  try {
    // No null guard: `String(null)` is `"null"`, which parses to `null`,
    // which the schema rejects — the same empty list the guard returned.
    // It was written, and mutation testing showed it unobservable: no
    // input distinguishes the two, so it was a branch no test could ever
    // reach for a reason no reader could ever check.
    const parsed: unknown = JSON.parse(String(raw));
    const result = fabricPartsSchema.safeParse(parsed);
    return result.success ? result.data : [];
  } catch {
    return [];
  }
}

/**
 * Batch variant for closet list/detail reads, which need defaults for many
 * linked products in one query per chunk of ids rather than one per item.
 */
export async function getProductAttributeDefaultsBulk(
  db: Db,
  productIds: string[],
): Promise<Map<string, ProductAttributeDefaults>> {
  const map = new Map<string, ProductAttributeDefaults>();
  // In chunks: the closet asks for every product its garments link to,
  // with no cap, and D1 refuses more than 100 parameters in one statement.
  // No ids is no chunks, so no query either.
  const rows = await readInChunks(productIds, (chunk) =>
    db
      .select({
        id: products.id,
        weight: products.weight,
        fabric: products.fabric,
        windResistant: products.windResistant,
        waterResistant: products.waterResistant,
        categoryHint: products.categoryHint,
      })
      .from(products)
      .where(inArray(products.id, chunk)),
  );
  for (const row of rows) {
    map.set(row.id, {
      weight: row.weight,
      fabric: row.fabric,
      // Null means "not stated"; the columns read as booleans otherwise.
      windResistant: row.windResistant ?? undefined,
      waterResistant: row.waterResistant ?? undefined,
      categoryHint: row.categoryHint,
    });
  }
  return map;
}
