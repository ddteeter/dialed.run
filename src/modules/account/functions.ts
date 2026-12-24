/**
 * Server-fn glue for the account module (imported directly by route files,
 * per modules/auth's pattern) — keeps this module's other files loadable
 * in the vitest workers pool with no TanStack virtual entries.
 */
import { createServerFn } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

import { coreDb, env, primaryCoreDb, waitUntil } from "../../env";
import {
  blockedRegionOf,
  isFromBlockedRegion,
} from "../../lib/contracts/access";
import {
  checkCurrentPassword,
  currentSessionId,
  deploymentPosture,
  optionalUserId,
  requireSignedInSince,
  requireUserId,
  requireUserIdBeforeTerms,
  requireUserIdWhileLeaving,
  verifiedUserId,
} from "../auth";
import { nowSeconds } from "../../lib/now";
import { TURNSTILE_ACTIONS } from "../../lib/turnstile-actions";
import { emailDepsFromEnv } from "../email";
import { turnstileSiteKey, verifyTurnstileToken } from "../ops/edge";
import { purgePublicPagesFor } from "../ops/public-web";
import { captureException } from "../ops/sentry";
import { turnstileAttempt } from "../ops/edge";
import { settleOwedEmail } from "../ops/owed-email";
import { requireAdmin } from "../safety/rules";
import { confirmAccessAsk, requestAccess } from "./access/access";
import { accountPage, accountView } from "./data/account-view";
import { requestExport } from "./data/data-exports";
import {
  deletionEffectsFromEnv,
  keepAccount,
  leavingView,
  requestAccountDeletion,
} from "./data/deletion";
import { confirmDeletionLink, readDeletionLanding } from "./data/deletion-link";
import {
  acceptTermsInput,
  accessConfirmInput,
  accountDeletionPress,
  changeEmailPress,
  claimUsernamePress,
  keepMyAccountInput,
  keepPlaceholderInput,
  confirmInput,
  exportRequestInput,
  legalPageInput,
  newInviteInput,
  requestAccessInput,
  resendInput,
  codeRevisionInput,
  shownRequestInput,
  themeInput,
} from "./inputs";
import {
  accessDesk,
  createInviteCode,
  declineRequest,
  inviteFromRequest,
  restoreInviteCode,
  revokeInviteCode,
} from "./access/invites";
import { handleScreenFromEnv } from "./handles/handle-screen";
import type { LegalSlug } from "./inputs";
import { legalPage, readerBellState } from "./terms/legal";
import { openSourcePage } from "./terms/open-source";
import {
  deskAccessSearch,
  homeIfNothingToSay,
  legalDocOrNotFound,
  leavingSearch,
} from "./route-decisions";
import { acceptTerms, termsPromptView } from "./terms/terms-acceptance";
import { handleGate, ownAddressView } from "./ops";
import { ownTheme, setOwnTheme } from "./theme";
import {
  claimUsername,
  keepPlaceholder,
  renameNoticeOf,
  usernameOf,
} from "./handles/username";
import {
  confirmEmail,
  readEmailLanding,
  requestEmailChange,
  resendConfirmation,
} from "./verification/verification";

function db() {
  return coreDb();
}

/**
 * O0 and Settings › Username: claim a handle, or hear it is taken and what
 * is free instead.
 */
export const claimUsernameFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => claimUsernamePress().parse(data))
  .handler(async ({ data }) => {
    const userId = await requireUserId();
    return claimUsername(
      primaryCoreDb(),
      userId,
      data.username,
      handleScreenFromEnv(captureException),
      purgePublicPagesFor(userId),
      { shown: data.shown, key: data.idempotencyKey },
    );
  });

/**
 * The signed-in runner's handle, or nothing before O0 — for the settings
 * row and Settings › Username.
 */
export const usernameQuery = createServerFn({ method: "GET" }).handler(
  async () => ({ username: await usernameOf(db(), await requireUserId()) }),
);

/**
 * O0's "USERNAME CHANGED BY A MODERATOR" (ACC-12; round 27 #16): what
 * was taken, what stands in for it, and why — or nothing, which is O0.
 */
export const renameNoticeQuery = createServerFn({ method: "GET" }).handler(
  async () => {
    const userId = await requireUserId();
    // The handle held now too: Back from O1 opens the first pick again,
    // and its claim is held to what the runner holds (#1408).
    const [notice, current] = await Promise.all([
      renameNoticeOf(db(), userId),
      usernameOf(db(), userId),
    ]);
    return { notice, current };
  },
);

