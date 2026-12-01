import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { z } from "zod";

/**
 * The gold labels for the design-318 eval, one per corpus page, read from
 * `eval/gold.json`. The rubric they were labelled by is `eval/gold.md`.
 *
 * Every field is a list of **accepted** answers, and `null` in the file
 * means "abstaining is right" (read here as `undefined`, the way an answer
 * says it). A field whose list is exactly `[null]` is a gold-null field:
 * the page does not support a value, so any answer there is wrong. A list
 * holding both a value and `null` is a field the page implies without
 * saying, where either is defensible.
 */

function accepted<T extends z.ZodType>(value: T) {
  const orAbstain = value.nullable().transform((item) => item ?? undefined);
  return z.array(orAbstain).min(1);
}

const goldMaterialSchema = z.object({ material: z.string(), pct: z.number() });
const goldCompositionSchema = z.object({
  /**
  One way the page states it, copied from the page text the arms are shown.
  */
  verbatim: z.string(),
  /**
  The main part's fibres, each as the page prints it, with its percentage.
  */
  materials: z.array(goldMaterialSchema).min(1),
});
export type GoldComposition = z.infer<typeof goldCompositionSchema>;

const goldEntrySchema = z.object({
  url: z.string(),
  name: accepted(z.string()),
  /**
  Colour names the page puts after the product name; a name may end with one.
  */
  colourways: z.array(z.string()),
  brand: accepted(z.string()),
  category: accepted(z.string()),
  type: accepted(z.string()),
  layer: accepted(z.string()),
  weight: accepted(z.string()),
  fabric: accepted(z.string()),
  windResistant: accepted(z.boolean()),
  waterResistant: accepted(z.boolean()),
  composition: goldCompositionSchema
    .nullable()
    .transform((composition) => composition ?? undefined),
});
export type GoldEntry = z.infer<typeof goldEntrySchema>;

const HERE = path.dirname(fileURLToPath(import.meta.url));

export function loadGold(): ReadonlyMap<string, GoldEntry> {
  const raw: unknown = JSON.parse(
    readFileSync(path.join(HERE, "..", "gold.json"), "utf8"),
  );
  const entries = z.array(goldEntrySchema).parse(raw);
  return new Map(entries.map((entry) => [entry.url, entry]));
}
