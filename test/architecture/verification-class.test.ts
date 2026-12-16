import { describe, expect, it } from "vitest";

import decisions from "../../docs/decisions.md?raw";
import {
  classOf,
  declarationsIn,
  routeHandlersIn,
  serverFunctionsIn,
  withoutComments,
} from "./source-text";

/**
 * Which server functions and server routes wait for a confirmed address
 * (design 133, decision D-113), held against the code both ways.
 *
 * **The rule:** writes that others can see, or that trust the address,
 * require a confirmed email — through the one gate, `auth`'s
 * `verifiedUserId`. Whether a function is one of those is a product
 * decision, so it is made here, one reviewable row per function, rather
 * than by whichever gate its author happened to reach for.
 *
 * **Default-deny.** A server function or route handler with no row here
 * fails, so a new one is refused until someone decides its class. A row
 * with no function fails, and so does a row whose class the body does not
 * match. The classes, read from the body's text:
 *
 * - `verified`: calls `verifiedUserId`.
 * - `admin`: `requireAdmin(await verifiedUserId())` — the Desk (Q5).
 * - `verified-viewer`: calls `optionalVerifiedUserId`, the same gate
 *   asked so that a refusal reads as nobody — for a door that answers
 *   "no" as not-found: the Desk's, and a reviewer's photo (Q5).
 * - `unconfirmed`: calls one of the signed-in gates that do not ask the
 *   address (`requireUserId` and the terms gate's named exemptions), and
 *   not `verifiedUserId`.
 * - `sessionless`: none of them — `optionalUserId`, a signed link or a
 *   token, or nothing at all.
 *
 * An admin function on a gate that does not ask the address reads as
 * `admin-unconfirmed`, which is not a class anything may have.
 *
 * Read as text, as `terms-exempt` does: neither a `functions.ts` nor a
 * route can be imported by a test.
 */
const functionSources: Record<string, string> = import.meta.glob(
  "../../src/modules/*/functions.ts",
  { query: "?raw", import: "default", eager: true },
);

const routeSources: Record<string, string> = import.meta.glob(
  "../../src/routes/**/*.{ts,tsx}",
  { query: "?raw", import: "default", eager: true },
);

type VerificationClass =
  "verified" | "admin" | "verified-viewer" | "unconfirmed" | "sessionless";

/**
 * Every server function and route handler, and the class the owner's
 * answers give it (D-113). One row each: adding a function means adding
 * its row, and choosing.
 */
