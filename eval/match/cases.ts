import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

import {
  genderOfName,
  PRODUCT_GENDERS,
} from "../../src/lib/contracts/product-genders";
import { normalizeIdentity } from "../../src/lib/normalize";

/**
 * The design-364 match set (`cases.json`): an incoming public product page,
 * the brand's nearby products, and the gold answer, a catalogue key or
 * `new`, with its evidence.
 *
 * Read through zod: the file is on disk, so it is `unknown` until parsed.
 */

export const KINDS = [
  "match-retailer",
  "match-regional",
  "match-discontinued",
  // The owner's ruling, 2026-12-10: an edition or print is the same product
  // as the plain one, like a colourway.
  "match-edition",
  "new-version",
  "new-gender",
  "new-colourway",
  "new-renamed",
  "new-family",
] as const;
export type Kind = (typeof KINDS)[number];

export const NEW = "new";

// fallow-ignore-next-line code-duplication -- a catalogue entry's zod schema; it rhymes with the corpus page schema only in shape, unrelated data
const entrySchema = z.object({
  key: z.string(),
  name: z.string(),
  // The cut, where the case turns on one (design 369); absent is none.
  gender: z.enum(PRODUCT_GENDERS).optional(),
  url: z.string(),
  note: z.string().optional(),
});
export type CatalogueEntry = z.infer<typeof entrySchema>;

const caseSchema = z.object({
  id: z.string(),
  brand: z.string(),
  kind: z.enum(KINDS),
  incoming: z.object({ url: z.string(), title: z.string() }),
  catalogue: z.array(entrySchema).min(1),
  gold: z.string(),
  evidence: z.string(),
});
type RawCase = z.infer<typeof caseSchema>;

/**
 * A case as production would hold it: one product per identity (brand,
 * the name without its gender word, and gender: design 369), so entries
 * that share a name and a cut are one row, the first, and a gold that
 * named a later one names the first.
 */
export interface MatchCase extends RawCase {
  /**
  The keys dropped because an earlier entry has their identity, with the key kept.
  */
  collapsed: readonly Readonly<{ dropped: string; kept: string }>[];
  /**
  The gold as written in `cases.json`, before the collapse.
  */
  goldAsLabelled: string;
}

export function isMatchKind(kind: Kind): boolean {
  return kind.startsWith("match-");
}

function collapse(raw: RawCase): MatchCase {
  const kept = new Map<string, string>();
  const catalogue: CatalogueEntry[] = [];
  const collapsed: { dropped: string; kept: string }[] = [];
  for (const entry of raw.catalogue) {
    const named = genderOfName(entry.name);
    const identity = `${normalizeIdentity(named.name)}|${entry.gender ?? named.gender ?? ""}`;
    const first = kept.get(identity);
    if (first === undefined) {
      kept.set(identity, entry.key);
      catalogue.push(entry);
    } else {
      collapsed.push({ dropped: entry.key, kept: first });
    }
  }
  const remap = collapsed.find((one) => one.dropped === raw.gold);
  return {
    ...raw,
    catalogue,
    collapsed,
    goldAsLabelled: raw.gold,
    gold: remap?.kept ?? raw.gold,
  };
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function loadCases(): readonly MatchCase[] {
  const parsed: unknown = JSON.parse(
    readFileSync(path.join(HERE, "cases.json"), "utf8"),
  );
  const cases = z
    .array(caseSchema)
    .parse(parsed)
    .map((raw) => collapse(raw));
  for (const one of cases) {
    const keys = new Set(one.catalogue.map((entry) => entry.key));
    if (one.gold !== NEW && !keys.has(one.gold)) {
      throw new Error(`${one.id}: gold ${one.gold} is not in its catalogue`);
    }
  }
  return cases;
}
