/**
 * Invite codes (task 126, ACC-5; decision D-39; round 26 #20): whether a
 * code is open, spending one on a new account, and Desk D7's writes —
 * minting, answering a request, revoking and its undo.
 *
 * The code's shape and its words are `lib/contracts/access.ts`'s; the gate that
 * calls these at sign-up is `modules/auth/access-hook.ts`.
 */
import type { PrimaryCoreDb } from "../../../env";
import { and, count, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

import { user } from "../../../db/schema-auth";
import {
  accessRequests,
  inviteCodes,
  inviteRedemptions,
  userProfiles,
} from "../../../db/schema-core";
import {
  isBlockedRegion,
  mintInviteCode,
  regionInviteRefusal,
} from "../../../lib/contracts/access";
import { newUlid } from "../../../lib/ids";
import { nowSeconds } from "../../../lib/now";
import { orSqlNull } from "../../../lib/sql/sql-null";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { emailDebt } from "../../email";
import { outboxInsertWhere, oweOutbox } from "../../ops/outbox";
import type { OwedMail } from "../verification";
import { Uncounted } from "../../ops/limits";

type Db = ReturnType<typeof drizzle>;

/**
 * One column, one row, for a `db.batch()` statement — never awaited here,
 * so the caller decides whether it rides a batch or is awaited alone.
 *
 * `claimFor` and `codeOfRequestStatement` had each written this out: select
 * one column, filtered to one row by `LIMIT 1`. `lib/sql/keyed-read.ts`'s
 * `firstColumnWhere` is the same read already awaited — not reusable here
 * because these two are batch statements, and awaiting one before `batch()`
 * sees it would run it outside the transaction it needs to land in.
 */
function selectOneWhere<TColumn extends SQLiteColumn>(
  db: Db,
  table: SQLiteTable,
  column: TColumn,
  where: SQL,
) {
  return db.select({ value: column }).from(table).where(where).limit(1);
}

/**
 * How long a claim holds its use of a code before the account it was for
 * exists. Better Auth writes the account a few milliseconds after the
 * claim; ten minutes is for a Worker that died between the two, after
 * which the use comes back.
 */
export const CLAIM_HOLD_S = 10 * 60;

export type InviteStanding = "open" | "used" | "invalid";
export type InviteClaim = "redeemed" | "used" | "invalid";

/**
 * A redemption that still counts against its code: it was confirmed (its
 * account arrived — and stays counted if that account is later deleted),
 * an account holds its address, or its hold is live. Correlated on
 * `invite_redemptions`' own columns.
 *
 * By address, not by the claim's own user id: a retried sign-up mints a
 * new id, so the account that wins may be either attempt's, and the use
 * is the address's whichever it was.
 */
function stillCounts(now: number): SQL {
  return sql`(${inviteRedemptions.confirmedAt} IS NOT NULL OR ${inviteRedemptions.heldUntil} > ${now} OR EXISTS (SELECT 1 FROM ${user} WHERE ${user.email} = ${inviteRedemptions.email}))`;
}

/**
 * How many of a code's uses are spent (see `stillCounts`): one per
 * address, so an address's second claim — a retry — is not a second use.
 */
function usesOf(codeId: SQL | typeof inviteCodes.id, now: number): SQL {
  return sql`(SELECT count(DISTINCT ${inviteRedemptions.email}) FROM ${inviteRedemptions} WHERE ${inviteRedemptions.codeId} = ${codeId} AND ${stillCounts(now)})`;
}

/**
 * Whether `code` (already normalized) would let an account in: `invalid`
 * for no such code or a revoked one, and `used` when its uses are spent.
 * The sign-up form answers `used` and `invalid` with the same sentence
 * (`INVITE_COPY.invalid`), so a prober learns nothing from which.
 */
export async function inviteStanding(
  db: Db,
  code: string,
  now = nowSeconds(),
): Promise<InviteStanding> {
  const [row] = await db
    .select({
      revokedAt: inviteCodes.revokedAt,
      maxUses: inviteCodes.maxUses,
      uses: usesOf(inviteCodes.id, now).mapWith(Number),
    })
    .from(inviteCodes)
    .where(eq(inviteCodes.code, code))
    .limit(1);
  if (row?.revokedAt !== null) return "invalid";
  return row.uses < row.maxUses ? "open" : "used";
}

/**
 * Spends `code` on the account about to be made as `userId` — the claim
 * the user create hook makes, before Better Auth writes the row.
 *
 * **Nothing is deleted.** A retried sign-up (the same address, a new id)
 * writes a second claim beside its first, and `usesOf` counts the address
 * once, so the retry is not refused by its own earlier attempt — and an
 * attempt still in flight keeps its claim, whichever of the two makes the
 * account. The claim is one conditional insert, so two sign-ups from
 * different addresses racing for a single-use code cannot both land: D1
 * runs them one after the other, and the second sees the first's hold.
 * The read after it, in the same batch, says whether this one did.
 */
export async function redeemInvite(
  db: Db,
  claim: Readonly<{ code: string; userId: string; email: string }>,
  now = nowSeconds(),
): Promise<InviteClaim> {
  const email = claim.email.toLowerCase();
  const results = await db.batch([
    // batch-unguarded -- only a read follows it, and that read is how this
    // function learns whether the claim landed
    claimUse(db, { ...claim, email }, now),
    claimFor(db, claim.userId),
  ]);
  if (results[1].length > 0) return "redeemed";
  const standing = await inviteStanding(db, claim.code, now);
  // Open now but not claimed a moment ago is a hold that ran out in
  // between: it was spent when this claim ran.
  return standing === "invalid" ? "invalid" : "used";
}

/**
 * The claim: one row, written only if the code is live and has a use
 * left for this address — a use left, or this address's own live claim
 * on it already — the condition and the write are one statement.
 */
function claimUse(
  db: Db,
  claim: Readonly<{ code: string; userId: string; email: string }>,
  now: number,
) {
  const useLeft = sql`${usesOf(inviteCodes.id, now)} < ${inviteCodes.maxUses}`;
  const retry = sql`EXISTS (SELECT 1 FROM ${inviteRedemptions} WHERE ${inviteRedemptions.codeId} = ${inviteCodes.id} AND ${inviteRedemptions.email} = ${claim.email} AND ${inviteRedemptions.confirmedAt} IS NULL AND ${inviteRedemptions.heldUntil} > ${now})`;
  return db
    .insert(inviteRedemptions)
    .select(
      sql`SELECT ${claim.userId}, ${inviteCodes.id}, ${claim.email}, ${now + CLAIM_HOLD_S}, ${now}, NULL FROM ${inviteCodes} WHERE ${inviteCodes.code} = ${claim.code} AND ${inviteCodes.revokedAt} IS NULL AND (${useLeft} OR ${retry})`,
    );
}

function claimFor(db: Db, userId: string) {
  return selectOneWhere(
    db,
    inviteRedemptions,
    inviteRedemptions.userId,
    eq(inviteRedemptions.userId, userId),
  );
}

/**
 * The account a claim was for exists: the claim is a use for good. Called
 * from the user create hook's `after`, so deleting the account later
 * (PR 2b-2) never hands a single-use code back. Until it runs, the
 * account's address is what counts the use (`stillCounts`).
 */
export function confirmRedemption(db: Db, userId: string, now = nowSeconds()) {
  const unconfirmed = and(
    eq(inviteRedemptions.userId, userId),
    isNull(inviteRedemptions.confirmedAt),
  );
  // Unsent: the caller awaits it (the gate's `confirm`), or batches it.
  return db
    .update(inviteRedemptions)
    .set({ confirmedAt: now })
    .where(unconfirmed);
}

/**
 * The claims no account came from, once their hold is over: a sign-up
 * whose account was never written. Such a claim no longer counts as a use
 * (`stillCounts`): an account that holds its address came in on a claim
 * of its own. A confirmed claim is a use for good and stays, as does one
 * whose account exists. Run on the daily firing.
 */
export async function forgetDeadClaims(
  db: Db,
  now = nowSeconds(),
): Promise<void> {
  const noAccount = sql`NOT EXISTS (SELECT 1 FROM ${user} WHERE ${user.id} = ${inviteRedemptions.userId})`;
  await db
    .delete(inviteRedemptions)
    .where(
      and(
        isNull(inviteRedemptions.confirmedAt),
        lte(inviteRedemptions.heldUntil, now),
        noAccount,
      ),
    );
}

/**
One row of D7's Codes list.
*/
export interface DeskCode {
  readonly id: string;
  readonly code: string;
  readonly label: string | null;
  readonly maxUses: number;
  readonly createdAt: number;
  /**
  When it was revoked, in epoch seconds, or `undefined` while it works.
  */
  readonly revokedAt: number | undefined;
  /**
   * Bumped by every revoke and restore: Revoke holds to it, and Undo to
   * the one its revoke answered (design 324, #1406, #1418).
   */
  readonly revision: number;
  /**
   * Who spent it, oldest first: their `@handle`, or the account's email
   * before O0 is finished (round 26 #20).
   */
  readonly usedBy: readonly string[];
}

/**
One row of D7's Requests list.
*/
export interface DeskRequest {
  readonly id: string;
  readonly email: string;
  readonly note: string | null;
  /**
   * The blocked state the ask that made or re-opened it came from
   * (`BLOCKED_US_REGIONS`), or `""`.
   */
  readonly blockedRegion: string;
  readonly createdAt: number;
  /**
   * When it was last asked or answered: Decline holds to it, so a late
   * duplicate after the address asked again declines nothing (#1406).
   */
  readonly updatedAt: number;
}

/**
 * A request's recorded state, `""` for none: a string either way, so
 * whether it is blocked now is one lookup (`isBlockedRegion`) and never a
 * null check beside it.
 */
function regionOrEmpty() {
  return sql<string>`coalesce(${accessRequests.blockedRegion}, '')`;
}

export interface AccessDesk {
  readonly requests: readonly DeskRequest[];
  /**
  Every pending request, on this page or not.
  */
  readonly waiting: number;
  /**
   * The page after this one (`deskAccessSearch`'s `after`): the last
   * request listed, as `<created_at>.<id>`. Nothing when this page is the
   * last.
   */
  readonly next: string | undefined;
  readonly codes: readonly DeskCode[];
}

/**
 * How many rows either list shows. The Desk is one operator's tool and
 * the invite stage is friends (D-38); past this, the oldest requests and
 * the newest codes are the ones that matter.
 */
export const DESK_LIST_LIMIT = 200;

/**
 * D7 Access: a page of pending requests oldest first and how many are
 * waiting in all, and codes newest first with who spent them. One batch
 * of four reads; the used-by rows are grouped
 * onto their codes in code, which is a join's shape and not a filter.
 */
function listedCodeIds(db: Db) {
  return db
    .select({ id: inviteCodes.id })
    .from(inviteCodes)
    .orderBy(desc(inviteCodes.createdAt))
    .limit(DESK_LIST_LIMIT);
}

/**
Who spent a use: their `@handle`, or their email before O0.
*/
function spender(row: { username: string | null; email: string }): string {
  return row.username === null ? row.email : `@${row.username}`;
}

/**
 * A code's label as D7 draws it: "{address} (request)" for a code that
 * answered a request, read from the request at display time, and the
 * operator's own label otherwise.
 *
 * **Read, never stored.** The label used to be written with the address
 * in it, and account deletion's purge — which forgets the request by its
 * address — left the address behind on the code (review of PR #130). A
 * code whose request is gone shows the label it was made with, which a
 * request's code never has.
 */
function requestLabelOr(label: SQLiteColumn) {
  return sql<
    string | null
  >`coalesce(${accessRequests.email} || ' (request)', ${label})`;
}

/**
 * `after` as `accessDesk` reads it: `<created_at>.<id>`, the shape
 * `deskAccessSearch` admits.
 */
function cursorOf(after: string) {
  const dot = after.indexOf(".");
  return { at: Number(after.slice(0, dot)), id: after.slice(dot + 1) };
}

/**
 * The pending requests after `after` (the start when there is none), in
 * D7's order: oldest first, and by id within one second, so a page ends
 * on one row and the next starts on the row after it.
 */
function pendingAfter(after: string | undefined): SQL | undefined {
  const pending = eq(accessRequests.status, "pending");
  if (after === undefined) return pending;
  const { at, id } = cursorOf(after);
  return and(
    pending,
    sql`(${accessRequests.createdAt}, ${accessRequests.id}) > (${at}, ${id})`,
  );
}

/**
The last listed request as the next page's `after`, when a row was read past the page.
*/
function nextAfter(read: readonly DeskRequest[]): string | undefined {
  const last =
    read.length > DESK_LIST_LIMIT ? read[DESK_LIST_LIMIT - 1] : undefined;
  return last === undefined
    ? undefined
    : `${String(last.createdAt)}.${last.id}`;
}

export async function accessDesk(db: Db, after?: string): Promise<AccessDesk> {
  const listed = inArray(inviteRedemptions.codeId, listedCodeIds(db));
  const [read, counted, codes, spent] = await db.batch([
    db
      .select({
        id: accessRequests.id,
        email: accessRequests.email,
        note: accessRequests.note,
        blockedRegion: regionOrEmpty(),
        createdAt: accessRequests.createdAt,
        updatedAt: accessRequests.updatedAt,
      })
      .from(accessRequests)
      .where(pendingAfter(after))
      .orderBy(accessRequests.createdAt, accessRequests.id)
      // One past the page, to know whether there is a next one.
      .limit(DESK_LIST_LIMIT + 1),
    db
      .select({ waiting: count() })
      .from(accessRequests)
      .where(eq(accessRequests.status, "pending")),
    db
      .select({
        id: inviteCodes.id,
        code: inviteCodes.code,
        label: requestLabelOr(inviteCodes.label),
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; accessDesk reads invite codes with their requests and redemptions with their accounts, for the owner's access desk
        maxUses: inviteCodes.maxUses,
        createdAt: inviteCodes.createdAt,
        revokedAt: inviteCodes.revokedAt,
        revision: inviteCodes.revision,
      })
      .from(inviteCodes)
      .leftJoin(accessRequests, eq(accessRequests.id, inviteCodes.requestId))
      .orderBy(desc(inviteCodes.createdAt))
      // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; accessDesk reads invite codes with their requests and redemptions with their accounts, for the owner's access desk
      .limit(DESK_LIST_LIMIT),
    // Only accounts that exist — a claim whose account never arrived
    // spent nothing anybody can name — and only for the codes listed.
    // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; accessDesk reads invite codes with their requests and redemptions with their accounts, for the owner's access desk
    db
      .select({
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; accessDesk reads invite codes with their requests and redemptions with their accounts, for the owner's access desk
        codeId: inviteRedemptions.codeId,
        username: userProfiles.username,
        email: user.email,
        // fallow-ignore-next-line code-duplication -- fallow 3.34 matches drizzle's select/from/join/where grammar across tables; accessDesk reads invite codes with their requests and redemptions with their accounts, for the owner's access desk
      })
      .from(inviteRedemptions)
      .innerJoin(user, eq(user.id, inviteRedemptions.userId))
      .leftJoin(userProfiles, eq(userProfiles.userId, inviteRedemptions.userId))
      .where(listed)
      .orderBy(inviteRedemptions.redeemedAt),
  ]);
  return {
    requests: read.slice(0, DESK_LIST_LIMIT),
    // A count is always one row.
    waiting: counted.reduce((sum, row) => sum + row.waiting, 0),
    next: nextAfter(read),
    codes: codes.map(({ revokedAt, ...code }) => ({
      ...code,
      revokedAt: revokedAt ?? undefined,
      usedBy: spent
        .filter((row) => row.codeId === code.id)
        .map((row) => spender(row)),
    })),
  };
}

function codeMadeBy(db: Db, operatorId: string, idempotencyKey: string) {
  const mine = and(
    eq(inviteCodes.createdBy, operatorId),
    eq(inviteCodes.idempotencyKey, idempotencyKey),
  );
  return db
    .select({ code: inviteCodes.code })
    .from(inviteCodes)
    .where(mine)
    .limit(1);
}

/**
 * D7's New code: a code with a label and a uses limit. Idempotent on the
 * form's key, scoped to the operator (law 8b): a repeat returns the code
 * the first submit minted.
 */
export async function createInviteCode(
  db: Db,
  input: Readonly<{
    operatorId: string;
    label: string;
    maxUses: number;
    idempotencyKey: string;
  }>,
  now = nowSeconds(),
): Promise<{ code: string }> {
  const results = await db.batch([
    // batch-unguarded -- only a read follows it, and that read finds the
    // code this key made, whichever submit made it
    db
      .insert(inviteCodes)
      .values({
        id: newUlid(),
        code: mintInviteCode(),
        label: input.label === "" ? undefined : input.label,
        maxUses: input.maxUses,
        createdBy: input.operatorId,
        idempotencyKey: input.idempotencyKey,
        createdAt: now,
      })
      // Untargeted: a repeat of the form's key writes nothing, and so
      // does a fresh code that collides with an existing one (one in
      // 32^8) — which the read then finds missing, and says so.
      .onConflictDoNothing(),
    codeMadeBy(db, input.operatorId, input.idempotencyKey),
  ]);
  const [row] = results[1];
  if (row === undefined) throw new Error("invite code was not created");
  return row;
}

/**
 * A request as D7's list showed it: its id, and when it was last asked.
 * A re-ask moves the time, so a press that read an earlier one is a
 * press on an ask that has since been answered.
 */
type ShownRequest = Readonly<{ requestId: string; updatedAt: number }>;

/**
 * What Send invite came to: the request's code, a refusal the operator
 * reads (a request from a blocked state), or nothing — a request that is
 * neither pending nor answered with a code.
 */
export type InviteAnswer =
  { readonly code: string } | { readonly refused: string } | undefined;

/**
 * D7's Send invite: mints a single-use code for a pending request —
 * which D7 labels "{address} (request)", as the board draws it — and
 * moves the request to invited — one batch, and a second press returns the code the first one minted
 * (`invite_codes.request_id` is unique).
 *
 * **The email that carries it** ("Your dialed.run invite", round 26 #20)
 * is owed in the same batch (law 8c) and sent after the answer, through
 * the outbox. The code is minted before the batch so the email can name
 * it, and the email is owed only if that code was stored: if another
 * press won the race for this request, this batch's code never was, so
 * no email ever carries a code that does not exist.
 *
 * **Held to the request the list showed**, by its `updatedAt`, as
 * Decline is: the read, the code and the move to invited all name the
 * ask at that time. A request answered since has its code, which a
 * second press is given; one declined and asked again since is pending
 * at a later time, and the press is refused, so the page reads the new
 * ask before anyone invites it.
 */
export async function inviteFromRequest(
  db: PrimaryCoreDb,
  input: Readonly<{ operatorId: string }> & ShownRequest,
  owed: OwedMail,
  now = nowSeconds(),
): Promise<InviteAnswer> {
  const [requested] = await db
    .select({
      email: accessRequests.email,
      blockedRegion: regionOrEmpty(),
    })
    .from(accessRequests)
    .where(requestAsShown(input))
    .limit(1);
  if (requested === undefined) return codeOfRequest(db, input.requestId);
  // A request from a state that is blocked now gets no code: one would be
  // refused at sign-up anyway, and the email would promise an account
  // that cannot be made. The tag stays, so lifting the state is enough.
  const region = requested.blockedRegion;
  if (isBlockedRegion(region)) {
    return { refused: regionInviteRefusal(region) };
  }
  const code = mintInviteCode();
  const debt = oweOutbox(
    emailDebt(
      new Uncounted("operator"),
      {
        to: { address: requested.email },
        template: { kind: "invite", code },
      },
      { dedupeKey: `invite:${code}` },
    ),
  );
  const results = await db.batch([
    // batch-unguarded -- what follows is held to the same ask, or owes its
    // email only for a code that was stored, so a miss lands none
    codeForRequest(db, input, code, now),
    // batch-unguarded -- a request another press already answered is not marked
    // again: the code before it was held to the same ask, and the email
    // after it is owed only for a code that was stored
    markInvited(db, input, now),
    // Owed only if this batch's code landed for this request: a statement
    // in the same batch, so it sees exactly what the insert before it did.
    // By the request too, so a code that only happens to match one
    // somebody else holds owes nothing.
    outboxInsertWhere(
      db,
      debt,
      {
        table: inviteCodes,
        where: sql`${inviteCodes.code} = ${code} and ${inviteCodes.requestId} = ${input.requestId}`,
      },
      now,
    ),
    codeOfRequestStatement(db, input.requestId),
    stillPending(db, input.requestId),
  ]);
  const [minted] = results[3];
  if (minted?.value === code) {
    owed.keepAlive(owed.settle(db, debt, owed.report));
  }
  return codeOrRefusal(minted, results[4][0]);
}

/**
 * The answer for a request this press did not invite: the code it
 * already has (a second press, or one another operator answered), a
 * refusal when it is still waiting (it was asked again since the list
 * loaded), or nothing.
 */
function codeOrRefusal(
  minted: { value: string } | undefined,
  waiting: { id: string } | undefined,
): { code: string } | undefined {
  if (minted !== undefined) return { code: minted.value };
  if (waiting !== undefined) throw changedSinceLoaded();
  return undefined;
}

/**
The request, if it is still waiting for an answer.
*/
function stillPending(db: Db, requestId: string) {
  return db
    .select({ id: accessRequests.id })
    .from(accessRequests)
    .where(pendingRequest(requestId));
}

function codeOfRequestStatement(db: Db, requestId: string) {
  return selectOneWhere(
    db,
    inviteCodes,
    inviteCodes.code,
    eq(inviteCodes.requestId, requestId),
  );
}

/**
 * The answer for a request that is not the pending ask the list showed:
 * the code an answered one already has (a second press, or a request
 * somebody else answered first), or a refusal for one asked again since.
 */
async function codeOfRequest(
  db: Db,
  requestId: string,
): Promise<{ code: string } | undefined> {
  const [[minted], [waiting]] = await db.batch([
    codeOfRequestStatement(db, requestId),
    stillPending(db, requestId),
  ]);
  return codeOrRefusal(minted, waiting);
}

/**
 * A single-use code for a pending request, with no label of its own: D7
 * reads "{address} (request)" from the request (`requestLabelOr`), so no
 * address is copied onto the code. Nothing for a request already
 * answered, or asked again since the list showed it; a second code for
 * the same request is refused by its unique index.
 */
function codeForRequest(
  db: Db,
  input: Readonly<{ operatorId: string }> & ShownRequest,
  code: string,
  now: number,
) {
  return db
    .insert(inviteCodes)
    .select(
      sql`SELECT ${newUlid()}, ${code}, NULL, 1, ${input.operatorId}, NULL, ${accessRequests.id}, ${now}, NULL, 0 FROM ${accessRequests} WHERE ${accessRequests.id} = ${input.requestId} AND ${accessRequests.status} = 'pending' AND ${accessRequests.updatedAt} = ${input.updatedAt}`,
    )
    .onConflictDoNothing({ target: inviteCodes.requestId });
}

/**
The request as the list showed it, moved on — to invited, or declined.
*/
function settleShown(
  db: Db,
  shown: ShownRequest,
  status: "invited" | "declined",
  now: number,
) {
  return db
    .update(accessRequests)
    .set({ status, updatedAt: now })
    .where(requestAsShown(shown));
}

function markInvited(db: Db, shown: ShownRequest, now: number) {
  return settleShown(db, shown, "invited", now);
}

/**
The request, still pending and last asked when the list showed it.
*/
function requestAsShown(shown: ShownRequest) {
  return and(
    pendingRequest(shown.requestId),
    eq(accessRequests.updatedAt, shown.updatedAt),
  );
}

function pendingRequest(requestId: string) {
  return and(
    eq(accessRequests.id, requestId),
    eq(accessRequests.status, "pending"),
  );
}

/**
 * D7's Decline: silent (round 26 #20) — nobody is told, and the address
 * may ask again, which puts it back on the list. Held to the request the
 * list showed, by its `updatedAt` (design 324, #1406): a re-ask moves it,
 * so a late duplicate of a Decline pressed before the address asked again
 * is refused rather than declining the new ask. The list read the time
 * after it was written, so an ask, a load, a Decline and a re-ask would
 * all have to fall in one second to share it. A request no longer
 * pending (answered, by this press or another) or gone is done.
 */
export async function declineRequest(
  db: Db,
  shown: Readonly<{ id: string; updatedAt: number }>,
  now = nowSeconds(),
): Promise<void> {
  const [, [left]] = await db.batch([
    // batch-unguarded -- the read after it sees what this left: a request
    // still pending is one asked again since the list loaded
    settleShown(
      db,
      { requestId: shown.id, updatedAt: shown.updatedAt },
      "declined",
      now,
    ),
    stillPending(db, shown.id),
  ]);
  if (left !== undefined) throw changedSinceLoaded();
}

/**
 * D7's Revoke: at once, no confirm (round 26 #20). The code stops working
 * for anyone who has not already spent it. Held to the revision the list
 * showed (design 324, #1406), so a late duplicate of a Revoke pressed
 * before an Undo is refused and the code keeps working. Answers the
 * revision it wrote, which Undo holds to, or none when the code was
 * already revoked or is gone (#1380): the Desk offers Undo only for a
 * revoke its own press made, so a second operator's Undo cannot restore
 * a revoke they did not make.
 */
export async function revokeInviteCode(
  db: Db,
  shown: Readonly<{ id: string; revision: number }>,
  now = nowSeconds(),
): Promise<{ revision: number | undefined }> {
  const workingAsShown = and(codeAt(shown), isNull(inviteCodes.revokedAt));
  const [revoked, [after]] = await db.batch([
    // batch-unguarded -- the read after it sees what this left: a code still
    // working is one restored since the list loaded, which is refused
    db
      .update(inviteCodes)
      .set({ revokedAt: now, revision: nextRevision() })
      .where(workingAsShown)
      .returning({ revision: inviteCodes.revision }),
    codeStanding(db, shown.id),
  ]);
  const [wrote] = revoked;
  if (wrote !== undefined) return { revision: wrote.revision };
  if (after?.revokedAt === null) throw changedSinceLoaded();
  return { revision: undefined };
}

/**
 * Revoke's undo: the code works again. Held to the revision this page's
 * own Revoke answered (#1347, #1418): each revoke writes its own, so a
 * late duplicate of an Undo, after the code was revoked again, even in
 * the same second, is refused and restores nothing. A code working
 * already (a retry of an Undo that landed) or gone is done.
 */
export async function restoreInviteCode(
  db: Db,
  pressed: Readonly<{ id: string; revision: number }>,
): Promise<void> {
  const [, [after]] = await db.batch([
    // batch-unguarded -- the read after it sees what this left: a code
    // still revoked is one revoked again since this press's revoke
    db
      .update(inviteCodes)
      .set({ revokedAt: orSqlNull(undefined), revision: nextRevision() })
      .where(codeAt(pressed)),
    codeStanding(db, pressed.id),
  ]);
  if (typeof after?.revokedAt === "number") throw changedSinceLoaded();
}

/**
Every revoke and restore moves a code's revision on by one.
*/
function nextRevision() {
  return sql`${inviteCodes.revision} + 1`;
}

/**
The code, at the revision a press holds.
*/
function codeAt(press: Readonly<{ id: string; revision: number }>) {
  return and(
    eq(inviteCodes.id, press.id),
    eq(inviteCodes.revision, press.revision),
  );
}

/**
A code's revoke as it stands, read after the write in the same batch.
*/
function codeStanding(db: Db, codeId: string) {
  return db
    .select({ revokedAt: inviteCodes.revokedAt })
    .from(inviteCodes)
    .where(eq(inviteCodes.id, codeId));
}
