/**
 * Server-function glue: zod-validates every input, resolves the session,
 * then delegates. Route files import from here and only from here — no
 * business logic lives in `src/routes/safety/`.
 *
 * Nothing in this file can be imported by a test (R-41: `createServerFn`
 * drags TanStack Start's virtual entries in with it), which is why the
 * schemas live in `./inputs` and every decision lives in a sibling that a
 * test can reach.
 */
import { createServerFn } from "@tanstack/react-start";

import { getRequest } from "@tanstack/react-start/server";

import {
  ageClosure,
  deletionLinksOf,
  reopenDeletionWrites,
  reopenHeldBy,
  sendDeletionLink,
} from "../account/data";
import { emailDepsFromEnv } from "../email";
import { deploymentPosture, requireUserId, verifiedUserId } from "../auth";

import { verifyTurnstileToken } from "../ops/edge";
import { oweInCore, oweInCoreWhere } from "../ops/outbox";
import { turnstileAttempt } from "../ops/edge";
import { requireAdmin } from "./rules/admin";
import { isAgeClosure } from "./rules/contracts";
import {
  blockAndDeclineAll,
  confirmTakedownRequest,
  fileTakedownRequest,
  pendingTakedownCount,
  pendingTakedownPage,
  REMOVAL_REQUESTS_PURGE_KEY,
} from "./takedowns/takedown-requests";
import {
  takedownBlocksListed,
  unblockTakedownKey,
} from "./takedowns/takedown-blocks";

import { coreDb, env, primaryCoreDb } from "../../env";
import { nowSeconds } from "../../lib/now";
import { TURNSTILE_ACTIONS } from "../../lib/turnstile-actions";
import { outboxInsert, outboxInsertWhere, oweOutbox } from "../ops/outbox";
import { purgePublicPages, purgePublicPagesFor } from "../ops/public-web";
import { captureException } from "../ops/sentry";
import { settleOwedEmail } from "../ops/owed-email";
import { Uncounted } from "../ops/limits";

import { keepAccount } from "./runners/account-flags";
import {
  banEmail,
  banUser,
  deskReopenAnswer,
  reopenEmailFor,
  unbanUser,
} from "./runners/bans";
import { accountCount, listAccounts } from "../account/access";
import { forceRename, reviewFlaggedHandle } from "../account/handles";
import { placeholderHandle, renameRecord } from "./runners/rename";
import { deskRunners, runnerCounts, runnersAmong } from "./runners/runners";
import { deskKitFor } from "./review/desk-kit";
import { duplicateProducts } from "./review/duplicates";
import { duplicatesReport } from "./review/duplicates-report";
import {
  blockRunner,
  blockedCount,
  blockedRunners,
  unblockRunner,
} from "./reports/blocks";
import { deniedDomains, denyDomain, undenyDomain } from "./rules/denylist";
import {
  banUserInput,
  blockRunnerInput,
  unblockRunnerInput,
  copyrightHoldInput,
  deskKitInput,
  counterNoticeInput,
  denyDomainPress,
  undenyDomainInput,
  fileReportInput,
  takedownRequestInput,
  takedownConfirmInput,
  blockRequesterInput,
  removalRequestsSearch,
  unblockRequesterInput,
  forceRenameInput,
  handleReviewInput,
  ncmecReportInput,
  releaseHoldsInput,
  runnersFilterInput,
  runRemovalsInput,
  unbanUserInput,
  deletionLinkInput,
  keepAccountInput,
  reportersInput,
} from "./inputs";
import { reportersFor } from "./review/review-audit";
import { removalsOnRun } from "./takedowns/run-removals";
import { burstsToRelease, releaseHolds } from "./review/release";
import { fileReport } from "./reports/reports";
import { pendingReviewQueue } from "./review/review";
import {
  quarantineCount,
  quarantinedContentFor,
  recordNcmecReport,
} from "./takedowns/quarantine";
import {
  heldCopyrightContent,
  recordCounterNotice,
  recordCourtAction,
  restoreAfterCase,
} from "./takedowns/copyright-holds";

export const fileReportAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => fileReportInput().parse(input))
  .handler(async ({ data }) => {
    // Waits for a confirmed address (seam 7; D-113): the gate says so.
    const reporterId = await verifiedUserId();
    // The block rides with the report (W1's checkbox) rather than being a
    // second round trip the reporter could lose; `fileReport` owns that
    // decision, because a route may not branch.
    // `oweInCore` owes the removal alert in the report's batch (design
    // 136); handed in because `ops` imports this module.
    return fileReport(
      { reporterId, ...data },
      oweInCore,
      purgePublicPagesFor(reporterId),
    );
  });

