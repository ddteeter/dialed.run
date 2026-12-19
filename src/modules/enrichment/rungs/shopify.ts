import { z } from "zod";

import type { PageExtractor } from "../../../lib/contracts";
import {
  agreedGender,
  genderNamedBy,
  type ProductGender,
} from "../../../lib/contracts/product-genders";
import { listUpTo, textUpTo } from "../../../lib/sized";
import { MAX_BYTES } from "../bounds";
import { someExtracted, textAt } from "../extracted";
import { parseJson, readPage, type ScriptBlock } from "../html";
import { shopifyAvailability, shopifyCodes } from "./codes";

/**
 * The Shopify rung: the platform's own product JSON, which most themes leave
 * inline in the page.
 *
 * It sits between JSON-LD and Open Graph because it is declared like the
 * first but platform-specific like neither. What it adds over JSON-LD is
 * `vendor` and `product_type` — fields schema.org has no good home for — and
 * `body_html`, which is where composition usually ends up.
 *
 * **No second fetch.** `/products/{handle}.json` would be better structured
 * data, and the packet allows one fetch per job. Whether that trade is worth
 * making is left to the fixture capture (design doc, "Open"), because the
 * answer depends on where composition actually lives on the pages we care
 * about — and it would not improve fetch *reliability* at all, being the same
 * origin behind the same bot protection.
 */

/**
`<script type="application/json" id="ProductJson-…">` — the full product.
*/
const PRODUCT_JSON_ID = "ProductJson";

/**
 * `var meta = {…};` — ShopifyAnalytics, carrying rather less.
 *
 * The opening is a pattern, since this is JavaScript inside a script body,
 * which no HTML tokenizer reads. The blob's end is found by a scan, not by
 * the pattern (SA-M32): the first `};` on the opening's own line, and when
 * that line has none, the search goes on from the next line, so each line
 * is read once however many openings it holds.
 */
const ANALYTICS_OPENING = /var\s+meta\s*=\s*\{/giu;

/**
 * The `{…}` of the first `var meta = {…};` in a script body.
 */
export function analyticsBlob(body: string): string | undefined {
  const opening = new RegExp(ANALYTICS_OPENING);
  for (
    let match = opening.exec(body);
    match !== null;
    match = opening.exec(body)
  ) {
    const start = match.index + match[0].length - 1;
    const newline = body.indexOf("\n", start);
    const lineEnd = newline === -1 ? body.length : newline;
    const close = body.slice(start, lineEnd).indexOf("};");
    if (close !== -1) return body.slice(start, start + close + 1);
    opening.lastIndex = lineEnd;
  }
  return undefined;
}

/**
The product object, wherever the theme put it.
*/
const analyticsMeta = z.object({ product: z.unknown() });

function isProductJson(script: ScriptBlock): boolean {
  return script.attribs.id?.startsWith(PRODUCT_JSON_ID) ?? false;
}

function productFrom(html: string): unknown {
  const { scripts } = readPage(html);
  const inline = scripts.find((script) => isProductJson(script));
  if (inline !== undefined) return parseJson(inline.body);

  // The analytics path is a parse rather than three guards. Checking the blob
  // was found, then that it parsed, then that the result is a non-null
  // object, is three branches of which only the middle is reachable —
  // `parseJson` already answers the others by failing. `String()` makes a
  // missing blob unparseable text, and zod makes "not an object" a failed
  // parse, so only the reachable case is written down.
  const blob = scripts
    .map((script) => analyticsBlob(script.body))
    .find((match) => match !== undefined);
  const meta = analyticsMeta.safeParse(parseJson(String(blob)));
  return meta.success ? meta.data.product : undefined;
}

export const shopifyExtractor: PageExtractor = {
  rung: "shopify",
  extract(_url, html) {
    // Per field, like the JSON-LD rung and for the same reason: a shop
    // publishing `title: 42` must not cost us its vendor and description.
    // A zod object over the whole payload would have, and it also read as a
    // near-copy of the garment contract to the clone detector while being a
    // different idea entirely.
    const product = productFrom(html);
    const codes = shopifyCodes(product);

    return someExtracted({
      name: textAt(product, "title"),
      brand: textAt(product, "vendor"),
      categoryHint: textAt(product, "product_type") ?? textAt(product, "type"),
      imageUrl: textAt(product, "featured_image"),
      codes: codes.length > 0 ? codes : undefined,
      availability: shopifyAvailability(product),
      gender: tagsGender(product),
    });
  },
};

/**
 * The longest a Shopify tag is, on every plan (Shopify's help center,
 * "Tags": up to 255 characters).
 */
export const TAG_MAX = 255;

/**
 * The most tags a product's list is read with: forty times the 250 every
 * plan but Plus holds a product to (Shopify's help center, "Tags"). Plus
 * sets no limit, and a list longer than this is read as no tags, which
 * leaves the product type's gender.
 */
export const TAGS_MAX = 10_000;

/**
 * A tag, or the product type, as the rung reads it for a gender: text no
 * longer than any tag Shopify keeps. Anything else names nothing.
 */
function tagSchema() {
  return textUpTo(TAG_MAX).optional().catch(undefined);
}

/**
 * A product with tags: a list, or one comma-separated string in older
 * themes. Built on call, as the rung reads it. A tag that is not text, or
 * longer than any tag Shopify keeps, names nothing and is passed over, in
 * a list or in a comma list alike.
 */
function taggedSchema() {
  const tag = tagSchema();
  const commaList = textUpTo(MAX_BYTES).transform((list) =>
    list.split(",").map((piece) => tag.parse(piece)),
  );
  const tags = z.union([listUpTo(tag, TAGS_MAX), commaList]);
  return z.object({ tags });
}

/**
 * The gender a Shopify product's tags and product type name (design 369
 * §2): each tag a gender word ("Mens", "Women's"), or a type led or ended
 * by one ("Women's Tops"). Tags that name two genders name none. A type
 * longer than a tag names nothing, as a tag that long does.
 */
export function tagsGender(product: unknown): ProductGender | undefined {
  const tagged = taggedSchema().safeParse(product);
  const type = tagSchema().parse(textAt(product, "product_type"));
  // Tags of no shape, or none, leave the type alone.
  const texts = tagged.success ? [...tagged.data.tags, type] : [type];
  return agreedGender(
    texts.map((text) =>
      typeof text === "string" ? genderNamedBy(text) : undefined,
    ),
  );
}
