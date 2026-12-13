import { normalizeIdentity } from "../../../lib/normalize";

/**
 * The cheap closeness of two names (design 364 §5, rule 3): of the shorter
 * name's words, the share the other has too. The shorter, because a
 * retailer's long title ("Graves PX Shell Jacket Men's Black") holds the
 * brand's short name whole, and a share of all the words would call them
 * far apart.
 */
export function nearness(a: string, b: string): number {
  return sharedOf(a, b).ofFewer;
}

/**
 * The words two names share, as a share of the shorter name's
 * (`nearness`) and of both names' words together: the second breaks a
 * tie the first makes when a short name sits whole in several longer
 * ones, so "Rover Tee" is nearer "Rover Tee" than "Rover Tee Long
 * Sleeve". It ranks names as the share of their distinct words would
 * (shared / (all - shared) rises with shared / all), and is read only past
 * `NEAR`, where the names share a word, so it is never 0 / 0.
 */
function sharedOf(a: string, b: string) {
  const left = wordsOf(a);
  const right = wordsOf(b);
  let shared = 0;
  for (const word of left) if (right.has(word)) shared += 1;
  const fewer = Math.min(left.size, right.size);
  return {
    ofFewer: fewer === 0 ? 0 : shared / fewer,
    ofAll: shared / (left.size + right.size),
  };
}

function wordsOf(name: string): ReadonlySet<string> {
  return new Set(
    normalizeIdentity(name)
      .split(" ")
      .filter((word) => word !== ""),
  );
}

/**
 * Closer than this, a product is worth asking the model about; at or
 * under it, none of the brand's is, and the answer is new (rule 3). Over
 * half the shorter name's words: one word in common of two ("Rover Tee",
 * "Van Cortlandt Tee") is a garment word, not a product.
 */
export const NEAR = 0.5;

/**
 * Whether two names are near, by rule 3's measure: past `NEAR`. A page
 * agrees with a product by it, and a code is mapped or matched by it.
 */
export function isNear(a: string, b: string): boolean {
  return nearness(a, b) > NEAR;
}

/**
The most of a brand's products the model is shown (design 364 §5).
*/
export const MAX_CANDIDATES = 8;

export type Candidate = Readonly<{ id: string; name: string; score: number }>;

/**
A product of the brand, with what the model and the log are shown of it.
*/
export type Scored<TProduct> = Readonly<{
  product: TProduct;
  candidate: Candidate;
}>;

/**
 * The brand's products nearest the name, nearest first (then by fewest
 * words apart, then by name, so the model sees the same list for the same
 * catalogue), and only those past `NEAR`.
 */
export function nearest<
  TProduct extends Readonly<{ id: string; name: string }>,
>(name: string, products: readonly TProduct[]): Scored<TProduct>[] {
  return products
    .map((product) => ({ product, shared: sharedOf(name, product.name) }))
    .filter(({ shared }) => shared.ofFewer > NEAR)
    .toSorted(
      (a, b) =>
        b.shared.ofFewer - a.shared.ofFewer ||
        b.shared.ofAll - a.shared.ofAll ||
        a.product.name.localeCompare(b.product.name),
    )
    .slice(0, MAX_CANDIDATES)
    .map(({ product, shared }) => ({
      product,
      candidate: { id: product.id, name: product.name, score: shared.ofFewer },
    }));
}