/**
 * "Keep @runner_4821 for now": the re-pick is no longer owed.
 */
export const keepPlaceholderFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => keepPlaceholderInput().parse(data))
  .handler(async ({ data }) => {
    await keepPlaceholder(primaryCoreDb(), await requireUserId(), data.shown);
  });

/**
 * Whether the root route should send this visitor to O0 before anything
 * else — see `handleGate` for the three answers.
 */
export const handleGateQuery = createServerFn({ method: "GET" }).handler(
  async () => handleGate(db(), await optionalUserId()),
);

/**
 * The account's settings pages (ACC-7, ACC-8, ACC-11): the account, the
 * handle and the email switches. Before the terms: Settings › Account is
 * where a runner who will not accept them deletes their account.
 */
export const accountPageQuery = createServerFn({ method: "GET" }).handler(
  async () => accountPage(db(), await requireUserIdBeforeTerms()),
);

/**
 * The same, for a page a signed-out visitor may also be on (Au4):
 * `undefined` when nobody is signed in.
 */
export const optionalAccountQuery = createServerFn({ method: "GET" }).handler(
  async () => accountView(db(), await optionalUserId()),
);

/**
 * The signed-in runner's address and whether it is confirmed, for the
 * screens that wait on it (seam 7): the nag band on Feed and You, and the
 * address the confirm sheet names on Feed, D and H. One read of the
 * `user` row — none of them asks whether there is a password.
 */
export const ownAccountQuery = createServerFn({ method: "GET" }).handler(
  async () => ownAddressView(db(), await requireUserId()),
);

/**
 * Au4's Resend link (round 26 #11). No session needed: the page answers
 * the same for any address, and the limits are per visitor and per address.
 */
export const resendConfirmationFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => resendInput.parse(data))
  .handler(async ({ data }) =>
    resendConfirmation(
      db(),
      {
        email: data.email,
        visitor: {
          ip: turnstileAttempt(undefined, getRequest(), undefined).remoteIp,
          posture: deploymentPosture(env.BETTER_AUTH_URL).limits,
        },
      },
      emailDepsFromEnv(),
      { keepAlive: waitUntil, report: captureException },
    ),
  );

/**
 * The confirm link's landing, as it opens: what the link would do, or why
 * it can't. GET, and it claims nothing (D-64: opening a link changes
 * nothing); the landing's loader calls it.
 */
export const readEmailLinkFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => confirmInput.parse(data))
  .handler(async ({ data }) => readEmailLanding(db(), data.token));

/**
 * The Desk's deletion link's page, as it opens (round 64 #374.3): what
 * the link would do, or why it can't. GET, and it claims nothing (D-64).
 * No session: a closed account can't sign in, and the token is the
 * authority.
 */
export const readDeletionLinkFn = createServerFn({ method: "GET" })
  .validator((data: unknown) => confirmInput.parse(data))
  .handler(async ({ data }) => readDeletionLanding(db(), data.token));

/**
 * "Delete my account" on that page: spend the link and schedule the
 * purge a week on. POST because it changes state; on the primary, whose
 * reads authorise the write. No session, as above.
 */
export const confirmDeletionLinkFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => confirmInput.parse(data))
  .handler(async ({ data }) =>
    confirmDeletionLink(primaryCoreDb(), data.token, deletionEffectsFromEnv()),
  );

/**
 * The landing's one button: spend the link, and say which landing to
 * show. POST because it changes state.
 */
export const confirmEmailFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => confirmInput.parse(data))
  .handler(async ({ data }) =>
    confirmEmail(primaryCoreDb(), data.token, {
      report: captureException,
      currentSessionId: await currentSessionId(),
    }),
  );

/**
 * ACC-8: send the link that moves the account to a new address, once the
 * current password is proved.
 */
export const requestEmailChangeFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => changeEmailPress().parse(data))
  .handler(async ({ data }) =>
    requestEmailChange(
      primaryCoreDb(),
      {
        // Trusts the address, so it waits for a confirmed one (D-113).
        userId: await verifiedUserId(),
        sessionId: await currentSessionId(),
        newEmail: data.email,
        currentPassword: data.currentPassword,
        idempotencyKey: data.idempotencyKey,
        checkPassword: checkCurrentPassword,
      },
      emailDepsFromEnv(),
      {
        keepAlive: waitUntil,
        report: captureException,
        settle: settleOwedEmail,
      },
    ),
  );