const CLASSES: Readonly<Record<string, VerificationClass>> = {
  // ---- account
  // Q2: a handle can be claimed unconfirmed; the runner is not findable
  // until confirmed (feed's runner-visibility floor).
  "account/functions.ts claimUsernameFn": "unconfirmed",
  "account/functions.ts usernameQuery": "unconfirmed",
  "account/functions.ts renameNoticeQuery": "unconfirmed",
  "account/functions.ts keepPlaceholderFn": "unconfirmed",
  "account/functions.ts handleGateQuery": "sessionless",
  "account/functions.ts accountPageQuery": "unconfirmed",
  "account/functions.ts optionalAccountQuery": "sessionless",
  "account/functions.ts ownAccountQuery": "unconfirmed",
  "account/functions.ts resendConfirmationFn": "sessionless",
  "account/functions.ts confirmEmailFn": "sessionless",
  "account/functions.ts readEmailLinkFn": "sessionless",
  // Round 64 #374.3: a closed account can't sign in; the link's token is
  // the authority, single use and withdrawn by Reopen.
  "account/functions.ts readDeletionLinkFn": "sessionless",
  "account/functions.ts confirmDeletionLinkFn": "sessionless",
  // Q8: trusts the address.
  "account/functions.ts requestEmailChangeFn": "verified",
  "account/functions.ts turnstileSiteKeyQuery": "sessionless",
  // Round 39 #69: where the request is placed, read before any account.
  "account/functions.ts signUpPlaceQuery": "sessionless",
  "account/functions.ts requestAccessFn": "sessionless",
  // The ask's confirm link, with no account, as `/takedown`'s confirm:
  // the token is the proof.
  "account/functions.ts confirmAccessFn": "sessionless",
  "account/functions.ts accessDeskQuery": "admin",
  "account/functions.ts createInviteCodeFn": "admin",
  "account/functions.ts inviteFromRequestFn": "admin",
  "account/functions.ts declineRequestFn": "admin",
  "account/functions.ts revokeInviteCodeFn": "admin",
  "account/functions.ts legalPageQuery": "sessionless",
  // Plan C9: `/open-source` is for anyone, as the legal texts are.
  "account/functions.ts openSourcePageQuery": "sessionless",
  // #523: `/how-it-works` is for anyone; it reads only the reader's bell.
  "account/functions.ts howItWorksPageQuery": "sessionless",
  "account/functions.ts restoreInviteCodeFn": "admin",
  // Q6 (D-95): portability and leaving never wait.
  "account/functions.ts requestExportFn": "unconfirmed",
  "account/functions.ts requestDeletionFn": "unconfirmed",
  "account/functions.ts keepAccountFn": "unconfirmed",
  "account/functions.ts leavingQuery": "sessionless",
  "account/functions.ts termsPromptQuery": "sessionless",
  "account/functions.ts acceptTermsFn": "unconfirmed",
  // Design 185: the theme, asked by the root for every page; the system
  // for nobody, and the runner's own look otherwise.
  "account/functions.ts ownThemeQuery": "sessionless",
  // R48·133: how the runner's own screen looks, seen by nobody else.
  "account/functions.ts setThemeFn": "unconfirmed",
  // ---- auth
  "auth/functions.ts getSession": "sessionless",
  "auth/functions.ts signedInQuery": "sessionless",
  // R-124: changing the password is the runner's own, and it trusts no
  // address — as Better Auth's endpoint, which it replaced, did not ask.
  "auth/functions.ts changeCredentialFn": "unconfirmed",
  // Design 346: a read token's only notice goes to the address, and
  // "This wasn't me" is the way back, so making one waits for it; seeing
  // and revoking them never does.
  "auth/functions.ts apiTokensQuery": "unconfirmed",
  "auth/functions.ts createApiTokenFn": "verified",
  "auth/functions.ts revokeApiTokenFn": "unconfirmed",
  // The link that stands in for a password goes to a proven address, as
  // Create asks; whether the page's link is live is the runner's own read.
  "auth/functions.ts sendTokenLinkFn": "verified",
  "auth/functions.ts tokenLinkQuery": "unconfirmed",
  // ---- call
  // The Call tab: the runner's own Call, which nobody else sees and which
  // trusts no address (design 361).
  "call/functions.ts callTabQuery": "unconfirmed",
  // ---- closet
  "closet/functions.ts listItemsFn": "unconfirmed",
  "closet/functions.ts closetNearbyFn": "unconfirmed",
  "closet/functions.ts getItemFn": "unconfirmed",
  // Q1: unconfirmed, with closet's clamp — no shared brand or product
  // until the address is confirmed.
  "closet/functions.ts createItemFn": "unconfirmed",
  "closet/functions.ts updateItemFn": "unconfirmed",
  "closet/functions.ts retireItemFn": "unconfirmed",
  "closet/functions.ts unretireItemFn": "unconfirmed",
  "closet/functions.ts deleteItemFn": "unconfirmed",
  "closet/functions.ts addFromTapListFn": "unconfirmed",
  "closet/functions.ts uploadPhotoFn": "unconfirmed",
  // Design 319: a runner's own drafts, seen by nobody else; the reads are
  // open to an unconfirmed runner (owner, 2026-12-01).
  "closet/functions.ts pasteDraftsFn": "unconfirmed",
  "closet/functions.ts listDraftsFn": "unconfirmed",
  "closet/functions.ts readWaitingDraftsFn": "unconfirmed",
  "closet/functions.ts getDraftFn": "unconfirmed",
  "closet/functions.ts addDraftFn": "unconfirmed",
  "closet/functions.ts addFilledDraftsFn": "unconfirmed",
  "closet/functions.ts removeDraftFn": "unconfirmed",
  "closet/functions.ts removePhotoFn": "unconfirmed",
  // ---- enrichment
  // Design 318: a read is a shop's page, makes no product, and is counted
  // per runner; an unconfirmed runner reads too (owner, 2026-12-01).
  "enrichment/functions.ts readProductLinkFn": "unconfirmed",
  "enrichment/functions.ts linkReadQuery": "unconfirmed",
  // ---- email
  "email/functions.ts unsubscribeLinkQuery": "sessionless",
  "email/functions.ts unsubscribeFn": "sessionless",
  "email/functions.ts resubscribeFn": "sessionless",
  "email/functions.ts notificationSettingsQuery": "unconfirmed",
  "email/functions.ts saveNotificationSettingsFn": "unconfirmed",
  // ---- feed
  // Q4: entries, verdicts, captions and photos, with D-50's clamp keeping
  // an unconfirmed runner's entries private.
  "feed/functions.ts attachKitAction": "unconfirmed",
  "feed/functions.ts attachContextQuery": "unconfirmed",
  "feed/functions.ts prefillForRunQuery": "unconfirmed",
  "feed/functions.ts submitVerdictAction": "unconfirmed",
  "feed/functions.ts piecesContextQuery": "unconfirmed",
  "feed/functions.ts changePiecesAction": "unconfirmed",
  "feed/functions.ts verdictBacklogQuery": "unconfirmed",
  "feed/functions.ts unjudgedRunCountQuery": "unconfirmed",
  "feed/functions.ts saveBacklogRowAction": "unconfirmed",
  // The same row's verdict over a kit the run already has (design 321):
  // the runner's own judgement, as the row above.
  "feed/functions.ts judgeBacklogKitAction": "unconfirmed",
  "feed/functions.ts verdictBandCountsQuery": "unconfirmed",
  "feed/functions.ts bandSignalsQuery": "unconfirmed",
  "feed/functions.ts bandRunsQuery": "unconfirmed",
  "feed/functions.ts itemBandWearStatQuery": "unconfirmed",
  "feed/functions.ts shouldPromptForVerdictQuery": "unconfirmed",
  "feed/functions.ts recordVerdictPromptedAction": "unconfirmed",
  "feed/functions.ts entryDetailQuery": "unconfirmed",
  // A count and a notification another runner sees.
  "feed/functions.ts setUsefulAction": "verified",
  // Q3: a follower count others see; unfollow only removes.
  "feed/functions.ts followAction": "verified",
  "feed/functions.ts unfollowAction": "unconfirmed",
  "feed/functions.ts followingFeedQuery": "unconfirmed",
  "feed/functions.ts yourConditionsQuery": "unconfirmed",
  // The runner's own saved place, and E1's compact line from it (FEED-9):
  // the same read of their own conditions.
  "feed/functions.ts feedConditionsQuery": "unconfirmed",
  "feed/functions.ts compactConditionsQuery": "unconfirmed",
  "feed/functions.ts viewerUnitsQuery": "sessionless",
  "feed/functions.ts ownProfileQuery": "unconfirmed",
  "feed/functions.ts runnerHandleQuery": "unconfirmed",
  "feed/functions.ts profileAtHandleQuery": "unconfirmed",
  "feed/functions.ts searchQuery": "unconfirmed",
  "feed/functions.ts uploadPhotoAction": "unconfirmed",
  "feed/functions.ts retractEntryAction": "unconfirmed",
  "feed/functions.ts deleteEntryPhotoAction": "unconfirmed",
  "feed/functions.ts garmentBandCountQuery": "unconfirmed",
  // D-151, D-154: a public kit is for anyone, and reads no session at all,
  // so nothing about the viewer can reach the page the edge keeps.
  "feed/functions.ts publicKitQuery": "sessionless",
  // The open web's profile (D-151, D-154): no session, like the kit.
  "feed/functions.ts publicProfileQuery": "sessionless",
  "feed/functions.ts decideReviewAction": "admin",
  // Design 159: a garment photo found by copy search, taken down.
  "feed/functions.ts decideGarmentMatchAction": "admin",
  "feed/functions.ts takedownAction": "admin",
  "feed/functions.ts caseOverDeleteAction": "admin",
  // Design 136: an operator decides a `/takedown` request.
  "feed/functions.ts decideRemovalRequestAction": "admin",
  // ---- notifications
  "notifications/functions.ts listNotificationsFn": "unconfirmed",
  "notifications/functions.ts markAllNotificationsReadFn": "unconfirmed",
  "notifications/functions.ts bellStateFn": "unconfirmed",
  // R-96 (3): a read of the runner's own home zone, seen by no one else.
  "notifications/functions.ts viewerZoneFn": "unconfirmed",
  // ---- onboarding
  "onboarding/functions.ts localeUnitsQuery": "sessionless",
  "onboarding/functions.ts saveCalibrationFn": "unconfirmed",
  "onboarding/functions.ts saveConditionsCityAction": "unconfirmed",
  "onboarding/functions.ts starterListQuery": "unconfirmed",
  "onboarding/functions.ts completeOnboardingFn": "unconfirmed",
  "onboarding/functions.ts settingsQuery": "unconfirmed",
  "onboarding/functions.ts saveUnitsFn": "unconfirmed",
  "onboarding/functions.ts saveSharingFn": "unconfirmed",
  // D-151: a public profile is seen by anyone signed out.
  "onboarding/functions.ts setPublicProfileFn": "verified",
  // The runner's own setting, read for A3 — settingsQuery's class.
  "onboarding/functions.ts countInTotalsQuery": "unconfirmed",
  // D-108: the runner's own choice, visible to nobody, so an unconfirmed
  // runner may opt out (owner, 2026-10-11).
  "onboarding/functions.ts setCountInTotalsFn": "unconfirmed",
  "onboarding/functions.ts lookUpCityFn": "unconfirmed",
  // R55·230: Privacy's REVIEW tag and the stamp that clears it, the
  // runner's own state seen by nobody else (settingsQuery's class).
  "onboarding/functions.ts isPrivacyReviewDueQuery": "unconfirmed",
  "onboarding/functions.ts markPrivacySeenFn": "unconfirmed",
  "onboarding/functions.ts requiresOnboardingQuery": "sessionless",
  "onboarding/functions.ts namingOfferQuery": "unconfirmed",
  // Q1: closet's clamp, as createItemFn.
  "onboarding/functions.ts nameGarmentFn": "unconfirmed",
  // F1 (D-58): other runners' names, signed-in only.
  "onboarding/functions.ts namingSuggestionsQuery": "unconfirmed",
  // ---- ops
  // Q5: the Desk's door asks what its functions ask, so an unconfirmed
  // operator is not shown a Desk that refuses them.
  "ops/functions.ts deskAccessQuery": "verified-viewer",
  "ops/functions.ts deskTodayQuery": "admin",
  "ops/functions.ts deskGaveUpQuery": "admin",
  "ops/functions.ts retryGaveUpAction": "admin",
  "ops/functions.ts dropGaveUpAction": "admin",
  // ---- products
  "products/functions.ts searchBrandsFn": "unconfirmed",
  // WRONG? (D-163): a correction reaches the Desk and every runner's
  // garment, so it waits for a confirmed address; the sheet's own read is
  // the runner's waiting rows and a shared product's facts.
  "products/functions.ts fileCorrectionFn": "verified",
  "products/functions.ts correctionContextFn": "unconfirmed",
  // ---- runs (never shown to anyone)
  "runs/functions.ts submitManualRun": "unconfirmed",
  "runs/functions.ts startFileImport": "unconfirmed",
  // Plan 160: the owner's own runs, private to them until they share one.
  "runs/functions.ts isGarminImportEnabledFn": "unconfirmed",
  "runs/functions.ts getGarminPickerFn": "unconfirmed",
  "runs/functions.ts importGarminActivityFn": "unconfirmed",
  "runs/functions.ts getImportOutcomeFn": "unconfirmed",
  "runs/functions.ts getRunSummaryFn": "unconfirmed",
  "runs/functions.ts listRunSummariesFn": "unconfirmed",
  "runs/functions.ts didSetRunConditionsFn": "unconfirmed",
  "runs/functions.ts didRetryRunWeatherFn": "unconfirmed",
  "runs/functions.ts retimeRunFn": "unconfirmed",
  "runs/functions.ts getStravaStatusFn": "unconfirmed",
  "runs/functions.ts completeStravaConnectFn": "unconfirmed",
  "runs/functions.ts disconnectStravaFn": "unconfirmed",
  "runs/functions.ts deleteRunFn": "unconfirmed",
  // ---- safety
  // Report trusts the address: the threshold counts accounts (SAF-15).
  "safety/functions.ts fileReportAction": "verified",
  // Q7: a safety tool works for anyone, and a block is silent.
  "safety/functions.ts blockRunnerAction": "unconfirmed",
  "safety/functions.ts unblockRunnerAction": "unconfirmed",
  "safety/functions.ts blockedRunnersQuery": "unconfirmed",
  "safety/functions.ts blockedCountQuery": "unconfirmed",
  "safety/functions.ts runRemovalsQuery": "unconfirmed",
  "safety/functions.ts reviewQueueQuery": "admin",
  "safety/functions.ts recordNcmecReportAction": "admin",
  "safety/functions.ts releaseHoldsAction": "admin",
  "safety/functions.ts counterNoticeAction": "admin",
  "safety/functions.ts courtActionAction": "admin",
  "safety/functions.ts caseOverRestoreAction": "admin",
  "safety/functions.ts banUserAction": "admin",
  "safety/functions.ts denyDomainAction": "admin",
  "safety/functions.ts undenyDomainAction": "admin",
  "safety/functions.ts deskDomainsQuery": "admin",
  "safety/functions.ts unbanUserAction": "admin",
  // Round 64 #372: the Desk's deletion link for a closed account.
  "safety/functions.ts sendDeletionLinkAction": "admin",
  "safety/functions.ts keepAccountAction": "admin",
  "safety/functions.ts reviewHandleAction": "admin",
  "safety/functions.ts forceRenameAction": "admin",
  "safety/functions.ts deskRunnersQuery": "admin",
  "safety/functions.ts deskDuplicatesQuery": "admin",
  "safety/functions.ts deskKitQuery": "admin",
  "products/functions.ts deskCorrectionsQuery": "admin",
  "products/functions.ts applyCorrectionFn": "admin",
  "products/functions.ts declineCorrectionFn": "admin",
  "safety/functions.ts reportersAction": "admin",
  // Design 136: `/takedown` is for anyone, with or without an account —
  // the person pictured is usually not a runner.
  "safety/functions.ts takedownRequestFn": "sessionless",
  // Design 137: the requester confirms from the receipt's link, with no
  // account; the token is the proof. Blocking a requester is the Desk's.
  "safety/functions.ts confirmTakedownFn": "sessionless",
  "safety/functions.ts blockTakedownRequesterAction": "admin",
  "safety/functions.ts unblockTakedownRequesterAction": "admin",

  // ---- server routes
  // A signed link's token, or the viewer if any.
  "routes/account/export.$token.ts GET": "sessionless",
  // RFC 8058's one-click POST: a signed link.
  "routes/account/unsubscribe.tsx POST": "sessionless",
  // Better Auth's own endpoints, sign-up and sign-in among them.
  "routes/api/auth/$.ts GET": "sessionless",
  "routes/api/auth/$.ts POST": "sessionless",
  // The marketing site's request-access form (design 187): no account
  // exists yet, and Turnstile and the visitor limit gate the write.
  "routes/api/access-requests.ts POST": "sessionless",
  "routes/api/health.ts GET": "verified-viewer",
  // Strava's handshake and its webhook: a machine, verified by the
  // callback key and then the token or subscription id.
  "routes/api/strava.$key.ts GET": "sessionless",
  "routes/api/strava.$key.ts POST": "sessionless",
  // Speed beacons (design 165): anonymous by design, same-origin and
  // size-capped, and they write only to the VITALS dataset.
  "routes/api/vitals.ts POST": "sessionless",
  "routes/api/csp-report.ts POST": "sessionless",
  // The owner's own garment photo.
  "routes/closet/photo.$itemId.$size.ts GET": "unconfirmed",
  // Entry photos: visibility is decided per viewer, signed out included.
  "routes/feed/photo.$.tsx GET": "sessionless",
  "routes/og/default.ts GET": "sessionless",
  // A product link (design 364, #1680): visibility is decided per viewer,
  // signed out included, as for the page that printed it.
  "routes/out/$ref.ts GET": "sessionless",
  // A public kit's card (D-152), or the default card: a preview fetcher
  // has no session.
  "routes/og/kit.$entryId.ts GET": "sessionless",
  "routes/runs/strava-connect.ts GET": "sessionless",
  // A reviewer's view of a photo: a Desk read (Q5), asked of `isAdmin`
  // inside (`reviewerPhotoResponse`) for a confirmed viewer only.
  "routes/desk/review-photo.$.tsx GET": "verified-viewer",
};

