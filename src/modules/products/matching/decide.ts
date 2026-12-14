import { and, eq } from "drizzle-orm";

import type { PrimaryCoreDb } from "../../../env";
import { productMatchDecisions, products } from "../../../db/schema-core";
import type { ProductCode } from "../../../lib/contracts";
import type { ProductGender } from "../../../lib/contracts/product-genders";
import type {
  MatchPath,
  MatchRule,
} from "../../../lib/contracts/product-links";
import { confirmTokenHash } from "../../../lib/confirm-token";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { productOfCodes, trustedCodes } from "./codes";
import { cleanName, identityName, ofGender } from "./names";
import { isNear, nearest, type Candidate, type Scored } from "./score";

/**
 * What is known of an incoming product (design 364 §5): a page's, after
 * the ladder, or a save's typed name. Shop data only, never the runner's.
 */
export interface MatchFacts {
  brandId: string;
  brandName: string;
  /**
The name as read or typed: `cleanName` is applied here, not by callers.
*/
  name: string;
  title?: string | undefined;
  domain?: string | undefined;
  /**
Whether the page is on the brand's own domain, which trusts its style numbers.
*/
  isBrandPage: boolean;
  categoryHint?: string | undefined;
  type?: string | undefined;
  composition?: string | undefined;
  codes: readonly ProductCode[];
  /**
   * The read's gender (`readGender`), or a save's (design 369 §2, §4):
   * none matches only none, and a gender only itself.
   */
  gender?: ProductGender | undefined;
}

/**
 * The model's answer: one candidate's id or `new`, with how sure it is
 * (0 to 1), and what it cost.
 */
export type ModelAnswer = Readonly<{
  choice: string;
  probability: number;
  tokens?: number | undefined;
}>;

/**
 * The model behind rule 4, with the threshold its eval set (design 364,
 * eval plan). An adapter that cannot ask (over `MODEL_CALLS_PER_HOUR`, no
 * key) throws, and the answer is new.
 */
export interface MatchModel {
  name: string;
  threshold: number;
  ask(
    question: Readonly<{ facts: MatchFacts; candidates: readonly Candidate[] }>,
    signal: AbortSignal,
  ): Promise<ModelAnswer>;
}

export interface MatchDeps {
  path: MatchPath;
  /**
   * Undefined while the switch is off (design 364 §5): rules 1 to 3 still
   * run, and what they leave is new.
   */
  model: MatchModel | undefined;
  /**
The longest the model may take: 3 s on a save (owner, call 7).
*/
  timeoutMs: number;
  /**
   * The decision row's id, for a decision made again: a read's is made
   * from the read's id, so the log keeps one row a read (law 1), and a
   * save's from its runner and its garment or idempotency key
   * (`resolveProduct`), so it keeps one row a save. Undefined is a fresh
   * id.
   */
  decisionId?: string | undefined;
}

/**
 * Which save a product is resolved for: the garment an edit changes, or
 * the idempotency key a create carries (law 8b).
 */
export type SaveKey =
  Readonly<{ garmentId: string }> | Readonly<{ idempotencyKey: string }>;

/**
 * A save's decision id (§7): the SHA-256, in hex, of the runner with the
 * garment an edit changes, or with the key a create carries. Two edits of
 * one garment, or two sends of one create, log one decision. The id holds
 * no runner's id as written, since the log is kept after a runner's
 * account is purged.
 */
export async function saveDecisionId(
  userId: string,
  save: SaveKey,
): Promise<string> {
  const parts =
    "garmentId" in save
      ? ["save-edit", userId, save.garmentId]
      : ["save-create", userId, save.idempotencyKey];
  return confirmTokenHash(parts.join(":"));
}

type ProductRow = typeof products.$inferSelect;

export type MatchDecision = Readonly<{
  rule: MatchRule;
  /**
The existing product, or undefined for new.
*/
  product?: ProductRow | undefined;
}>;

interface Outcome {
  rule: MatchRule;
  product?: ProductRow | undefined;
  candidates: readonly Candidate[];
  model?: string | undefined;
  probability?: number | undefined;
  threshold?: number | undefined;
  tokens?: number | undefined;
  error?: string | undefined;
  /**
   * The product a code of the page is mapped to, when its name is not
   * near the page's and rule 1 did not answer: logged with the facts, so
   * #392 can count them.
   */
  codeProduct?: string | undefined;
}

/**
 * The existing product an incoming one is, or new (design 364 §5): the
 * first rule that answers. A doubtful case makes a duplicate, never a
 * wrong match (call 5), so anything short of a sure answer is new. Every
 * decision is logged (§7).
 */
export async function matchProduct(
  db: PrimaryCoreDb,
  facts: MatchFacts,
  deps: MatchDeps,
): Promise<MatchDecision> {
  const outcome = await decide(db, facts, deps);
  await db
    .insert(productMatchDecisions)
    .values({
      id: deps.decisionId ?? newUlid(),
      createdAt: nowSeconds(),
      brandId: facts.brandId,
      path: deps.path,
      // JSON leaves out an undefined codeProduct.
      facts: JSON.stringify({ ...facts, codeProduct: outcome.codeProduct }),
      candidates: JSON.stringify(outcome.candidates),
      rule: outcome.rule,
      model: outcome.model,
      probability: outcome.probability,
      threshold: outcome.threshold,
      productId: outcome.product?.id,
      tokens: outcome.tokens,
      error: outcome.error,
    })
    // A redelivery's or a repeated save's decision is logged already: the
    // first one stands.
    .onConflictDoNothing();
  return { rule: outcome.rule, product: outcome.product };
}

