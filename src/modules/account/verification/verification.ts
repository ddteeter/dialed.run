/**
 * Confirming an address, and changing one (ACC-3, ACC-8; round 26 #11;
 * decision D-50).
 *
 * The confirm links are what the runner just asked for — confirm this,
 * send it again — so they are sent once (law 3), after the answer, and a
 * failure is the runner's to retry from the page. The email change's
 * link, and the email its address's owner gets instead when the address
 * is taken, ride the outbox: the answer must not wait on either, or the
 * two would answer in different times (PR #119 review). The notice to the
 * old address after a change rides it in the same batch as the change
 * (law 8c).
 */
import type { PrimaryCoreDb } from "../../../env";
import { and, eq, ne, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import type { drizzle } from "drizzle-orm/d1";

import { session, user, verification } from "../../../db/schema-auth";
import { emailVerifications } from "../../../db/schema-core";
import type {
  EmailPayload,
  StillWorkingToken,
} from "../../../lib/contracts/email";
import { address } from "../../../lib/contracts/email-kinds";
import { AuthRequiredError } from "../../../lib/auth-signal";
import { newUlid } from "../../../lib/ids";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import {
  firstColumnWhere,
  firstRowWhere,
  hasRowWhere,
} from "../../../lib/sql/keyed-read";
import { nowSeconds } from "../../../lib/now";
import {
  deliverEmail,
  emailDebt,
  maskedAddress,
  type EmailDeps,
} from "../../email";
import {
  claimEmailSend,
  claimRunnerChange,
  claimLimit,
  Uncounted,
  type LimitsPosture,
} from "../../ops/limits";
import { keyRow, keyedTarget } from "../../ops/create-keys";
import {
  type EmailReceipt,
  type OutboxDebtOf,
  outboxInsert,
  outboxInsertWhere,
  oweOutbox,
} from "../../ops/outbox";
import { settleOwedEmail } from "../../ops/owed-email";
import {
  CONFIRM_PURPOSES,
  emailLinkSpend,
  emailLinkWrite,
  issueEmailLink,
  readEmailLink,
  type ConfirmPurpose,
  type ReadLink,
} from "./email-links";

type Db = ReturnType<typeof drizzle>;
type Report = (error: unknown, context: Record<string, string>) => void;

/**
The page a confirm link opens (Au4's "Email verify" button).
*/
export function confirmLinkUrl(origin: string, token: string): string {
  return `${origin}/account/verify?${new URLSearchParams({ token }).toString()}`;
}

interface Account {
  readonly id: string;
  readonly email: string;
}

/**
 * Send this runner a fresh link for the address they signed up with. The
 * previous link, if any, stops working.
 */
async function sendConfirmLink(
  db: Db,
  account: Account,
  deps: EmailDeps,
  receipt: EmailReceipt<"verify_email">,
): Promise<void> {
  const token = await issueEmailLink(db, {
    userId: account.id,
    purpose: "verify",
    email: account.email,
  });
  await deliverEmail(
    receipt,
    db,
    {
      to: { userId: account.id },
      template: {
        kind: "verify_email",
        url: confirmLinkUrl(deps.origin, token),
      },
    },
    deps,
  );
}

/**
 * Au4's Resend, and "Log in to resend": the same answer whoever asks and
 * whatever the address — a new link to an unconfirmed account, the
 * "You already have an account" email to a confirmed one, nothing at all
 * to an address with no account — so the page reveals nothing (round 26
 * #11, "Au3's exception is retired"). Only the limit differs, and it is
 * counted per address whether or not the address has an account.
 *
 * **The same answer in the same time**, too: everything after the limit
 * — the lookup, the link, the send — runs in the background, so an
 * address with an account is not the one that answers slower. A send that
 * fails there is reported; the runner's next Resend is the retry.
 */
export type ResendResult =
  | { readonly status: "sent" }
  | { readonly status: "limited"; readonly until: number };

/**
 * Work the answer does not wait on: `waitUntil` to keep the Worker alive
 * for it, and where a failure in it is reported (law 7).
 */
export interface Background {
  readonly keepAlive: (work: Promise<unknown>) => void;
  readonly report: Report;
}

async function sendConfirmationTo(
  db: Db,
  email: string,
  deps: EmailDeps,
  receipt: EmailReceipt<"verify_email" | "existing_account">,
): Promise<void> {
  const account = await firstRowWhere(
    db,
    user,
    eq(user.email, email.toLowerCase()),
  );
  if (account === undefined) return;
  if (account.emailVerified) {
    await deliverEmail(
      receipt,
      db,
      { to: { userId: account.id }, template: { kind: "existing_account" } },
      deps,
    );
  } else {
    await sendConfirmLink(db, account, deps, receipt);
  }
}

/**
 * The background half of a Resend: nothing awaits it, so a failure is
 * reported here or nowhere.
 */
async function sendReported(
  db: Db,
  email: string,
  deps: EmailDeps,
  report: Report,
  receipt: EmailReceipt<"verify_email" | "existing_account">,
): Promise<void> {
  try {
    await sendConfirmationTo(db, email, deps, receipt);
  } catch (error) {
    // Never the address (law 7): the surface is enough to find it.
    report(error, { surface: "resend-confirmation" });
  }
}

/**
 * Resend's answer: the address's own, or the visitor's count used up
 * (SA-M12) — every address they name, this hour.
 */
export type ResendAnswer =
  ResendResult | { readonly status: "visitor-limited"; readonly until: number };

/**
 * Who pressed Resend: the visitor's IP (`undefined` with no request) and
 * whether this deployment limits (`deploymentPosture`'s `limits`).
 */
export interface ResendVisitor {
  readonly ip: string | undefined;
  readonly posture: LimitsPosture;
}

/**
 * **The visitor is counted first** (SA-M12), and a visitor over the count
 * writes nothing for the address. Text that is not an address is answered
 * as one with no account, and counted against nothing but the visitor.
 */
export async function resendConfirmation(
  db: Db,
  input: Readonly<{ email: string; visitor: ResendVisitor }>,
  deps: EmailDeps,
  background: Background,
  now = nowSeconds(),
): Promise<ResendAnswer> {
  if (input.visitor.posture.isLimited) {
    const visitor = input.visitor.ip ?? "unknown";
    const claim = await claimLimit(db, "resend-visitor", visitor, now);
    if (!claim.isAllowed) {
      return { status: "visitor-limited", until: claim.until };
    }
  }
  const parsed = address().safeParse(input.email);
  if (!parsed.success) return { status: "sent" };
  const email = parsed.data;
  const claim = await claimEmailSend(db, "verify", email, now);
  if (!claim.isAllowed) return { status: "limited", until: claim.until };
  background.keepAlive(
    sendReported(db, email, deps, background.report, claim.receipt),
  );
  return { status: "sent" };
}

/**
 * What Better Auth calls when an account is made, a sign-up names an
 * address that already has one, or a reset is asked for (`createAuth`'s
 * `mail`). None of them may fail the request that caused it: sign-up
 * answers Au4 either way, and a reset request answers "check your inbox"
 * either way (law 5). A failure is reported; the runner's Resend is the
 * retry.
 */
export interface AuthMail {
  readonly newAccount: (account: Account) => Promise<void>;
  readonly existingAccount: (account: Account) => Promise<void>;
  readonly resetPassword: (account: Account, token: string) => Promise<void>;
}

/**
 * The runner's read tokens that still work, for the reset email's list
 * (design 346): auth's read, handed in by the auth instance, so
 * `account` imports nothing of auth's.
 */
export type StillWorkingRead = (userId: string) => Promise<StillWorkingToken[]>;

/**
 * The tokens a reset email lists. A read that fails is reported and the
 * email goes without the list: the reset is what was asked for (law 5).
 */
async function tokensOrNone(
  stillWorking: StillWorkingRead,
  userId: string,
  report: Report,
): Promise<StillWorkingToken[]> {
  try {
    return await stillWorking(userId);
  } catch (error) {
    report(error, { surface: "reset-password-tokens", userId });
    return [];
  }
}

export function authMail(
  db: Db,
  deps: () => EmailDeps,
  report: Report,
  stillWorking: StillWorkingRead,
): AuthMail {
  async function quietly(
    surface: string,
    userId: string,
    send: () => Promise<void>,
  ): Promise<void> {
    try {
      await send();
    } catch (error) {
      report(error, { surface, userId });
    }
  }
  return {
    newAccount: (account) =>
      quietly("verify-email", account.id, async () => {
        // Counted, so a Resend after it sees this send in the address's
        // hour, but not waited on: the account was just made, and its
        // row's insert is what lets this link go once.
        await claimEmailSend(db, "verify", account.email);
        await sendConfirmLink(db, account, deps(), new Uncounted("claimed"));
      }),
    existingAccount: (account) =>
      quietly("existing-account-email", account.id, async () => {
        // Counted with the confirm links: signing up again and again for
        // someone's address is one way to fill their inbox.
        const claim = await claimEmailSend(db, "verify", account.email);
        if (!claim.isAllowed) return;
        await deliverEmail(
          claim.receipt,
          db,
          {
            to: { userId: account.id },
            template: { kind: "existing_account" },
          },
          deps(),
        );
      }),
    resetPassword: (account, token) =>
      quietly("reset-password-email", account.id, async () => {
        // An unconfirmed runner may reset too (owner, 2026-09-27): the
        // link goes to the address they signed up with, and spending it
        // confirms that address (`createAuth`'s `onPasswordReset`).
        const claim = await claimEmailSend(db, "reset", account.email);
        if (!claim.isAllowed) return;
        const mail = deps();
        const tokens = await tokensOrNone(stillWorking, account.id, report);
        await deliverEmail(
          claim.receipt,
          db,
          {
            to: { userId: account.id },
            template: {
              kind: "reset_password",
              url: `${mail.origin}/account/reset?${new URLSearchParams({ token }).toString()}`,
              tokens,
            },
          },
          mail,
        );
      }),
  };
}

/**
 * The confirm landings round 26 draws: "Email confirmed", "Your email is
 * confirmed" (a used link) and "That link has run out" (expired, replaced
 * by a newer one, or not a link at all — none of which a runner can do
 * anything about but ask again).
 *
 * And the question before any of them (`ask`, owner 2026-11-15): opening
 * a link changes nothing, as the unsubscribe landing's does not (D-64),
 * and one button spends it. `email` is the sign-up link's address masked,
 * or a change link's new address in full.
 */
export type Landing =
  | {
      readonly state: "ask";
      readonly purpose: ConfirmPurpose;
      readonly email: string;
    }
  | {
      readonly state: "confirmed";
      readonly purpose: ConfirmPurpose;
      readonly email: string;
    }
  | { readonly state: "used" }
  | { readonly state: "expired" };

const EXPIRED: Landing = { state: "expired" };
const USED: Landing = { state: "used" };

/**
 * Every session of this runner's but the one named — which may be none,
 * for a link opened where nobody is signed in.
 */
function otherSessionsOf(userId: string, keep: string | undefined) {
  return keep === undefined
    ? eq(session.userId, userId)
    : and(eq(session.userId, userId), ne(session.id, keep));
}

/**
 * The link's spend and its work, in one batch (law 2, as #1271 did for the
 * deletion link): the spend is guarded, so a link another press spent
 * first writes nothing and reads used, and a batch that fails spends
 * nothing, so the runner's next tap tries again rather than reading
 * "already used" for a change that never landed.
 */
async function didSpendWith(
  db: Db,
  link: ReadLink,
  now: number,
  work: readonly [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]],
): Promise<boolean> {
  const written = await runGuarded(db, [
    ...guarded(db, emailLinkSpend(db, link, now), "link-spent"),
    ...work,
  ]);
  return written.ok;
}

