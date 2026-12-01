/**
 * The closet's drafts (design 319): a bulk paste of product links, each
 * a draft piece the runner adds or discards. The rest of the closet, and
 * the routes, reach them only through here.
 */
export { draftGarmentInput, pasteDraftsInput } from "./inputs";
export {
  addDraft,
  addFilledDrafts,
  listDrafts,
  pasteDrafts,
  type DraftReads,
} from "./service";
export { assertDrafted, draftOf } from "./view";
