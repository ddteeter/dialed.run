/**
 * The counters in `rate_limits` (design 261, B12): every limit the app
 * keeps — sends per address, a visitor's form posts, a runner's changes,
 * sign-in tries, enrichment's spend. A floor unit, so any module may
 * import it; it imports no feature module.
 */
export {
  checkReceipt,
  claimEmailSend,
  claimLimit,
  claimRateLimit,
  claimRunnerChange,
  claimSignInTry,
  countInBatch,
  countInBatchWhere,
  countLimit,
  countSend,
  countWithin,
  forgetRateLimit,
  forgetSendLimits,
  forgetSignInTries,
  isWithinRateLimit,
  limitAllowed,
  limitClaimOf,
  LimitsPosture,
  sendClaimOf,
  spendReceipt,
  sweepRateLimits,
  Uncounted,
  type Receipt,
  type ReceiptFor,
  type SendClaim,
} from "./rate-limit";
