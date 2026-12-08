/**
 * Server-function glue: zod-validates every input, resolves the session,
 * then delegates to the pure query modules. Route files import from here
 * (and only from here) — no business logic lives in `src/routes/feed/`.
 */
import { createServerFn } from "@tanstack/react-start";
import { setResponseHeaders } from "@tanstack/react-start/server";

import { coreDb, primaryCoreDb } from "../../env";
import { optionalUserId, requireUserId, verifiedUserId } from "../auth";
import {
  attachKitInput,
  bandCountsInput,
  bandSignalsInput,
  changePiecesInput,
  coordinatesInput,
  entryIdInput,
  feedInput,
  handleInput,
  publicKitInput,
  publicProfileInput,
  itemBandStatInput,
  piecesEntryInput,
  judgeBacklogKitInput,
  saveBacklogRowInput,
  searchInput,
  submitVerdictInput,
  usefulInput,
  userIdInput,
} from "./inputs";
import {
  attachContext,
  attachRunInput,
  changePieces,
  piecesContext,
  prefillForRun,
  saveBacklogRow,
  unjudgedRunCount,
  verdictBacklog,
} from "./attach";
import {
  compactConditions,
  conditionsHome,
  consensusAt,
  coverageLadder,
  garmentBandCountOrNone,
  garmentBandsInput,
  ladderFrom,
} from "./consensus";
import {
  attachKit,
  entryDetailForViewer,
  itemBandWearStat,
  judgeKit,
  recordVerdictPrompted,
  shouldPromptForVerdict,
  submitVerdict,
  verdictBandCounts,
  bandSignalsForEntry,
  bandRunsInput,
  recentRunsInBand,
  photoUploadFrom,
  uploadPhotoAnswer,
  deleteEntryPhoto,
  photoIdInput,
  retractEntry,
  setUsefulReaction,
} from "./entries";
import {
  followingFeed,
  follow,
  unfollow,
  ownProfile,
  profileAtHandle,
  visibleRunnerHandle,
  searchRunners,
} from "./following";
import {
  decideReview,
  deleteAfterCase,
  moderateContent,
  moderateGarmentPhoto,
  decideRemovalRequest,
} from "./moderation";
import {
  copyrightHoldInput,
  garmentMatchActionInput,
  removalDecisionInput,
  reviewActionInput,
  takedownInput,
} from "../safety";
import { requireAdmin } from "../safety/rules";
import { unitsFor } from "./conditions";
import { publicKitForPage, publicProfileForPage } from "./public-web";
import { nowSeconds } from "../../lib/now";
import { purgePublicPagesFor } from "../ops/public-web";
import { captureException } from "../ops/sentry";

export const attachKitAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => attachKitInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    const entryId = await attachKit({ userId, ...data });
    return { entryId };
  });

// A2 reads the run's own conditions, never the device's (round 22), so the
// picker and the suggestion are keyed by the run rather than by a position
// — see `./attach-context`.
export const attachContextQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => attachRunInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return attachContext(userId, data.runId);
  });

export const prefillForRunQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => attachRunInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return prefillForRun(userId, data.runId);
  });

// ---- The verdict (A3) -------------------------------------------------------

export const submitVerdictAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => submitVerdictInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await submitVerdict({ userId, ...data }, purgePublicPagesFor(userId));
  });

// ---- Change pieces (Round 65 · 380, #1258) ---------------------------------

// A2 reopened from a logged kit: the closet, the run's conditions and the
// pieces the kit holds — see `./attach/pieces`.
export const piecesContextQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => piecesEntryInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return piecesContext(userId, data.entryId);
  });

export const changePiecesAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => changePiecesInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await changePieces({ userId, ...data }, purgePublicPagesFor(userId));
  });

// ---- The verdict backlog (DS2) ----------------------------------------------

export const verdictBacklogQuery = createServerFn({ method: "GET" }).handler(
  async () => verdictBacklog(await requireUserId()),
);

export const unjudgedRunCountQuery = createServerFn({ method: "GET" }).handler(
  async () => unjudgedRunCount(await requireUserId()),
);

export const saveBacklogRowAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => saveBacklogRowInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return saveBacklogRow({ userId, ...data });
  });

// A backlog row over a kit its run already has: the verdict alone, held to
// the entry's revision as the table loaded it (design 321, #1404).
export const judgeBacklogKitAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => judgeBacklogKitInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return judgeKit({ userId, ...data });
  });

