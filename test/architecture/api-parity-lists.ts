/**
 * The parity gate's table (design 370, #1797): where each server function
 * stands against the app's API. `./api-parity.test.ts` holds it to the
 * source tree both ways. A server function is mirrored by an operation
 * (`OPERATION_MIRRORS`) or it has one row in `PLACES`, never both.
 *
 * **The classing rule (owner, 2026-12-11):** whatever a signed-in runner
 * does on the web is an app operation; Desk screens are excluded; pages
 * reached only from an email link stay on the web; API-token management
 * stays on the web. Choosing a new function's place is a product call:
 * when the rule does not settle it, ask.
 *
 * Beside the test, not in `src/modules/api`: this is data about the
 * source tree, and nothing the Worker ships reads it. Names are
 * `verification-class`'s (`closet/functions.ts listItemsFn`).
 */

/**
 * Where a server function with no operation stands: `pending`, an app
 * operation not built yet; the Desk's; something the web alone does, and
 * why; or something the app has another thing in place of, and what.
 */
export type Place =
  | "pending"
  | "desk"
  | { readonly webOnly: string }
  | { readonly replaced: string };

const EMAIL_LINK = "an email link's landing, which opens in the browser";
const FIXED_PAGE = "a page of fixed words, which the app opens in the browser";
const SIGNED_OUT_PAGE = "a signed-out link opens the web page";
const TOKENS = "API tokens are managed on the web (owner, 2026-12-11)";
const STRAVA = "Strava is connected and disconnected on the web";
const GARMIN = "Garmin import is on the web";
const TAKEDOWN = "the takedown form is for anyone, account or not, on the web";
const APP_ATTEST = "the app proves itself with App Attest, not Turnstile";
const EXPORT = "the data export downloads in the browser, from a signed link";
const ACCESS_REQUEST =
  "the marketing site's request-access form, for someone with no account";
const APP_AUTH = "the app signs in through /v1/auth/*, on its own instance";
const BROWSER_REPORT = "a browser's report of its own CSP; the app has none";
const STRAVA_WEBHOOK =
  "Strava's handshake and webhook: a machine, not a runner";
const APP_METRICS =
  "the app hands MetricKit's summaries to POST /v1/metrics (API-11b)";
const LINK_PREVIEW = "a link preview's card, fetched by whoever unfurls a link";
const SHOP_LINK = "a shop link, which the app opens in the browser";

/**
 * One row per server function, and per route handler, no operation
 * mirrors yet. The `pending`
 * rows only shrink: a row leaves when an operation mirrors its function,
 * and the test pins their count.
 */
