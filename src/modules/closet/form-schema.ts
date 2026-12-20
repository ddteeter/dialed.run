/**
 * The closet form's schema: its own shape, the contract's rules.
 *
 * `docs/product.md` §Forms & failure allows a client pre-check only because
 * there is **one schema run twice** — so this cannot be a second statement
 * of what a garment is. It is not: the form contributes the shapes a set of
 * `<input>`s actually produce (everything a string, `""` for an unanswered
 * select) and `garmentSchema` contributes every rule, reached through a
 * `.pipe()`. Nothing here restates a constraint or a sentence.
 *
 * The reshape in the middle is the same one `garmentFromFormValues` did
 * before this existed. What changed is where the parse happens: it used to
 * end in `garmentSchema.parse(...)`, called from a route inside a `void`-ed
 * async handler, so an invalid garment threw into an unhandled rejection
 * and the button silently did nothing. Now `useFormSubmit` runs the schema
 * and the throw is a field message.
 *
 * **Issue paths survive the pipe**, which is the property the whole
 * arrangement rests on — `useFormSubmit` maps `issue.path[0]` to a field
 * name, and a `garmentSchema` issue is raised against the transformed
 * object. They line up because a garment is flat in both shapes; the tests
 * in `test/closet/form-schema.test.ts` pin that rather than trusting it.
 */
import { z } from "zod";

import {
  fabricSchema,
  productLinkSchema,
  garmentCategories,
  garmentSchema,
  layerSchema,
  weightSchema,
  colorNameSchema,
  garmentVisibilitySchema,
  GARMENT_BRAND_TOO_LONG,
  GARMENT_COLOR_TOO_LONG,
  GARMENT_NAME_TOO_LONG,
  GARMENT_SIZE_TOO_LONG,
  HEX_ASK,
  PRODUCT_LINK_TOO_LONG,
} from "../../lib/contracts";
import { hasGarmentAttribute } from "../../lib/contracts/garment-fields";
import {
  genderOfName,
  PRODUCT_GENDERS,
  type ProductGender,
} from "../../lib/contracts/product-genders";
import { textUpTo } from "../../lib/sized";

/**
 * More than any field takes as it is typed, with the spaces around it:
 * twice the longest, a link. Text past it is answered in the field's own
 * words for text that is too long, and nothing else is asked of it.
 */
export const TYPED_MAX = 4096;

/**
An unanswered `<select>` is `""`, which is not absence to the DOM.
*/
const unanswered = z.literal("");

const formValues = z.object({
  brand: textUpTo(TYPED_MAX, GARMENT_BRAND_TOO_LONG),
  name: textUpTo(TYPED_MAX, GARMENT_NAME_TOO_LONG),
  category: z.enum(garmentCategories),
  // Any string here, `""` unanswered: whether it is a type of *this*
  // category is `garmentSchema`'s question, asked through the pipe.
  type: textUpTo(TYPED_MAX),
  size: textUpTo(TYPED_MAX, GARMENT_SIZE_TOO_LONG),
  color: textUpTo(TYPED_MAX, GARMENT_COLOR_TOO_LONG),
  colorName: z.union([colorNameSchema, unanswered]),
  colorHex: textUpTo(TYPED_MAX, HEX_ASK),
  visibilityLevel: z.union([garmentVisibilitySchema, unanswered]),
  productUrl: textUpTo(TYPED_MAX, PRODUCT_LINK_TOO_LONG),
  // The product's cut (design 369 §4): `""` is none.
  gender: z.union([z.enum(PRODUCT_GENDERS), unanswered]),
  layer: z.union([layerSchema, unanswered]),
  weight: z.union([weightSchema, unanswered]),
  fabric: z.union([fabricSchema, unanswered]),
  // Absent is unstated: a switch F sends while its link's read may still
  // answer it (Design 390.2), so the product's default shows through.
  windResistant: z.boolean().optional(),
  waterResistant: z.boolean().optional(),
});

