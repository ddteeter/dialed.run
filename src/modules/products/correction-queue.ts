/**
 * The Desk's Corrections queue (D-163; round 48 #130). One row per
 * product, field and suggested value, however many runners said it; Apply
 * writes the product and decides every waiting correction to that field,
 * Decline keeps the product as it is. Every runner decided hears it on the
 * bell, and nothing is emailed (R48·129f).
 */
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  gte,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";

import {
  productCorrections,
  products,
  userProfiles,
} from "../../db/schema-core";
import { coreDb, primaryCoreDb, type PrimaryCoreDb } from "../../env";
import {
  CORRECTION_FIELD_NOUNS,
  DECLINE_REASON_LABELS,
  type CorrectionField,
  type DeclineReason,
} from "../../lib/contracts/product-corrections";
import { productGenderSchema } from "../../lib/contracts/product-genders";
import { NotFoundError } from "../../lib/errors";
import { nowSeconds } from "../../lib/now";
import { inJsonList, jsonEach } from "../../lib/sql/json-list";
import { orSqlNull } from "../../lib/sql/sql-null";
import { notificationInsertWhere } from "../notifications";
import { pinLinkWhere } from "./links";
import { identityName } from "./matching";
import {
  brandNameColumn,
  currentValues,
  productFactColumns,
  productPatch,
} from "./correction-values";

type CoreDb = ReturnType<typeof coreDb>;

/**
 * A runner in a queue row, newest first: the newest and their note lead,
 * and "N more runners" opens the rest inline (R48·130).
 */
export interface CorrectionFiler {
  handle: string | null;
  createdAt: number;
  note: string | null;
}

export interface CorrectionGroup {
  productId: string;
  brandName: string;
  productName: string;
  field: CorrectionField;
  value: string;
  /**
  What the product says now, absent when it says nothing.
  */
  now: string | undefined;
  firstAt: number;
  filers: CorrectionFiler[];
}

export interface CorrectionsQueue {
  groups: CorrectionGroup[];
  /**
  `[n WAITING · m DECIDED TODAY]`, counting rows, not runners.
  */
  waiting: number;
  decidedToday: number;
}

/**
 * How many rows the queue shows, at most. A page, not a cap on the work:
 * a decision takes a row off and the next comes up.
 */
export const CORRECTIONS_PAGE = 100;

const DAY_SECONDS = 24 * 60 * 60;

const byQueueRow = [
  productCorrections.productId,
  productCorrections.field,
  productCorrections.value,
] as const;

/**
 * Waiting, from a filer whose account is not closed: a closed account's
 * corrections leave the queue, and come back if it is reopened. Both
 * sides of the join are named by table, as `filersOf`'s handle is.
 */
const waitingNow = and(
  eq(productCorrections.status, "waiting"),
  sql`not exists (select 1 from ${userProfiles} where ${userProfiles}.${sql.identifier(userProfiles.userId.name)} = ${productCorrections}.${sql.identifier(productCorrections.userId.name)} and ${userProfiles}.${sql.identifier(userProfiles.bannedAt.name)} is not null)`,
);

/**
 * The rail's count, in D1's style: rows on the queue, one `1` per row for
 * the caller to add up. A statement, so Today's one batch carries it.
 */
export function waitingCorrectionsCountOf(db: CoreDb) {
  return db
    .select({ rows: sql<number>`1` })
    .from(productCorrections)
    .where(waitingNow)
    .groupBy(...byQueueRow);
}

/**
 * Rows decided since midnight UTC, as Review's header counts its own: one
 * answer per row.
 */
function decidedTodayOf(db: CoreDb, dayStart: number) {
  return db
    .select({ rows: sql<number>`1` })
    .from(productCorrections)
    .where(gte(productCorrections.decidedAt, dayStart))
    .groupBy(...byQueueRow);
}

/**
 * The queue: most runners first, then oldest first (R48·130).
 */
