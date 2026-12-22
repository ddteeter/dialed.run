/**
 * The door of `feed/consensus` (design 240, 249): the names the rest of
 * `feed` and `src/server.ts` import from it.
 */
export { summarySentence, withShares } from "./bar-share";
export { compactConditions } from "./compact-conditions";
export type { CompactConditions } from "./compact-conditions";
export { conditionsHome } from "./home";
export { consensusAt, yourConditionsConsensus } from "./consensus";
export type { ConsensusResult, WindowDays } from "./consensus";
export {
  bandsAscending,
  tallyJudged,
  type CoverageBand,
  verdictsIn,
} from "./coverage";
export { garmentBandCountOrNone, garmentBandsInput } from "./garment-bands";
export { countedVerdictsOf, coverageLadder } from "./ladder-read";