/**
An empty text field means the user did not answer, not that they answered
with nothing — so it becomes absent rather than `""`, which the strict
object would reject.
*/
function optional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/**
 * A typed link with no scheme gets https:// (round 43 #93): runners paste
 * `janji.com/afo` as often as the whole address. One with a scheme keeps
 * it here, and the contract decides: an explicit `http://` is taken and
 * saved on https (D-166), anything else meets the contract's words.
 * Absent stays absent. F's blur check reads the same value the save will.
 */
export function withScheme(link: string): string | undefined {
  const typed = optional(link);
  return typed === undefined || typed.includes("://")
    ? typed
    : `https://${typed}`;
}

/**
 * The gender a form's values choose (design 369 §4): the runner's pick,
 * or, left at none, the gender word of the name they typed. F shows it as
 * the choice, and the save stores it, so what the runner sees is what the
 * garment and its product get.
 */
export function chosenGender(
  values: Readonly<{ gender: ProductGender | ""; name: string }>,
): ProductGender | undefined {
  return values.gender === ""
    ? genderOfName(values.name).gender
    : values.gender;
}

/**
 * Form state -> the object `garmentSchema` expects.
 *
 * Only the attributes this category declares: the union is a
 * `strictObject`, so carrying an extra one is a parse error rather than a
 * field that gets quietly dropped. Which attributes those are is read from
 * `garmentSchema` via `lib/contracts/garment-fields` — this was once a switch over
 * all eight categories, the third hand-written copy of a fact the schema
 * already states.
 */
function toGarmentInput(values: z.output<typeof formValues>): unknown {
  const { category } = values;
  const attributes: Record<string, unknown> = {};
  if (hasGarmentAttribute(category, "layer") && values.layer !== "") {
    attributes.layer = values.layer;
  }
  if (hasGarmentAttribute(category, "weight") && values.weight !== "") {
    attributes.weight = values.weight;
  }
  if (hasGarmentAttribute(category, "fabric") && values.fabric !== "") {
    attributes.fabric = values.fabric;
  }
  if (
    hasGarmentAttribute(category, "windResistant") &&
    values.windResistant !== undefined
  ) {
    attributes.windResistant = values.windResistant;
  }
  if (
    hasGarmentAttribute(category, "waterResistant") &&
    values.waterResistant !== undefined
  ) {
    attributes.waterResistant = values.waterResistant;
  }

  return {
    name: values.name.trim(),
    brand: optional(values.brand),
    size: optional(values.size),
    color: optional(values.color),
    // §AH, on `garmentBase` rather than in `attributes`: every category
    // has a colour, including the ones with no layer and no fabric.
    ...(values.colorName !== "" && { colorName: values.colorName }),
    // Lowercased on the way in, because the field accepts a paste as well
    // as a sample and brands publish `#1F2A44`. The schema's regex is
    // lowercase-only so there is exactly one stored spelling of a colour.
    ...(optional(values.colorHex) !== undefined && {
      colorHex: values.colorHex.trim().toLowerCase(),
    }),
    ...(values.visibilityLevel !== "" && {
      visibilityLevel: values.visibilityLevel,
    }),
    productUrl: withScheme(values.productUrl),
    category,
    // F's TYPE chips (D-75): unanswered is absent, so the product may
    // still lend one.
    ...(values.type !== "" && { type: values.type }),
    gender: chosenGender(values),
    ...attributes,
  };
}

export const garmentFormSchema = formValues
  .transform(toGarmentInput)
  .pipe(garmentSchema);

/**
The form's own shape, derived from the schema rather than written beside
it — a hand-kept copy is a rival truth (CLAUDE.md, "Derive, don't mirror").
*/
export type GarmentFormValues = z.input<typeof garmentFormSchema>;

/**
 * F's first step (Design 390.1): one pasted link, checked as the save
 * checks it (`productLinkSchema`, the same words F's link field shows on
 * blur) after `withScheme`. An empty box is checked as it is, so Continue
 * asks for a link; "Add by hand" is the way on without one.
 */
export const pasteLinkSchema = z.object({
  productUrl: textUpTo(TYPED_MAX, PRODUCT_LINK_TOO_LONG)
    .transform((value) => withScheme(value) ?? value)
    .pipe(productLinkSchema),
});
