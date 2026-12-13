import { z } from "zod";

import { FIELD_GUIDE as PRODUCTION_GUIDE } from "../../src/modules/enrichment/model/field-guide";

import {
  extractedProductSchema,
  garmentCategories,
  garmentFabrics,
  garmentLayers,
  garmentTypesByCategory,
  garmentWeights,
} from "../../src/lib/contracts";

/**
 * The contract the design-318 eval asks every arm for: today's
 * `extractedProductSchema`, plus the two fields lane 24a adds (`type`,
 * `layer`), with the category as an enum rather than a free hint.
 *
 * **Extended here, not in `src/`.** The eval decides which model reads
 * these fields before the lane commits to their shape, so the contract is
 * widened locally. Every list is read from `src/lib/contracts` — the type
 * list is the union of `garmentTypesByCategory`'s values, never retyped.
 *
 * Out of scope (owner, 2026-12-01): colour, visibility, the shop image.
 * So `imageUrl` and `extras` are omitted, and the old `categoryHint` is
 * replaced by `category`. `codes` and `availability` (design 364 §4) are
 * what a page declares, never asked of a model, as production's
 * `askedSchema` leaves them out too.
 */

/**
Every garment type, across every category, once each and in contract order.
*/
export const garmentTypes = [
  ...new Set(Object.values(garmentTypesByCategory).flat()),
];

/**
 * What each field means, said the same way to every arm: as the JSON
 * Schema `description` in the Structured Outputs arms, as `instructions`
 * to Clairic and Clef, and as the question to Decisions. One text, so a
 * difference between arms is the model's, not the wording's (design 107:
 * "check what it was shown first").
 *
 * The layer, weight and fabric rules are the ones `eval/gold.md` labels
 * by; an arm that is not told the threshold cannot be scored against it.
 */
export const FIELD_GUIDE = {
  ...PRODUCTION_GUIDE,
  // The eval asks the category under its garment name, as an enum.
  category: PRODUCTION_GUIDE.categoryHint,
};

export const evalProductSchema = extractedProductSchema
  .omit({
    extras: true,
    imageUrl: true,
    categoryHint: true,
    codes: true,
    availability: true,
    gender: true,
  })
  .extend({
    category: z.enum(garmentCategories).optional(),
    type: z.enum(garmentTypes).optional(),
    layer: z.enum(garmentLayers).optional(),
  });

/**
 * The model-facing schema: the contract with each field's guide attached,
 * so `z.toJSONSchema` carries it as `description`.
 */
const described = Object.entries(evalProductSchema.shape).map(
  ([key, schema]) => [key, schema.describe(guideFor(key))] as const,
);
export const describedProductSchema = z.object(Object.fromEntries(described));

function guideFor(key: string): string {
  const guide: unknown = Reflect.get(FIELD_GUIDE, key);
  if (typeof guide !== "string") throw new TypeError(`no guide for ${key}`);
  return guide;
}

/**
 * The fields whose answer is one of a fixed set — the Decisions and Clef
 * arms answer these, and calibration is scored on them. Each list is the
 * contract's own.
 */
export const CHOICE_KEYS = [
  "category",
  "type",
  "layer",
  "weight",
  "fabric",
] as const;
export type ChoiceKey = (typeof CHOICE_KEYS)[number];
export const CHOICE_FIELDS = {
  category: garmentCategories,
  type: garmentTypes,
  layer: garmentLayers,
  weight: garmentWeights,
  fabric: garmentFabrics,
} as const satisfies Record<ChoiceKey, readonly string[]>;

export const BOOLEAN_FIELDS = ["windResistant", "waterResistant"] as const;

/**
 * One arm's answer, normalised: a missing field is the answer "the page
 * does not say". Composition is kept whole so it can be scored on both its
 * verbatim and its parsed parts.
 */
const optionalText = z.string().optional();
const optionalFlag = z.boolean().optional();
const answerPartSchema = z.object({
  part: optionalText,
  material: z.string(),
  pct: z.number().optional(),
});
export const evalAnswerSchema = z.object({
  name: optionalText,
  brand: optionalText,
  category: optionalText,
  type: optionalText,
  layer: optionalText,
  weight: optionalText,
  fabric: optionalText,
  windResistant: optionalFlag,
  waterResistant: optionalFlag,
  compositionVerbatim: optionalText,
  compositionParts: z.array(answerPartSchema).optional(),
});
export type EvalAnswer = z.infer<typeof evalAnswerSchema>;

/**
The fields scored, in report order.
*/
export const SCORED_FIELDS = [
  "name",
  "brand",
  "category",
  "type",
  "layer",
  "weight",
  "fabric",
  "windResistant",
  "waterResistant",
  "composition",
] as const;
export type ScoredField = (typeof SCORED_FIELDS)[number];

function hasEveryField<T>(
  record: Record<string, T>,
): record is Record<ScoredField, T> {
  return SCORED_FIELDS.every((field) => Object.hasOwn(record, field));
}

/**
One value per scored field, in report order.
*/
export function perField<T>(
  build: (field: ScoredField) => T,
): Record<ScoredField, T> {
  const record = Object.fromEntries(
    SCORED_FIELDS.map((field) => [field, build(field)]),
  );
  if (!hasEveryField(record)) throw new TypeError("a scored field is missing");
  return record;
}