/**
 * Turnstile's public site key for Au2 and Au5's widget, or nothing when
 * the deployment has none (the widget then renders nothing).
 */
export const turnstileSiteKeyQuery = createServerFn({ method: "GET" }).handler(
  () => ({ siteKey: turnstileSiteKey() }),
);

/**
 * Whether Au2's request is placed in a state sign-up is closed in (round
 * 39 #69): read on load through the one gate, so the page says so before
 * the form. The server's refusal still decides at submit.
 */
export const signUpPlaceQuery = createServerFn({ method: "GET" }).handler(
  () => ({ isFromBlockedRegion: isFromBlockedRegion(getRequest()) }),
);

/**
 * Au5 · Request access (ACC-5). No session: the visitor has no account.
 * The limit applies where Better Auth's does — a real, https deployment.
 */
export const requestAccessFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => requestAccessInput().parse(data))
  .handler(async ({ data }) =>
    // Primary: its abuse limits gate the write (D-123, design 143).
    requestAccess(
      primaryCoreDb(),
      {
        email: data.email,
        note: data.note,
        attempt: turnstileAttempt(
          data.turnstileToken,
          getRequest(),
          TURNSTILE_ACTIONS.requestAccess,
        ),
        posture: deploymentPosture(env.BETTER_AUTH_URL).limits,
        blockedRegion: blockedRegionOf(getRequest()),
        idempotencyKey: data.idempotencyKey,
      },
      verifyTurnstileToken,
      {
        deps: emailDepsFromEnv(),
        background: { keepAlive: waitUntil, report: captureException },
      },
    ),
  );

/**
 * An access request's confirm link (owner, 2026-11-21): no session, as
 * the ask had none; the token is the proof, and only its hash is stored.
 * Primary: the address's limit gates the write.
 */
export const confirmAccessFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => accessConfirmInput.parse(data))
  .handler(async ({ data }) =>
    confirmAccessAsk(primaryCoreDb(), {
      token: data.token,
      posture: deploymentPosture(env.BETTER_AUTH_URL).limits,
    }),
  );

/**
Desk D7 · Access: requests and codes, for an operator only.
*/
export const accessDeskQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => deskAccessSearch.parse(data ?? {}))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    return accessDesk(db(), data.after);
  });

/**
D7's New code.
*/
export const createInviteCodeFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => newInviteInput.parse(data))
  .handler(async ({ data }) =>
    createInviteCode(db(), {
      operatorId: requireAdmin(await verifiedUserId()),
      label: data.label,
      maxUses: data.maxUses,
      idempotencyKey: data.idempotencyKey,
    }),
  );

/**
D7's Send invite, on a request.
*/
export const inviteFromRequestFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => shownRequestInput.parse(data))
  .handler(async ({ data }) =>
    inviteFromRequest(
      primaryCoreDb(),
      {
        operatorId: requireAdmin(await verifiedUserId()),
        requestId: data.id,
        updatedAt: data.updatedAt,
      },
      {
        keepAlive: waitUntil,
        report: captureException,
        settle: settleOwedEmail,
      },
    ),
  );

/**
D7's Decline, on a request.
*/
export const declineRequestFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => shownRequestInput.parse(data))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    await declineRequest(primaryCoreDb(), data);
  });

/**
D7's Revoke, on a code: the revision it wrote, which Undo carries (#1380).
*/
export const revokeInviteCodeFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => codeRevisionInput.parse(data))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    return revokeInviteCode(primaryCoreDb(), data);
  });

/**
 * A legal page (ACC-13): its text if it is finished, and the bell for a
 * signed-in reader. No session needed — the policy is for anyone.
 */
const legalPageQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => legalPageInput.parse(data))
  .handler(async ({ data }) =>
    legalPage(db(), data.slug, await optionalUserId()),
  );

/**
 * `/open-source` (plan C9): the licence groups, the third-party notices,
 * and the bell for a signed-in reader. No session needed, as for the
 * legal texts.
 */
const openSourcePageQuery = createServerFn({ method: "GET" }).handler(
  async () => openSourcePage(db(), await optionalUserId()),
);

/**
Revoke's undo.
*/
export const restoreInviteCodeFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => codeRevisionInput.parse(data))
  .handler(async ({ data }) => {
    requireAdmin(await verifiedUserId());
    await restoreInviteCode(primaryCoreDb(), data);
  });

