/**
 * The link that lets an account with no password make one read token
 * (owner, 2026-12-11 and 2026-12-13). Such an account signs in with
 * Google, and a fresh sign-in is not proof enough for a token, so API
 * tokens emails a link to the account's own address instead: one at a
 * time, spent once by Create's batch (`./create.ts`), living
 * `TOKEN_LINK_TTL_S`.
 *
 * **The link is an `email_verifications` row** (`purpose = 'token'`), as
 * the confirm and deletion links are: a random secret, only its hash
 * stored, one per account. Opening it reads and writes nothing; only the
 * mint spends it.
 */
import { and, eq, sql } from "drizzle-orm";

import { account, user } from "../../../db/schema-auth";
import type { PrimaryCoreDb } from "../../../env";
import { firstColumnWhere } from "../../../lib/sql/keyed-read";
import { nowSeconds } from "../../../lib/now";
import { hasPasswordCredential } from "../../account/data";
import {
  claimFreshEmailLink,
  markLinkSent,
  readEmailLink,
  withdrawClaimedLink,
  type ReadLink,
} from "../../account/verification";
import { deliverEmail, type EmailDeps } from "../../email";
import { claimEmailSend } from "../../ops/limits";

/**
The token link's purpose: nothing here reads another kind of link.
*/
const TOKEN = ["token"] as const;

/**
 * What "Email me a link" answers: `sent`; `already-sent` while a link is
 * live, which sends nothing; `limited` past the hour's sends to the
 * address; `has-password` for an account with one, whose proof that is.
 */
export type TokenLinkSent =
  | { readonly status: "sent" }
  | { readonly status: "already-sent" }
  | { readonly status: "limited"; readonly until: number }
  | { readonly status: "has-password" };

/**
The page the link opens: API tokens, with the link in its search.
*/
export function tokenLinkUrl(origin: string, token: string): string {
  return `${origin}/account/tokens?${new URLSearchParams([["link", token]]).toString()}`;
}

/**
 * Held to an account with no password, as the claim's and the spend's own
 * condition: a password set between the read and the claim writes no
 * link, and one set between Create's read and its batch spends none.
 */
export function noPasswordHeld(userId: string) {
  const credential = and(
    eq(account.userId, userId),
    eq(account.providerId, "credential"),
  );
  return sql`not exists (select 1 from ${account} where ${credential})`;
}

/**
 * "Email me a link": for an account with no password and no link live, a
 * fresh link to the account's own address, counted under the address's
 * link sends ("That's 5 links this hour."), as a confirm link's resend
 * is. `db` is the primary's: these reads authorise the write.
 *
 * The link goes straight after the write, never through the outbox,
 * which would hold the live link (as the confirm links). A send that
 * fails withdraws this press's link and throws, so the next press sends
 * a fresh one (law 8c); one that never finished leaves a link that lives
 * only the send window.
 */
export async function sendTokenLink(
  db: PrimaryCoreDb,
  userId: string,
  deps: EmailDeps,
  now = nowSeconds(),
): Promise<TokenLinkSent> {
  const email = await firstColumnWhere(
    db,
    user,
    user.email,
    eq(user.id, userId),
  );
  if (email === undefined) {
    throw new Error("signed in to an account that is gone");
  }
  const claim = await claimEmailSend(db, "verify", email, now);
  if (!claim.isAllowed) return { status: "limited", until: claim.until };
  // The claim is the check: it writes no link for an account with a
  // password, nor while a link is live. Which of the two is read after.
  const claimed = await claimFreshEmailLink(
    db,
    { userId, purpose: "token", email, heldTo: noPasswordHeld(userId) },
    now,
  );
  if (claimed === undefined) {
    return (await hasPasswordCredential(db, userId))
      ? { status: "has-password" }
      : { status: "already-sent" };
  }
  try {
    await deliverEmail(
      claim.receipt,
      db,
      {
        to: { userId },
        template: {
          kind: "api_token_link",
          url: tokenLinkUrl(deps.origin, claimed.token),
        },
      },
      deps,
    );
  } catch (error) {
    // This press's link, by its hash: never one a later press wrote.
    await withdrawClaimedLink(db, claimed);
    throw error;
  }
  await markLinkSent(db, claimed, now);
  return { status: "sent" };
}

/**
 * What API tokens says of the link in its search: `live` opens Create
 * with it as the proof; `run-out` is every other link (spent, expired,
 * replaced, another runner's, or not a link); `none` when the page was
 * opened without one. Reads and writes nothing else, so a scanner or a
 * preview opening the link spends nothing.
 */
export type TokenLinkState = "none" | "live" | "run-out";

export async function tokenLinkState(
  db: PrimaryCoreDb,
  userId: string,
  link: string | undefined,
  now = nowSeconds(),
): Promise<TokenLinkState> {
  if (link === undefined) return "none";
  const live = await liveTokenLink(db, userId, link, now);
  return live === undefined ? "run-out" : "live";
}

/**
 * The link, read, while it can make a token: a token link, the signed-in
 * runner's own, unspent and unexpired. Anything else is `undefined`, one
 * answer, so another runner's link reads as a spent one.
 */
export async function liveTokenLink(
  db: PrimaryCoreDb,
  userId: string,
  link: string,
  now: number,
): Promise<ReadLink<"token"> | undefined> {
  const read = await readEmailLink(db, link, TOKEN);
  return read?.userId === userId &&
    read.usedAt === undefined &&
    now < read.expiresAt
    ? read
    : undefined;
}