export const PLACES: Readonly<Record<string, Place>> = {
  // ---- account
  "account/functions.ts acceptTermsFn": "pending",
  "account/functions.ts accessDeskQuery": "desk",
  "account/functions.ts accountPageQuery": "pending",
  "account/functions.ts claimUsernameFn": "pending",
  "account/functions.ts confirmAccessFn": { webOnly: EMAIL_LINK },
  "account/functions.ts confirmDeletionLinkFn": { webOnly: EMAIL_LINK },
  "account/functions.ts confirmEmailFn": { webOnly: EMAIL_LINK },
  "account/functions.ts createInviteCodeFn": "desk",
  "account/functions.ts declineRequestFn": "desk",
  "account/functions.ts howItWorksPageQuery": { webOnly: FIXED_PAGE },
  "account/functions.ts inviteFromRequestFn": "desk",
  "account/functions.ts keepAccountFn": "pending",
  "account/functions.ts keepPlaceholderFn": "pending",
  "account/functions.ts leavingQuery": "pending",
  "account/functions.ts legalPageQuery": { webOnly: FIXED_PAGE },
  "account/functions.ts openSourcePageQuery": { webOnly: FIXED_PAGE },
  "account/functions.ts ownThemeQuery": "pending",
  "account/functions.ts readDeletionLinkFn": { webOnly: EMAIL_LINK },
  "account/functions.ts readEmailLinkFn": { webOnly: EMAIL_LINK },
  "account/functions.ts renameNoticeQuery": "pending",
  "account/functions.ts requestAccessFn": "pending",
  "account/functions.ts requestDeletionFn": "pending",
  "account/functions.ts requestEmailChangeFn": "pending",
  "account/functions.ts requestExportFn": "pending",
  "account/functions.ts resendConfirmationFn": "pending",
  "account/functions.ts restoreInviteCodeFn": "desk",
  "account/functions.ts revokeInviteCodeFn": "desk",
  "account/functions.ts setThemeFn": "pending",
  "account/functions.ts signUpPlaceQuery": "pending",
  "account/functions.ts termsPromptQuery": "pending",
  "account/functions.ts turnstileSiteKeyQuery": { replaced: APP_ATTEST },
  "account/functions.ts usernameQuery": "pending",
  // ---- auth
  "auth/functions.ts apiTokensQuery": { webOnly: TOKENS },
  "auth/functions.ts changeCredentialFn": "pending",
  "auth/functions.ts createApiTokenFn": { webOnly: TOKENS },
  "auth/functions.ts revokeApiTokenFn": { webOnly: TOKENS },
  "auth/functions.ts sendTokenLinkFn": { webOnly: TOKENS },
  "auth/functions.ts tokenLinkQuery": { webOnly: TOKENS },
  // ---- call
  // ---- closet
  "closet/functions.ts addDraftFn": "pending",
  "closet/functions.ts addFilledDraftsFn": "pending",
  "closet/functions.ts addFromTapListFn": "pending",
  "closet/functions.ts closetNearbyFn": "pending",
  "closet/functions.ts deleteItemFn": "pending",
  "closet/functions.ts draftCountFn": "pending",
  "closet/functions.ts getDraftFn": "pending",
  "closet/functions.ts listDraftsFn": "pending",
  "closet/functions.ts pasteDraftsFn": "pending",
  "closet/functions.ts readWaitingDraftsFn": "pending",
  "closet/functions.ts removeDraftFn": "pending",
  "closet/functions.ts removePhotoFn": "pending",
  "closet/functions.ts retireItemFn": "pending",
  "closet/functions.ts unretireItemFn": "pending",
  "closet/functions.ts updateItemFn": "pending",
  "closet/functions.ts uploadPhotoFn": "pending",
  // ---- email
  "email/functions.ts notificationSettingsQuery": "pending",
  "email/functions.ts resubscribeFn": { webOnly: EMAIL_LINK },
  "email/functions.ts saveNotificationSettingsFn": "pending",
  "email/functions.ts unsubscribeFn": { webOnly: EMAIL_LINK },
  "email/functions.ts unsubscribeLinkQuery": { webOnly: EMAIL_LINK },
  // ---- enrichment
  // ---- feed
  "feed/functions.ts caseOverDeleteAction": "desk",
  "feed/functions.ts changePiecesAction": "pending",
  "feed/functions.ts decideGarmentMatchAction": "desk",
  "feed/functions.ts decideRemovalRequestAction": "desk",
  "feed/functions.ts decideReviewAction": "desk",
  "feed/functions.ts deleteEntryPhotoAction": "pending",
  "feed/functions.ts followAction": "pending",
  "feed/functions.ts judgeBacklogKitAction": "pending",
  "feed/functions.ts ownProfileQuery": "pending",
  "feed/functions.ts piecesContextQuery": "pending",
  "feed/functions.ts profileAtHandleQuery": "pending",
  "feed/functions.ts publicKitQuery": { webOnly: SIGNED_OUT_PAGE },
  "feed/functions.ts publicProfileQuery": { webOnly: SIGNED_OUT_PAGE },
  "feed/functions.ts recordVerdictPromptedAction": "pending",
  "feed/functions.ts retractEntryAction": "pending",
  "feed/functions.ts runnerHandleQuery": "pending",
  "feed/functions.ts saveBacklogRowAction": "pending",
  "feed/functions.ts searchQuery": "pending",
  "feed/functions.ts setUsefulAction": "pending",
  "feed/functions.ts shouldPromptForVerdictQuery": "pending",
  "feed/functions.ts takedownAction": "desk",
  "feed/functions.ts unfollowAction": "pending",
  "feed/functions.ts unjudgedRunCountQuery": "pending",
  "feed/functions.ts uploadPhotoAction": "pending",
  "feed/functions.ts verdictBacklogQuery": "pending",
  // ---- notifications
  "notifications/functions.ts bellStateFn": "pending",
  "notifications/functions.ts listNotificationsFn": "pending",
  "notifications/functions.ts markAllNotificationsReadFn": "pending",
  // ---- onboarding
  "onboarding/functions.ts completeOnboardingFn": "pending",
  "onboarding/functions.ts isPrivacyReviewDueQuery": "pending",
  "onboarding/functions.ts localeUnitsQuery": "pending",
  "onboarding/functions.ts lookUpCityFn": "pending",
  "onboarding/functions.ts markPrivacySeenFn": "pending",
  "onboarding/functions.ts nameGarmentFn": "pending",
  "onboarding/functions.ts namingOfferQuery": "pending",
  "onboarding/functions.ts namingSuggestionsQuery": "pending",
  "onboarding/functions.ts saveCalibrationFn": "pending",
  "onboarding/functions.ts saveConditionsCityAction": "pending",
  "onboarding/functions.ts saveSharingFn": "pending",
  "onboarding/functions.ts saveUnitsFn": "pending",
  "onboarding/functions.ts setCountInTotalsFn": "pending",
  "onboarding/functions.ts setPublicProfileFn": "pending",
  "onboarding/functions.ts settingsQuery": "pending",
  "onboarding/functions.ts starterListQuery": "pending",
  // ---- ops
  "ops/functions.ts deskAccessQuery": "desk",
  "ops/functions.ts deskGaveUpQuery": "desk",
  "ops/functions.ts deskTodayQuery": "desk",
  "ops/functions.ts dropGaveUpAction": "desk",
  "ops/functions.ts retryGaveUpAction": "desk",
  // ---- products
  "products/functions.ts applyCorrectionFn": "desk",
  "products/functions.ts correctionContextFn": "pending",
  "products/functions.ts declineCorrectionFn": "desk",
  "products/functions.ts deskCorrectionsQuery": "desk",
  "products/functions.ts fileCorrectionFn": "pending",
  "products/functions.ts searchBrandsFn": "pending",
  // ---- runs
  "runs/functions.ts completeStravaConnectFn": { webOnly: STRAVA },
  "runs/functions.ts deleteRunFn": "pending",
  "runs/functions.ts didRetryRunWeatherFn": "pending",
  "runs/functions.ts didSetRunConditionsFn": "pending",
  "runs/functions.ts disconnectStravaFn": { webOnly: STRAVA },
  "runs/functions.ts getGarminPickerFn": { webOnly: GARMIN },
  "runs/functions.ts getImportOutcomeFn": "pending",
  "runs/functions.ts getStravaStatusFn": "pending",
  "runs/functions.ts importGarminActivityFn": { webOnly: GARMIN },
  "runs/functions.ts isGarminImportEnabledFn": { webOnly: GARMIN },
  "runs/functions.ts listRunSummariesFn": "pending",
  "runs/functions.ts retimeRunFn": "pending",
  "runs/functions.ts startFileImport": "pending",
  "runs/functions.ts submitManualRun": "pending",
  // ---- safety
  "safety/functions.ts banUserAction": "desk",
  "safety/functions.ts blockRunnerAction": "pending",
  "safety/functions.ts blockTakedownRequesterAction": "desk",
  "safety/functions.ts blockedCountQuery": "pending",
  "safety/functions.ts blockedRunnersQuery": "pending",
  "safety/functions.ts caseOverRestoreAction": "desk",
  "safety/functions.ts confirmTakedownFn": { webOnly: TAKEDOWN },
  "safety/functions.ts counterNoticeAction": "desk",
  "safety/functions.ts courtActionAction": "desk",
  "safety/functions.ts denyDomainAction": "desk",
  "safety/functions.ts deskDomainsQuery": "desk",
  "safety/functions.ts deskDuplicatesQuery": "desk",
  "safety/functions.ts deskKitQuery": "desk",
  "safety/functions.ts deskRunnersQuery": "desk",
  "safety/functions.ts fileReportAction": "pending",
  "safety/functions.ts forceRenameAction": "desk",
  "safety/functions.ts keepAccountAction": "desk",
  "safety/functions.ts recordNcmecReportAction": "desk",
  "safety/functions.ts releaseHoldsAction": "desk",
  "safety/functions.ts reportersAction": "desk",
  "safety/functions.ts reviewHandleAction": "desk",
  "safety/functions.ts reviewQueueQuery": "desk",
  "safety/functions.ts sendDeletionLinkAction": "desk",
  "safety/functions.ts takedownRequestFn": { webOnly: TAKEDOWN },
  "safety/functions.ts unbanUserAction": "desk",
  "safety/functions.ts unblockRunnerAction": "pending",
  "safety/functions.ts unblockTakedownRequesterAction": "desk",
  "safety/functions.ts undenyDomainAction": "desk",

  // ---- route handlers (design 374 §B1): `verification-class`'s names
  "routes/account/export.$token.ts GET": { webOnly: EXPORT },
  "routes/account/unsubscribe.tsx POST": { webOnly: EMAIL_LINK },
  "routes/api/access-requests.ts POST": { webOnly: ACCESS_REQUEST },
  "routes/api/auth/$.ts GET": { replaced: APP_AUTH },
  "routes/api/auth/$.ts POST": { replaced: APP_AUTH },
  "routes/api/csp-report.ts POST": { webOnly: BROWSER_REPORT },
  "routes/api/health.ts GET": "desk",
  "routes/api/strava.$key.ts GET": { webOnly: STRAVA_WEBHOOK },
  "routes/api/strava.$key.ts POST": { webOnly: STRAVA_WEBHOOK },
  "routes/api/vitals.ts POST": { replaced: APP_METRICS },
  "routes/desk/review-photo.$.tsx GET": "desk",
  "routes/og/default.ts GET": { webOnly: LINK_PREVIEW },
  "routes/og/kit.$entryId.ts GET": { webOnly: LINK_PREVIEW },
  "routes/out/$ref.ts GET": { webOnly: SHOP_LINK },
  "routes/runs/strava-connect.ts GET": { webOnly: STRAVA },
};

