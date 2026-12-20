/**
 * The closet's operation surface (design 374; the owner's ruling on #1910):
 * what the web's server functions and the app's `/v1` rows both call, so
 * the two cannot answer differently.
 */
export { getItemDetailWithPairs, listItems } from "./reads";
export { getItemPhotoObject } from "./photo";