function byName(left: string, right: string): number {
  return left.localeCompare(right);
}

describe("every server function and route has a verification class (D-113)", () => {
  const found = [
    ...serverFunctionsIn(functionSources),
    ...routeHandlersIn(routeSources),
  ];

  it("finds the functions and routes it checks", () => {
    expect(found.length).toBeGreaterThan(100);
    expect(routeHandlersIn(routeSources).length).toBeGreaterThan(10);
  });

  it("refuses any function or route nobody has classified", () => {
    const unclassified = found
      .map(({ name }) => name)
      .filter((name) => !Object.hasOwn(CLASSES, name));
    expect(unclassified).toStrictEqual([]);
  });

  it("names no function or route that is not there", () => {
    const names = new Set(found.map(({ name }) => name));
    const stale = Object.keys(CLASSES).filter((name) => !names.has(name));
    expect(stale).toStrictEqual([]);
  });

  it("holds each one to its class", () => {
    const actual = Object.fromEntries(
      found
        .map(({ name, body }) => [name, classOf(body)] as const)
        .toSorted(([left], [right]) => byName(left, right)),
    );
    const expected = Object.fromEntries(
      Object.entries(CLASSES).toSorted(([left], [right]) =>
        byName(left, right),
      ),
    );
    expect(actual).toStrictEqual(expected);
  });
});

describe("the classes, read from the text", () => {
  it.each([
    ["const id = await verifiedUserId();", "verified"],
    ["requireAdmin(await verifiedUserId());", "admin"],
    ["requireAdmin(await requireUserId());", "admin-unconfirmed"],
    ["const id = await requireUserId();", "unconfirmed"],
    ["await requireUserIdBeforeTerms();", "unconfirmed"],
    ["await requireSignedInSince();", "unconfirmed"],
    ["await requireUserIdWhileLeaving();", "unconfirmed"],
    ["await checkCurrentPassword(password);", "unconfirmed"],
    ["await sessionFromRequest(request);", "unconfirmed"],
    ["optionalUserIdFrom(await sessionFromRequest(request));", "sessionless"],
    ["await optionalUserId();", "sessionless"],
    ["isOperator(await optionalVerifiedUserId());", "verified-viewer"],
    ["return auth.handler(request);", "sessionless"],
  ])("reads %s as %s", (body, expected) => {
    expect(classOf(body)).toBe(expected);
  });
});

