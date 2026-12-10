import { normalizeIdentity } from "../../src/lib/normalize";
import { cleanName } from "../../src/modules/products/matching/names";
import { nearest } from "../../src/modules/products/matching/score";
import type { CatalogueEntry, MatchCase } from "./cases";
import type { PageFacts } from "./records";

/**
 * Rules 2 and 3 of the match decision, as `products/matching/decide.ts`
 * runs them, over a case's catalogue instead of the brand's rows.
 *
 * Rule 1 (a trusted code mapped to a product) cannot answer here: the
 * catalogue has no codes mapped to it, so every case starts at rule 2.
 *
 * **What the model is shown is production's**: a candidate's id and name.
 * Production's id is an opaque ULID, so a case's keys (which spell
 * "-m" and "-w") are never shown: each candidate is `p1`, `p2`, … in the
 * order `nearest` ranks them.
 */

export type Shown = Readonly<{ id: string; key: string; name: string }>;

export type RuleOutcome =
  | Readonly<{ rule: "exact"; key: string; name: string }>
  | Readonly<{ rule: "far"; name: string }>
  | Readonly<{ rule: "model"; name: string; candidates: readonly Shown[] }>;

/**
The name the rules see: the page's, cleaned with the brand's (rule 2's input).
*/
export function cleanedName(one: MatchCase, facts: PageFacts): string {
  return cleanName(facts.name ?? "", one.brand);
}

export function applyRules(one: MatchCase, facts: PageFacts): RuleOutcome {
  const name = cleanedName(one, facts);
  const identity = normalizeIdentity(name);
  if (identity !== "") {
    const exact = one.catalogue.find(
      (entry) => normalizeIdentity(entry.name) === identity,
    );
    if (exact !== undefined) return { rule: "exact", key: exact.key, name };
  }
  const products = one.catalogue.map((entry: CatalogueEntry) => ({
    id: entry.key,
    name: entry.name,
  }));
  const scored = nearest(name, products);
  if (scored.length === 0) return { rule: "far", name };
  return {
    rule: "model",
    name,
    candidates: scored.map((near, index) => ({
      id: `p${String(index + 1)}`,
      key: near.product.id,
      name: near.product.name,
    })),
  };
}
