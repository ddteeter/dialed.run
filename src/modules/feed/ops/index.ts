/**
 * Feed's operation surface (design 378, as `closet/ops`): what the web's
 * server functions and the app's `/v1` rows both call.
 */
export { attachContext, prefillForRun, type AttachContext } from "../attach";
export { unitsFor } from "../conditions";
export { garmentBandCountOrNone } from "../consensus";
export {
  attachKit,
  bandSignalsForEntry,
  entryDetailForViewer,
  itemBandWearStat,
  recentRunsInBand,
  UnusablePieceError,
  verdictBandCounts,
} from "../entries";
export { saveVerdict } from "./verdict";
