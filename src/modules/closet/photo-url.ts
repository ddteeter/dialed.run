import { garmentVersionId, type PhotoSize } from "../../lib/garment-photo-key";
import type { WardrobeItemRow } from "./service";

/**
 * Where a garment's own photo is served from, or nothing when it has none.
 *
 * A sibling of its own rather than a line in the route, because
 * `server-functions-are-glue` forbids a route choosing anything — and
 * because two screens need the same URL: garment detail renders it, and
 * §AH's shade sampler reads a pixel out of it. A second copy is how one of
 * them ends up pointing at `/full` while the other points at `/card`.
 *
 * Same-origin on purpose: the sampler draws this into a canvas, and a
 * cross-origin image would taint it so `getImageData` throws.
 */
export function photoUrlFor(
  item: Pick<WardrobeItemRow, "id" | "photoKey">,
  // The card the screens draw; the data export links the full size
  // (task 126, ACC-10), which is the most of the photo the app keeps.
  size: PhotoSize = "card",
): string | undefined {
  return item.photoKey === null
    ? undefined
    : servedAt(item.id, item.photoKey, size);
}

/**
A stored photo's address, by its piece and its versioned key.
*/
function servedAt(itemId: string, photoKey: string, size: PhotoSize): string {
  // **Versioned**, because the GET route caches as `immutable`: each
  // upload writes under a new version of the key, and the version rides
  // the URL, so a replaced photo is a new address rather than a stale
  // cache entry. The route ignores the query; only the cache reads it.
  return `/closet/photo/${itemId}/${size}?v=${garmentVersionId(photoKey)}`;
}

/**
 * A garment's stored photo as a screen shows it: where it is served from,
 * and the key that names its version, which Remove sends back so the
 * removal is held to the photo shown (#1407, design 325). Nothing when the
 * piece has no photo.
 */
export function storedPhotoOf(
  item: Pick<WardrobeItemRow, "id" | "photoKey">,
): StoredPhoto | undefined {
  return item.photoKey === null
    ? undefined
    : {
        url: servedAt(item.id, item.photoKey, "card"),
        photoKey: item.photoKey,
      };
}

/**
 * What Edit's band says around a refused photo's reason: for a piece with
 * a photo to keep, round 70's (Design 407) "Photo not changed" and that
 * the old photo stays; for a first photo, which had none to keep, that it
 * was not added and the rest of the edit saved (#2292).
 */
export function refusedPhotoWords(
  stored: StoredPhoto | undefined,
): RefusedPhotoWords {
  return stored === undefined
    ? { kicker: "Photo not added", detail: "Everything else is saved." }
    : { kicker: "Photo not changed", detail: "Your old photo stays." };
}

/**
Edit's refused-photo band, less the reason the refusal brings.
*/
interface RefusedPhotoWords {
  kicker: string;
  detail: string;
}

export interface StoredPhoto {
  url: string;
  photoKey: string;
}

/**
 * Whether a garment's photo is still waiting on screening or a person
 * (R-69, round 27 #21): its owner sees it, nobody else does, and both the
 * detail and the closet tile say so. `ok` is "never screened" from before
 * screening existed and `pass` is cleared, so neither is being checked.
 */
export function isPhotoBeingChecked(
  item: Pick<WardrobeItemRow, "photoKey" | "visibility">,
): boolean {
  return item.photoKey !== null && CHECKING.has(item.visibility);
}

const CHECKING: ReadonlySet<WardrobeItemRow["visibility"]> = new Set([
  "pending",
  "flagged",
  "hidden_pending_review",
]);