/**
 * ACC-10's Get a copy: queue the runner's emailed ZIP, or nothing new if
 * one is under way or was made today — and what the row shows now. Before
 * the terms (D-95): a runner's copy of their data never waits on their
 * accepting new terms.
 */
export const requestExportFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => exportRequestInput.parse(data))
  .handler(async ({ data }) =>
    requestExport(
      primaryCoreDb(),
      {
        userId: await requireUserIdBeforeTerms(),
        idempotencyKey: data.idempotencyKey,
      },
      { queue: env.EXPORTS_QUEUE, report: captureException },
      nowSeconds(),
    ),
  );

/**
 * ACC-9's Delete my account: proved by the current password, or by a
 * fresh Google sign-in for an account with none.
 */
export const requestDeletionFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => accountDeletionPress().parse(data))
  .handler(async ({ data }) =>
    requestAccountDeletion(
      primaryCoreDb(),
      {
        ...(await requireSignedInSince()),
        currentPassword: data.currentPassword,
        idempotencyKey: data.idempotencyKey,
        checkPassword: checkCurrentPassword,
      },
      deletionEffectsFromEnv(),
    ),
  );

/**
 * "Keep your account?" · Keep my account (ACC-9): the one server function
 * a runner inside their deletion's week may call.
 */
export const keepAccountFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => keepMyAccountInput.parse(data))
  .handler(async ({ data }) =>
    keepAccount(
      primaryCoreDb(),
      await requireUserIdWhileLeaving(),
      data.purgeAfter,
    ),
  );

/**
 * What `/account/leaving` shows this visitor: a signed-in runner's
 * pending deletion, or the date a request just answered.
 */
export const leavingQuery = createServerFn({ method: "GET" })
  .validator((data: unknown) => leavingSearch.parse(data))
  .handler(async ({ data }) => leavingView(db(), await optionalUserId(), data));

/**
 * What `/account/terms` shows this visitor (ACC-6): the prompt, for a
 * signed-in runner behind on the terms.
 */
const termsPromptQuery = createServerFn({ method: "GET" }).handler(async () =>
  termsPromptView(db(), await optionalUserId()),
);

/**
 * The terms prompt's Accept (ACC-6): the one write a runner behind on the
 * terms may make, so it is gated by everything but the terms.
 */
export const acceptTermsFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => acceptTermsInput.parse(data))
  .handler(async ({ data }) =>
    acceptTerms(db(), await requireUserIdBeforeTerms(), data.version),
  );

/**
 * `/how-it-works` (#523): a page of fixed words, so all it reads is the
 * bell for a signed-in reader. No session needed, as for the legal texts.
 */
const howItWorksPageQuery = createServerFn({ method: "GET" }).handler(
  async () => ({
    bellState: await readerBellState(db(), await optionalUserId()),
  }),
);

/**
`/how-it-works`' loader.
*/
export async function howItWorksPageLoader() {
  return howItWorksPageQuery();
}

/**
`/open-source`'s loader.
*/
export async function openSourcePageLoader() {
  return openSourcePageQuery();
}

/**
 * `/privacy`, `/terms` and `/copyright`'s loader (ACC-13): the page's
 * text, or X1 while it is unpublished, and the bell.
 */
export async function legalPageLoader(slug: LegalSlug) {
  const page = await legalPageQuery({ data: { slug } });
  return { doc: legalDocOrNotFound(page.doc), bellState: page.bellState };
}

/**
 * `/account/terms`' loader (ACC-6): the prompt's view, or home for anyone
 * with nothing to accept.
 */
export async function termsPromptLoader() {
  const view = await termsPromptQuery();
  homeIfNothingToSay(view);
  return view;
}

/**
 * The theme for the root's answer (design 185): the runner's, or the
 * system for nobody (R48·133, "signed out: always system"). Not gated on
 * the terms or on leaving, because the root asks it for every page such a
 * runner can still reach, and how the page looks refuses nobody.
 */
export const ownThemeQuery = createServerFn({ method: "GET" }).handler(
  async () => ownTheme(db(), await optionalUserId()),
);

/**
 * U1 › Display › Theme, saved at once (R48·133). Unconfirmed runners too:
 * it is how their own screen looks, and nobody else sees it.
 */
export const setThemeFn = createServerFn({ method: "POST" })
  .validator((data: unknown) => themeInput.parse(data))
  .handler(async ({ data }) =>
    setOwnTheme(db(), await requireUserId(), data.theme),
  );
