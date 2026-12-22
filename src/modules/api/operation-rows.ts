/**
 * The rows of the API's operation table, and nothing else: what a row may
 * say is in `operations.ts`, and what a row's `run` does is in the file
 * its handler comes from. The duplicate check does not read this file, as
 * every row has the shape of every other, so
 * `test/architecture/operation-rows.node.test.ts` refuses anything here
 * that is not an import or a row.
 */
import { z } from "zod";
import { env } from "../../env";
import {
  apiAccountGateSchema,
  apiAccountSchema,
  apiOnboardingSchema,
  apiPreferencesSchema,
} from "../../lib/contracts/api-v1/account";
import {
  apiSessionViewSchema,
  apiSignedInSchema,
  apiSignedOutSchema,
  apiSignInBodySchema,
} from "../../lib/contracts/api-v1/auth";
import { apiBands, bandsSchemas } from "../../lib/contracts/api-v1/bands";
import { apiCallSchema, callQueryShape } from "../../lib/contracts/api-v1/call";
import {
  apiLinkReadSchema,
  linkReadBodySchema,
  linkReadIdSchema,
} from "../../lib/contracts/api-v1/links";
import {
  apiAccountTotalsSchema,
  bandHistoryQueryShape,
  bandQueryShape,
  bandVerdictsSchema,
  closetPieceWearSchema,
  kitIdSchema,
  kitSchemas,
  kitSignalsSchema,
  newKitBodySchema,
  runRemovalsQueryShape,
  runRemovalsSchema,
  verdictBodySchema,
} from "../../lib/contracts/api-v1/kits";
import {
  feedPlaceSchema,
  feedQueryShape,
  placeQueryShape,
  wornNowSchema,
} from "../../lib/contracts/api-v1/feed";
import {
  healthRunBodySchema,
  oneRunSchema,
  savedHealthRunSchema,
} from "../../lib/contracts/api-v1/run";
import { apiMetaSchema } from "../../lib/contracts/api-v1/meta";
import {
  addedPieceSchema,
  closetPieceBandsSchema,
  closetQueryShape,
  closetSchemas,
  newPieceBodySchema,
  photoBytesSchema,
  photoSizeSchema,
} from "../../lib/contracts/api-v1/closet";
import {
  apiIdSchema,
  apiSchemaNames,
  onePieceSchemas,
  pageQueryShape,
  pieceSchemas,
  piecesPageSchemas,
  type ApiSchemaNames,
} from "../../lib/contracts/api-v1/reads";
import {
  pieceRunsQueryShape,
  runSchemas,
  runsPageSchemas,
  runsQueryShape,
} from "../../lib/contracts/api-v1/runs";
import { apiAuth, endApiSessionOf } from "../auth/api-sessions";
import {
  accountAnswer,
  accountGate,
  accountPreferences,
  accountTotals,
  onboardingAnswer,
} from "./account";
import { callAnswer } from "./call";
import {
  addKit,
  bandRuns,
  bandVerdicts,
  closetPieceWear,
  kitOptions,
  kitPhoto,
  kitSignals,
  oneKit,
  runRemovals,
  submitVerdict,
  suggestedKit,
} from "./kits";
import { feedConditions, feedPage, feedPlace, savedConditions } from "./feed";
import { linkRead, startLinkRead } from "./links";
import { apiMeta } from "./meta";
import { forwardSignIn } from "./auth-forward";
import {
  addPiece,
  closetPhoto,
  closetPiece,
  closetPieceBands,
  closetPieces,
} from "./closet";
import { onePiece, piecesPage } from "./pieces";
import { addHealthRun, oneRun } from "./run";
import { pieceRunsPage, runDeps, runsPage } from "./runs";
import { sessionView, signOut } from "./session-view";
import {
  noInput,
  NOT_FOUND,
  openOperation,
  ownRead,
  sessionOperation,
  signedInRead,
  tokenOperation,
  type Operation,
} from "./operations";

/**
 * Every row the API answers, built afresh on each call: `operations()`
 * keeps the first, and a test that reads a row builds its own. `names`
 * is where the schemas two answers hold are named (each scope's piece
 * and run): the OpenAPI document's build hands in its own and reads the
 * names back; the Worker's are never read.
 */
