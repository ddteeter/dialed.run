/**
 * `requireUserId`'s whole decision (task 126, ACC-6 and ACC-9; round 28
 * PR A), with the session handed in — so it can be imported by a test,
 * which `./require-user` cannot (it reads TanStack's request).
 *
 * **Gated by function, never by request method** (review of PR #140).
 * The gate used to let a `GET` through as a read and treat anything else
 * as a write. Neither half holds: TanStack's default method is `GET`, not
 * `POST`, and during a server render the request is the *page's* `GET`, so
 * a `POST` function a loader calls (`onboarding/done` →
 * `completeOnboardingFn`, the Strava callback → `completeStravaConnectFn`)
 * walked straight past it. So the method is never read. Every server
 * function that calls `requireUserId` needs the current terms, reads and
 * writes alike — the leaving gate's rule, one rule rather than a list of
 * which functions write. A runner behind on the terms reaches nothing
 * through it, which costs them nothing: the root's gate already shows them
 * the prompt in front of every page, and a stale tab's refused call opens
 * it too (decision D-96).
 *
 * **The exempt are named, by calling something else**:
 * `requireUserIdBeforeTerms` for Accept itself, Get a copy (D-95: data
 * portability never waits on new terms), and the two reads Settings ›
 * Account loads, where Delete account is; `requireSignedInSince` and
 * `checkCurrentPassword` for Delete account; `requireUserIdWhileLeaving`
 * for Keep. Sign-out is Better Auth's own endpoint and never passes
 * through here. `test/architecture/terms-exempt.test.ts` holds that list
 * against the code, both ways.
 *
 * **One round trip.** The leaving claim and the latest acceptance are two
 * seeks, read in one `db.batch()` rather than one after the other behind
 * the session's own read.
 *
 * **The verification gate is this one plus the address** (design 133,
 * decision D-113): `confirmedUserId`, behind `verifiedUserId`, reads the
 * confirmation as a third seek in the same batch, so it costs no round
 * trip. Refusal order: no session, leaving, behind on the terms,
 * unconfirmed — a runner behind on the terms sees the terms prompt first,
 * because confirming would not let them through anyway.
 *
 * **Read once per request** (#565, design 334). The rows a gate read are
 * held for the rest of the request, by runner, until it writes to core
 * (`requestCache`), so the root's gate, a loader's and each server
 * function's read the database once between them. A stronger gate's rows
 * serve a weaker gate: they are the same seeks on the same primary, read
 * after the request's last write (D-123). A weaker gate's rows never serve
 * a stronger one, which reads its whole batch, still one round trip. The
 * decision is made afresh each time, from the rows and the terms version
 * of the moment; `pinPrimary` and the bookmark offer run each time too.
 */
import type { drizzle } from "drizzle-orm/d1";

import {
  currentTermsVersion,
  latestAcceptanceOf,
  termsStandingOf,
} from "../account/terms";
import { emailConfirmationRead } from "../account/verification";
import {
  offerRunnerBookmark,
  pinPrimary,
  requestCache,
} from "../../lib/sql/d1-session";
import {
  AccountLeavingError,
  EmailUnconfirmedError,
  SystemAccountError,
  TermsNotAcceptedError,
} from "./auth-error";
import { storedBookmarkOf } from "./d1-bookmark";
import { deletionClaimOf, standingFrom } from "./leaving-gate";
import { systemAccountOf } from "./system-account";
import {
  optionalUserIdFrom,
  userIdOrThrow,
  type SessionWithUser,
} from "./session-user";

type Db = ReturnType<typeof drizzle>;

/**
What the terms gate reads: the deletion claim, the latest acceptance and the stored bookmark.
*/
interface AgreedRows {
  readonly claim: Parameters<typeof standingFrom>[0];
  readonly latest: number | undefined;
  readonly stored: string | null | undefined;
}

/**
And what the verification gate reads besides: the address's confirmation and the system flag.
*/
interface ConfirmedRows extends AgreedRows {
  readonly isConfirmed: boolean | undefined;
  readonly isSystem: boolean;
}

/**
A runner's gate rows as held for the request, by how much was read.
*/
type HeldRows =
  | { readonly level: "agreed"; readonly rows: Promise<AgreedRows> }
  | { readonly level: "confirmed"; readonly rows: Promise<ConfirmedRows> };

const heldRows = /*#__PURE__*/ requestCache<HeldRows>();

async function readAgreedRows(db: Db, userId: string): Promise<AgreedRows> {
  const [[claim], [latest], [stored]] = await db.batch([
    deletionClaimOf(db, userId),
    latestAcceptanceOf(db, userId),
    storedBookmarkOf(db, userId),
  ]);
  return { claim, latest: latest?.version, stored: stored?.value };
}

/**
 * Five seeks, one batch: the fourth is the runner's stored D1 bookmark
 * (design 143).
 */
