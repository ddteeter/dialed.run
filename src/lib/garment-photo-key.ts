/**
 * The garment's own prefix in R2. Every version of every photo the garment
 * has ever had sits under it, so it is the unit a cleanup works on.
 *
 * In lib because two modules build it and neither may import the other:
 * closet writes under it, and ops drains the outbox that clears it (closet
 * already imports ops, so the reverse would be a cycle).
 *
 * Built from the signed-in runner's own id, never from a stored row, so a
 * cleanup can only ever reach that runner's objects.
 */
export function photoKeyFor(userId: string, itemId: string): string {
  return `${garmentPhotoPrefix(userId)}${itemId}`;
}

/**
 * The root every garment photo sits under, for code that works on the
 * whole family rather than one runner's: the photo backup (design 186).
 */
export const GARMENT_PHOTO_ROOT = "items/";

/**
 * Every garment photo a runner has, under one prefix — what the data
 * export lists (task 126, ACC-10).
 */
export function garmentPhotoPrefix(userId: string): string {
  return `${GARMENT_PHOTO_ROOT}${userId}/`;
}

/**
 * The re-encoded original under one version of a garment's photo.
 *
 * `wardrobe_items.photo_key` names a VERSION — a prefix with the original
 * and every size beneath it — not an object, unlike `entry_photos.photo_key`.
 * Anything that reads the bytes the runner sent goes through this: the
 * upload writes here, the screening sweep reads here, and the data export
 * hands it over. The sweep once fetched the prefix itself, found nothing,
 * and left every garment photo whose first screening failed hidden for
 * good.
 */
export function garmentOriginalKey(versionKey: string): string {
  return `${versionKey}/original.jpg`;
}

/**
 * The three webp sizes the upload derives under every version, smallest
 * first. In lib, beside the key they sit under, because closet writes and
 * serves them while safety's review reads the card and the data export
 * hands over the full size, and neither may import closet's internals.
 */
export const photoSizes = ["thumb", "card", "full"] as const;
export type PhotoSize = (typeof photoSizes)[number];

/**
 * What follows a version's prefix to name one size, `/card.webp`: on its
 * own for a SQL read that appends it to the stored `photo_key`.
 */
export function garmentSizeSuffix(size: PhotoSize): string {
  return `/${size}.webp`;
}

/**
One size of one version of a garment's photo: `items/u/i/01V…/card.webp`.
*/
export function garmentSizeKey(versionKey: string, size: PhotoSize): string {
  return `${versionKey}${garmentSizeSuffix(size)}`;
}

/**
 * The id one version of a garment's photo was minted with — the last
 * segment of `wardrobe_items.photo_key`, a ULID the upload makes, so it
 * also says when the photo was uploaded (D-157, design 167). No column
 * records that time; this segment already does.
 */
export function garmentVersionId(versionKey: string): string {
  return versionKey.slice(versionKey.lastIndexOf("/") + 1);
}
