/**
 * The runs that await a verdict: the one definition of the set, its rows
 * and its count, for the feed, the bell and the Terms prompt. A
 * sub-module, so they stay off the parent door (design 240 rule 4).
 */
export {
  countAwaitingVerdict,
  runsAwaitingVerdict,
  runsWithEntry,
} from "./awaiting-verdict";
