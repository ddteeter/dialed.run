/**
 * Every session gate, over the headers a getter hands it rather than
 * TanStack's server context (the iOS plan's API-03, design 346).
 *
 * `require-user.ts` reads the request's headers from TanStack Start,
 * which nothing a test imports can load, so until now the gates' wiring
 * (which decision each one asks, over which session) was out of every
 * test's reach and out of the mutation ratchet. Here it is plain code:
 * `require-user.ts` hands this TanStack's `getRequestHeaders`, and a
 * caller holding a `Request` of its own (#765's API session rows) hands
 * it `() => request.headers`. Each gate reads the headers when it is
 * asked, never before, so the gates can be made once, at module scope.
 *
 * No gate decides anything here. The session is `requestSession`'s, read
 * once per request (#565); the decisions are ./terms-gate's,
 * ./leaving-gate's and ./session-user's, as they were.
 *
 * Outside a TanStack request the gates decide as they do inside one, but
 * the instance's cookie plugin writes through TanStack and swallows the
 * failure, so every cookie Better Auth sets is lost: the clearing of one
 * naming a gone session, a refreshed session's, and a password change's
 * new session (design 346, for #765). `require-user.ts` is the only
 * caller until #765 decides from that, and
 * `test/architecture/request-gates.test.ts` holds it there.
 *
 * Not on auth's `index.ts`, whose parent door is pinned: a server
 * function reaches these through `require-user.ts`'s names, which are.
 */
import { primaryCoreDb } from "../../env";
import type { PasswordCheck } from "../account/verification";
import { changeOwnPassword, type PasswordChange } from "./change-password";
import { auth } from "./instance";
import { activeUserId, keepableUserId } from "./leaving-gate";
import { checkOwnPassword } from "./password-check";
import { requestSession } from "./session";
import {
  optionalUserIdFrom,
  sessionIdFrom,
  signedInSince,
  userIdOrThrow,
} from "./session-user";
import { agreedUserId, confirmedUserId, confirmedViewerId } from "./terms-gate";

function db() {
  return primaryCoreDb();
}

/**
 * The gates over the headers `headersNow` reads when each is asked. `terms` is the published terms'
 * version: left out, each gate reads the shipped terms (./terms-gate's
 * default); a test names one, since the shipped draft is not published.
 */
export function gatesFor(headersNow: () => Headers, terms?: number) {
  const session = () => requestSession(headersNow());
  const beforeTerms = async (): Promise<string> =>
    activeUserId(db(), userIdOrThrow(await session()));
  // `agreedUserId` and `confirmedUserId` refuse no session before their
  // first `await`, so each hands back a promise already rejected; awaiting
  // it here handles it at once, rather than in the tick the caller's
  // `await` adopts it, which workerd reports as an unhandled rejection.
  return {
    /**
     * The signed-in runner's id, or `AuthRequiredError`;
     * `AccountLeavingError` for an account set to be deleted (ACC-9) and
     * `TermsNotAcceptedError` for a runner behind on the published terms
     * (ACC-6). The whole decision is ./terms-gate's `agreedUserId`.
     */
    requireUserId: async (): Promise<string> =>
      await agreedUserId(db(), await session(), terms),

    /**
     * `requireUserId`, and `EmailUnconfirmedError` for a runner whose
     * address is not confirmed (design 133, D-113): the gate for a write
     * other runners can see, or that trusts the address.
     * `test/architecture/verification-class.test.ts` holds its callers.
     */
    verifiedUserId: async (): Promise<string> =>
      await confirmedUserId(db(), await session(), terms),

    /**
     * The viewer `verifiedUserId` would let through, or `undefined` for
     * anyone it would refuse, signed out included: for a door that answers
     * "no" as not-found (D-113 Q5).
     */
    optionalVerifiedUserId: async (): Promise<string | undefined> =>
      confirmedViewerId(db(), await session(), terms),

    /**
     * `requireUserId` without the terms rule, for what a runner behind on
     * the terms must still reach (`test/architecture/terms-exempt.test.ts`
     * names the callers).
     */
    requireUserIdBeforeTerms: beforeTerms,

    /**
     * `requireUserId` for "Keep your account?" alone: a runner inside
     * their deletion's week may keep it, and nothing else.
     */
    requireUserIdWhileLeaving: async (): Promise<string> =>
      keepableUserId(db(), userIdOrThrow(await session())),

    /**
     * The signed-in runner's id, or `undefined` when nobody is signed in:
     * for a surface readable signed out that shows more signed in.
     */
    optionalUserId: async (): Promise<string | undefined> =>
      optionalUserIdFrom(await session()),

    /**
     * The id of the session this request rides on, or `undefined`, so a
     * change that signs out every other session can keep this one.
     */
    currentSessionId: async (): Promise<string | undefined> =>
      sessionIdFrom(await session()),

    /**
     * The signed-in runner and when their session was made, for a change
     * a fresh sign-in can prove (ACC-9's Google re-auth). Refused for an
     * account set to be deleted, not for one behind on the terms.
     */
    requireSignedInSince: async (): Promise<{
      userId: string;
      signedInAt: number;
    }> => {
      const signedIn = signedInSince(await session());
      await activeUserId(db(), signedIn.userId);
      return signedIn;
    },

    /**
     * Whether `password` is the signed-in runner's current one (ACC-8),
     * within the per-runner limit on tries. Before the terms rule, as
     * Delete account needs.
     */
    checkCurrentPassword: async (password: string): Promise<PasswordCheck> =>
      checkOwnPassword(
        { auth, db: db(), userId: await beforeTerms(), headers: headersNow() },
        password,
      ),

    /**
     * ACC-7's Change password for `userId`, the signed-in runner, within
     * the per-runner limit on tries (R-124). The caller names the gate, so
     * `verification-class` can read it.
     */
    changeCurrentPassword: async (
      userId: string,
      values: Readonly<{ currentPassword: string; password: string }>,
    ): Promise<PasswordChange> =>
      changeOwnPassword(
        { auth, db: db(), userId, headers: headersNow() },
        values,
      ),
  };
}

/**
Every session gate.
*/
export type RequestGates = ReturnType<typeof gatesFor>;
