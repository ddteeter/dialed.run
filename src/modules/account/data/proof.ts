/**
 * The proof a change to the account asks for beyond the session (round 27
 * #14): the current password, or, for an account made with Google, which
 * has none, a sign-in within the last ten minutes. Delete account and a
 * new read token (design 346 §Tokens) both read it here.
 */
import type { drizzle } from "drizzle-orm/d1";

import type { PrimaryCoreDb } from "../../../env";
import { changedSinceLoaded } from "../../../lib/seen-revision";
import { keyedTarget, type CreateKind } from "../../ops/create-keys";
import type { PasswordCheck } from "../verification";
import { ownAccountView } from "./account-view";

type Db = ReturnType<typeof drizzle>;

/**
 * How recent a Google sign-in must be to stand in for a password (round
 * 27 #14: "Google-only: the field is replaced by 'Continue with Google'
 * to re-authenticate").
 */
export const FRESH_SIGN_IN_S = 10 * 60;

export interface ProofAsked {
  readonly userId: string;
  /**
  What the sheet's field held — absent for an account with no password.
  */
  readonly currentPassword: string | undefined;
  /**
   * Whether it is this account's password, within the limit on tries —
   * `auth`'s `checkCurrentPassword`, wired by the server function.
   */
  readonly checkPassword: (password: string) => Promise<PasswordCheck>;
  /**
  When this request's session was made, in epoch seconds.
  */
  readonly signedInAt: number;
}

export type ProofRefusal =
  | { readonly status: "wrong-password" }
  | { readonly status: "password-limited"; readonly until: number }
  | { readonly status: "reauth" };

/**
 * `undefined` when the change is proved; otherwise why not. With
 * `isPasswordRequired`, a fresh sign-in is never proof: an account with
 * no password is refused as changed since its caller read that it has
 * one, which is the only way to reach here without one.
 */
async function proofRefusal(
  db: Db,
  asked: ProofAsked,
  steps: Readonly<{ now: number; isPasswordRequired: boolean }>,
): Promise<ProofRefusal | undefined> {
  const { hasPassword } = await ownAccountView(db, asked.userId);
  if (!hasPassword) {
    if (steps.isPasswordRequired) throw changedSinceLoaded();
    const age = steps.now - asked.signedInAt;
    return age <= FRESH_SIGN_IN_S ? undefined : { status: "reauth" };
  }
  const check = await asked.checkPassword(asked.currentPassword ?? "");
  if (check.status === "own") return undefined;
  return check.status === "wrong"
    ? { status: "wrong-password" }
    : { status: "password-limited", until: check.until };
}

/**
 * The proof, then the press's key (law 8b): Delete account's and a new
 * token's first steps. A press proved and pressed before answers what
 * `repeat` makes of its first press's target, and writes nothing; a
 * repeat is proved again first, as the first press was. A first press
 * goes on with its key. A new token's proof is the password alone
 * (`isPasswordRequired`): an account with none proves with an emailed
 * link instead (owner, 2026-12-11), never a fresh sign-in.
 */
export async function provedPress<Repeat>(
  db: PrimaryCoreDb,
  asked: ProofAsked & { readonly idempotencyKey: string },
  kind: CreateKind,
  steps: Readonly<{
    now: number;
    isPasswordRequired: boolean;
    repeat: (
      db: PrimaryCoreDb,
      userId: string,
      target: string,
    ) => Promise<Repeat>;
  }>,
): Promise<
  | ProofRefusal
  | Repeat
  | {
      readonly status: "proved";
      readonly keyed: Readonly<{
        userId: string;
        kind: CreateKind;
        key: string;
      }>;
    }
> {
  const refused = await proofRefusal(db, asked, steps);
  if (refused !== undefined) return refused;
  const keyed = { userId: asked.userId, kind, key: asked.idempotencyKey };
  const answered = await keyedTarget(db, keyed);
  return answered === undefined
    ? { status: "proved", keyed }
    : steps.repeat(db, asked.userId, answered);
}
