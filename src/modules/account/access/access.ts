/**
 * The way in, from the account side (task 126, ACC-5; round 26 #20, round
 * 27 #12): Au5's request, Turnstile's attempt read off a request, and the
 * gate `modules/auth` is built with.
 */
import type { PrimaryCoreDb } from "../../../env";
import { and, eq, isNull, not, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { accessAsks, accessRequests } from "../../../db/schema-core";
import {
  ACCESS_CONFIRM_HOURS,
  IS_INVITE_ONLY,
} from "../../../lib/contracts/access";
import type { BlockedRegion, FormRefusal } from "../../../lib/contracts/access";
import { confirmTokenHash, newConfirmToken } from "../../../lib/confirm-token";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { guarded, runGuarded } from "../../../lib/sql/batch-guard";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { TURNSTILE_ACTIONS } from "../../../lib/turnstile-actions";
import { deliverEmail, type EmailDeps } from "../../email";
import {
  claimEmailSend,
  countInBatch,
  countLimit,
  limitAllowed,
  limitClaimOf,
  Uncounted,
  type LimitsPosture,
  type ReceiptFor,
} from "../../ops/limits";
import type { EmailReceipt } from "../../ops/outbox";
import type { TurnstileAttempt, TurnstileVerdict } from "../../ops/edge";
import { turnstileAttempt } from "../../ops/edge";
import { isCheckableToken } from "../../../lib/turnstile-token";
import { isClosedAddress } from "./closed-addresses";
import { confirmRedemption, inviteStanding, redeemInvite } from "./invites";
import { currentTermsVersion, signUpAcceptances } from "../terms";
import type { Background } from "../verification";

type Db = ReturnType<typeof drizzle>;

/**
 * The gate `createAuth` takes (`modules/auth/access-hook.ts`), against one
 * database and one Turnstile check. `termsVersion` is the published terms'
 * version, `undefined` while none are published (D-93) — the shipped
 * text's, unless a test says otherwise. `closedAddressSecret` is
 * `CLOSED_ADDRESS_SECRET` (SA-L09); without it no address is refused.
 */
export function accessGate(
  db: PrimaryCoreDb,
  verify: (attempt: TurnstileAttempt) => Promise<TurnstileVerdict>,
  termsVersion: number | undefined = currentTermsVersion(),
  closedAddressSecret?: string,
) {
  return {
    isInviteOnly: IS_INVITE_ONLY,
    checksAge: true,
    // Read from the request's own scope, which the Worker opens; a
    // sign-up outside one is refused (design 370 §A4).
    signUpPlacement: "from-the-request" as const,
    passesTurnstile: async (
      token: string | undefined,
      request: Request | undefined,
    ) => {
      const verdict = await verify(
        turnstileAttempt(token, request, TURNSTILE_ACTIONS.signUp),
      );
      return verdict.ok;
    },
    standing: (code: string) => inviteStanding(db, code),
    claim: (claim: Readonly<{ code: string; userId: string; email: string }>) =>
      redeemInvite(db, claim),
    isClosedAddress: (email: string) =>
      isClosedAddress(db, closedAddressSecret, email),
    // The account exists: its invite's use is spent for good, and the
    // published terms it was made under are recorded (ACC-6: creating the
    // account is the acceptance) — one batch, the account's first app
    // write. While no terms are published there is nothing to record
    // (D-93). Better Auth makes the `user` row itself, so no batch can
    // hold that too; a failure here leaves an account with no acceptance,
    // which the terms prompt asks about at its first sign-in.
    confirm: async (userId: string) => {
      const now = nowSeconds();
      await db.batch([
        // batch-unguarded -- an account that came in on no invite, or whose
        // claim is already confirmed, has nothing to confirm, and the
        // acceptance beside it stands on its own
        confirmRedemption(db, userId, now),
        ...signUpAcceptances(db, userId, termsVersion, now),
      ]);
    },
  };
}

/**
 * Au5's answers. `sent` is the one answer — "Check your email" — for a
 * new, a repeated and a registered address alike, and whether or not the
 * address's confirm links for the day are used up, so the form cannot be
 * used to learn who has an account or who asked. `limited` and `refused`
 * (Turnstile) are about the browser, never the address.
 */
export type AccessRequestResult = FormRefusal | { readonly status: "sent" };

/**
How long an ask's confirm link works, in seconds.
*/
export const ACCESS_CONFIRM_S = ACCESS_CONFIRM_HOURS * 60 * 60;

/**
Where an ask's confirm link opens, on the app's own origin.
*/
export function accessConfirmUrl(origin: string, token: string): string {
  return `${origin}/account/confirm-access?token=${token}`;
}

/**
 * Au5 · Request access. Turnstile first; then, on a real deployment, a
 * limit per visitor address (`rate_limits`, kind `access`), so a script
 * cannot fill the table even with a solved challenge, and a visitor past
 * it writes nothing at all. Then the ask is kept, unconfirmed, with the
 * hash of a fresh token, and its link is sent to the address it names:
 * on a real deployment only within that address's confirm links for the
 * day (`access-confirm-to`), counted in one batch with the ask's
 * insert. Nothing reaches D7 until the link is opened
 * (`confirmAccessAsk`).
 *
 * `blockedRegion` is the gate's answer for the request
 * (`blockedRegionOf`), read by the caller and required here, so no caller
 * can leave it out. It is kept on the ask, as the ask was placed, for D7
 * and the receipt the link opens.
 *
 * The link is sent after the answer, like an email change's (SA-L18: it
 * carries a live token, so no outbox row may hold it): a send that fails
 * is reported, and asking again from a fresh form is the retry.
 *
 * `idempotencyKey` is Au5's form's (law 8b, #1280), minted when it mounts:
 * a request sent again with it, to the same address, keeps nothing more,
 * counts nothing more and sends nothing more, and answers the same. A
 * repeat is found before the visitor's count, so a retry of a fifth
 * request is not refused as a sixth, and a repeat that races its first
 * is caught by the ask's guarded insert. The marketing site's form sends
 * none, and each of its requests is new.
 *
 * The visitor's count comes before Turnstile's check, and counts a
 * request Turnstile then refuses: a visitor past it costs no call out. A
 * request with no token to check is refused before the count, as
 * Turnstile would refuse it, so it writes nothing.
 */
export async function requestAccess(
  db: PrimaryCoreDb,
  input: Readonly<{
    email: string;
    note: string;
    attempt: TurnstileAttempt;
    posture: LimitsPosture;
    blockedRegion: BlockedRegion | undefined;
    idempotencyKey: string | undefined;
  }>,
  verify: (attempt: TurnstileAttempt) => Promise<TurnstileVerdict>,
  mail: Readonly<{ deps: EmailDeps; background: Background }>,
  now = nowSeconds(),
): Promise<AccessRequestResult> {
  const email = input.email.toLowerCase();
  if (await isRepeat(db, email, input.idempotencyKey))
    return { status: "sent" };
  if (!isCheckableToken(input.attempt.token)) return { status: "refused" };
  if (input.posture.isLimited) {
    const visitor = input.attempt.remoteIp ?? "unknown";
    const claim = await claimEmailSend(db, "access", visitor, now);
    if (!claim.isAllowed) return { status: "limited", until: claim.until };
  }
  const verdict = await verify(input.attempt);
  if (!verdict.ok) return { status: "refused" };
  const { token, hash } = await newConfirmToken();
  const ask = {
    id: newUlid(),
    email,
    note: input.note === "" ? undefined : input.note,
    blockedRegion: input.blockedRegion,
    tokenHash: hash,
    createdAt: now,
    idempotencyKey: input.idempotencyKey,
  };
  const receipt = input.posture.isLimited
    ? await countedAskReceipt(db, ask, now)
    : await keptAskReceipt(db, ask, input.posture);
  if (receipt !== undefined) {
    const { background } = mail;
    background.keepAlive(
      sendConfirmLink(db, receipt, { email: ask.email, token }, mail),
    );
  }
  return { status: "sent" };
}

/**
 * Whether this address already has an ask kept under this key. `NULL`
 * matches no key, so a request that carries none is never a repeat.
 */
async function isRepeat(
  db: PrimaryCoreDb,
  email: string,
  idempotencyKey: string | undefined,
): Promise<boolean> {
  const key = orSqlNull(idempotencyKey);
  const sameKey = and(
    eq(accessAsks.email, email),
    eq(accessAsks.idempotencyKey, key),
  );
  const earlier = await firstRowWhere(db, accessAsks, sameKey);
  return earlier !== undefined;
}

type NewAsk = Readonly<{
  id: string;
  email: string;
  note: string | undefined;
  blockedRegion: BlockedRegion | undefined;
  tokenHash: string;
  createdAt: number;
  idempotencyKey: string | undefined;
}>;

/**
 * Keep the ask where the deployment does not limit, and hand back the
 * receipt its link goes with, or none when it may not go. The insert is
 * guarded: a repeat of a key already kept for the address changes no row
 * and rolls its batch back, so its link does not go.
 */
async function keptAskReceipt(
  db: Db,
  ask: NewAsk,
  posture: LimitsPosture,
): Promise<Uncounted<"limits off"> | undefined> {
  const result = await runGuarded(db, keptAsk(db, ask));
  return result.ok ? new Uncounted("limits off", posture) : undefined;
}

function keptAsk(db: Db, ask: NewAsk) {
  // No conflict target: the ask's other unique keys are its fresh ULID
  // and the hash of a fresh 32-byte token, so the one conflict it can
  // meet is `access_asks_idempotency`, a repeat of its address and key.
  const insert = db.insert(accessAsks).values(ask).onConflictDoNothing();
  return guarded(db, insert, "ask-kept");
}

/**
 * What an ask past its address's limit keeps in place of its token's
 * hash: not hex, so no token hashes to it and the ask can never be
 * confirmed. Unique by the ask's id, as the column requires.
 */
function unsentHash(askId: string): string {
  return `unsent:${askId}`;
}

/**
 * `keptAskReceipt`, on a real deployment: the address's count follows the
 * insert in its batch, and where that count refused the ask, the ask is
 * kept only as a marker. Its note and region go, and its token's hash is
 * one no token has, so it sends nothing, confirms nothing and counts
 * toward nothing. It stays for its retry, which finds it as a repeat and
 * answers as a kept ask's retry does, and the daily sweep and the
 * address's purge take it as they take any ask. An ask with no key (the
 * marketing site's form) has no retry to find it, so it is not kept at
 * all: nothing of the address stays for it.
 */
async function countedAskReceipt(
  db: Db,
  ask: NewAsk,
  now: number,
): Promise<ReceiptFor<"access-confirm-to"> | undefined> {
  const counted = countInBatch(db, "access-confirm-to", ask.email, now);
  const refused = and(eq(accessAsks.id, ask.id), not(counted.allowed));
  const result = await runGuarded(db, [
    ...keptAsk(db, ask),
    counted.count,
    ask.idempotencyKey === undefined
      ? // batch-unguarded -- it deletes only an ask the count before it
        // refused, and an allowed ask is meant to stay as it is
        db.delete(accessAsks).where(refused)
      : // batch-unguarded -- it marks only an ask the count before it
        // refused, and an allowed ask is meant to stay as it is
        db
          .update(accessAsks)
          .set({
            note: sql`NULL`,
            blockedRegion: sql`NULL`,
            tokenHash: unsentHash(ask.id),
          })
          .where(refused),
  ]);
  return result.ok &&
    limitClaimOf("access-confirm-to", result.results[2]).isAllowed
    ? counted.receipt
    : undefined;
}

async function sendConfirmLink(
  db: Db,
  receipt: EmailReceipt<"access_confirm">,
  link: Readonly<{ email: string; token: string }>,
  mail: Readonly<{ deps: EmailDeps; background: Background }>,
): Promise<void> {
  const { email, token } = link;
  try {
    await deliverEmail(
      receipt,
      db,
      {
        to: { address: email },
        template: {
          kind: "access_confirm",
          url: accessConfirmUrl(mail.deps.origin, token),
        },
      },
      mail.deps,
    );
  } catch (error) {
    // Never the address (law 7): the surface is enough to find it.
    mail.background.report(error, { surface: "access-confirm-link" });
  }
}

/**
 * A confirm link's answer: today's "You're on the list" receipt, for the
 * address the ask named and as it was placed, or a link that matches no
 * ask still within its 48 hours. The address is the link's own: only its
 * inbox was sent the token.
 */
export type AccessConfirmResult =
  | {
      readonly status: "confirmed";
      readonly email: string;
      readonly isFromBlockedRegion: boolean;
    }
  | { readonly status: "not_found" };

/**
 * An ask's confirm link, opened: the address is proved, and the ask
 * becomes the address's access request. The first confirmed ask's note
 * and place stand while the request is pending or invited: a repeat
 * changes nothing. A declined address confirmed again is pending again,
 * with that ask's note and place. On a real deployment an address takes
 * `ACCESS_ASKS_PER_ADDRESS_PER_DAY` confirmed asks a day (`access-to`);
 * one past them changes nothing and answers the same receipt.
 *
 * A link works for `ACCESS_CONFIRM_S` from its ask, and past them answers
 * as an unknown link. A second open of a link answers the same receipt
 * and writes nothing, whether it comes later or at the same time (a mail
 * scanner and the runner, a double press): the confirm is guarded on the
 * ask being unconfirmed, and the count and the request follow it in its
 * batch, so only the open that confirms counts (#1279, #1411).
 */
export async function confirmAccessAsk(
  db: PrimaryCoreDb,
  input: Readonly<{ token: string; posture: LimitsPosture }>,
  now = nowSeconds(),
): Promise<AccessConfirmResult> {
  const ask = await firstRowWhere(
    db,
    accessAsks,
    eq(accessAsks.tokenHash, await confirmTokenHash(input.token)),
  );
  if (ask === undefined || now > ask.createdAt + ACCESS_CONFIRM_S) {
    return { status: "not_found" };
  }
  const receipt = {
    status: "confirmed",
    email: ask.email,
    isFromBlockedRegion: ask.blockedRegion !== null,
  } as const;
  const theAsk = eq(accessAsks.id, ask.id);
  // Two guards, so a miss says which: the ask is gone (the daily sweep, or
  // the account purge, since the read), or another open confirmed it.
  // The first writes nothing new: it only finds the ask.
  const held = guarded(
    db,
    db
      .update(accessAsks)
      .set({ confirmedAt: sql`${accessAsks.confirmedAt}` })
      .where(theAsk),
    "ask-gone",
  );
  const unconfirmed = and(theAsk, isNull(accessAsks.confirmedAt));
  const confirmed = guarded(
    db,
    db.update(accessAsks).set({ confirmedAt: now }).where(unconfirmed),
    "ask-confirmed",
  );
  const result = await (input.posture.isLimited
    ? runGuarded(db, [
        ...held,
        ...confirmed,
        countLimit(db, "access-to", ask.email, now),
        upsertRequest(db, ask, limitAllowed("access-to", ask.email), now),
      ])
    : runGuarded(db, [
        ...held,
        ...confirmed,
        upsertRequest(db, ask, sql`1`, now),
      ]));
  // Confirmed now or by another open (nothing more written): the receipt.
  return result.ok || result.missed === "ask-confirmed"
    ? receipt
    : { status: "not_found" };
}

/**
 * The request's upsert, written only where `allowed` holds: a repeat of a
 * pending or invited request changes nothing, and a declined one is
 * pending again with this ask's note, place and time — its `created_at`
 * too, so it queues on D7 behind the requests made since.
 */
function upsertRequest(
  db: Db,
  ask: Readonly<{
    email: string;
    note: string | null;
    blockedRegion: string | null;
  }>,
  allowed: SQL,
  now: number,
) {
  // `orSqlNull`: a re-opening ask with no note, or from no blocked
  // state, clears the old one rather than keeping it.
  const note = orSqlNull(ask.note ?? undefined);
  const blockedRegion = orSqlNull(ask.blockedRegion ?? undefined);
  const declinedBefore = sql`${accessRequests.status} = 'declined'`;
  // batch-unguarded -- it writes nothing only when `allowed` refuses the
  // address, and a refused request is meant not to queue
  return db
    .insert(accessRequests)
    .select(
      sql`SELECT ${newUlid()}, ${ask.email}, ${note}, 'pending', ${blockedRegion}, ${now}, ${now} WHERE ${allowed}`,
    )
    .onConflictDoUpdate({
      target: accessRequests.email,
      set: {
        note: sql`CASE WHEN ${declinedBefore} THEN ${note} ELSE ${accessRequests.note} END`,
        blockedRegion: sql`CASE WHEN ${declinedBefore} THEN ${blockedRegion} ELSE ${accessRequests.blockedRegion} END`,
        createdAt: sql`CASE WHEN ${declinedBefore} THEN ${now} ELSE ${accessRequests.createdAt} END`,
        updatedAt: sql`CASE WHEN ${declinedBefore} THEN ${now} ELSE ${accessRequests.updatedAt} END`,
        status: sql`CASE WHEN ${declinedBefore} THEN 'pending' ELSE ${accessRequests.status} END`,
      },
    });
}