export async function correctionsQueue(): Promise<CorrectionsQueue> {
  const db = coreDb();
  const now = nowSeconds();
  const firstAt = sql<number>`min(${productCorrections.createdAt})`;
  const mostRunners = desc(count());
  const [rows, waiting, decided] = await db.batch([
    db
      .select({
        productId: productCorrections.productId,
        field: productCorrections.field,
        value: productCorrections.value,
        firstAt,
        brandName: brandNameColumn(),
        ...productFactColumns(),
      })
      .from(productCorrections)
      .innerJoin(products, eq(products.id, productCorrections.productId))
      .where(waitingNow)
      .groupBy(...byQueueRow)
      .orderBy(mostRunners, asc(firstAt))
      .limit(CORRECTIONS_PAGE),
    waitingCorrectionsCountOf(db),
    decidedTodayOf(db, now - (now % DAY_SECONDS)),
  ]);
  const filers = await filersOf(rows.map((row) => row.productId));
  return {
    groups: rows.map((row) => ({
      productId: row.productId,
      brandName: row.brandName,
      productName: row.name,
      field: row.field,
      value: row.value,
      now: currentValues(row)[row.field],
      firstAt: row.firstAt,
      filers: filers
        .filter(
          (filer) =>
            filer.productId === row.productId &&
            filer.field === row.field &&
            filer.value === row.value,
        )
        .map(({ handle, createdAt, note }) => ({ handle, createdAt, note })),
    })),
    waiting: waiting.length,
    decidedToday: decided.length,
  };
}

/**
 * The waiting runners on the page's products, newest first, with the
 * handle they go by now. Matched to their rows in code: one read for the
 * page rather than one per row.
 */
async function filersOf(productIds: readonly string[]) {
  const distinctIds = [...new Set(productIds)];
  const waitingOnPage = and(
    waitingNow,
    // One parameter for the whole list (SA-M37): a page of a hundred
    // products would otherwise bind more than D1 takes in one statement.
    inJsonList(productCorrections.productId, distinctIds),
  );
  return coreDb()
    .select({
      productId: productCorrections.productId,
      field: productCorrections.field,
      value: productCorrections.value,
      // The handle they go by now; null for an account that is gone. Both
      // sides are named by table: drizzle prints a column bare inside a
      // subquery, and a bare `user_id = user_id` is true of every profile.
      handle: sql<
        string | null
      >`(select ${userProfiles.username} from ${userProfiles} where ${userProfiles}.${sql.identifier(userProfiles.userId.name)} = ${productCorrections}.${sql.identifier(productCorrections.userId.name)})`,
      createdAt: productCorrections.createdAt,
      note: productCorrections.note,
    })
    .from(productCorrections)
    .where(waitingOnPage)
    .orderBy(desc(productCorrections.createdAt));
}

/**
 * Which queue row a decision is about.
 */
export interface CorrectionKey {
  productId: string;
  field: CorrectionField;
  value: string;
}

/**
 * What Apply answers. A name that another of the brand's products already
 * has would break `products_brand_name`, and the Desk has no Merge
 * (R48·130: that is a Decline, and Duplicates), so it is refused with an
 * answer the row can say.
 */
/**
 * What Apply did: `applied` (a repeat read after the first landed too),
 * or refused because another product of the brand has that name (at the
 * gender applied, for a gender), or because the value on screen is no
 * longer one a runner is waiting on (SA-L11). `changed` also answers an Apply whose write found nothing
 * left to do because a Decline, a filing again or another Apply landed
 * first, so a double-click's second press can answer `changed`.
 */
export interface ApplyOutcome {
  readonly outcome: "applied" | "name_taken" | "changed";
}

/**
 * The waiting corrections a decision resolves, and the product they are
 * about. Read from the primary: it decides what the batch writes. Apply
 * takes every value for the field (R48·130: "decides every row for that
 * field"); Decline only the row's own.
 */