export interface ConfirmOptions {
  readonly report?: Report | undefined;
  /**
   * The session the link was opened in, when there is one: an email
   * change signs every other session out, and this one stays.
   */
  readonly currentSessionId?: string | undefined;
}

/**
 * What a link can still do: the landing it ends on, or the link and the
 * account's current address when it can be spent.
 */
type Standing =
  | { readonly landing: Landing }
  | { readonly link: ReadLink<ConfirmPurpose>; readonly current: string };

async function linkStanding(
  db: Db,
  token: unknown,
  now: number,
): Promise<Standing> {
  const link = await readEmailLink(db, token, CONFIRM_PURPOSES);
  if (link === undefined) return { landing: EXPIRED };
  if (link.usedAt !== undefined) return { landing: USED };
  if (link.expiresAt <= now) return { landing: EXPIRED };
  const current = await firstColumnWhere(
    db,
    user,
    user.email,
    eq(user.id, link.userId),
  );
  if (current === undefined) return { landing: EXPIRED };
  // A sign-up link for an address the account has since left confirms
  // nothing; a change link whose address someone else has taken since
  // could not move (the unique index would refuse it).
  const isStale =
    link.purpose === "verify"
      ? current !== link.email
      : await hasRowWhere(db, user, user.email, eq(user.email, link.email));
  return isStale ? { landing: EXPIRED } : { link, current };
}

