/**
 * Feed's operation surface (design 378, as `closet/ops`): what the web's
 * server functions and the app's `/v1` rows both call.
 */
export { attachContext, prefillForRun, type AttachContext } from "../attach";
export { unitsFor } from "../conditions";
export {
  compactConditions,
  conditionsHome,
  type ConsensusResult,
  consensusAt,
  garmentBandCountOrNone,
  summarySentence,
  withShares,
} from "../consensus";
export {
  attachKit,
  bandSignalsForEntry,
  entryDetailForViewer,
  itemBandWearStat,
  kitPhotoKey,
  photoResponse,
  recentRunsInBand,
  UnusablePieceError,
  verdictBandCounts,
} from "../entries";
export { followingFeed, type FeedItem as FeedEntry } from "../following";
export { saveVerdict } from "./verdict";
