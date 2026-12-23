/**
 * The app's root gate (design 378): what must happen before a runner can
 * use the app, for the web's root load and the app's `/v1/account/gate`.
 */
import { eq } from "drizzle-orm";
import type { drizzle } from "drizzle-orm/d1";

import { accountDeletions } from "../../../db/schema-core";
import { hasRowWhere } from "../../../lib/sql/keyed-read";
import { profileOf } from "../handles";
import { currentTermsVersion, termsStanding } from "../terms";

type Db = ReturnType<typeof drizzle>;

/**
 * What the root route needs to know about this visitor before any page:
 * signed out, signed in with no handle yet (O0 first), or signed in with
 * one. A signed-out visitor is never sent to O0 — the landing page is the
 * only thing they can see, and a redirect to a screen that needs a session
 * would be a loop.
 *
 * Several answers rather than a boolean because the browser remembers only
 * "has a handle" (`route-decisions`' `gateOnHandle`): a handle, once
 * claimed, is never cleared, while the others change the moment the runner
 * signs in, picks one, or keeps their account.
 *
 * **"leaving"** (ACC-9; round 27 #14) is a runner who asked to delete
 * their account and signed in again inside the week: every page sends them
 * to "Keep your account?" first, since logging in never cancels a
 * deletion silently. It outranks everything else about them.
 *
 * **"needs-terms"** (ACC-6) is a runner whose latest acceptance is below
 * the current published terms, or who has none — never anyone while no
 * terms are published (D-93): every page sends them to the terms prompt
 * first. After leaving, before O0 — a handle is claimed through a server
 * function, which refuses a runner who is behind. So "has-handle", the one
 * answer the browser remembers, also means the terms were current when it
 * was asked; a deploy that publishes newer ones makes that untrue, and the
 * first refusal it earns forgets the memo (`ui/terms-refusal`, D-96).
 *
 * **"renamed"** (ACC-12; round 27 #16) is a runner a moderator renamed
 * who has not yet picked again or kept the placeholder: the next load,
 * whatever the page, shows O0's "USERNAME CHANGED BY A MODERATOR" first,
 * once. After the terms, since Save is a claim; never remembered, since
 * Save or Keep ends it.
 */
export type HandleGate =
  | "signed-out"
  | "needs-handle"
  | "has-handle"
  | "leaving"
  | "needs-terms"
  | "renamed";

/**
 * The gate's answer, with whom it is about: the browser keys what it
 * remembers to that runner (`lib/browser/session-memo`), so a sign-in as someone
 * else in another tab is never answered from this one's memo.
 */
export type HandleGateAnswer =
  | SignedInGateAnswer
  | { readonly gate: "signed-out"; readonly userId: undefined };

/**
The answer for a runner who is signed in: never "signed-out".
*/
interface SignedInGateAnswer {
  readonly gate: Exclude<HandleGate, "signed-out">;
  readonly userId: string;
}

export async function handleGate(
  db: Db,
  userId: string,
  currentTerms?: number,
): Promise<SignedInGateAnswer>;
export async function handleGate(
  db: Db,
  userId: string | undefined,
  currentTerms?: number,
): Promise<HandleGateAnswer>;
export async function handleGate(
  db: Db,
  userId: string | undefined,
  currentTerms: number | undefined = currentTermsVersion(),
): Promise<HandleGateAnswer> {
  if (userId === undefined) return { gate: "signed-out", userId };
  const [isLeaving, terms, profile] = await Promise.all([
    hasRowWhere(
      db,
      accountDeletions,
      accountDeletions.userId,
      eq(accountDeletions.userId, userId),
    ),
    termsStanding(db, userId, currentTerms),
    profileOf(db, userId),
  ]);
  if (isLeaving) return { gate: "leaving", userId };
  if (terms.state === "behind") return { gate: "needs-terms", userId };
  if (profile?.usernameResetReason != undefined)
    return { gate: "renamed", userId };
  return {
    gate: profile?.username == undefined ? "needs-handle" : "has-handle",
    userId,
  };
}