/**
 * The landing's question, read when the link is opened: what the link
 * would do, or why it can't. Claims nothing and writes nothing, so a
 * scanner or a preview fetching the link spends nothing; the button's
 * `confirmEmail` does, and checks it all again.
 */
export async function readEmailLanding(
  db: Db,
  token: unknown,
  now = nowSeconds(),
): Promise<Landing> {
  const standing = await linkStanding(db, token, now);
  if ("landing" in standing) return standing.landing;
  const { link } = standing;
  return {
    state: "ask",
    purpose: link.purpose,
    email: link.purpose === "verify" ? maskedAddress(link.email) : link.email,
  };
}

/**
 * Spend a link. For `verify`, the account's address is confirmed, and the
 * link of its garments to the shared products is owed in the same batch
 * (design 133, D-113 Q1: an unconfirmed runner's garments saved with
 * none) — an outbox row the hourly drain works, so a failure there never
 * fails the confirmation (law 5); for `change`, the account moves to the
 * new address, which the link has just
 * confirmed, the old address is told (outbox, law 8c), every other
 * session is signed out — whoever else holds one was signed in to the old
 * address — and every reset or confirm link still open is withdrawn.
 *
 * Claim and work in one batch (law 2, `didSpendWith`): two tabs pressing one
 * link's button both read it unspent, and only the one whose spend lands
 * acts on it. The other hears it was used.
 */