/**
 * How each POST makes a late duplicate harmless (#1376, design 314): a
 * retry, a double press or a stale tab's request that lands after
 * something else changed the same thing. A POST that writes by its bare
 * key lets that duplicate undo the change (#1280, #1286, #1346, #1347).
 *
 * **Default-deny**, as `CLASSES` is: a POST with no row fails, and so does
 * a row with no POST. The classes:
 *
 * - `key`: the input schema named carries an `idempotencyKey` (law 8b),
 *   and the write is unique on it. Checked against the text: the body
 *   parses that schema, and it, or a schema it is built from, declares
 *   the key.
 * - `seen`: the input carries the state the press saw, and the write is
 *   held to it. Checked as `key` is, for the field named. A field can be
 *   declared and never read, so a Desk action's row (an admin POST's)
 *   names its `stale` tests as well: each test in which a press carrying
 *   a stale value is refused, by file and title, one for each way the
 *   action can go. The Desk decides about someone else, from a page that
 *   may be behind.
 * - `claim`: a compare-and-swap, an insert-once on a natural key, or a
 *   single-use token's spend: a duplicate finds the claim taken.
 * - `idempotent`: none of those, and why a duplicate after a different
 *   change is harmless all the same.
 * - `open`: a duplicate can still undo a later change; the issue that
 *   fixes it. Its fix moves the row.
 *
 * `claim`, `idempotent` and `open` are reviewed rows: what makes each one
 * true is in the service, not the text this can read.
 *
 * **A Desk action that is not held to a row the page showed cites the
 * decision that says why**, a row of `docs/decisions.md`: `{ claim }`
 * for one its own write holds, `unseen` beside a `key` or an
 * `idempotent` reason for one with no shown row.
 */
type StaleTest = readonly [file: string, title: string];

/**
A row of `docs/decisions.md`, by its id.
*/
type Decision = `D-${number}`;

type Replay =
  | "claim"
  | { readonly claim: Decision }
  | { readonly key: string; readonly unseen?: Decision }
  | {
      readonly seen: readonly [schema: string, field: string];
      readonly stale?: readonly [StaleTest, ...StaleTest[]];
    }
  | { readonly idempotent: string; readonly unseen?: Decision }
  | { readonly open: number };

const inputSources: Record<string, string> = import.meta.glob(
  [
    "../../src/modules/*/inputs.ts",
    // A sub-module's own (closet's drafts, design 319).
    "../../src/modules/*/*/inputs.ts",
    "../../src/lib/contracts/*.ts",
  ],
  { query: "?raw", import: "default", eager: true },
);

/**
 * The files that hold a named validator a server function passes whole,
 * `.validator(photoUploadFrom)`: one that reads a multipart body, which a
 * one-line `schema.parse` cannot. The text check follows such a name here
 * and counts it as a parse only when its own body parses the schema.
 */
const validatorSources: Record<string, string> = import.meta.glob(
  [
    "../../src/modules/feed/entries/photos.ts",
    // `garmentPhotoFrom`, the garment photo's multipart body (design 325).
    "../../src/modules/closet/inputs.ts",
    // `importUploadFrom`, a run file's multipart body (design 325).
    "../../src/modules/runs/inputs.ts",
  ],
  { query: "?raw", import: "default", eager: true },
);

const OWN_SETTING =
  "the runner's own setting, set to the value sent; nobody else writes it";