export function operationRows(
  names: ApiSchemaNames = apiSchemaNames(),
): readonly Operation[] {
  const pieces = pieceSchemas(names);
  const runs = runsPageSchemas(runSchemas(names));
  const closet = closetSchemas(names);
  const kits = kitSchemas(names);
  return [
    openOperation({
      id: "meta",
      method: "GET",
      path: "/v1/meta",
      ...noInput(),
      response: apiMetaSchema,
      run: () => apiMeta(),
    }),
    tokenOperation({
      id: "pieces",
      path: "/v1/pieces",
      params: z.strictObject({}),
      query: z.strictObject(pageQueryShape()),
      response: piecesPageSchemas(pieces),
      run: ({ holder, query }) => piecesPage(holder, query),
    }),
    tokenOperation({
      id: "piece",
      path: "/v1/pieces/:pieceId",
      params: z.strictObject({ pieceId: apiIdSchema() }),
      query: z.strictObject({}),
      problems: ["NOT_FOUND"],
      response: onePieceSchemas(pieces),
      run: async ({ holder, params }) =>
        (await onePiece(holder, params.pieceId)) ?? NOT_FOUND,
    }),
    tokenOperation({
      id: "pieceRuns",
      path: "/v1/pieces/:pieceId/runs",
      params: z.strictObject({ pieceId: apiIdSchema() }),
      query: z.strictObject(pieceRunsQueryShape()),
      problems: ["NOT_FOUND", "UPSTREAM_UNAVAILABLE"],
      response: runs,
      run: async ({ holder, params, query: { asOf, ...window } }) =>
        (await pieceRunsPage(
          holder,
          params.pieceId,
          { ...window, through: asOf },
          runDeps(env, holder.userId),
        )) ?? NOT_FOUND,
    }),
    tokenOperation({
      id: "runs",
      path: "/v1/runs",
      params: z.strictObject({}),
      query: z.strictObject(runsQueryShape()),
      problems: ["UPSTREAM_UNAVAILABLE"],
      response: runs,
      run: ({ holder, query: { to, ...window } }) =>
        runsPage(
          holder,
          { ...window, through: to },
          runDeps(env, holder.userId),
        ),
    }),
    tokenOperation({
      id: "bands",
      path: "/v1/bands",
      params: z.strictObject({}),
      query: z.strictObject({}),
      response: bandsSchemas(),
      run: ({ holder }) => ({ data: apiBands(), scope: holder.scope }),
    }),
    // The app's session (design 370 §A3). Sign-in is open: it makes the
    // session the other two hold.
    openOperation({
      id: "sign-in",
      method: "POST",
      repeats: "creates-nothing",
      path: "/v1/auth/sign-in/email",
      ...noInput(),
      body: apiSignInBodySchema(),
      answersBearer: true,
      problems: ["CREDENTIALS_REFUSED", "RATE_LIMITED", "ACCOUNT_UNAVAILABLE"],
      response: apiSignedInSchema(),
      run: ({ body, connectingIp }) =>
        forwardSignIn(apiAuth(), body, connectingIp, endApiSessionOf),
    }),
    // Any session a purge has not reached may end, as on the web.
    sessionOperation({
      id: "sign-out",
      method: "POST",
      repeats: "creates-nothing",
      path: "/v1/auth/sign-out",
      gate: "requireUserIdWhileLeaving",
      ...noInput(),
      response: apiSignedOutSchema(),
      run: signOut,
    }),
    // A runner behind on the terms is told who they are; the next row
    // that needs the terms says so.
    sessionOperation({
      id: "session",
      method: "GET",
      path: "/v1/session",
      gate: "requireUserIdBeforeTerms",
      ...noInput(),
      response: apiSessionViewSchema(),
      run: sessionView,
    }),
    // What the app asks at launch (design 378). The gate answers every
    // runner a purge has not reached: "leaving" and "needs-terms" are
    // answers here, not refusals, so one read says which it is.
    sessionOperation({
      id: "account",
      path: "/v1/account",
      ...ownRead(),
      response: apiAccountSchema(),
      run: accountAnswer,
    }),
    sessionOperation({
      id: "accountGate",
      method: "GET",
      path: "/v1/account/gate",
      gate: "requireUserIdWhileLeaving",
      ...noInput(),
      response: apiAccountGateSchema(),
      run: accountGate,
    }),
    sessionOperation({
      id: "accountOnboarding",
      path: "/v1/account/onboarding",
      ...ownRead(),
      response: apiOnboardingSchema(),
      run: onboardingAnswer,
    }),
    sessionOperation({
      id: "accountPreferences",
      path: "/v1/account/preferences",
      ...ownRead(),
      response: apiPreferencesSchema(),
      run: accountPreferences,
    }),
    // Add by link (design 378 §B): the read a pasted link starts, its
    // poll, and the save.
    sessionOperation({
      id: "startLinkRead",
      method: "POST",
      path: "/v1/link-reads",
      gate: "requireUserId",
      repeats: "natural-key",
      ...noInput(),
      body: linkReadBodySchema(),
      response: apiLinkReadSchema(),
      problems: ["LINK_DENIED", "RATE_LIMITED"],
      run: startLinkRead,
    }),
    sessionOperation({
      id: "linkRead",
      path: "/v1/link-reads/:readId",
      ...signedInRead({ readId: linkReadIdSchema() }, {}),
      response: apiLinkReadSchema(),
      run: linkRead,
    }),
    sessionOperation({
      id: "addClosetPiece",
      method: "POST",
      path: "/v1/closet/pieces",
      gate: "requireUserId",
      repeats: "header-key",
      ...noInput(),
      body: newPieceBodySchema(),
      response: addedPieceSchema(),
      problems: ["CONFLICT", "LINK_DENIED"],
      run: addPiece,
    }),
    sessionOperation({
      id: "closetPieceBands",
      path: "/v1/closet/pieces/:pieceId/bands",
      ...signedInRead({ pieceId: apiIdSchema() }, {}),
      response: closetPieceBandsSchema(),
      run: closetPieceBands,
    }),
    sessionOperation({
      id: "call",
      path: "/v1/call",
      ...signedInRead({}, callQueryShape()),
      response: apiCallSchema(),
      run: callAnswer,
    }),
    // The app's closet (design 374): the web's closet, through the same
    // `closet/ops` reads, for a runner on the terms as the web asks.
    sessionOperation({
      id: "closet",
      path: "/v1/closet/pieces",
      ...signedInRead({}, closetQueryShape()),
      response: closet.list,
      run: closetPieces,
    }),
    sessionOperation({
      id: "closetPiece",
      path: "/v1/closet/pieces/:pieceId",
      ...signedInRead({ pieceId: apiIdSchema() }, {}),
      problems: ["NOT_FOUND"],
      response: closet.one,
      run: async (input) => (await closetPiece(input)) ?? NOT_FOUND,
    }),
    // The photo's version rides the path as the web's does (`v`), for the
    // cache alone: the row reads the stored photo whatever it says.
    sessionOperation({
      id: "closetPhoto",
      path: "/v1/closet/pieces/:pieceId/photos/:size",
      ...signedInRead(
        {
          pieceId: apiIdSchema(),
          size: photoSizeSchema(),
        },
        { v: z.string().max(40).optional() },
      ),
      problems: ["NOT_FOUND"],
      response: photoBytesSchema(),
      run: async (input) => (await closetPhoto(input)) ?? NOT_FOUND,
    }),
    // A kit on a run and its verdict (design 383). A run or a kit that is
    // not the runner's to use is NOT_FOUND; the reads that only count
    // their own answer nothing for it.
    sessionOperation({
      id: "kitOptions",
      path: "/v1/runs/:runId/kit-options",
      ...signedInRead({ runId: apiIdSchema() }, {}),
      problems: ["NOT_FOUND"],
      response: kits.options,
      run: async (input) => (await kitOptions(input)) ?? NOT_FOUND,
    }),
    sessionOperation({
      id: "suggestedKit",
      path: "/v1/runs/:runId/suggested-kit",
      ...signedInRead({ runId: apiIdSchema() }, {}),
      response: kits.suggested,
      run: suggestedKit,
    }),
    sessionOperation({
      id: "runRemovals",
      path: "/v1/runs/:runId/removals",
      ...signedInRead({ runId: apiIdSchema() }, runRemovalsQueryShape()),
      response: runRemovalsSchema(),
      run: runRemovals,
    }),
    sessionOperation({
      id: "attachKit",
      method: "POST",
      path: "/v1/kits",
      gate: "requireUserId",
      repeats: "header-key",
      body: newKitBodySchema(),
      params: z.strictObject({}),
      query: z.strictObject({}),
      problems: ["NOT_FOUND", "CONFLICT"],
      response: kitIdSchema(),
      run: async (input) => (await addKit(input)) ?? NOT_FOUND,
    }),
    sessionOperation({
      id: "kit",
      path: "/v1/kits/:kitId",
      ...signedInRead({ kitId: apiIdSchema() }, {}),
      problems: ["NOT_FOUND"],
      response: kits.one,
      run: async (input) => (await oneKit(input)) ?? NOT_FOUND,
    }),
    sessionOperation({
      id: "submitVerdict",
      method: "POST",
      path: "/v1/kits/:kitId/verdict",
      gate: "requireUserId",
      repeats: "natural-key",
      body: verdictBodySchema(),
      params: z.strictObject({ kitId: apiIdSchema() }),
      query: z.strictObject({}),
      problems: ["NOT_FOUND", "CONFLICT"],
      response: kitIdSchema(),
      run: async (input) => (await submitVerdict(input)) ?? NOT_FOUND,
    }),
    sessionOperation({
      id: "kitSignals",
      path: "/v1/kits/:kitId/signals",
      ...signedInRead({ kitId: apiIdSchema() }, bandQueryShape()),
      response: kitSignalsSchema(),
      run: kitSignals,
    }),
    sessionOperation({
      id: "bandRuns",
      path: "/v1/band-runs",
      ...signedInRead({}, bandHistoryQueryShape()),
      response: kits.bandRuns,
      run: bandRuns,
    }),
    sessionOperation({
      id: "bandVerdicts",
      path: "/v1/band-verdicts",
      ...signedInRead({}, bandHistoryQueryShape()),
      response: bandVerdictsSchema(),
      run: bandVerdicts,
    }),
    sessionOperation({
      id: "closetPieceWear",
      path: "/v1/closet/pieces/:pieceId/wear",
      ...signedInRead({ pieceId: apiIdSchema() }, bandQueryShape()),
      response: closetPieceWearSchema(),
      run: closetPieceWear,
    }),
    sessionOperation({
      id: "accountTotals",
      path: "/v1/account/totals",
      ...ownRead(),
      response: apiAccountTotalsSchema(),
      run: accountTotals,
    }),
    // The feed (design 383 §D).
    sessionOperation({
      id: "feed",
      path: "/v1/feed",
      ...signedInRead({}, feedQueryShape()),
      response: kits.feed,
      run: feedPage,
    }),
    sessionOperation({
      id: "feedPlace",
      path: "/v1/feed/place",
      ...ownRead(),
      response: feedPlaceSchema(),
      run: feedPlace,
    }),
    sessionOperation({
      id: "feedConditions",
      path: "/v1/feed/conditions",
      ...signedInRead({}, placeQueryShape()),
      response: wornNowSchema(),
      run: feedConditions,
    }),
    sessionOperation({
      id: "savedConditions",
      path: "/v1/feed/conditions/saved",
      ...ownRead(),
      response: wornNowSchema(),
      run: savedConditions,
    }),
    sessionOperation({
      id: "kitPhoto",
      path: "/v1/kits/:kitId/photos/:photoId",
      ...signedInRead({ kitId: apiIdSchema(), photoId: apiIdSchema() }, {}),
      problems: ["NOT_FOUND"],
      response: photoBytesSchema("image/jpeg"),
      run: async (input) => (await kitPhoto(input)) ?? NOT_FOUND,
    }),
    // One run, and a run from Apple Health (design 379).
    sessionOperation({
      id: "run",
      path: "/v1/runs/:runId",
      ...signedInRead({ runId: apiIdSchema() }, {}),
      problems: ["NOT_FOUND"],
      response: oneRunSchema(),
      run: async (input) => (await oneRun(input)) ?? NOT_FOUND,
    }),
    sessionOperation({
      id: "healthRun",
      method: "POST",
      path: "/v1/runs/health",
      gate: "requireUserId",
      repeats: "header-key",
      ...noInput(),
      body: healthRunBodySchema(),
      response: savedHealthRunSchema(),
      problems: ["CONFLICT", "RATE_LIMITED"],
      run: addHealthRun,
    }),
  ];
}
