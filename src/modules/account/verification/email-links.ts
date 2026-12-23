/**
 * The links that confirm an address (ACC-3, ACC-8; round 26 #11): one per
 * runner and purpose, single use, for 24 hours, and replaced — not joined —
 * by the next one sent. The Desk's deletion link for a closed account
 * (design 289) is the same kind of link, for 7 days.
 *
 * Our own rather than Better Auth's `emailVerification`, whose tokens are
 * signed and stateless: they cannot be withdrawn, so "the old one no longer
 * works" could not be true, and a used link cannot be told from a live one.
 * A row per runner and purpose gives both. Only the token's SHA-256 is
 * stored.
 */
import { and, eq, gt, isNotNull, isNull, lte, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { DrizzleD1Database, drizzle } from "drizzle-orm/d1";
import { z } from "zod";

import { user } from "../../../db/schema-auth";
import { emailVerifications } from "../../../db/schema-core";
import {
  DELETION_LINK_TTL_S,
  LINK_SEND_WINDOW_S,
} from "../../../lib/contracts";
import { TOKEN_LINK_TTL_S } from "../../../lib/contracts/api-tokens";
import { firstRowWhere } from "../../../lib/sql/keyed-read";
import { rowWhere } from "../../../lib/sql/row-where";
import { nowSeconds } from "../../../lib/now";
import { textUpTo } from "../../../lib/sized";

type Db = ReturnType<typeof drizzle>;

/**
"It works once, for 24 hours" (round 26 #11).
*/
export const EMAIL_LINK_TTL_S = 24 * 60 * 60;

/**
 * `verify` confirms the address the account was made with; `change`
 * moves the account to a new one; `delete` lets a closed account schedule
 * its own deletion (design 289); `token` lets an account with no password
 * make one read token.
 */
const linkPurposeSchema = z.enum(["verify", "change", "delete", "token"]);
export type LinkPurpose = z.infer<typeof linkPurposeSchema>;

/**
 * The purposes `/account/verify` spends. Each landing reads only its own
 * links, so a deletion link is never spent as a confirmation, nor a
 * confirmation as a deletion.
 */
export const CONFIRM_PURPOSES = ["verify", "change"] as const;
export type ConfirmPurpose = (typeof CONFIRM_PURPOSES)[number];

/**
How long each purpose's link works.
*/
const LINK_TTL_S: Readonly<Record<LinkPurpose, number>> = {
  verify: EMAIL_LINK_TTL_S,
  change: EMAIL_LINK_TTL_S,
  delete: DELETION_LINK_TTL_S,
  token: TOKEN_LINK_TTL_S,
};

/**
 * The longest a token is read. One of ours is a purpose, a row's id and
 * 43 characters of secret, 115 at most; a longer one matches no link.
 */
const LINK_TOKEN_MAX = 128;

/**
 * A token as it arrives in a link's search: untrusted, so parsed. Exactly
 * three dot-separated parts — see `issueEmailLink`.
 */
const linkTokenSchema = textUpTo(LINK_TOKEN_MAX)
  .transform((token) => token.split("."))
  .pipe(
    z.tuple([
      linkPurposeSchema,
      textUpTo(LINK_TOKEN_MAX),
      textUpTo(LINK_TOKEN_MAX),
    ]),
  );

function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCodePoint(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return toBase64Url(new Uint8Array(digest));
}

/**
 * A fresh link's token, written over whatever link this runner had for
 * this purpose — which is what makes the old one stop working.
 *
 * The token is `purpose.userId.secret`: the row is found by the first two
 * and proved by the third. 32 random bytes, so it cannot be guessed.
 */
export async function issueEmailLink(
  db: Db,
  link: Readonly<{ userId: string; purpose: LinkPurpose; email: string }>,
  now = nowSeconds(),
): Promise<string> {
  const { token, write } = await emailLinkWrite(db, link, now);
  await write;
  return token;
}

/**
 * `issueEmailLink`'s token and its write, unsent — for a caller whose
 * `db.batch()` the link must land in. Written only while `heldTo` holds as
 * the batch runs, over an earlier link as much as where there is none; the
 * caller guards it.
 */
export async function emailLinkWrite(
  db: Db,
  link: Readonly<{ userId: string; purpose: LinkPurpose; email: string }>,
  now = nowSeconds(),
  heldTo: SQL = sql`1`,
) {
  const { token, values } = await freshLink(link, now);
  const row = { userId: link.userId, purpose: link.purpose, ...values };
  return {
    token,
    // batch-unguarded -- it misses only where the caller handed in `heldTo`,
    // and that caller wraps this in `guarded()`
    write: db
      .insert(emailVerifications)
      .select(rowWhere(emailVerifications, row, heldTo))
      .onConflictDoUpdate({
        target: [emailVerifications.userId, emailVerifications.purpose],
        // A fresh link is an unspent one, whatever the last one was.
        set: { ...values, usedAt: sql`NULL` },
      }),
  };
}

/**
 * A new secret, its token and the row's values: the hash, never the secret.
 */
async function freshLink(
  link: Readonly<{ userId: string; purpose: LinkPurpose; email: string }>,
  now: number,
) {
  const secret = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  return {
    token: `${link.purpose}.${link.userId}.${secret}`,
    values: {
      email: link.email,
      tokenHash: await sha256(secret),
      expiresAt: now + LINK_TTL_S[link.purpose],
    },
  };
}

/**
A link this press claimed: its token, and the row's hash that names this press's link alone.
*/
export interface ClaimedLink {
  readonly userId: string;
  readonly purpose: LinkPurpose;
  readonly token: string;
  readonly tokenHash: string;
}

/**
 * A fresh link only where none is live (law 2, claim then work): written
 * when the runner has no link for this purpose, or over one
 * `replaceable` allows, and never over a live one. The link when this
 * claim wrote the row, `undefined` when it did not — so a second press
 * sends nothing. The Desk's deletion link is one at a time (round 64
 * #372).
 *
 * **It lives only the send window** until `markLinkSent` (#1359). The
 * row carries no mark of whether its email went, so a claim that lived
 * its whole week from the start would hold the next press off for that
 * week whenever the send never finished. A sent mark would need a column,
 * and would let two presses at once both send; the window does neither.
 *
 * **Held to `heldTo`** (#1379): the state the caller read that allows the
 * link, as SQL, checked by the claim itself, on the insert and on the
 * write over a link that ran out. A change since the read writes no link.
 */
export async function claimFreshEmailLink(
  db: Db,
  link: Readonly<{
    userId: string;
    purpose: LinkPurpose;
    email: string;
    heldTo: SQL;
  }>,
  now = nowSeconds(),
): Promise<ClaimedLink | undefined> {
  const { token, values } = await freshLink(link, now);
  const unsent = { ...values, expiresAt: now + LINK_SEND_WINDOW_S };
  const row = { userId: link.userId, purpose: link.purpose, ...unsent };
  const written = await db
    .insert(emailVerifications)
    .select(rowWhere(emailVerifications, row, link.heldTo))
    .onConflictDoUpdate({
      target: [emailVerifications.userId, emailVerifications.purpose],
      // A fresh link is an unspent one, whatever the last one was.
      set: { ...unsent, usedAt: sql`NULL` },
      setWhere: sql`${replaceable(link.purpose, now)} AND ${link.heldTo}`,
    })
    .returning({ userId: emailVerifications.userId });
  return written.length === 0
    ? undefined
    : {
        userId: link.userId,
        purpose: link.purpose,
        token,
        tokenHash: values.tokenHash,
      };
}

/**
 * The links a fresh claim may write over: one that ran out unspent, and
 * for a token link a spent one too, whose token is made, so the runner's
 * next token takes a fresh link. A spent deletion link stays spent: the
 * deletion it scheduled is the account's one.
 */
function replaceable(purpose: LinkPurpose, now: number): SQL {
  const ranOut = lte(emailVerifications.expiresAt, now);
  return purpose === "token"
    ? sql`(${ranOut} OR ${isNotNull(emailVerifications.usedAt)})`
    : sql`${ranOut} AND ${isNull(emailVerifications.usedAt)}`;
}

/**
This press's link and no other: a newer link written since is a different hash.
*/
function claimedRow(
  claimed: Pick<ClaimedLink, "userId" | "purpose" | "tokenHash">,
) {
  return and(
    eq(emailVerifications.userId, claimed.userId),
    eq(emailVerifications.purpose, claimed.purpose),
    eq(emailVerifications.tokenHash, claimed.tokenHash),
  );
}

/**
 * The claimed link's email went: it lives its purpose's whole life, from
 * the claim. Held to this press's link: one withdrawn or replaced since
 * is left as it is.
 */
export async function markLinkSent(
  db: Db,
  claimed: ClaimedLink,
  claimedAt: number,
): Promise<void> {
  await db
    .update(emailVerifications)
    .set({ expiresAt: claimedAt + LINK_TTL_S[claimed.purpose] })
    .where(claimedRow(claimed));
}

/**
 * The claimed link, withdrawn, when its send failed: this press's own
 * link only (#1278), never one a later press wrote over it.
 */
export async function withdrawClaimedLink(
  db: Db,
  claimed: ClaimedLink,
): Promise<void> {
  await db.delete(emailVerifications).where(claimedRow(claimed));
}

/**
 * The runner's open change-email link, withdrawn, unsent — for the
 * batches where the password changes hands (a reset, a change, Sign out
 * everywhere). A change requested before then must not still move the
 * account once its password has been replaced. Their other links stay.
 *
 * Where sessions end too, it goes in the batch that ends them: a new link
 * is held to the session that asked for it (`requestEmailChange`), so once
 * they are gone there is no other to come.
 */
export function changeLinkWithdrawal(db: Db, userId: string) {
  return db
    .delete(emailVerifications)
    .where(
      and(
        eq(emailVerifications.userId, userId),
        eq(emailVerifications.purpose, "change"),
      ),
    );
}

/**
 * A link read back: the row it names, when its secret is the row's
 * current one. Anything else — a token of the wrong shape, a runner with
 * no link, a link replaced by a newer one — is `undefined`, which the
 * landing calls "run out".
 */
export interface ReadLink<Purpose extends LinkPurpose = LinkPurpose> {
  readonly userId: string;
  readonly purpose: Purpose;
  /**
  The address the link confirms.
  */
  readonly email: string;
  readonly expiresAt: number;
  readonly usedAt: number | undefined;
  /**
  The secret's hash, which a spend must still match.
  */
  readonly tokenHash: string;
}

export async function readEmailLink<Purpose extends LinkPurpose>(
  db: Db,
  token: unknown,
  purposes: readonly Purpose[],
): Promise<ReadLink<Purpose> | undefined> {
  const parsed = linkTokenSchema.safeParse(token);
  if (!parsed.success) return undefined;
  const [named, userId, secret] = parsed.data;
  const purpose = purposes.find((each) => each === named);
  // A link for another landing reads here as one that ran out.
  if (purpose === undefined) return undefined;
  const row = await firstRowWhere(
    db,
    emailVerifications,
    and(
      eq(emailVerifications.userId, userId),
      eq(emailVerifications.purpose, purpose),
    ),
  );
  const hash = await sha256(secret);
  if (row?.tokenHash !== hash) return undefined;
  return {
    userId,
    purpose,
    email: row.email,
    expiresAt: row.expiresAt,
    usedAt: row.usedAt ?? undefined,
    tokenHash: hash,
  };
}

/**
 * The row a spend may claim: this link, still unspent and unexpired, and
 * still the secret it was read with — a newer link issued since is a
 * different row.
 */
function spendable(link: ReadLink, now: number) {
  return and(
    claimedRow(link),
    isNull(emailVerifications.usedAt),
    gt(emailVerifications.expiresAt, now),
  );
}

/**
 * Spend a link (law 2), unsent, for the batch that writes the work it
 * authorises: guarded there, the spend and the work land together or not
 * at all, and nothing has to hand the link back. Two tabs opening one
 * link both read it unspent; only one spend lands. A link that ran out
 * since it was read is not spent. `heldTo`, where given, is the state the
 * caller read that allows the spend, as SQL, checked by the spend itself.
 */
export function emailLinkSpend(
  db: Db,
  link: ReadLink,
  now: number,
  heldTo?: SQL,
) {
  return db
    .update(emailVerifications)
    .set({ usedAt: now })
    .where(and(spendable(link, now), heldTo));
}

/**
 * The read of whether this runner's address is confirmed, unsent — a seek
 * on `user`'s primary key, so at most one row — for a caller whose
 * `db.batch()` it rides in: the verification gate reads it beside the
 * terms gate's two (`auth/terms-gate.ts`).
 */
export function emailConfirmationRead(
  // The wider handle `lib/sql/keyed-read` explains: every spelling of a
  // dialed-core handle in the repo fits it, the feed's included.
  db: DrizzleD1Database<Record<string, unknown>>,
  userId: string,
) {
  return db
    .select({ isConfirmed: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId));
}

/**
 * Whether this runner's address is confirmed: `true` or `false`, or
 * `undefined` when there is no such account. The one read of the fact;
 * the gate below decides what an absent account means.
 */
export async function emailConfirmationOf(
  db: DrizzleD1Database<Record<string, unknown>>,
  userId: string,
): Promise<boolean | undefined> {
  const [row] = await emailConfirmationRead(db, userId);
  return row?.isConfirmed;
}

/**
 * Whether this runner's entries must stay private (decision D-50): an
 * account whose address is not confirmed yet. Only an account can be
 * unconfirmed, so a runner with no `user` row is not held back here — which
 * never happens in production, where every runner signed up.
 */
export async function isUnconfirmed(
  db: DrizzleD1Database<Record<string, unknown>>,
  userId: string,
): Promise<boolean> {
  return (await emailConfirmationOf(db, userId)) === false;
}
