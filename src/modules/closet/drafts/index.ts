/**
 * The closet's drafts (design 319): a bulk paste of product links, each
 * a draft piece the runner adds or discards. The rest of the closet, and
 * the routes, reach them only through here.
 */
export { draftGarmentInput, draftIdInput, pasteDraftsInput } from "./inputs";
export {
  addDraft,
  addFilledDrafts,
  deleteDraft,
  draftCount,
  listDrafts,
  pasteDrafts,
  readWaitingDrafts,
  type DraftList,
  type DraftReads,
} from "./service";
export { draftOrBack } from "./view";
