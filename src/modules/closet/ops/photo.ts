/**
 * A piece's stored photo, as the web's photo route and the app's
 * `/v1/closet/pieces/{pieceId}/photos/{size}` both serve it (design 374):
 * each is its gate and one call to `itemPhotoResponse`.
 */
import type { drizzle } from "drizzle-orm/d1";

import { env } from "../../../env";
import {
  garmentSizeKey,
  garmentVersionId,
} from "../../../lib/garment-photo-key";
import { isPhotoSize } from "../photos";
import { NotFoundError } from "../../../lib/errors";
import { getOwnedItem } from "../service";

type Db = ReturnType<typeof drizzle>;

/**
A stored photo, and the version its address names.
*/
interface Stored {
  readonly object: R2Object | R2ObjectBody;
  readonly version: string;
}

/**
 * The stored object at `size` of the runner's piece, with its version, or
 * nothing for a piece that has no photo or a size the web never serves.
 *
 * `onlyIf` hands the request's own `If-None-Match` to R2, which reads it
 * as HTTP does (a list, `*`, a weak tag): on a match it returns metadata
 * with no `body`, so the bytes are never read out of storage or streamed
 * back. Repeat views of a wardrobe grid are the common case, and this is
 * what makes serving them through the Worker cheap rather than merely
 * correct.
 */
async function storedPhoto(
  db: Db,
  userId: string,
  itemId: string,
  size: string,
  ifNoneMatch: string | null | undefined,
): Promise<Stored | undefined> {
  const item = await getOwnedItem(db, userId, itemId);
  if (item.photoKey === null || !isPhotoSize(size)) return undefined;
  const object = await env.MEDIA.get(garmentSizeKey(item.photoKey, size), {
    onlyIf: new Headers(
      ifNoneMatch === null || ifNoneMatch === undefined
        ? undefined
        : { "if-none-match": ifNoneMatch },
    ),
  });
  return object === null
    ? undefined
    : { object, version: garmentVersionId(item.photoKey) };
}

/**
The stored object alone, as `storedPhoto` finds it.
*/
export async function getItemPhotoObject(
  db: Db,
  userId: string,
  itemId: string,
  size: string,
  ifNoneMatch?: string | null,
): Promise<R2Object | R2ObjectBody | undefined> {
  const stored = await storedPhoto(db, userId, itemId, size, ifNoneMatch);
  return stored?.object;
}

/**
 * The photo as both callers serve it: its stored headers and `ETag`, and
 * a 304 with no body when R2 read none. Cached as `private` and
 * `immutable` for a year only when `version` (the address's `v`) is the
 * stored one: an address with no version, or an old one, is revalidated
 * every time, so a replaced photo is never kept under it. Nothing for a
 * piece that is not the runner's, or that has no photo at `size`: the
 * two answer alike, so a piece's existence never leaks.
 */
export async function itemPhotoResponse(
  db: Db,
  userId: string,
  itemId: string,
  size: string,
  ifNoneMatch: string | null | undefined,
  version: string | null | undefined,
): Promise<Response | undefined> {
  let stored: Stored | undefined;
  try {
    stored = await storedPhoto(db, userId, itemId, size, ifNoneMatch);
  } catch (error) {
    if (error instanceof NotFoundError) return undefined;
    throw error;
  }
  if (stored === undefined) return undefined;
  const { object } = stored;
  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set("etag", object.httpEtag);
  headers.set(
    "cache-control",
    version === stored.version
      ? "private, max-age=31536000, immutable"
      : "private, no-cache",
  );
  return "body" in object
    ? new Response(object.body, { headers })
    : new Response(undefined, { status: 304, headers });
}