export const blockRunnerAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => blockRunnerInput().parse(input))
  .handler(async ({ data }) => {
    const blockerId = await requireUserId();
    await blockRunner(blockerId, data.userId, data.idempotencyKey);
    return { blocked: true };
  });

export const unblockRunnerAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => unblockRunnerInput().parse(input))
  .handler(async ({ data }) => {
    const blockerId = await requireUserId();
    await unblockRunner(blockerId, data);
    return { blocked: false };
  });

export const blockedRunnersQuery = createServerFn({ method: "GET" }).handler(
  async () => {
    const blockerId = await requireUserId();
    return { blocked: await blockedRunners(blockerId) };
  },
);

/**
Settings' "Blocked runners" count, without reading the roster.
*/
export const blockedCountQuery = createServerFn({ method: "GET" }).handler(
  async () => {
    const blockerId = await requireUserId();
    return { blockedCount: await blockedCount(blockerId) };
  },
);

/**
 * What the Desk took off the viewer's own run (R-140), for the band where
 * it was. The read is scoped to the viewer as the run's author, so another
 * runner's run answers nothing.
 */
export const runRemovalsQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => runRemovalsInput().parse(data))
  .handler(async ({ data }) => {
    const ownerId = await requireUserId();
    return removalsOnRun(coreDb(), ownerId, data.runId, data.since);
  });

export const reviewQueueQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => removalRequestsSearch().parse(data ?? {}))
  .handler(async ({ data }) => {
    const adminId = requireAdmin(await verifiedUserId());
    const page = await pendingTakedownPage(coreDb(), { after: data.after });
    return {
      // The copies search reads on its own, and a failure is reported.
      queue: await pendingReviewQueue({
        copies: {
          report: captureException,
        },
      }),
      // Design 136: `/takedown` requests, which carry their own decision
      // and so are not review rows, waiting above them (round 35 #58e).
      // A page at a time (owner, 2026-11-24), after `after`.
      requests: page.requests,
      requestsPage: { after: data.after, next: page.next, before: page.before },
      // How many are pending in all, listed or not.
      requestsPending: await pendingTakedownCount(coreDb()),
      // Design 137: the blocks Block and decline all made, for Unblock.
      blocks: await takedownBlocksListed(coreDb()),
      // C12: what is held for NCMEC, and whether it has been reported.
      quarantine: await quarantinedContentFor(coreDb(), adminId),
      quarantineTotal: await quarantineCount(coreDb(), adminId),
      // D-130: what a copyright takedown is holding, and its counter-notice.
      holds: await heldCopyrightContent(coreDb()),
      // Design 164: each cause's holds still waiting from the last day,
      // which Review offers to release at once.
      ...(await burstsToRelease()),
    };
  });

/**
 * `/takedown`'s request (design 136, D-117). No session: the person asking
 * may have no account. Limited where Au5's request is — a real, https
 * deployment.
 */
export const takedownRequestFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => takedownRequestInput().parse(data))
  .handler(async ({ data }) => {
    const attempt = turnstileAttempt(
      data.turnstileToken,
      getRequest(),
      TURNSTILE_ACTIONS.takedown,
    );
    // Primary: the abuse limits and holds it checks gate the write
    // (D-123, design 143).
    return fileTakedownRequest(
      primaryCoreDb(),
      {
        ...data,
        attempt,
        remoteIp: attempt.remoteIp,
        posture: deploymentPosture(env.BETTER_AUTH_URL).limits,
      },
      {
        verify: verifyTurnstileToken,
        oweWhere: oweInCoreWhere,
        secret: env.TAKEDOWN_SECRET,
        purge: purgePublicPagesFor(REMOVAL_REQUESTS_PURGE_KEY),
      },
    );
  });

/**
 * `/takedown/confirm` (design 137): a requester past the cap confirms
 * their request. No session, as the request had none; the token is the
 * proof, and only its hash is stored.
 */
export const confirmTakedownFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => takedownConfirmInput().parse(data))
  .handler(async ({ data }) => ({
    outcome: await confirmTakedownRequest(primaryCoreDb(), data.token, {
      oweWhere: oweInCoreWhere,
      purge: purgePublicPagesFor(REMOVAL_REQUESTS_PURGE_KEY),
    }),
  }));

/**
 * Review's Block and decline all (design 137): the request declined with
 * those sharing both its keys, what they hid given back, its network
 * blocked, and its address once confirmed. Admin-only.
 */
export const blockTakedownRequesterAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => blockRequesterInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    // Primary: whether the request is still pending gates the block.
    return blockAndDeclineAll(primaryCoreDb(), actorId, data);
  });

/**
 * Review's Unblock (design 137): the key is no longer blocked, so what it
 * files next hides and alerts as usual. Admin-only.
 */
