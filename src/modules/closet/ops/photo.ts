/**
 * A piece's stored photo, as the web's photo route and the app's
 * `/v1/closet/pieces/{pieceId}/photos/{size}` both serve it (design 374):
 * each is its gate and one call to `itemPhotoResponse`.
 */
import type { drizzle } from "drizzle-orm/d1";

import { env } from "../../../env";
import { garmentSizeKey } from "../../../lib/garment-photo-key";
import { isPhotoSize, unquoteEtag } from "../photos";
import { NotFoundError } from "../../../lib/errors";
import { getOwnedItem } from "../service";

type Db = ReturnType<typeof drizzle>;

/**
 * The stored object, or a bodyless hit when the caller already has this
 * exact version.
 *
 * `onlyIf` hands the conditional request to R2 itself: on an etag match it
 * returns metadata with no `body`, so the bytes are never read out of
 * storage or streamed back. Repeat views of a wardrobe grid are the common
 * case — several photos, revisited constantly — and this is what makes
 * serving them through the Worker cheap rather than merely correct.
 */
export async function getItemPhotoObject(
  db: Db,
  userId: string,
  itemId: string,
  size: string,
  ifNoneMatch?: string | null,
): Promise<R2Object | R2ObjectBody | undefined> {
  const item = await getOwnedItem(db, userId, itemId);
  if (item.photoKey === null || !isPhotoSize(size)) return undefined;
  const key = garmentSizeKey(item.photoKey, size);
  const conditionalEtag = unquoteEtag(ifNoneMatch);
  const object =
    // Equivalent mutant: R2 treats `etagDoesNotMatch: undefined` as no
    // condition at all, so both arms answer the same for a caller that
    // sent no usable header. The branch is here to say so out loud.
    // Stryker disable next-line ConditionalExpression
    conditionalEtag === undefined
      ? await env.MEDIA.get(key)
      : await env.MEDIA.get(key, {
          onlyIf: { etagDoesNotMatch: conditionalEtag },
        });
  return object ?? undefined;
}

/**
 * The photo as both callers serve it: its stored headers and `ETag`,
 * cached as `private` and `immutable` (its address carries its version),
 * and a 304 with no body when R2 read none. Nothing for a piece that is
 * not the runner's, or that has no photo at `size`: the two answer alike,
 * so a piece's existence never leaks.
 */
export async function itemPhotoResponse(
  db: Db,
  userId: string,
  itemId: string,
  size: string,
  ifNoneMatch?: string | null,
): Promise<Response | undefined> {
  let object: R2Object | R2ObjectBody | undefined;
  try {
    object = await getItemPhotoObject(db, userId, itemId, size, ifNoneMatch);
  } catch (error) {
    if (error instanceof NotFoundError) return undefined;
    throw error;
  }
  if (object === undefined) return undefined;
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set("cache-control", "private, max-age=31536000, immutable");
  return "body" in object
    ? new Response(object.body, { headers })
    : new Response(undefined, { status: 304, headers });
}
