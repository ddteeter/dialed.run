/**
 * What each field the model is asked for means, carried on the request's
 * JSON Schema as its `description` (design 318). Measured: the eval's
 * arms were given exactly these (`eval/arms/contract.ts` reads them from
 * here), so production asks what the eval scored.
 *
 * `name` asks for the brand's name of the product (design 364 §6), not
 * the page's title, which a shop frames with its own name and a colour.
 *
 * The fabric classes are the owner's (2026-12-01): judged from the stated
 * fibres at 70%, as `docs/contracts.md` records beside the enum.
 */
export const FIELD_GUIDE = {
  name: "The product's name as its brand names it, without the brand, the shop or the colour. Keep a gender word (Men's, Women's): it can be a different product.",
  brand: "The brand that makes the product.",
  categoryHint: "What kind of garment the product is.",
  type: "The garment's shape. Null if none of the options fits the product.",
  layer:
    "For tops and bottoms only: base (worn next to the skin), mid (an insulating layer worn over a base), outer (a shell or jacket worn over everything else). Null for other garments, or when the page does not make it clear.",
  weight:
    "The garment's weight class, only when the page states one (lightweight, midweight, heavyweight, or a synonym). Null otherwise.",
  fabric:
    "The main fabric's class, judged from the fibres the page states: merino (merino or other wool is at least 70% of the main fabric), synthetic (synthetic fibres at least 70%), cotton (cotton at least 70%), down (insulated with down), blend (no class reaches 70%). Null if the page states no fibres.",
  windResistant:
    "True if the page says the garment blocks or resists wind; false only if the page says it does not. Null if the page does not say.",
  waterResistant:
    "True if the page says the garment is waterproof, water-resistant or water-repellent (DWR); false only if the page says it is not. Null if the page does not say.",
  fabricComposition:
    "The fibre composition as the page states it. verbatim is copied from the page exactly, character for character; parts split it by garment part.",
  imageUrl: "The product's main image, as the page gives it. Null if none.",
} as const;