export const unblockTakedownRequesterAction = createServerFn({
  method: "POST",
})
  .validator((input: unknown) => unblockRequesterInput().parse(input))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    return { outcome: await unblockTakedownKey(coreDb(), data) };
  });

/**
 * Review's "Record the NCMEC report" (C12): the report's year is set from
 * now. Admin-only; the clock lives in `quarantine.ts`.
 */
export const recordNcmecReportAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => ncmecReportInput().parse(input))
  .handler(async ({ data }) => {
    const adminId = requireAdmin(await verifiedUserId());
    return recordNcmecReport(primaryCoreDb(), adminId, data);
  });

/**
 * Releases a burst of one cause's holds (design 164): Approve, as the
 * signed-in operator, for each still waiting since the time given.
 * Admin-only; `releaseHolds` does the work, a bounded batch a call.
 */
export const releaseHoldsAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => releaseHoldsInput().parse(input))
  .handler(async ({ data }) => {
    const reviewerId = requireAdmin(await verifiedUserId());
    return releaseHolds(data.cause, data.since, reviewerId);
  });

export const banUserAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => banUserInput().parse(input))
  .handler(async ({ data }) => {
    const bannedBy = requireAdmin(await verifiedUserId());
    const ban = { ...data, bannedBy };
    // One clock for the closure: its email's key names it (#1417).
    const bannedAt = nowSeconds();
    // Round 64 #373: an age closure schedules the deletion in the ban's
    // batch and sends the age email in place of the ban's.
    const age = await ageClosure(
      primaryCoreDb(),
      data.userId,
      isAgeClosure(data.rule),
      bannedAt,
    );
    // The ban's email, owed in the ban's batch, then the fast path. A
    // close the page's view no longer holds for writes nothing and is
    // refused (#1286, #1377).
    const debt = oweOutbox(age.email ?? banEmail(ban, bannedAt));
    await banUser(
      ban,
      purgePublicPages(new Uncounted("operator")),
      (database) => [...age.writes(database), outboxInsert(database, debt)],
      // An age closure's Strava revoke has its fast path here too (#1497).
      async () => {
        await Promise.all([
          settleOwedEmail(primaryCoreDb(), debt),
          age.afterwards?.(env.IMPORTS_QUEUE, captureException),
        ]);
      },
      bannedAt,
    );
    return { banned: true };
  });

export const denyDomainAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => denyDomainPress().parse(input))
  .handler(async ({ data }) => {
    const addedBy = requireAdmin(await verifiedUserId());
    await denyDomain(data.domain, addedBy, data.reason, data.idempotencyKey);
    return { denied: true };
  });

/**
 * Desk · Domains (#1166): takes a domain off the denylist. Admin-only.
 */
export const undenyDomainAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => undenyDomainInput().parse(input))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    await undenyDomain(data.domain, data.createdAt);
    return { undenied: true };
  });

/**
 * Desk · Domains (#1166): every denied domain, for the list under the
 * form. Admin-only.
 */
export const deskDomainsQuery = createServerFn({ method: "GET" }).handler(
  async () => {
    requireAdmin(await verifiedUserId());
    return deniedDomains();
  },
);

export const unbanUserAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => unbanUserInput().parse(input))
  .handler(async ({ data }) => {
    const unbannedBy = requireAdmin(await verifiedUserId());
    // D-89's reopen email, naming the handle (round 29 #7): owed in the
    // lift's batch only while the account is still closed, and sent by the
    // fast path only when the lift reopened it (`unbanUser`).
    const debt = oweOutbox(await reopenEmailFor(data.userId));
    // A lift that did not land is refused, never read as done (#1285).
    const outcome = await unbanUser(data.userId, unbannedBy, {
      // The closure the page showed (#1346).
      seenBannedAt: data.bannedAt,
      reopening: {
        owe: (database, stillBanned) =>
          outboxInsertWhere(database, debt, stillBanned),
        settle: () => settleOwedEmail(primaryCoreDb(), debt),
      },
      // Round 64: a deletion the runner chose holds it closed; a reopen
      // cancels an age closure's deletion and withdraws a deletion link.
      deletion: {
        heldBy: reopenHeldBy(data.userId),
        writes: (database, stillBanned) =>
          reopenDeletionWrites(database, data.userId, stillBanned),
      },
    });
    return deskReopenAnswer(outcome);
  });

/**
 * D8's "Send deletion link" on a closed account (round 64 #372): a
 * single-use link to the account's own address, for 7 days, held to the
 * closure the page showed (#1406). Admin-only; the read that allows it is
 * the primary's.
 */
export const sendDeletionLinkAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => deletionLinkInput().parse(input))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    return sendDeletionLink(
      primaryCoreDb(),
      { userId: data.userId, seenBannedAt: data.bannedAt },
      emailDepsFromEnv(),
    );
  });