async function readConfirmedRows(
  db: Db,
  userId: string,
): Promise<ConfirmedRows> {
  const [[claim], [latest], [confirmation], [stored], [system]] =
    await db.batch([
      deletionClaimOf(db, userId),
      latestAcceptanceOf(db, userId),
      emailConfirmationRead(db, userId),
      storedBookmarkOf(db, userId),
      systemAccountOf(db, userId),
    ]);
  return {
    claim,
    latest: latest?.version,
    stored: stored?.value,
    isConfirmed: confirmation?.isConfirmed,
    isSystem: system?.value === true,
  };
}

/**
The terms gate's rows: held ones of either level, or read now and held.
*/
function agreedRows(db: Db, userId: string): Promise<AgreedRows> {
  return heldRows.heldOr(userId, () => ({
    level: "agreed",
    rows: readAgreedRows(db, userId),
  })).rows;
}

/**
The verification gate's rows: held ones if they are its own, or read now and held.
*/
function confirmedRows(db: Db, userId: string): Promise<ConfirmedRows> {
  const held = heldRows.get(userId);
  if (held?.level === "confirmed") return held.rows;
  const rows = readConfirmedRows(db, userId);
  heldRows.set(userId, { level: "confirmed", rows });
  return rows;
}

/**
 * The refusals both gates share, from the rows they read: leaving, then
 * behind on the terms.
 */
function agreedRefusal(
  claim: Parameters<typeof standingFrom>[0],
  latest: number | undefined,
  current: number | undefined,
): Error | undefined {
  if (standingFrom(claim) !== "active") return new AccountLeavingError();
  if (termsStandingOf(latest, current).state === "behind") {
    return new TermsNotAcceptedError();
  }
  return undefined;
}

function refuseUnlessAgreed(
  claim: Parameters<typeof standingFrom>[0],
  latest: number | undefined,
  current: number | undefined,
): void {
  const refusal = agreedRefusal(claim, latest, current);
  if (refusal !== undefined) throw refusal;
}

/**
 * The signed-in runner's id — or `AuthRequiredError` with no session,
 * `AccountLeavingError` for an account set to be deleted, and
 * `TermsNotAcceptedError` for a runner behind on the published terms.
 * `current` is the published version, `undefined` while none is (D-93),
 * when nobody is behind.
 */
export async function agreedUserId(
  db: Db,
  session: SessionWithUser | null,
  current: number | undefined = currentTermsVersion(),
): Promise<string> {
  const userId = userIdOrThrow(session);
  const { claim, latest, stored } = await agreedRows(db, userId);
  offerRunnerBookmark(userId, stored);
  refuseUnlessAgreed(claim, latest, current);
  return userId;
}

/**
 * What the verification gate refuses this runner with, or `undefined`
 * when it lets them through: leaving, behind on the terms, then an
 * address not confirmed — or no account row, which is a runner who is
 * gone — and last a system account (design 193), which never writes
 * what others see.
 */
async function confirmationRefusal(
  db: Db,
  userId: string,
  current: number | undefined,
): Promise<Error | undefined> {
  const rows = await confirmedRows(db, userId);
  offerRunnerBookmark(userId, rows.stored);
  return (
    agreedRefusal(rows.claim, rows.latest, current) ??
    addressRefusal(rows.isConfirmed) ??
    (rows.isSystem ? new SystemAccountError() : undefined)
  );
}

function addressRefusal(isConfirmed: boolean | undefined): Error | undefined {
  return isConfirmed === true ? undefined : new EmailUnconfirmedError();
}

/**
 * `agreedUserId`, and then `EmailUnconfirmedError` for a runner whose
 * address is not confirmed, or who has no account row.
 * `verifiedUserId`'s whole decision.
 */
export async function confirmedUserId(
  db: Db,
  session: SessionWithUser | null,
  current: number | undefined = currentTermsVersion(),
): Promise<string> {
  const userId = userIdOrThrow(session);
  // The gate for writes other runners can see (D-113) is also the one
  // whose writes depend on other runners' state: a block, an audience, a
  // ban. From here the request reads the primary (D-123, design 143).
  pinPrimary("core");
  const refusal = await confirmationRefusal(db, userId, current);
  if (refusal !== undefined) throw refusal;
  return userId;
}

/**
 * The viewer `confirmedUserId` would let through, or `undefined` for
 * anyone it would refuse, signed out included — for a door that answers
 * "no" as not-found rather than as an error: the Desk's, and a reviewer's
 * photo (D-113 Q5). Asked this way, a viewer the Desk's functions would
 * refuse is never shown the Desk. `optionalVerifiedUserId`'s whole
 * decision.
 */
export async function confirmedViewerId(
  db: Db,
  session: SessionWithUser | null,
  current: number | undefined = currentTermsVersion(),
): Promise<string | undefined> {
  const userId = optionalUserIdFrom(session);
  if (userId === undefined) return undefined;
  const refusal = await confirmationRefusal(db, userId, current);
  return refusal === undefined ? userId : undefined;
}