export async function confirmEmail(
  db: PrimaryCoreDb,
  token: unknown,
  options: ConfirmOptions = {},
  now = nowSeconds(),
): Promise<Landing> {
  const standing = await linkStanding(db, token, now);
  if ("landing" in standing) return standing.landing;
  const { link, current } = standing;
  const updatedAt = new Date(now * 1000);
  const confirmed: Landing = {
    state: "confirmed",
    purpose: link.purpose,
    email: link.email,
  };

  if (link.purpose === "verify") {
    const productLink = oweOutbox({
      kind: "product_link",
      payload: { userId: link.userId },
    });
    const isSpent = await didSpendWith(db, link, now, [
      db
        .update(user)
        .set({ emailVerified: true, updatedAt })
        .where(eq(user.id, link.userId)),
      outboxInsert(db, productLink, now),
    ]);
    return isSpent ? confirmed : USED;
  }

  // Built for the batch that spends the link, which lands once.
  const notice = oweOutbox(
    emailDebt(
      new Uncounted("claimed"),
      {
        to: { address: current },
        template: { kind: "email_changed", newEmail: link.email },
      },
      { dedupeKey: `email_changed:${link.userId}:${String(now)}` },
    ),
  );
  // Whoever holds the old inbox holds every link sent to it: a reset link
  // (Better Auth's row names the runner in `value`; its identifier is
  // hashed, so the runner is all there is to find it by) and a confirm
  // link. Neither may outlive the move. Unindexed on `value`, and
  // deliberately: the table holds only short-lived rows, and this runs
  // once per completed email change.
  const openResets = eq(verification.value, link.userId);
  const openConfirm = and(
    eq(emailVerifications.userId, link.userId),
    eq(emailVerifications.purpose, "verify"),
  );
  const isSpent = await didSpendWith(db, link, now, [
    db
      .update(user)
      .set({ email: link.email, emailVerified: true, updatedAt })
      .where(eq(user.id, link.userId)),
    // batch-unguarded -- a runner signed in on this device alone has no other
    // session to end, and the move before it does not read them
    db
      .delete(session)
      .where(otherSessionsOf(link.userId, options.currentSessionId)),
    // batch-unguarded -- a runner with no reset link open has none to delete,
    // and nothing beside it reads one
    db.delete(verification).where(openResets),
    db.delete(emailVerifications).where(openConfirm),
    outboxInsert(db, notice, now),
  ]);
  if (!isSpent) return USED;
  await settleOwedEmail(db, notice, options.report);
  return confirmed;
}

