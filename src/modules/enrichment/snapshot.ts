import type { drizzle } from "drizzle-orm/d1";

import { productSnapshots } from "../../db/schema-core";
import { env } from "../../env";
import { newUlid } from "../../lib/ids";

type Db = ReturnType<typeof drizzle>;

/**
The rungs a snapshot can record, read from the column rather than restated.
*/
type SnapshotRung = typeof productSnapshots.$inferInsert.rung;

/**
 * Permanent storage for the page a product was extracted from.
 *
 * **Retention-first, and the ordering carries the whole argument (D-31).**
 * Links rot; snapshots do not. Extraction improves — a better parser, a
 * better model — and every improvement is retroactive only over pages we
 * actually kept. So the bytes are written *before* anything tries to
 * understand them: a parser that throws, or a rung that returns nonsense,
 * must not be able to cost us the page.
 *
 * `MEDIA` is the no-expiry bucket, which is the right one here for the same
 * reason.
 */
export function snapshotKey(productId: string, fetchedAt: number): string {
  return `products/${productId}/snapshot-${String(fetchedAt)}.html`;
}

/**
 * Put the page in R2. Called before parsing, and returns the key the row
 * will point at.
 */
export async function putSnapshot(
  productId: string,
  html: string,
  fetchedAt: number,
): Promise<string> {
  return putPage(snapshotKey(productId, fetchedAt), html);
}

/**
 * Where a link's read keeps the page it read (design 318), before any
 * product is named: its own prefix, so nothing that walks a product's
 * pages finds it, and a save that names the product records this key
 * against it rather than storing the page again.
 */
export function readSnapshotKey(readId: string, fetchedAt: number): string {
  return `link-reads/${readId}/snapshot-${String(fetchedAt)}.html`;
}

/**
The page at `key` in R2, and the key back.
*/
export async function putPage(key: string, html: string): Promise<string> {
  // Kept as text, not as a page (SA-M7): it is read back only as a string
  // (`readSnapshot`), so nothing gains from a type a browser renders.
  await env.MEDIA.put(key, html, {
    httpMetadata: { contentType: "text/plain; charset=utf-8" },
  });
  return key;
}

/**
 * Record the snapshot as soon as the page is stored, before the ladder
 * runs: the caller passes the rung it has so far, and `extractFrom` in
 * `consume.ts` sets the rung that won once the ladder has run.
 *
 * **Two writes that cannot be atomic**, and deliberately so — nothing spans
 * R2 and D1 (law 8c). The order is the one that fails safely: an object with
 * no row is invisible but recoverable, where a row pointing at an object
 * that was never written is a snapshot that lies about existing, and
 * `reextract` would break on it. `feed/entries/photos.ts` makes the same trade for
 * the same reason.
 *
 * The residue is an orphaned object when D1 fails between the two. `MEDIA`
 * has no expiry, so it is permanent — the same cost R-27 already records for
 * entry photos, and it is storage rather than correctness.
 */
export async function recordSnapshot(
  database: Db,
  input: {
    productId: string;
    url: string;
    r2Key: string;
    rung: SnapshotRung;
    fetchedAt: number;
  },
): Promise<string> {
  const id = newUlid();
  await database
    .insert(productSnapshots)
    .values({ id, ...input, url: snapshotAddress(input.url) });
  return id;
}

/**
 * The page's address as the row keeps it: its origin and path, never its
 * query or fragment. A rung reads the page, not its address.
 */
function snapshotAddress(url: string): string {
  const parsed = new URL(url);
  return parsed.origin + parsed.pathname;
}

/**
 * The page a snapshot row points at, or nothing when the object is missing.
 *
 * Missing is a real case rather than a corruption to throw on: the row is
 * written after the object, so a row with no object means the put failed
 * *after* the row existed — which cannot happen in this module's order — or
 * that someone emptied the bucket. Either way the caller refetches.
 */
export async function readSnapshot(r2Key: string): Promise<string | undefined> {
  const object = await env.MEDIA.get(r2Key);
  return object === null ? undefined : object.text();
}