const REPLAYS: Readonly<Record<string, Replay>> = {
  // ---- account
  "account/functions.ts claimUsernameFn": { key: "claimUsernamePress" },
  "account/functions.ts keepPlaceholderFn": {
    seen: ["keepPlaceholderInput", "shown"],
  },
  "account/functions.ts resendConfirmationFn": {
    idempotent:
      "reads the account as it sends; at worst it replaces an unspent link to the same inbox, within the address's limit",
  },
  "account/functions.ts confirmDeletionLinkFn": "claim",
  "account/functions.ts confirmEmailFn": "claim",
  "account/functions.ts requestEmailChangeFn": { key: "changeEmailPress" },
  "account/functions.ts requestAccessFn": { key: "requestAccessInput" },
  "account/functions.ts confirmAccessFn": "claim",
  "account/functions.ts createInviteCodeFn": {
    key: "newInviteInput",
    unseen: "D-247",
  },
  "account/functions.ts inviteFromRequestFn": {
    seen: ["shownRequestInput", "updatedAt"],
    stale: [
      [
        "test/account/invites.test.ts",
        "refuses a late Send invite after the address asked again, and mints and emails nothing",
      ],
    ],
  },
  "account/functions.ts declineRequestFn": {
    seen: ["shownRequestInput", "updatedAt"],
    stale: [
      [
        "test/account/invites.test.ts",
        "refuses a late Decline after the address asked again (#1406)",
      ],
    ],
  },
  "account/functions.ts revokeInviteCodeFn": {
    seen: ["codeRevisionInput", "revision"],
    stale: [
      [
        "test/account/invites.test.ts",
        "refuses a late Revoke after an Undo, and leaves the code working (#1406)",
      ],
    ],
  },
  "account/functions.ts restoreInviteCodeFn": {
    seen: ["codeRevisionInput", "revision"],
    stale: [
      [
        "test/account/invites.test.ts",
        "restores only the revoke the press made, even in the same second (#1347, #1418)",
      ],
    ],
  },
  "account/functions.ts requestExportFn": { key: "exportRequestInput" },
  "account/functions.ts requestDeletionFn": { key: "accountDeletionPress" },
  "account/functions.ts keepAccountFn": {
    seen: ["keepMyAccountInput", "purgeAfter"],
  },
  "account/functions.ts acceptTermsFn": "claim",
  "account/functions.ts setThemeFn": { idempotent: OWN_SETTING },
  // ---- auth
  "auth/functions.ts createApiTokenFn": { key: "apiTokenCreateInput" },
  // One live link a runner: a second press finds it and sends nothing.
  "auth/functions.ts sendTokenLinkFn": "claim",
  "auth/functions.ts revokeApiTokenFn": {
    idempotent:
      "revoking a revoked token keeps its first time and answers revoked",
  },
  "auth/functions.ts changeCredentialFn": {
    seen: ["changePasswordSchema", "currentPassword"],
  },
  // ---- closet
  // Its key outlives the piece (design 325), so a late Add after a
  // Delete makes nothing.
  "closet/functions.ts createItemFn": { key: "newItemInput" },
  "closet/functions.ts updateItemFn": {
    idempotent: "the runner's own garment, written whole as sent",
  },
  "closet/functions.ts retireItemFn": {
    idempotent: "sets, never toggles, the runner's own garment's state",
  },
  "closet/functions.ts unretireItemFn": {
    idempotent: "sets, never toggles, the runner's own garment's state",
  },
  "closet/functions.ts deleteItemFn": {
    idempotent: "deletes by id, and a deleted garment can't come back",
  },
  "closet/functions.ts addFromTapListFn": { key: "tapListSelectionSchema" },
  // Its key outlives the photo (design 325), so a late copy after a
  // Remove or a Replace stores nothing.
  "closet/functions.ts uploadPhotoFn": { key: "garmentPhotoFields" },
  // Held to the photo shown (design 325): a late copy after a Replace
  // is refused, and one after a Remove is done.
  "closet/functions.ts removePhotoFn": {
    seen: ["photoRemovalInput", "photoKey"],
  },
  // Drafts (design 319). A paste's key outlives its drafts (design 325),
  // so a late one after they were added or removed drafts nothing again.
  "closet/functions.ts pasteDraftsFn": { key: "pasteDraftsInput" },
  "closet/functions.ts readWaitingDraftsFn": {
    idempotent:
      "reads only the drafts still waiting when it lands, and each read is insert-once on its link",
  },
  // The piece is created under the draft's id as its key, and the draft
  // goes: a duplicate finds the piece, or, once the piece is gone too,
  // no draft to add ("This draft was removed.").
  "closet/functions.ts addDraftFn": "claim",
  "closet/functions.ts addFilledDraftsFn": "claim",
  "closet/functions.ts removeDraftFn": {
    idempotent:
      "deletes by id, and a removed draft can't come back; a link pasted again is a new draft",
  },
  // ---- email
  "email/functions.ts unsubscribeFn": {
    idempotent: "turns an email off, the safe direction for a duplicate",
  },
  "email/functions.ts resubscribeFn": {
    seen: ["resubscribeInput", "seenRevision"],
  },
  "email/functions.ts saveNotificationSettingsFn": {
    seen: ["notificationSettingsInput", "seenRevision"],
  },
  // ---- enrichment
  // Insert-once on the link (`link_reads_url`), and a failed read is
  // claimed back by a compare-and-swap: a duplicate paste finds the
  // link's read and answers from it, spending no read.
  "enrichment/functions.ts readProductLinkFn": "claim",
  // ---- feed
  "feed/functions.ts attachKitAction": { key: "attachKitInput" },
  "feed/functions.ts submitVerdictAction": {
    seen: ["submitVerdictInput", "seenRevision"],
  },
  "feed/functions.ts saveBacklogRowAction": { key: "saveBacklogRowInput" },
  "feed/functions.ts judgeBacklogKitAction": {
    seen: ["judgeBacklogKitInput", "seenRevision"],
  },
  "feed/functions.ts changePiecesAction": {
    seen: ["changePiecesInput", "seenRevision"],
  },
  "feed/functions.ts recordVerdictPromptedAction": "claim",
  "feed/functions.ts setUsefulAction": {
    idempotent: "a set, not a toggle, of the runner's own mark",
  },
  "feed/functions.ts followAction": "claim",
  "feed/functions.ts unfollowAction": {
    idempotent: "deletes the runner's own follow, which they can make again",
  },
  "feed/functions.ts uploadPhotoAction": { key: "uploadPhotoFields" },
  "feed/functions.ts retractEntryAction": {
    idempotent: "deletes by id, and a deleted entry can't come back",
  },
  "feed/functions.ts deleteEntryPhotoAction": {
    idempotent: "deletes by id, and a deleted photo can't come back",
  },
  "feed/functions.ts decideReviewAction": {
    seen: ["reviewActionInput", "shown"],
    stale: [
      [
        "test/safety/moderation-actions.test.ts",
        "approves nothing on a row re-opened since the page showed it",
      ],
      [
        "test/safety/moderation-actions.test.ts",
        "takes nothing down from a row re-opened since the page showed it",
      ],
      [
        "test/safety/moderation-actions.test.ts",
        "quarantines nothing of a kit on a row re-opened since the page showed it",
      ],
      [
        "test/safety/moderation-actions.test.ts",
        "quarantines nothing of a photo on a row re-opened since the page showed it",
      ],
      [
        "test/safety/stuck-photos.test.ts",
        "clears nothing on a row opened again since the page showed it, for another photo",
      ],
      [
        "test/safety/stuck-photos.test.ts",
        "clears nothing when the row is settled as the clear's batch runs",
      ],
    ],
  },
  "feed/functions.ts decideGarmentMatchAction": {
    seen: ["garmentMatchActionInput", "photoKey"],
    stale: [
      [
        "test/safety/garment-remove.test.ts",
        "refuses a match decision on a photo its owner has replaced since, and touches nothing (#1406)",
      ],
    ],
  },
  "feed/functions.ts takedownAction": {
    key: "takedownPress",
    unseen: "D-247",
  },
  "feed/functions.ts caseOverDeleteAction": { claim: "D-246" },
  "feed/functions.ts decideRemovalRequestAction": {
    seen: ["removalDecisionInput", "shown"],
    stale: [
      [
        "test/safety/removal-decisions.test.ts",
        "takes nothing down from a request confirmed since the page showed it",
      ],
      [
        "test/safety/removal-decisions.test.ts",
        "declines nothing on a request confirmed since the page showed it",
      ],
      [
        "test/safety/removal-decisions.test.ts",
        "marks nothing removed on a link not ours confirmed since the page showed it",
      ],
    ],
  },
  // ---- notifications
  "notifications/functions.ts markAllNotificationsReadFn": {
    seen: ["markAllReadInput", "through"],
  },
  // ---- onboarding
  "onboarding/functions.ts saveCalibrationFn": { idempotent: OWN_SETTING },
  "onboarding/functions.ts saveConditionsCityAction": {
    idempotent: OWN_SETTING,
  },
  "onboarding/functions.ts completeOnboardingFn": {
    idempotent: "a one-way flag that nothing sets back",
  },
  "onboarding/functions.ts saveUnitsFn": { idempotent: OWN_SETTING },
  "onboarding/functions.ts saveSharingFn": {
    seen: ["saveSharingInput", "seenRevision"],
  },
  "onboarding/functions.ts setPublicProfileFn": {
    seen: ["publicProfileInput", "seenRevision"],
  },
  "onboarding/functions.ts setCountInTotalsFn": {
    seen: ["countInTotalsInput", "seenRevision"],
  },
  "onboarding/functions.ts markPrivacySeenFn": {
    idempotent: "a later stamp clears the same tag",
  },
  "onboarding/functions.ts lookUpCityFn": { idempotent: "writes nothing" },
  // Held to the brand and name shown (design 325): a late copy after a
  // rename is refused, and a repeat that landed answers the piece.
  "onboarding/functions.ts nameGarmentFn": {
    seen: ["nameGarmentInput", "shown"],
  },
  // ---- ops
  // A job that gives up again is the same row with more tries, so each
  // is held to the tries the Desk showed.
  "ops/functions.ts retryGaveUpAction": {
    seen: ["gaveUpRetryInput", "tries"],
    stale: [
      [
        "test/ops/gave-up.test.ts",
        "refuses a retry of a job that gave up again since the page showed it, and sends nothing",
      ],
      [
        "test/ops/gave-up.test.ts",
        "keeps a failure recorded between a reminder's send and its clear",
      ],
      [
        "test/ops/gave-up.test.ts",
        "runs extraction once for two presses that read the row together",
      ],
    ],
  },
  "ops/functions.ts dropGaveUpAction": {
    seen: ["gaveUpDropInput", "tries"],
    stale: [
      [
        "test/ops/gave-up.test.ts",
        "refuses to drop a job that gave up again since the page showed it, and keeps the row",
      ],
    ],
  },
  // ---- products
  // Its key outlives the waiting row's (design 325), so a late copy
  // after a refile files nothing.
  "products/functions.ts fileCorrectionFn": { key: "fileCorrectionInput" },
  "products/functions.ts applyCorrectionFn": {
    seen: ["correctionKeyInput", "value"],
    stale: [
      [
        "test/products/corrections.test.ts",
        "writes nothing once the runner has filed again (SA-L11)",
      ],
    ],
  },
  "products/functions.ts declineCorrectionFn": {
    seen: ["declineCorrectionInput", "value"],
    stale: [
      [
        "test/products/corrections.test.ts",
        "declines only a row still waiting on the declined value",
      ],
    ],
  },
  // ---- runs
  "runs/functions.ts submitManualRun": { key: "manualRunInput" },
  "runs/functions.ts startFileImport": { key: "importUploadFields" },
  "runs/functions.ts importGarminActivityFn": { key: "garminImportInput" },
  "runs/functions.ts didSetRunConditionsFn": "claim",
  "runs/functions.ts didRetryRunWeatherFn": "claim",
  "runs/functions.ts retimeRunFn": {
    idempotent:
      "the runner's own run's start, set to the time sent and held to its day",
  },
  "runs/functions.ts completeStravaConnectFn": "claim",
  "runs/functions.ts disconnectStravaFn": {
    seen: ["disconnectStravaInput", "connectedAt"],
  },
  "runs/functions.ts deleteRunFn": {
    idempotent: "deletes by id, and a deleted run can't come back",
  },
  // ---- safety
  "safety/functions.ts fileReportAction": "claim",
  "safety/functions.ts blockRunnerAction": { key: "blockRunnerInput" },
  "safety/functions.ts unblockRunnerAction": {
    seen: ["unblockRunnerInput", "blockedAt"],
  },
  "safety/functions.ts takedownRequestFn": { key: "takedownRequestInput" },
  "safety/functions.ts confirmTakedownFn": "claim",
  "safety/functions.ts blockTakedownRequesterAction": {
    seen: ["blockRequesterInput", "shown"],
    stale: [
      [
        "test/safety/takedown-abuse.test.ts",
        "blocks nothing when the requester filed another since the page showed them",
      ],
      [
        "test/safety/takedown-abuse.test.ts",
        "blocks nothing when one of the requester's requests was decided since the page showed them",
      ],
      [
        "test/safety/takedown-abuse.test.ts",
        "blocks nothing when as many requests are open but a newer one is among them",
      ],
      [
        "test/safety/takedown-abuse.test.ts",
        "blocks nothing when one request was decided and another filed since, though the count and the newest match",
      ],
      [
        "test/safety/takedown-abuse.test.ts",
        "blocks no address when the request was confirmed since the page showed it",
      ],
    ],
  },
  "safety/functions.ts unblockTakedownRequesterAction": {
    seen: ["unblockRequesterInput", "createdAt"],
    stale: [
      [
        "test/safety/takedown-blocks.test.ts",
        "refuses a late Unblock after the key was blocked again, and keeps the new block (#1405)",
      ],
    ],
  },
  "safety/functions.ts recordNcmecReportAction": {
    seen: ["ncmecReportInput", "seenReportedAt"],
    stale: [
      [
        "test/safety/ncmec-report.test.ts",
        "refuses a late duplicate after the number was corrected, keeping the correction (#1406)",
      ],
    ],
  },
  "safety/functions.ts releaseHoldsAction": {
    seen: ["releaseHoldsInput", "since"],
    stale: [
      [
        "test/safety/release.test.ts",
        "leaves a hold opened after the page was read, and does not count it",
      ],
    ],
  },
  "safety/functions.ts banUserAction": {
    seen: ["banUserInput", "seenAt"],
    stale: [
      [
        "test/safety/bans.test.ts",
        "closes nothing on a late duplicate that arrives after a Reopen (#1286)",
      ],
    ],
  },
  "safety/functions.ts denyDomainAction": {
    key: "denyDomainPress",
    unseen: "D-247",
  },
  "safety/functions.ts undenyDomainAction": {
    seen: ["undenyDomainInput", "createdAt"],
    stale: [
      [
        "test/safety/denylist.test.ts",
        "refuses a retried Undeny that did not see a newer denial of the domain, and leaves it",
      ],
    ],
  },
  "safety/functions.ts unbanUserAction": {
    seen: ["unbanUserInput", "bannedAt"],
    stale: [
      [
        "test/safety/bans.test.ts",
        "lifts nothing on a late duplicate after the account was closed again (#1346)",
      ],
    ],
  },
  "safety/functions.ts sendDeletionLinkAction": {
    seen: ["deletionLinkInput", "bannedAt"],
    stale: [
      [
        "test/account/deletion-link.test.ts",
        "sends nothing for a press made under an earlier closure",
      ],
    ],
  },
  "safety/functions.ts keepAccountAction": {
    seen: ["keepAccountInput", "flaggedAt"],
    stale: [
      [
        "test/safety/account-flags.test.ts",
        "clears nothing, and records nothing, when a removal flagged the account after the page was read",
      ],
    ],
  },
  "safety/functions.ts reviewHandleAction": {
    seen: ["handleReviewInput", "shown"],
    stale: [
      [
        "test/account/handle-review.test.ts",
        "keeps nothing on a row re-opened since the page showed it",
      ],
      [
        "test/account/handle-review.test.ts",
        "renames nothing on a row re-opened since the page showed it",
      ],
      [
        "test/account/handle-review.test.ts",
        "renames nothing, locks nothing and records nothing once a Keep settled the row before its batch",
      ],
    ],
  },
  "safety/functions.ts forceRenameAction": {
    seen: ["forceRenameInput", "shown"],
    stale: [
      [
        "test/account/handle-review.test.ts",
        "takes away only the handle shown: one the runner left since is locked, and nothing is renamed",
      ],
      [
        "test/safety/moderation-actions.test.ts",
        "renames nothing on a late duplicate from a page that showed another handle than the runner holds now",
      ],
    ],
  },
  "safety/functions.ts counterNoticeAction": { claim: "D-246" },
  "safety/functions.ts courtActionAction": { claim: "D-246" },
  "safety/functions.ts caseOverRestoreAction": { claim: "D-246" },
  "safety/functions.ts reportersAction": {
    idempotent: "appends a view record and decides nothing",
    unseen: "D-247",
  },

  // ---- server routes
  "routes/account/unsubscribe.tsx POST": {
    idempotent: "turns an email off, the safe direction for a duplicate",
  },
  "routes/api/auth/$.ts POST": {
    idempotent:
      "Better Auth's own endpoints: sign-in and sign-up, whose repeats the library answers",
  },
  "routes/api/access-requests.ts POST": {
    idempotent:
      "each post is a fresh unconfirmed ask that reaches nobody until its own link is confirmed",
  },
  "routes/api/strava.$key.ts POST": "claim",
  "routes/api/vitals.ts POST": {
    idempotent: "an anonymous speed beacon; a repeat is one more sample",
  },
  "routes/api/csp-report.ts POST": {
    idempotent: "a report logged and nothing stored",
  },
};

