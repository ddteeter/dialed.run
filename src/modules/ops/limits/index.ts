/**
 * The counters in `rate_limits` (design 261, B12): every limit the app
 * keeps — sends per address, a visitor's form posts, a runner's changes,
 * sign-in tries, enrichment's spend. A floor unit, so any module may
 * import it; it imports no feature module.
 */
export {
  claimEmailSend,
  claimLimit,
  claimRateLimit,
  claimRunnerChange,
  claimSignInTry,
  Counted,
  countLimit,
  countSend,
  countWithin,
  forgetRateLimit,
  forgetSendLimits,
  forgetSignInTries,
  isWithinRateLimit,
  limitAllowed,
  limitClaimOf,
  sendClaimOf,
  spendReceipt,
  sweepRateLimits,
  Uncounted,
  type CountedClaim,
  type Receipt,
  type SendClaim,
  type UncountedReason,
} from "./rate-limit";
