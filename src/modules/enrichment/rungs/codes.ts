import {
  MAX_PRODUCT_CODES,
  type ExtractedProduct,
  type ProductCode,
} from "../../../lib/contracts";

/**
 * Product codes and availability, off the payloads the JSON-LD and
 * Shopify rungs already parse (design 364 §4). A GTIN belongs to one size
 * and colour, so every variant's is read and each maps up to the product.
 *
 * Read per value, like the rungs' other fields: a page's JSON is not ours,
 * and one bad code costs only itself.
 */

type Availability = NonNullable<ExtractedProduct["availability"]>;

/**
 * A GTIN as 14 digits, or undefined for anything that is not one: GTIN-8,
 * -12, -13 and -14 are the same number at different lengths, so each is
 * padded to 14 and a UPC on one page finds the EAN on another. The check
 * digit must hold, which is what makes a GTIN safe to trust from any page.
 */
export function gtinOf(raw: unknown): string | undefined {
  const digits = textOf(raw)
    ?.replaceAll(/[\s-]/gu, "")
    .match(/^(?:\d{8}|\d{12,14})$/u)?.[0];
  if (digits === undefined) return;
  const padded = digits.padStart(14, "0");
  return checkDigitOf(padded.slice(0, 13)) === Number(padded[13])
    ? padded
    : undefined;
}

/**
 * GS1's check digit for a GTIN-14's first 13 digits: from the right, the
 * digits are weighted 3, 1, 3, …, which over an odd count of 13 is 3, 1,
 * 3, … from the left too, and the check digit brings the sum to a multiple
 * of ten.
 */
function checkDigitOf(body: string): number {
  let sum = 0;
  let weight = 3;
  for (const digit of body) {
    sum += Number(digit) * weight;
    weight = 4 - weight;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * A style number or SKU as one string: trimmed, inner spaces made one,
 * in upper case, since shops write the same number in either case.
 * Undefined for a blank or one past the contract's length.
 */
export function styleCodeOf(raw: unknown): string | undefined {
  const text = textOf(raw)?.trim().replaceAll(/\s+/gu, " ").toUpperCase();
  return text === undefined || text === "" || text.length > 64
    ? undefined
    : text;
}

/**
 * A string, or a whole number written as one (a GTIN is often published
 * as a number). `Number.isSafeInteger` is false for anything not a number.
 */
function textOf(raw: unknown): string | undefined {
  if (typeof raw === "string") return raw;
  return Number.isSafeInteger(raw) ? String(raw) : undefined;
}

const GTIN_KEYS = ["gtin", "gtin8", "gtin12", "gtin13", "gtin14"];
const STYLE_KEYS = [
  ["mpn", "mpn"],
  ["sku", "sku"],
  ["productGroupID", "group"],
  ["inProductGroupWithID", "group"],
] as const;

/**
 * Every code a schema.org Product or ProductGroup carries: its own, its
 * offers', and each `hasVariant`'s with theirs. Nodes are walked to a
 * fixed depth, so a hostile document costs a bounded read.
 */
export function jsonLdCodes(product: object): ProductCode[] {
  const codes: ProductCode[] = [];
  for (const node of productNodes(product)) {
    for (const key of GTIN_KEYS) {
      const code = gtinOf(Reflect.get(node, key));
      if (code !== undefined) codes.push({ kind: "gtin", code });
    }
    for (const [key, kind] of STYLE_KEYS) {
      const code = styleCodeOf(Reflect.get(node, key));
      if (code !== undefined) codes.push({ kind, code });
    }
  }
  return distinctCodes(codes);
}

/**
 * What a Product's offers say of stock: in stock if any offer is, out of
 * stock if every offer that says says so, and undefined when none says.
 */
export function jsonLdAvailability(product: object): Availability | undefined {
  const said = productNodes(product)
    .filter((node) => node !== product || !hasOffers(node))
    .map((node) => buyableOf(Reflect.get(node, "availability")))
    .filter((buyable) => buyable !== undefined);
  return stockOf(said);
}

function hasOffers(node: object): boolean {
  return Reflect.get(node, "offers") !== undefined;
}

/**
 * The node, its offers (an offer, a list, or an `AggregateOffer`'s own
 * `offers`), and its variants with theirs, three levels at most.
 */
function productNodes(product: object, depth = 0): object[] {
  if (depth > 2) return [];
  const nodes = [product];
  for (const key of ["offers", "hasVariant"]) {
    const children = objectsIn(Reflect.get(product, key));
    for (const child of children) {
      nodes.push(...productNodes(child, depth + 1));
    }
  }
  return nodes;
}

function objectsIn(value: unknown): object[] {
  const list: unknown[] = Array.isArray(value) ? value : [value];
  return list.filter(
    (item): item is object => typeof item === "object" && item !== null,
  );
}

/**
 * The schema.org availability words that mean a runner cannot buy it
 * now; every other word (InStock, PreOrder, BackOrder, LimitedAvailability
 * and the rest) means they can.
 */
const GONE = new Set(["outofstock", "soldout", "discontinued"]);

/**
Whether an availability word says a runner can buy it; undefined for none.
*/
function buyableOf(raw: unknown): boolean | undefined {
  if (typeof raw !== "string") return undefined;
  const cut = Math.max(raw.lastIndexOf("/"), raw.lastIndexOf(":"));
  const word = raw.slice(cut + 1).toLowerCase();
  return word === "" ? undefined : !GONE.has(word);
}

/**
In stock if any offer or variant can be bought; undefined when none said.
*/
function stockOf(said: readonly boolean[]): Availability | undefined {
  if (said.length === 0) return undefined;
  return said.includes(true) ? "in_stock" : "out_of_stock";
}

/**
 * A Shopify product's codes: each variant's `barcode` when it is a GTIN,
 * and its `sku`.
 */
export function shopifyCodes(product: unknown): ProductCode[] {
  const codes: ProductCode[] = [];
  for (const variant of variantsOf(product)) {
    const gtin = gtinOf(Reflect.get(variant, "barcode"));
    if (gtin !== undefined) codes.push({ kind: "gtin", code: gtin });
    const sku = styleCodeOf(Reflect.get(variant, "sku"));
    if (sku !== undefined) codes.push({ kind: "sku", code: sku });
  }
  return distinctCodes(codes);
}

/**
A Shopify product's stock: any variant `available` is in stock.
*/
export function shopifyAvailability(
  product: unknown,
): Availability | undefined {
  const said = variantsOf(product)
    .map((variant): unknown => Reflect.get(variant, "available"))
    .filter((available) => typeof available === "boolean");
  return stockOf(said);
}

function variantsOf(product: unknown): object[] {
  return typeof product === "object" && product !== null
    ? objectsIn(Reflect.get(product, "variants"))
    : [];
}

/**
 * Codes once each, in the order found, and no more than the contract
 * keeps. Empty is no field at all, so a rung with no codes says nothing.
 */
export function distinctCodes(codes: readonly ProductCode[]): ProductCode[] {
  const seen = new Set<string>();
  const kept: ProductCode[] = [];
  for (const code of codes) {
    const key = `${code.kind} ${code.code}`;
    if (seen.has(key) || kept.length === MAX_PRODUCT_CODES) continue;
    seen.add(key);
    kept.push(code);
  }
  return kept;
}