const POST_FUNCTION = /\bmethod:\s*"POST"/u;

/**
Every POST: each server function that says so, and each route's POST.
*/
function posts(): { name: string; body: string }[] {
  return [
    ...serverFunctionsIn(functionSources).filter(({ body }) =>
      POST_FUNCTION.test(body),
    ),
    ...routeHandlersIn(routeSources).filter(({ name }) =>
      name.endsWith(" POST"),
    ),
  ];
}

/**
A re-export under another name, `export { schema as input } from "…"`.
*/
const RENAMED_EXPORT = /export\s*\{\s*(\w+)\s+as\s+(\w+)\s*\}\s*from/gu;

/**
 * Each input declaration's text, by its bare name. A schema re-exported
 * under another name is declared as the name it re-exports, so the check
 * follows it as it follows a schema built from another.
 */
function inputDeclarations(): Map<string, string[]> {
  const declared = new Map<string, string[]>();
  const add = (bare: string, body: string) => {
    declared.set(bare, [...(declared.get(bare) ?? []), body]);
  };
  for (const { name, body } of declarationsIn(inputSources)) {
    add(name.slice(name.lastIndexOf(" ") + 1), body);
  }
  for (const source of Object.values(inputSources)) {
    for (const [, from, as] of source.matchAll(RENAMED_EXPORT)) {
      if (from !== undefined && as !== undefined) add(as, from);
    }
  }
  return declared;
}

const BUILT_FROM_DEPTH = 3;

/**
 * Whether `schema` declares `field`, itself or through a schema it is
 * built from (`.extend`, a spread `.shape`), up to three deep.
 */
