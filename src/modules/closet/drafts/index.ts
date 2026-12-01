/**
 * The closet's drafts (design 319): a bulk paste of product links, each
 * a draft piece the runner adds or discards. The rest of the closet, and
 * the routes, reach them only through here.
 */
export { linesOf, PASTE_LINK_CAP, type PastedLines } from "./lines";
export {
  addDraft,
  addFilledDrafts,
  deleteDraft,
  listDrafts,
  OPEN_DRAFTS_CAP,
  pasteDrafts,
  type DraftReads,
  type DraftRow,
  type DraftState,
  type PasteOutcome,
} from "./service";