/**
 * Set when the last module's operations land (#765): from then on no row
 * is `pending`, and a new server function arrives with its operation or
 * its exclusion.
 */
export const IS_PARITY_COMPLETE = false;

/**
 * What an operation stands for on the web: the server functions it
 * mirrors, or why it mirrors none. Here until an operation's row carries
 * it (#765).
 */
export type Mirror =
  | {
      readonly mirrors: readonly [string, ...string[]];
      /**
       * Why its functions cannot share a body with the row, which
       * `ops-are-shared` otherwise holds them to (design 374 §B2). Only
       * shrinks.
       */
      readonly answersApart?: string;
    }
  | { readonly mirrorsNone: string };

/**
 * A personal token's reads are a runner's own data for their own tools:
 * they take a `drn_` token, never the app's session, so they bring no
 * server function to the app.
 */
const TOKEN_READ =
  "a personal token's read, which the app's session never reaches";

/**
 * The web signs in and out through Better Auth's own endpoints, called
 * from the browser, not through a server function.
 */
const BETTER_AUTH_DIRECT =
  "Better Auth's own endpoint on the web, which no server function wraps";

export const OPERATION_MIRRORS: Readonly<Record<string, Mirror>> = {
  meta: { mirrorsNone: "the API's own version, which the web has no use for" },
  pieces: { mirrorsNone: TOKEN_READ },
  piece: { mirrorsNone: TOKEN_READ },
  pieceRuns: { mirrorsNone: TOKEN_READ },
  runs: { mirrorsNone: TOKEN_READ },
  bands: { mirrorsNone: TOKEN_READ },
  "sign-in": { mirrorsNone: BETTER_AUTH_DIRECT },
  "sign-out": { mirrorsNone: BETTER_AUTH_DIRECT },
  // What the app asks at launch (design 378).
  account: { mirrors: ["account/functions.ts ownAccountQuery"] },
  accountGate: { mirrors: ["account/functions.ts handleGateQuery"] },
  accountOnboarding: {
    mirrors: ["onboarding/functions.ts requiresOnboardingQuery"],
  },
  accountPreferences: {
    mirrors: [
      "feed/functions.ts viewerUnitsQuery",
      "notifications/functions.ts viewerZoneFn",
    ],
  },
  // Add by link, and the Call (design 378).
  startLinkRead: { mirrors: ["enrichment/functions.ts readProductLinkFn"] },
  linkRead: { mirrors: ["enrichment/functions.ts linkReadQuery"] },
  addClosetPiece: { mirrors: ["closet/functions.ts createItemFn"] },
  closetPieceBands: { mirrors: ["feed/functions.ts garmentBandCountQuery"] },
  call: { mirrors: ["call/functions.ts callTabQuery"] },
  // The app's closet (design 374), through `closet/ops`.
  closet: { mirrors: ["closet/functions.ts listItemsFn"] },
  closetPiece: { mirrors: ["closet/functions.ts getItemFn"] },
  closetPhoto: { mirrors: ["routes/closet/photo.$itemId.$size.ts GET"] },
  // A kit on a run, and its verdict (design 383).
  kitOptions: { mirrors: ["feed/functions.ts attachContextQuery"] },
  suggestedKit: { mirrors: ["feed/functions.ts prefillForRunQuery"] },
  runRemovals: { mirrors: ["safety/functions.ts runRemovalsQuery"] },
  attachKit: { mirrors: ["feed/functions.ts attachKitAction"] },
  kit: { mirrors: ["feed/functions.ts entryDetailQuery"] },
  submitVerdict: { mirrors: ["feed/functions.ts submitVerdictAction"] },
  kitSignals: { mirrors: ["feed/functions.ts bandSignalsQuery"] },
  bandRuns: { mirrors: ["feed/functions.ts bandRunsQuery"] },
  bandVerdicts: { mirrors: ["feed/functions.ts verdictBandCountsQuery"] },
  closetPieceWear: { mirrors: ["feed/functions.ts itemBandWearStatQuery"] },
  accountTotals: { mirrors: ["onboarding/functions.ts countInTotalsQuery"] },
  feed: { mirrors: ["feed/functions.ts followingFeedQuery"] },
  feedPlace: { mirrors: ["feed/functions.ts feedConditionsQuery"] },
  feedConditions: { mirrors: ["feed/functions.ts yourConditionsQuery"] },
  savedConditions: { mirrors: ["feed/functions.ts compactConditionsQuery"] },
  kitPhoto: { mirrors: ["routes/feed/photo.$.tsx GET"] },
  // One run, and a run from Apple Health (design 379), through `runs/ops`.
  run: { mirrors: ["runs/functions.ts getRunSummaryFn"] },
  healthRun: {
    mirrorsNone: "a run from Apple Health, which only the app can read",
  },
  session: {
    mirrors: [
      "auth/functions.ts getSession",
      "auth/functions.ts signedInQuery",
      "account/functions.ts optionalAccountQuery",
    ],
    answersApart:
      "the web's read the session from its cookie, the app's from its bearer",
  },
};