function doesDeclare(
  declared: ReadonlyMap<string, readonly string[]>,
  schema: string,
  field: string,
  depth = 0,
): boolean {
  const own = new RegExp(String.raw`\b${field}\s*:`, "u");
  const bodies = declared.get(schema) ?? [];
  for (const body of bodies) {
    if (own.test(body)) return true;
    if (depth === BUILT_FROM_DEPTH) continue;
    for (const other of declared.keys()) {
      const isBuiltFrom =
        other !== schema &&
        new RegExp(String.raw`\b${other}\b`, "u").test(body);
      if (isBuiltFrom && doesDeclare(declared, other, field, depth + 1)) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Each named validator's text, by its bare name.
 */
function validatorDeclarations(): Map<string, string> {
  return new Map(
    declarationsIn(validatorSources).map(({ name, body }) => [
      name.slice(name.lastIndexOf(" ") + 1),
      body,
    ]),
  );
}

const VALIDATOR_PASSED = /\.validator\(\s*(\w+)\s*\)/u;

/**
 * Whether `body` parses `schema`: itself, or through the named validator
 * it passes whole, whose own text parses it.
 */
function doesParse(
  validators: ReadonlyMap<string, string>,
  body: string,
  schema: string,
): boolean {
  // A schema is a const, or a builder called at the parse (design 363).
  const parse = new RegExp(String.raw`\b${schema}(?:\(\))?\.parse\(`, "u");
  if (parse.test(body)) return true;
  const passed = VALIDATOR_PASSED.exec(body)?.[1];
  const helper = passed === undefined ? undefined : validators.get(passed);
  return helper !== undefined && parse.test(helper);
}

/**
 * What the text says of a `key` or `seen` row, or `undefined` when it
 * holds: the body parses the schema named, itself or through a named
 * validator that does, and the schema declares the field.
 */
function textRefusal(
  declared: ReadonlyMap<string, readonly string[]>,
  validators: ReadonlyMap<string, string>,
  body: string,
  replay: Replay,
): string | undefined {
  if (typeof replay === "string" || !("key" in replay || "seen" in replay)) {
    return undefined;
  }
  const [schema, field] =
    "key" in replay ? [replay.key, "idempotencyKey"] : replay.seen;
  if (!doesParse(validators, body, schema)) {
    return `does not parse ${schema}`;
  }
  return doesDeclare(declared, schema, field)
    ? undefined
    : `${schema} declares no ${field}`;
}

describe("every POST says how a late duplicate is made harmless (#1376)", () => {
  const found = posts();

  it("finds the POSTs it checks", () => {
    expect(found.length).toBeGreaterThan(90);
    expect(found.map(({ name }) => name)).toContain(
      "routes/api/strava.$key.ts POST",
    );
  });

  it("refuses a POST nobody has classified, and a row with no POST", () => {
    const names = new Set(found.map(({ name }) => name));
    expect(
      [...names].filter((name) => !Object.hasOwn(REPLAYS, name)),
    ).toStrictEqual([]);
    expect(
      Object.keys(REPLAYS).filter((name) => !names.has(name)),
    ).toStrictEqual([]);
  });

  it("holds each key and seen-state row to the text", () => {
    const declared = inputDeclarations();
    const validators = validatorDeclarations();
    const refused = found
      .map(({ name, body }) => {
        const replay = REPLAYS[name];
        const said =
          replay === undefined
            ? undefined
            : textRefusal(declared, validators, body, replay);
        return said === undefined ? undefined : `${name}: ${said}`;
      })
      .filter((line) => line !== undefined);
    expect(refused).toStrictEqual([]);
  });
});

describe("the replay text check", () => {
  const declared = new Map([
    ["base", ["const base = z.object({ idempotencyKey: z.string() });"]],
    ["built", ["const built = other.extend(base.shape);"]],
    ["seenInput", ["const seenInput = z.object({ seenAt: z.number() });"]],
    ["bare", ["const bare = z.object({ id: z.string() });"]],
  ]);

  it.each<[string, Replay, string | undefined]>([
    ["built.parse(data)", { key: "built" }, undefined],
    ["base.parse(data)", { key: "base" }, undefined],
    ["bare.parse(data)", { key: "bare" }, "bare declares no idempotencyKey"],
    ["bare.parse(data)", { key: "base" }, "does not parse base"],
    ["seenInput.parse(i)", { seen: ["seenInput", "seenAt"] }, undefined],
    [
      "seenInput.parse(i)",
      { seen: ["seenInput", "bannedAt"] },
      "seenInput declares no bannedAt",
    ],
    ["anything", "claim", undefined],
    ["anything", { claim: "D-1" }, undefined],
    ["anything", { open: 1 }, undefined],
    ["anything", { idempotent: "why" }, undefined],
  ])("reads %s as %j: %s", (body, replay, expected) => {
    expect(textRefusal(declared, new Map(), body, replay)).toBe(expected);
  });

  const validators = new Map([
    ["parsing", "function parsing(i) { return base.parse(read(i)); }"],
    ["passing", "function passing(i) { return read(i); }"],
  ]);

  it.each<[string, Replay, string | undefined]>([
    [".validator(parsing)", { key: "base" }, undefined],
    [".validator(passing)", { key: "base" }, "does not parse base"],
    [".validator(parsing)", { key: "built" }, "does not parse built"],
    [".validator(unknown)", { key: "base" }, "does not parse base"],
    ["parsing(input)", { key: "base" }, "does not parse base"],
  ])("follows a named validator: %s as %j: %s", (body, replay, expected) => {
    expect(textRefusal(declared, validators, body, replay)).toBe(expected);
  });

  it("reads the validators it follows", () => {
    expect(validatorDeclarations().get("photoUploadFrom")).toMatch(
      /\buploadPhotoFields\.parse\(/u,
    );
  });

  it("follows a schema built from another, but not without end", () => {
    const chain = new Map([
      ["a", ["const a = b.extend({});"]],
      ["b", ["const b = c.extend({});"]],
      ["c", ["const c = d.extend({});"]],
      ["d", ["const d = e.extend({});"]],
      ["e", ["const e = z.object({ idempotencyKey: z.string() });"]],
    ]);
    expect(doesDeclare(chain, "b", "idempotencyKey")).toBe(true);
    expect(doesDeclare(chain, "a", "idempotencyKey")).toBe(false);
  });
});

/**
 * Every test file, as text, read only when a row names it: a `stale`
 * cell is held to a test that is there.
 */
const testSources = import.meta.glob<string>("../**/*.test.{ts,tsx}", {
  import: "default",
  query: "?raw",
});

/**
 * What is wrong with a `stale` cell, or `undefined`: the file is a test
 * file, and it declares a test with that title that runs: `it(` or
 * `test(` itself, outside a comment, so a title that is only planned,
 * skipped or commented out is no test.
 */
async function staleRefusal(
  sources: Readonly<Record<string, () => Promise<string>>>,
  [file, title]: StaleTest,
): Promise<string | undefined> {
  const read = sources[file.replace(/^test\//u, "../")];
  if (read === undefined) return `${file} is not a test file`;
  const source = withoutComments(await read());
  const quoted = JSON.stringify(title).replaceAll(
    /[.*+?^${}()|[\]\\]/gu,
    String.raw`\$&`,
  );
  const declared = new RegExp(String.raw`\b(?:it|test)\(\s*${quoted}`, "u");
  return declared.test(source) ? undefined : `${file} has no test "${title}"`;
}

/**
The tests a row names, none for a row that names none.
*/
function staleTestsOf(replay: Replay): readonly StaleTest[] {
  return typeof replay === "object" && "seen" in replay
    ? (replay.stale ?? [])
    : [];
}

describe("every Desk action held to what the page showed names a test that refuses a stale press", () => {
  const found = posts().flatMap(({ name, body }) => {
    const replay = REPLAYS[name];
    return replay === undefined
      ? []
      : { name, replay, isAdmin: classOf(body) === "admin" };
  });

  it("finds the Desk's seen-state rows", () => {
    const desk = found.filter(
      ({ replay, isAdmin }) =>
        isAdmin && typeof replay === "object" && "seen" in replay,
    );
    expect(desk.length).toBeGreaterThan(10);
  });

  it("refuses a Desk row that names no test", () => {
    const unnamed = found
      .filter(
        ({ replay, isAdmin }) =>
          isAdmin &&
          typeof replay === "object" &&
          "seen" in replay &&
          staleTestsOf(replay).length === 0,
      )
      .map(({ name }) => name);
    expect(unnamed).toStrictEqual([]);
  });

  it("finds each test a row names", async () => {
    const named = found.flatMap(({ name, replay }) =>
      staleTestsOf(replay).map((test) => ({ name, test })),
    );
    const refused: string[] = [];
    for (const { name, test } of named) {
      const said = await staleRefusal(testSources, test);
      if (said !== undefined) refused.push(`${name}: ${said}`);
    }
    expect(refused).toStrictEqual([]);
  });
});

describe("the stale-test check", () => {
  const sources = {
    "../area/thing.test.ts": () =>
      Promise.resolve(
        [
          'it("refuses a late press", () => {});',
          'test(\n  "refuses a late (stale) press?",\n  () => {});',
          'it.todo("refuses a press nobody wrote");',
          'it.skip("refuses a press nobody runs", () => {});',
          'describe("refuses a press as a group", () => {});',
          '// it("refuses a press only a comment names", () => {});',
          '/* it("refuses a press a block comment names", () => {}); */',
        ].join("\n"),
      ),
  };

  it.each<[StaleTest, string | undefined]>([
    [["test/area/thing.test.ts", "refuses a late press"], undefined],
    [["test/area/thing.test.ts", "refuses a late (stale) press?"], undefined],
    [
      ["test/area/thing.test.ts", "refuses a late .stale. press?"],
      'test/area/thing.test.ts has no test "refuses a late .stale. press?"',
    ],
    [
      ["test/area/thing.test.ts", "refuses a press nobody wrote"],
      'test/area/thing.test.ts has no test "refuses a press nobody wrote"',
    ],
    [
      ["test/area/thing.test.ts", "refuses a press nobody runs"],
      'test/area/thing.test.ts has no test "refuses a press nobody runs"',
    ],
    [
      ["test/area/thing.test.ts", "refuses a press as a group"],
      'test/area/thing.test.ts has no test "refuses a press as a group"',
    ],
    [
      ["test/area/thing.test.ts", "refuses a press only a comment names"],
      'test/area/thing.test.ts has no test "refuses a press only a comment names"',
    ],
    [
      ["test/area/thing.test.ts", "refuses a press a block comment names"],
      'test/area/thing.test.ts has no test "refuses a press a block comment names"',
    ],
    [
      ["test/area/thing.test.ts", "refuses a late"],
      'test/area/thing.test.ts has no test "refuses a late"',
    ],
    [
      ["test/area/other.test.ts", "refuses a late press"],
      "test/area/other.test.ts is not a test file",
    ],
    [
      ["area/thing.test.ts", "refuses a late press"],
      "area/thing.test.ts is not a test file",
    ],
  ])("reads %j: %s", async (test, expected) => {
    expect(await staleRefusal(sources, test)).toBe(expected);
  });

  it("reads the test files a row can name", () => {
    expect(Object.keys(testSources)).toContain("../safety/bans.test.ts");
  });

  it.each<[Replay, readonly StaleTest[]]>([
    ["claim", []],
    [{ key: "input" }, []],
    [{ seen: ["input", "at"] }, []],
    [
      { seen: ["input", "at"], stale: [["test/a.test.ts", "refuses"]] },
      [["test/a.test.ts", "refuses"]],
    ],
  ])("reads the tests %j names: %j", (replay, expected) => {
    expect(staleTestsOf(replay)).toStrictEqual(expected);
  });
});

/**
 * The decision a row cites for not being held to a shown row, if it
 * cites one.
 */
function decisionOf(replay: Replay): Decision | undefined {
  if (typeof replay === "string") return undefined;
  if ("claim" in replay) return replay.claim;
  return "unseen" in replay ? replay.unseen : undefined;
}

/**
 * Whether a Desk action's row says how a stale press is answered: held to
 * a shown row (`seen`), whose test the stale-test check finds, or not
 * held to one for a decision it cites.
 */
function isAccountedFor(replay: Replay): boolean {
  const isSeen = typeof replay === "object" && "seen" in replay;
  return isSeen || decisionOf(replay) !== undefined;
}

/**
Whether `id` is a row of the decisions table: its id opens a table row.
*/
function isDecided(table: string, id: Decision): boolean {
  return table.includes(`\n| ${id} |`);
}

describe("a Desk action not held to a shown row cites the decision that says why", () => {
  const cited = posts().flatMap(({ name, body }) => {
    const replay = REPLAYS[name];
    const decision = replay === undefined ? undefined : decisionOf(replay);
    return decision === undefined
      ? []
      : { name, decision, isAdmin: classOf(body) === "admin" };
  });

  it("finds the rows that cite one", () => {
    expect(cited.length).toBeGreaterThan(5);
  });

  it("finds each decision cited in docs/decisions.md", () => {
    expect(
      cited
        .filter(({ decision }) => !isDecided(decisions, decision))
        .map(({ name, decision }) => `${name}: ${decision}`),
    ).toStrictEqual([]);
  });

  it("refuses a Desk action held to no shown row that cites no decision", () => {
    const uncited = posts()
      .filter(({ name, body }) => {
        const replay = REPLAYS[name];
        return (
          replay !== undefined &&
          classOf(body) === "admin" &&
          !isAccountedFor(replay)
        );
      })
      .map(({ name }) => name);
    expect(uncited).toStrictEqual([]);
  });

  it("is cited by Desk actions only: the decisions are about the Desk", () => {
    expect(
      cited.filter(({ isAdmin }) => !isAdmin).map(({ name }) => name),
    ).toStrictEqual([]);
  });
});

describe("the decision check", () => {
  it.each<[Replay, Decision | undefined]>([
    ["claim", undefined],
    [{ claim: "D-2" }, "D-2"],
    [{ key: "input" }, undefined],
    [{ key: "input", unseen: "D-3" }, "D-3"],
    [{ idempotent: "why" }, undefined],
    [{ idempotent: "why", unseen: "D-4" }, "D-4"],
    [{ seen: ["input", "at"] }, undefined],
    [{ open: 1 }, undefined],
  ])("reads the decision %j cites: %s", (replay, expected) => {
    expect(decisionOf(replay)).toBe(expected);
  });

  const table = "| id | decision |\n| D-24 | one |\n| D-246 | another |\n";

  it.each<[Decision, boolean]>([
    ["D-24", true],
    ["D-246", true],
    // Not the start of a longer id, and not an id named inside a row.
    ["D-2", false],
    ["D-46", false],
    ["D-247", false],
  ])("finds %s among the decisions: %s", (id, expected) => {
    expect(isDecided(table, id)).toBe(expected);
  });

  it.each<[Replay, boolean]>([
    ["claim", false],
    [{ claim: "D-2" }, true],
    [{ key: "input" }, false],
    [{ key: "input", unseen: "D-3" }, true],
    [{ idempotent: "why" }, false],
    [{ idempotent: "why", unseen: "D-4" }, true],
    [{ open: 1 }, false],
    [{ seen: ["input", "at"] }, true],
  ])("takes %j as a Desk row that says why: %s", (replay, expected) => {
    expect(isAccountedFor(replay)).toBe(expected);
  });

  it("does not take a decision named inside another's text for a row", () => {
    expect(isDecided("\n| D-1 | see D-9 | D-9 |\n", "D-9")).toBe(false);
  });
});