export const verdictBandCountsQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => bandCountsInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return verdictBandCounts(userId, data.bandFloorC, data.excludeEntryId);
  });

export const bandSignalsQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => bandSignalsInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return bandSignalsForEntry(userId, data.entryId, data.bandFloorC);
  });

export const bandRunsQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => bandRunsInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return recentRunsInBand(userId, data.bandFloorC, data.excludeEntryId);
  });

export const itemBandWearStatQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => itemBandStatInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return itemBandWearStat(userId, data.itemId, data.bandFloorC);
  });

export const shouldPromptForVerdictQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => entryIdInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return shouldPromptForVerdict(userId, data.entryId);
  });

export const recordVerdictPromptedAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => entryIdInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await recordVerdictPrompted(userId, data.entryId);
  });

// ---- Entry detail (D) --------------------------------------------------------

export const entryDetailQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => entryIdInput.parse(input))
  .handler(async ({ data }) => {
    // A session, not an optional one (task 128, SAF-14): "public" means
    // visible to signed-in runners, never the open web (decision D-58), so
    // a signed-out request — a crawler's included — gets nothing.
    const viewerId = await requireUserId();
    return entryDetailForViewer(data.entryId, viewerId);
  });

// ---- The public kit (round 41 #86c, D-151) -----------------------------------

// For anyone, signed in or not, and the same for both (D-154): no session
// is read, so nothing about the viewer can reach the page. The page's cache
// headers go on whatever response carries it — the document when rendered
// on the server, this call's own when a browser asks.
export const publicKitQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => publicKitInput.parse(input))
  .handler(async ({ data }) =>
    publicKitForPage(data.entryId, (headers) => {
      setResponseHeaders(new Headers(headers));
    }),
  );

// ---- The public profile (round 41 #86d, D-151) -------------------------------

// For anyone, and the same for both, exactly as the public kit above: no
// session is read, and the page's cache headers go on whatever response
// carries it.
export const publicProfileQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => publicProfileInput.parse(input))
  .handler(async ({ data }) =>
    publicProfileForPage(data.handle, data.all === true, (headers) => {
      setResponseHeaders(new Headers(headers));
    }),
  );

// ---- Useful reactions (D-11) -------------------------------------------------

export const setUsefulAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => usefulInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await verifiedUserId();
    return setUsefulReaction(data.entryId, userId, data.useful);
  });

// ---- Follows ------------------------------------------------------------------

export const followAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => userIdInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await verifiedUserId();
    await follow(userId, data.userId);
  });

export const unfollowAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => userIdInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await unfollow(userId, data.userId);
  });

// ---- Following feed (E1) -----------------------------------------------------

export const followingFeedQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => feedInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return followingFeed(userId, data.cursor);
  });

// ---- Your conditions (E2-lite) -----------------------------------------------

export const yourConditionsQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => coordinatesInput().parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return consensusAt(data.lat, data.lng, nowSeconds(), userId);
  });

/**
 * For the Following feed's loader: where the Conditions tab looks without
 * asking — the saved location, and the city label if one was typed (round
 * 22, E2-lite).
 */
export const feedConditionsQuery = createServerFn({ method: "GET" }).handler(
  async () => ({ home: await conditionsHome(await requireUserId()) }),
);

/**
 * E1's compact line (FEED-9): the viewer's conditions matched at their
 * saved place, or nothing. The loader streams it rather than awaiting it,
 * because the reading for now can cost a provider call (design 306). It
 * never rejects: a failure is reported and answers nothing.
 */
export const compactConditionsQuery = createServerFn({ method: "GET" }).handler(
  async () => compactConditions(await requireUserId(), nowSeconds()),
);

/**
 * O6, the Call tab's teaser: where the runner is on the ladder, from the
 * bands they have logged in.
 */
export const callLadderQuery = createServerFn({ method: "GET" }).handler(
  async () => ladderFrom(await coverageLadder(await requireUserId())),
);

// ---- Units (R-6) --------------------------------------------------------------

/**
 * The viewer's own units, for the screens that render measured values.
 *
 * `optionalUserId` rather than `requireUserId`: a signed-out viewer still
 * renders numbers, and gets the defaults. Refusing here would make the
 * unit preference an auth gate on the feed.
 */
export const viewerUnitsQuery = createServerFn({ method: "GET" }).handler(
  async () => unitsFor(coreDb(), await optionalUserId()),
);

// ---- Profiles (G/H) -----------------------------------------------------------