async function decide(
  db: PrimaryCoreDb,
  facts: MatchFacts,
  deps: MatchDeps,
): Promise<Outcome> {
  const name = cleanName(facts.name, facts.brandName);
  const byCode = await productOfCodes(
    db,
    facts.brandId,
    trustedCodes(facts.codes, facts.isBrandPage),
    eq(products.status, "active"),
  );
  // Rule 1 answers only when the coded product's name is near the page's
  // (owner, 2026-12-11) and it is the read's gender (design 369 §3);
  // otherwise the names decide, and the log keeps the coded product.
  if (
    byCode !== undefined &&
    isNear(name, byCode.name) &&
    (byCode.gender ?? undefined) === facts.gender
  ) {
    return { rule: "code", product: byCode, candidates: [] };
  }
  const outcome = await byNames(db, facts, name, deps);
  return { ...outcome, codeProduct: byCode?.id };
}

/**
Rules 2 to 4: the name the product is, a near one the model picks, or new.
*/
async function byNames(
  db: PrimaryCoreDb,
  facts: MatchFacts,
  name: string,
  deps: MatchDeps,
): Promise<Outcome> {
  const byName =
    (await productNamed(db, facts, name)) ??
    (await productNamed(db, facts, facts.name));
  if (byName !== undefined) {
    return { rule: "exact", product: byName, candidates: [] };
  }
  const scored = nearest(name, await productsOfBrand(db, facts));
  const candidates = scored.map((one) => one.candidate);
  if (candidates.length === 0) return { rule: "far", candidates };
  if (deps.model === undefined) return { rule: "fallback", candidates };
  return asked(deps.model, facts, scored, deps.timeoutMs);
}

/**
 * The product whose identity the name is (rule 2, D-30, design 369): the
 * brand's product of the facts' gender, asked of the cleaned name without
 * its gender word (`identityName`), then of the name as given, which is
 * how a product made before names were cleaned is stored ("janji rover
 * tee"). Selecting it from the catalogue then finds it rather than making
 * a second.
 */
async function productNamed(
  db: PrimaryCoreDb,
  facts: MatchFacts,
  name: string,
): Promise<ProductRow | undefined> {
  const identity = identityName(name);
  if (identity === "") return undefined;
  const [found] = await db
    .select()
    .from(products)
    .where(
      and(
        eq(products.brandId, facts.brandId),
        eq(products.normalizedName, identity),
        ofGender(facts.gender),
      ),
    )
    .limit(1);
  return found;
}

/**
 * The most of a brand's products scored. Past it the brand's newest are
 * not seen, which costs a duplicate, never a wrong match; the largest
 * brand's catalogue is a few hundred.
 */
const MAX_SCORED = 2000;

/**
 * The brand's visible products of the facts' gender, none with none
 * (design 369 §3), to score: the model is never asked across genders.
 * **Scored in memory, not filtered in SQL**: word overlap is not a
 * condition D1 can express short of a full-text index, and the read is
 * one brand's products, on the index `products_brand_name_gender` leads
 * with. Whole rows, so the one the model picks is in hand.
 */
async function productsOfBrand(db: PrimaryCoreDb, facts: MatchFacts) {
  return db
    .select()
    .from(products)
    .where(
      and(
        eq(products.brandId, facts.brandId),
        eq(products.status, "active"),
        ofGender(facts.gender),
      ),
    )
    .limit(MAX_SCORED);
}

/**
 * Rule 4: the model's pick among the candidates, when it is one of them
 * and at or past the threshold; new otherwise. A timeout, a refusal or an
 * unreadable answer is new too, and the log says why (law 5).
 */
async function asked(
  model: MatchModel,
  facts: MatchFacts,
  scored: readonly Scored<ProductRow>[],
  timeoutMs: number,
): Promise<Outcome> {
  const candidates = scored.map((one) => one.candidate);
  const tried = { candidates, model: model.name, threshold: model.threshold };
  try {
    const answer = await withTimeout(
      (signal) => model.ask({ facts, candidates }, signal),
      timeoutMs,
    );
    const chosen = scored.find((one) => one.candidate.id === answer.choice);
    const isSure =
      chosen !== undefined && answer.probability >= model.threshold;
    return {
      ...tried,
      rule: "model",
      product: isSure ? chosen.product : undefined,
      probability: answer.probability,
      tokens: answer.tokens,
    };
  } catch (error) {
    return { ...tried, rule: "fallback", error: errorText(error) };
  }
}

/**
 * The call, or a rejection once `ms` have passed, whether or not the call
 * heeds its signal.
 */
async function withTimeout<T>(
  call: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const signal = AbortSignal.timeout(ms);
  const timedOut = new Promise<never>((_resolve, reject) => {
    signal.addEventListener("abort", () => {
      reject(new Error(`No answer in ${String(ms)} ms`));
    });
  });
  return Promise.race([call(signal), timedOut]);
}

/**
What the log keeps of a failure: its message, short.
*/
function errorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return text.slice(0, 200);
}