/**
 * ACC-8: move the account to a new address, once the runner proves they
 * hold it. Waits for a confirmed address (round 26 #11) — the server
 * function's gate, `verifiedUserId`, refuses before this runs (design 133,
 * D-113), and the client opens "Confirm your email first" — and for the
 * account's current password: a session left open on a shared machine must not be enough to
 * take the account's address, and with it every reset link after. Tries
 * at the password are limited per runner (`password-limited`).
 *
 * An address that already has an account runs the same flow (round 27
 * #11): its owner is sent round 26's existing-account email instead of a
 * link. Both are sent after the answer (the link directly, the other
 * through the outbox), so neither the answer nor its timing says which
 * happened.
 */
export type ChangeResult =
  | ResendResult
  | { readonly status: "wrong-password" }
  | { readonly status: "password-limited"; readonly until: number }
  /**
  This runner's own count of change requests this hour is used up,
  whatever addresses they named.
  */
  | { readonly status: "runner-limited"; readonly until: number };

/**
 * The answer to a password check, limited per runner. Declared here, by its
 * consumers (an email change and account deletion), so `account` imports
 * nothing from `auth` (design 240, knot 4); `auth/password-check.ts`
 * produces it.
 */
export type PasswordCheck =
  | { readonly status: "own" }
  | { readonly status: "wrong" }
  | {
      readonly status: "limited";
      /**
      When the next try may go, in epoch seconds.
      */
      readonly until: number;
    };

export interface EmailChangeRequest {
  readonly userId: string;
  /**
   * The session that asked. What the request writes is held to it still
   * being there, so a request with none is refused.
   */
  readonly sessionId: string | undefined;
  readonly newEmail: string;
  readonly currentPassword: string;
  /**
  The press's key (law 8b), minted when the form mounts.
  */
  readonly idempotencyKey: string;
  /**
   * Whether the password is this account's, within the limit on tries —
   * Better Auth's own check, wired by the server function (`auth`'s
   * `checkCurrentPassword`).
   */
  readonly checkPassword: (password: string) => Promise<PasswordCheck>;
}

/**
 * Where the owed email goes after the answer: `keepAlive` holds the
 * Worker for it, `settle` is ops' `settleOwedEmail` (a test hands in one
 * that sends through a fake), and the drain retries whatever it misses.
 */
export interface OwedMail {
  readonly keepAlive: (work: Promise<unknown>) => void;
  readonly report: Report;
  readonly settle: (
    db: PrimaryCoreDb,
    debt: OutboxDebtOf<"email">,
    report: Report,
  ) => Promise<void>;
}

/**
 * What a change sends, and the writes that go with it: to the owner of a
 * taken address, the existing-account email, owed through the outbox; to
 * a free one, its link, written now and sent straight after the answer
 * like `verify_email`, never owed (SA-L18: an outbox row would hold the
 * live link). A fresh key per request, so a second request's debt is its
 * own row and never an older row carrying an older email.
 */
type ChangeMail =
  | { readonly debt: OutboxDebtOf<"email"> }
  | {
      readonly write: Awaited<ReturnType<typeof emailLinkWrite>>["write"];
      readonly message: EmailPayload & {
        readonly template: { readonly kind: "email_change" };
      };
    };

async function changeMail(
  db: Db,
  receipt: EmailReceipt<"existing_account">,
  request: Readonly<{
    userId: string;
    email: string;
    origin: string;
    heldTo: SQL;
  }>,
  now: number,
): Promise<ChangeMail> {
  const { userId, email, origin, heldTo } = request;
  const holder = await firstColumnWhere(
    db,
    user,
    user.id,
    eq(user.email, email),
  );
  if (holder !== undefined) {
    const notice = emailDebt(
      receipt,
      { to: { userId: holder }, template: { kind: "existing_account" } },
      { dedupeKey: `email_change_taken:${userId}:${newUlid()}` },
    );
    return { debt: oweOutbox(notice) };
  }
  const link = await emailLinkWrite(
    db,
    { userId, purpose: "change", email },
    now,
    heldTo,
  );
  return {
    write: link.write,
    message: {
      to: { address: email },
      template: {
        kind: "email_change",
        url: confirmLinkUrl(origin, link.token),
        newEmail: email,
      },
    },
  };
}