export const ownProfileQuery = createServerFn({ method: "GET" }).handler(
  async () => {
    const userId = await requireUserId();
    return ownProfile(userId);
  },
);

export const runnerHandleQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => userIdInput.parse(input))
  .handler(async ({ data }) => {
    // H requires sign-in, so its data does too (task 128, SAF-14).
    const viewerId = await requireUserId();
    return visibleRunnerHandle(data.userId, viewerId);
  });

export const profileAtHandleQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => handleInput.parse(input))
  .handler(async ({ data }) => {
    const viewerId = await requireUserId();
    return profileAtHandle(viewerId, data.handle);
  });

// ---- Username search ------------------------------------------------------------

export const searchQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => searchInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return searchRunners(userId, data.prefix);
  });

// ---- Photos -----------------------------------------------------------------

/**
 * Multipart, not base64.
 *
 * The previous version encoded the file to base64 in the browser and
 * decoded it here with a byte-at-a-time loop. That is ~33% more bytes on
 * the wire, plus two full passes over up to 10MB inside a 128MB isolate —
 * pure overhead, and it stacked badly against the image resize that runs
 * next. TanStack's types special-case FormData for POST server functions
 * (see ValidateValidatorInput), so the file streams as multipart and the
 * handler gets bytes with no transcode. No URL is involved, so this stays
 * a called server function rather than a fetch to a string path.
 *
 * Size is checked before the bytes are read, so an oversized upload is
 * rejected without allocating it.
 */
export const uploadPhotoAction = createServerFn({ method: "POST" })
  .validator(photoUploadFrom)
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return uploadPhotoAnswer({
      userId,
      entryId: data.entryId,
      contentType: data.contentType,
      bytes: await data.file.arrayBuffer(),
      idempotencyKey: data.idempotencyKey,
    });
  });

// ---- Taking it back (task 128 · SAF-3) ---------------------------------------

export const retractEntryAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => entryIdInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await retractEntry(
      primaryCoreDb(),
      userId,
      data.entryId,
      captureException,
      purgePublicPagesFor(userId),
    );
  });

export const deleteEntryPhotoAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => photoIdInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    await deleteEntryPhoto(
      primaryCoreDb(),
      userId,
      data.photoId,
      captureException,
      purgePublicPagesFor(userId),
    );
  });

/**
 * The bands a garment has a record in, for round 26's delete sheet (task
 * 128 · SAF-16), asked for when the sheet opens — `undefined` when the
 * count failed, which the sheet reads as "leave the row out". Feed's because the
 * band is the run's weather; the closet route hands it to the sheet.
 */
export const garmentBandCountQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => garmentBandsInput.parse(input))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return garmentBandCountOrNone(coreDb(), userId, data.itemId);
  });

/**
 * A review queue decision that can take content down (task 128 · SAF-5).
 * Admin-only; the decision lives in `./moderation`.
 */
export const decideReviewAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => reviewActionInput().parse(input))
  .handler(async ({ data }) => {
    const reviewerId = requireAdmin(await verifiedUserId());
    return {
      outcome: await decideReview(primaryCoreDb(), reviewerId, data),
    };
  });

/**
 * A garment photo found by copy search, taken down from Review (R-167,
 * design 159): a Remove that tells its owner, or a quarantine that tells
 * nobody. Admin-only; the takedown lives in `./garment-moderation`.
 */
export const decideGarmentMatchAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => garmentMatchActionInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    return {
      outcome: await moderateGarmentPhoto(primaryCoreDb(), {
        actorId,
        ...data,
      }),
    };
  });

/**
A copyright takedown from the Desk (SAF-6).
*/
export const takedownAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => takedownInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    return {
      outcome: await moderateContent(primaryCoreDb(), {
        actorId,
        action: "takedown",
        subjectType: data.subjectType,
        subjectId: data.subjectId,
        reason: "copyright",
        notice: data.notice,
      }),
    };
  });

/**
 * The Desk's "Case over: delete" on a copyright hold under a litigation
 * hold (D-146): the case ended against the runner, so it is deleted now.
 */
export const caseOverDeleteAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => copyrightHoldInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    return deleteAfterCase(primaryCoreDb(), actorId, data.holdId);
  });

/**
An operator's decision on a `/takedown` request (design 136, D-117).
*/
export const decideRemovalRequestAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => removalDecisionInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    return {
      outcome: await decideRemovalRequest(
        primaryCoreDb(),
        actorId,
        data.requestId,
        data,
      ),
    };
  });