/**
 * D8's Keep account on a runner flagged after an intimate-image removal
 * (D-161 1): the operator decided the account stays, which clears the
 * flag. Admin-only; `account-flags.ts` records it.
 */
export const keepAccountAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => keepAccountInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    // Held to the flag the page showed: a newer one writes no Keep, and
    // the reloaded page shows it.
    const outcome = await keepAccount(
      coreDb(),
      data.userId,
      actorId,
      data.flaggedAt,
    );
    return { kept: outcome === "kept" };
  });

/**
 * A review row about a handle the re-ask flagged (D-97): Keep, which
 * clears the flag, or Rename, the force-rename below with its reasons.
 * Admin-only; the decision lives in `account/handles/handle-review.ts`.
 */
export const reviewHandleAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => handleReviewInput().parse(input))
  .handler(async ({ data }) => {
    const reviewerId = requireAdmin(await verifiedUserId());
    return reviewFlaggedHandle(primaryCoreDb(), reviewerId, data);
  });

/**
Round 27 #16: the handle becomes `@runner_NNNN`, with a reason.
*/
export const forceRenameAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => forceRenameInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    const db = primaryCoreDb();
    return forceRename(db, {
      userId: data.userId,
      shown: data.shown,
      typed: placeholderHandle(),
      reason: data.nameReason,
      recordedAs: renameRecord(db, {
        userId: data.userId,
        actorId,
        reason: data.nameReason,
      }),
    });
  });

/**
Desk · Runners, "D8" (round 27 #22).
*/
export const deskRunnersQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => runnersFilterInput().parse(input))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    const db = coreDb();
    // The load's time, so the panel's link states and the page agree.
    // Taken before the reads: Close account is held to it (#1286), and a
    // close and reopen landing while the reads ran must count as since.
    const now = nowSeconds();
    const accounts = await listAccounts(db, {
      query: data.query,
      among: runnersAmong(data.filter),
    });
    return {
      runners: await deskRunners(db, accounts, async (chunk) =>
        deletionLinksOf(db, chunk),
      ),
      now,
      // Round 28 #8 and R47·124: every filter's count, Flagged's at 0 too.
      counts: await runnerCounts(async (among) => accountCount(db, among)),
    };
  });

/**
 * The Desk's "Counter-notice received" on a copyright hold (D-130): the
 * date, and the 12th weekday after it, when the sweep puts it back.
 */
export const counterNoticeAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => counterNoticeInput().parse(input))
  .handler(async ({ data }) => {
    const adminId = requireAdmin(await verifiedUserId());
    return recordCounterNotice(coreDb(), adminId, data.holdId, data.receivedOn);
  });

/**
 * The Desk's "Court action filed" (D-130): the notice's sender has gone
 * to court, so the restore is cancelled.
 */
export const courtActionAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => copyrightHoldInput().parse(input))
  .handler(async ({ data }) => {
    const adminId = requireAdmin(await verifiedUserId());
    return recordCourtAction(coreDb(), adminId, data.holdId);
  });

/**
 * The Desk's "Case over: restore" on a hold under a litigation hold
 * (D-146): the case ended for the runner, so the material comes back now
 * and is not a strike.
 */
export const caseOverRestoreAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => copyrightHoldInput().parse(input))
  .handler(async ({ data }) => {
    const adminId = requireAdmin(await verifiedUserId());
    return restoreAfterCase(primaryCoreDb(), adminId, data.holdId);
  });

/**
 * The Desk's D2 · Duplicates (task 110): the read-only report of product
 * names that are probably one product, sorted by pieces affected (D-30:
 * no merge in v1).
 */
export const deskDuplicatesQuery = createServerFn({ method: "GET" }).handler(
  async () => {
    requireAdmin(await verifiedUserId());
    const read = await duplicateProducts();
    return duplicatesReport(read.candidates, read.cutAt);
  },
);

/**
 * The Desk's view of a kit (R-154, #388), whatever its audience or state:
 * Review's other photos and matches, and a removal request, link here.
 * `deskKitFor` asks for an operator as well, before it reads.
 */
export const deskKitQuery = createServerFn({ method: "GET" })
  .validator((input: unknown) => deskKitInput().parse(input))
  .handler(async ({ data }) => {
    const adminId = requireAdmin(await verifiedUserId());
    return deskKitFor(coreDb(), adminId, data.entryId);
  });

/**
 * The WHO REPORTED fold (D-164, R-66): the reporters, read in the batch
 * that records this operator looking. A POST, because it writes.
 */
export const reportersAction = createServerFn({ method: "POST" })
  .validator((input: unknown) => reportersInput().parse(input))
  .handler(async ({ data }) => {
    const actorId = requireAdmin(await verifiedUserId());
    return reportersFor(actorId, data.queueId);
  });