async function toDecide(key: CorrectionKey, isWholeField: boolean) {
  const db = primaryCoreDb();
  const sameValue = isWholeField
    ? undefined
    : eq(productCorrections.value, key.value);
  const toResolve = and(
    eq(productCorrections.status, "waiting"),
    eq(productCorrections.productId, key.productId),
    eq(productCorrections.field, key.field),
    sameValue,
  );
  const [filers, product] = await db.batch([
    db
      .select({
        id: productCorrections.id,
        userId: productCorrections.userId,
        garmentId: productCorrections.garmentId,
        value: productCorrections.value,
      })
      .from(productCorrections)
      .where(toResolve),
    db
      .select({
        name: products.name,
        normalizedName: products.normalizedName,
        brandId: products.brandId,
      })
      .from(products)
      .where(eq(products.id, key.productId)),
  ]);
  const [row] = product;
  if (row === undefined) throw new NotFoundError("Product not found.");
  return { filers, product: row };
}

type Filer = Awaited<ReturnType<typeof toDecide>>["filers"][number];

/**
 * The filers' rows still waiting with the value each was read with: a
 * runner who filed again since replaced theirs in place, under the same
 * id. An id is a fixed-length ULID, so id and value joined name one pair.
 */
function waitingAsRead(filers: readonly Filer[]): SQL {
  const pairs = filers.map((filer) => `${filer.id}${filer.value}`);
  return sql`${eq(productCorrections.status, "waiting")} and ${productCorrections.id} || ${productCorrections.value} in (select value from ${jsonEach(pairs)})`;
}

/**
 * A runner the read found is still waiting on `value`: what Apply writes
 * to the product, and decides, only while it holds.
 */
function valueStillWaited(filers: readonly Filer[], value: string): SQL {
  return sql`exists (select 1 from ${productCorrections} where ${waitingAsRead(filers)} and ${eq(productCorrections.value, value)})`;
}

/**
 * The batch's tail: the corrections marked decided, and each filer's bell
 * row, which opens the garment they filed from. Only a row the update
 * decided rings, so a decision another landed first sends nothing, and
 * `onlyIf` (Apply's) holds the update to the product's write.
 */
function decisionWrites(
  db: CoreDb,
  filers: readonly Filer[],
  decision: {
    status: "applied" | "declined";
    actorId: string;
    reason: string | undefined;
    body: string;
    onlyIf?: SQL | undefined;
  },
) {
  const kind =
    decision.status === "applied"
      ? "correction_applied"
      : "correction_declined";
  const decidedAt = nowSeconds();
  const decidedHere = (id: string) =>
    sql`exists (select 1 from ${productCorrections} where ${and(
      eq(productCorrections.id, id),
      eq(productCorrections.status, decision.status),
      eq(productCorrections.decidedBy, decision.actorId),
      eq(productCorrections.decidedAt, decidedAt),
    )})`;
  return [
    // batch-unguarded -- a correction decided or filed again since the read is
    // not this decision's to settle, and each filer's notice after it asks that
    // this very decision landed (`decidedHere`)
    db
      .update(productCorrections)
      .set({
        status: decision.status,
        reason: orSqlNull(decision.reason),
        decidedBy: decision.actorId,
        decidedAt,
      })
      .where(and(waitingAsRead(filers), decision.onlyIf)),
    ...filers.map((filer) =>
      notificationInsertWhere(
        db,
        {
          userId: filer.userId,
          kind,
          subjectId: filer.id,
          linkId: filer.garmentId,
          body: decision.body,
        },
        decidedHere(filer.id),
      ),
    ),
  ] as const;
}

/**
 * Apply (R48·130): writes the value to the product, decides every waiting
 * correction to that field, and tells each runner, in one batch. A row
 * already decided has nobody left in it: a repeat, answered as applied.
 * A repeat read before the first's write lands finds nothing left by its
 * own write, and answers `changed`.
 */
