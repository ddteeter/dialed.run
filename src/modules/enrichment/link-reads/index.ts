/**
 * A pasted link's read, before anyone has named the product (design 318):
 * the paste's lookup, what a read fills, its consumer, and what a save
 * does with it.
 */
export { useReadOnSave } from "./attach";
export { markReadFailed, processReadJob } from "./consume";
export {
  readProductLink,
  readRowOf,
  startingValuesFor,
  startingValuesForMany,
  type LinkRead,
  type StartingValues,
} from "./reads";
export { readingProductIds } from "./reading";
export type { LinkFill } from "./fill";
export type { ReadState } from "./state";