/**
 * Background work, after the answer: nothing awaits it, so a failure is
 * reported here, by surface and never the address (law 7), or nowhere.
 */
async function reported(
  work: () => Promise<unknown>,
  report: Report,
  surface: string,
): Promise<void> {
  try {
    await work();
  } catch (error) {
    report(error, { surface });
  }
}

/**
The guard on what a request writes: the session that asked is there.
*/
const ASKING_SESSION = "asking-session";

/**
 * The row of the session that asked, while it is there. `IS`, so a request
 * with no session matches none.
 */
function askingSession(
  request: Pick<EmailChangeRequest, "userId" | "sessionId">,
): SQL {
  const asked = request.sessionId ?? sql`NULL`;
  return sql`${session.id} IS ${asked} AND ${session.userId} = ${request.userId}`;
}

/**
 * Everything it writes is held to the session that asked still being
 * there as the batch runs: a runner who signs out everywhere, resets or
 * changes the password while a request is under way ends that too, and the
 * request is refused as one with no session is (`AuthRequiredError`).
 */
export async function requestEmailChange(
  db: PrimaryCoreDb,
  request: EmailChangeRequest,
  deps: EmailDeps,
  owed: OwedMail,
  now = nowSeconds(),
): Promise<ChangeResult> {
  const { userId } = request;
  const password = await request.checkPassword(request.currentPassword);
  if (password.status === "limited") {
    return { status: "password-limited", until: password.until };
  }
  if (password.status === "wrong") return { status: "wrong-password" };
  // A press already answered (law 8b, #1408): its link went, or its
  // notice is owed, so a late duplicate sends nothing again and spends
  // none of the hour's count — it would replace a later request's link.
  const press = {
    userId,
    kind: "email_change",
    key: request.idempotencyKey,
  } as const;
  if ((await keyedTarget(db, press)) !== undefined) return { status: "sent" };
  // The runner's own count first, so a refused request is not counted
  // against the address it named.
  const byRunner = await claimRunnerChange(db, userId, now);
  if (!byRunner.isAllowed) {
    return { status: "runner-limited", until: byRunner.until };
  }
  const email = request.newEmail.toLowerCase();
  const claim = await claimEmailSend(db, "change", email, now);
  if (!claim.isAllowed) return { status: "limited", until: claim.until };
  const asking = askingSession(request);
  const mail = await changeMail(
    db,
    claim.receipt,
    {
      userId,
      email,
      origin: deps.origin,
      heldTo: sql`EXISTS (SELECT 1 FROM ${session} WHERE ${asking})`,
    },
    now,
  );
  // The key first, and guarded: a twin of this press that ran alongside
  // it and wrote the key first leaves this one writing nothing, so it
  // neither replaces a later request's link nor owes a second notice.
  // It names nobody: the address may be another runner's, and their
  // purge could not find it here.
  const keyed = guarded(
    db,
    keyRow(db, { ...press, targetId: "", while: sql`1` }),
    "email-change-press",
  );
  // Both after the answer, so neither it nor its timing says whether the
  // address was taken.
  const write =
    "debt" in mail
      ? outboxInsertWhere(db, mail.debt, { table: session, where: asking }, now)
      : mail.write;
  const written = await runGuarded(db, [
    ...keyed,
    ...guarded(db, write, ASKING_SESSION),
  ]);
  if (!written.ok) {
    // The key's own miss is a twin's press, which sent.
    if (written.missed === ASKING_SESSION) throw new AuthRequiredError();
    return { status: "sent" };
  }
  owed.keepAlive(
    "debt" in mail
      ? owed.settle(db, mail.debt, owed.report)
      : // The runner's next request is the retry of a link that did not go.
        reported(
          () => deliverEmail(claim.receipt, db, mail.message, deps),
          owed.report,
          "email-change-link",
        ),
  );
  return { status: "sent" };
}