export async function applyCorrection({
  actorId,
  key,
}: Readonly<{ actorId: string; key: CorrectionKey }>): Promise<ApplyOutcome> {
  const { filers, product } = await toDecide(key, true);
  if (filers.length === 0) return { outcome: "applied" };
  // Only a value a runner is still waiting on (SA-L11): every filed value
  // passed its field's schema when it was filed, and a runner who filed
  // again since the page loaded has replaced the one on screen.
  if (filers.every((filer) => filer.value !== key.value)) {
    return { outcome: "changed" };
  }
  const isName = key.field === "name";
  if (await isIdentityTaken(key, product)) return { outcome: "name_taken" };
  // A name the Desk applied is locked on the product (design 364 §3): a
  // brand's page does not rename it after, however the correction fares.
  const patch = isName
    ? { ...productPatch(key.field, key.value), nameCorrectedAt: nowSeconds() }
    : productPatch(key.field, key.value);
  const named = isName ? key.value : product.name;
  const db = primaryCoreDb();
  // Held to a runner still waiting on the value as the batch runs: a
  // Decline or a filing again since the read writes nothing here.
  const stillWaited = valueStillWaited(filers, key.value);
  const theProduct = and(eq(products.id, key.productId), stillWaited);
  const [written] = await db.batch([
    // batch-unguarded -- a value no runner still waits on is not written; the
    // decision's writes after it carry the same `stillWaited`, and the answer
    // is `changed`
    db
      .update(products)
      .set(patch)
      .where(theProduct)
      .returning({ id: products.id }),
    // A link applied is pinned (design 364 §2), or the product's next read
    // would move `source_url` back to its own pick.
    ...linkPin(db, key, theProduct),
    ...decisionWrites(db, filers, {
      status: "applied",
      actorId,
      reason: undefined,
      body: `We fixed the ${CORRECTION_FIELD_NOUNS[key.field]} on ${named}. Thanks.`,
      onlyIf: stillWaited,
    }),
  ]);
  return { outcome: written.length === 0 ? "changed" : "applied" };
}

function linkPin(
  db: PrimaryCoreDb,
  key: CorrectionKey,
  onlyIf: SQL | undefined,
) {
  if (key.field !== "link") return [];
  // `rowWhere` has no FROM: the product's condition is asked of it as a
  // subquery.
  const stillThere = exists(
    db
      .select({ one: sql`1` })
      .from(products)
      .where(onlyIf),
  );
  const pin = pinLinkWhere(db, key.productId, key.value, stillThere);
  return pin === undefined ? [] : [pin];
}

/**
 * Whether another product of the brand has the identity this correction
 * would give the product (design 369).
 *
 * - A name's is the name without its gender word, whatever the other's
 *   gender: the old identity index refuses it across genders while it
 *   stands.
 * - A gender's is the product's own name, at that gender (#2015): its other
 *   cut, already here as a product of its own.
 */
async function isIdentityTaken(
  key: CorrectionKey,
  product: Readonly<{ brandId: string; normalizedName: string }>,
): Promise<boolean> {
  if (key.field !== "name" && key.field !== "gender") return false;
  const identity =
    key.field === "name"
      ? eq(products.normalizedName, identityName(key.value))
      : and(
          eq(products.normalizedName, product.normalizedName),
          eq(products.gender, productGenderSchema.parse(key.value)),
        );
  const takenElsewhere = and(
    eq(products.brandId, product.brandId),
    identity,
    ne(products.id, key.productId),
  );
  const taken = await primaryCoreDb()
    .select({ id: products.id })
    .from(products)
    .where(takenElsewhere);
  return taken.length > 0;
}

/**
 * Decline (R48·130): the product is left as it is. A reason other than
 * "No reason given" is the bell row's second line (R48·129f).
 */
export async function declineCorrection({
  actorId,
  key,
  reason,
}: Readonly<{
  actorId: string;
  key: CorrectionKey;
  reason: DeclineReason;
}>): Promise<void> {
  // Nobody left waiting (a repeat) writes nothing: every write below is
  // keyed on the filers' ids, and an empty `inArray` matches no row.
  const { filers, product } = await toDecide(key, false);
  const said = reason === "none" ? undefined : DECLINE_REASON_LABELS[reason];
  const kept = `We kept the ${CORRECTION_FIELD_NOUNS[key.field]} on ${product.name} as it is.`;
  const db = primaryCoreDb();
  await db.batch([
    ...decisionWrites(db, filers, {
      status: "declined",
      actorId,
      reason: said,
      body: said === undefined ? kept : `${kept}\n${said}`,
    }),
  ]);
}
