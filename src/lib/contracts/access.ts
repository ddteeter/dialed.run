/**
 * Invite-only sign-up (task 126, ACC-5; decision D-39; round 26 #20): the
 * flag, the code's shape and the words for each refusal — shared by the
 * sign-up form, request access (Au5), Desk D7 and the server's gate, so
 * none of them restates another.
 */
import { z } from "zod";

import { viewerClockLabel } from "../dates";
import { textUpTo } from "../sized";
import { APPEAL_ADDRESS } from "./contact";

/**
 * **The one flag.** On, sign-up needs a code (email and Google alike),
 * Au2 shows the INVITE CODE field and the "No code? Request access" link.
 * Off, all three go and sign-up is open. Flipping it is the owner's call
 * at the public gate (D-38); nothing else reads a second copy.
 */
export const IS_INVITE_ONLY = true;

/**
 * How long D7's Revoke can be undone (round 26 #20: "no confirm; it's
 * undoable for 10 s"). Until then an owed invite still goes (#1334): Undo
 * puts the code back, and the email with it.
 */
export const REVOKE_UNDO_S = 10;

/**
 * The characters a code is made of: no 0/O and no 1/I, so a code read
 * aloud or off a screen cannot be mistyped into a different one.
 */
export const INVITE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";

/**
 * `DIAL-` and two groups of four of the alphabet, `DIAL-7KQ2-M9XP`: 32^8,
 * about a trillion codes (40 bits), out of reach of guessing one at a
 * time online. Grouped so it reads aloud in two breaths (owner,
 * 2026-11-15); the field takes it with or without the middle hyphen.
 */
export const INVITE_PREFIX = "DIAL-";
const INVITE_GROUP_LENGTH = 4;
const INVITE_GROUPS = 2;

/**
 * A code's whole shape, built when a code is checked rather than at load
 * (#1702), so its mutants run only against the tests that check a code.
 * No flag: the alphabet and the prefix are ASCII, so `u` would change
 * nothing a code can hold.
 */
function inviteShape(): RegExp {
  const group = `[${INVITE_ALPHABET}]{${String(INVITE_GROUP_LENGTH)}}`;
  return new RegExp(
    `^${INVITE_PREFIX}${Array.from({ length: INVITE_GROUPS }, () => group).join("-")}$`,
  );
}

/**
 * A code's characters in its groups of four, joined by hyphens.
 */
function grouped(characters: string): string {
  const groups: string[] = [];
  for (let at = 0; at < characters.length; at += INVITE_GROUP_LENGTH) {
    groups.push(characters.slice(at, at + INVITE_GROUP_LENGTH));
  }
  return groups.join("-");
}

/**
 * Round 28 #9's refusals. A spent code, a revoked one, one nobody made
 * and one that is not the right shape all read as `invalid`: the form's
 * check and the server's say the same thing, so none of them tells a
 * prober which it was, and a real runner learns what to do next.
 */
export const INVITE_COPY = {
  missing: "Enter the code from your invite.",
  invalid: "That code doesn't work. Check it, or request access.",
} as const;

/**
 * A code as it is stored and compared: case ignored, spaces dropped, the
 * `DIAL-` a runner left off put back, and the groups' hyphen put where it
 * goes whether or not it was typed.
 */
export function normalizeInviteCode(typed: string): string {
  const compact = typed.replaceAll(/\s/gu, "").toUpperCase();
  const body = compact.startsWith(INVITE_PREFIX)
    ? compact.slice(INVITE_PREFIX.length)
    : compact;
  return `${INVITE_PREFIX}${grouped(body.replaceAll("-", ""))}`;
}

/**
 * More than a code takes however it is typed, spaces and hyphens
 * included: anything longer is not one.
 */
export const INVITE_TYPED_MAX = 64;

/**
The field, as the form and the server parse it.
*/
export const inviteCodeField = textUpTo(INVITE_TYPED_MAX, INVITE_COPY.invalid)
  .min(1, INVITE_COPY.missing)
  .transform(normalizeInviteCode)
  .refine((code) => inviteShape().test(code), INVITE_COPY.invalid);

/**
 * A fresh code, from `random` (`crypto.getRandomValues` in production, a
 * fixed source in a test). The modulo is unbiased: 256 is a multiple of
 * the alphabet's 32 characters.
 */
export function mintInviteCode(
  random: (length: number) => Uint8Array = (length) =>
    crypto.getRandomValues(new Uint8Array(length)),
): string {
  const bytes = random(INVITE_GROUP_LENGTH * INVITE_GROUPS);
  const body = Array.from(
    bytes,
    (byte) => INVITE_ALPHABET[byte % INVITE_ALPHABET.length],
  ).join("");
  return `${INVITE_PREFIX}${grouped(body)}`;
}

/**
 * Au5's note: optional, one line of 140 characters (round 28 #9; round 26
 * #20 drew 280), with a counter shown from 120.
 */
export const ACCESS_NOTE_MAX = 140;
export const ACCESS_NOTE_COUNT_FROM = 120;

/**
 * How long an access request's confirm link works (owner, 2026-11-21):
 * an ask counts only once its address is confirmed by it.
 */
export const ACCESS_CONFIRM_HOURS = 48;

/**
 * Round 27 #12: what Au2 and Au5 say when Turnstile refused the browser.
 * The kicker is `NOT SENT` on both.
 */
export const TURNSTILE_REFUSED =
  "We couldn't check this browser. Reload the page and try again.";

/**
 * **The blocked US states** (owner, 2026-10-18; decision D-141, its
 * docket check register R-159): no new account from a
 * request Cloudflare places in these states. Both states' laws require
 * the age of every account creator to be verified and are in force
 * against every provider: Mississippi's HB 1126 (2024) and Tennessee's
 * Protecting Children from Social Media Act, Tenn. Code Ann. §47-18-5701
 * et seq. dialed.run asks for a date of birth and checks no ID, so it
 * stays closed to new accounts there instead. Existing accounts and
 * signing in are untouched, and so is asking for access: a waitlist entry
 * is not an account, so Au5 takes the request and records the state on it
 * (`access_requests.blocked_region`), and D7 will not invite it.
 *
 * **Lifting a state is deleting its line.** Do that only on a court order
 * enjoining the law as to non-parties: an injunction that protects only
 * the plaintiffs (a trade group's members) does not cover dialed.run. The
 * requests already tagged with it become invitable at once, because D7
 * reads this list, not the tag, to decide.
 *
 * Keyed by Cloudflare's `request.cf.regionCode` (ISO 3166-2 without the
 * `US-`); the name is what the copy says, so every sentence follows the
 * list rather than restating it.
 */
export const BLOCKED_US_REGIONS = {
  MS: "Mississippi",
  TN: "Tennessee",
} as const;

export type BlockedRegion = keyof typeof BLOCKED_US_REGIONS;

/**
The listed states' names, as one sentence says them.
*/
function blockedNames(): string {
  return Object.values(BLOCKED_US_REGIONS).join(" or ");
}

/**
 * Whether a state code is one of `BLOCKED_US_REGIONS` now — its own key,
 * not an inherited one.
 */
export function isBlockedRegion(code: string): code is BlockedRegion {
  return Object.hasOwn(BLOCKED_US_REGIONS, code);
}

/**
 * The words (owner, 2026-10-18; placeholder until design words them —
 * design-deltas item 69). `signUp` is Au2's refusal, on the form and on
 * Google's band alike; `waitlist` is Au5's receipt for a request from a
 * blocked state, which is taken.
 */
export function regionCopy(): Readonly<{ signUp: string; waitlist: string }> {
  return {
    signUp: `dialed.run isn't open to new sign-ups from ${blockedNames()}. State laws there require ID age checks for every new account, which we don't do.`,
    waitlist: `Thanks. Sign-up isn't open in ${blockedNames()} yet, because state laws there require ID age checks for every new account. We'll email you if that changes.`,
  };
}

/**
Au2's refusal, as the server's hook and both bands say it.
*/
export function regionBlockedCopy(): string {
  return regionCopy().signUp;
}

/**
 * Why D7 has no Send invite on a request from a state that is blocked
 * now: the operator's reason, the state named.
 */
export function regionInviteRefusal(code: BlockedRegion): string {
  return `No invite while sign-up is closed in ${BLOCKED_US_REGIONS[code]}.`;
}

/**
 * The code the server's refusal carries, which Au2 reads to say it in a
 * band, and Google's round trip brings back as `?error=REGION_BLOCKED`.
 */
export const REGION_BLOCKED_CODE = "REGION_BLOCKED";

/**
 * SA-L09 (owner, 2026-11-16): an address an operator closed, kept as a
 * fingerprint after its account was purged, makes no account. Google's
 * round trip brings it back as `?error=ADDRESS_CLOSED` and Au2's band says
 * it: the runner there has shown Google they hold the address. The email
 * form says nothing of it — it answers as it answers a registered address.
 */
export const ADDRESS_CLOSED_CODE = "ADDRESS_CLOSED";
export function addressClosedCopy(): string {
  return "This address can't be used to make an account.";
}

/**
 * The slice of a Workers request the gate reads: Cloudflare's `cf`, which
 * the edge writes and a client cannot, parsed rather than trusted. A
 * request with none (local dev, a test, Better Auth called from the
 * server) or with one of another shape is not placed anywhere. A country
 * is two characters and a region code at most three; eight takes both.
 */
const placedRequestSchema = z.object({
  cf: z.object({ country: textUpTo(8), regionCode: textUpTo(8) }),
});

/**
 * **The one gate** on where a new account may come from: the blocked US
 * state (`BLOCKED_US_REGIONS`) this request comes from, or nothing.
 * Anything that cannot be placed is not blocked.
 */
export function blockedRegionOf(request: unknown): BlockedRegion | undefined {
  const placed = placedRequestSchema.safeParse(request).data?.cf;
  if (placed?.country !== "US") return undefined;
  return isBlockedRegion(placed.regionCode) ? placed.regionCode : undefined;
}

/**
The same gate, as a yes or no.
*/
export function isFromBlockedRegion(request: unknown): boolean {
  return blockedRegionOf(request) !== undefined;
}

/**
 * A signed-out form's request that was not taken — Au5's, and `/takedown`'s
 * (design 136), which share Turnstile and the per-visitor limit.
 */
export type FormRefusal =
  | { readonly status: "refused" }
  | { readonly status: "limited"; readonly until: number };

/**
 * What the band says when the request was not taken — both are about the
 * browser, never the address: Turnstile's (round 27 #12) and the limit's
 * (round 28 #9, #11's grammar in local time).
 */
export function refusalMessage(result: FormRefusal): string {
  return result.status === "refused"
    ? TURNSTILE_REFUSED
    : // A signed-out visitor: the device's clock (Au5; R47·111), marked UTC
      // when that is what it resolves to, as it does on the server.
      `Too many requests from here. You can send another at ${viewerClockLabel(result.until, undefined)}.`;
}

/**
 * The Turnstile answer a public form's request carries beside its fields
 * (Au5's request access, design 136's takedown): what the widget handed
 * the form, or nothing when it could not run. One schema, so the two
 * requests cannot cap it differently.
 */
export const turnstileTokenSchema = z.string().max(2048).optional();

/**
 * The headers sign-up carries its code and Turnstile token in. Better
 * Auth's body is its own (unknown fields are refused or dropped), so the
 * two ride beside it, where its `before` hook reads them.
 */
export const ACCESS_HEADERS = {
  inviteCode: "x-invite-code",
  turnstileToken: "x-turnstile-token",
} as const;

/**
 * The codes the server's refusals carry (`modules/auth/access-hook.ts`),
 * which the forms read to land each one: the invite refusals on the code
 * field, Turnstile's in the band.
 */
export const ACCESS_CODES = {
  turnstile: "TURNSTILE_REFUSED",
  missing: "INVITE_MISSING",
  invalid: "INVITE_INVALID",
} as const;

/**
 * Email sign-in's tries per typed address (owner, 2026-11-15): ten in
 * fifteen minutes, whether or not the address has an account, so the
 * limit says nothing about which addresses do. A sign-in that works
 * clears the count.
 */
export const SIGN_IN_TRIES = 10;
export const SIGN_IN_WINDOW_S = 15 * 60;

/**
 * The refusal a sign-in past the limit carries, with `until`: when the
 * address may try again, in epoch seconds.
 */
export function signInLimitedCode(): string {
  return "SIGN_IN_LIMITED";
}

/**
 * The log-in band's sentence past the limit (owner, 2026-11-15), on the
 * device's clock: a signed-out visitor has no home zone.
 */
export function signInLimitedMessage(until: number): string {
  return `Too many tries for this address. Try again at ${viewerClockLabel(until, undefined)}, or reset your password.`;
}

/**
 * The ban gate's refusal (task 128 · SAF-4, `safety/runners/ban-gate.ts`): the
 * code a refused sign-in carries, here rather than beside the gate so the
 * sign-in forms can read it without importing the server's auth plugin.
 * Google's round trip brings it back as `?error=ACCOUNT_CLOSED`.
 */
export const ACCOUNT_CLOSED_CODE = "ACCOUNT_CLOSED";

/**
 * Design-deltas item 23 (round 27, "Au1 account closed Google"): D4's
 * band on Au1, word for word, the same for a password log-in. No date, no
 * reason and no case line (round 27 #30): the ban email carries the
 * reason, and an appeal is a reply to it (D-73).
 *
 * **It does confirm the password was right**: the gate refuses only once
 * the credentials check out, so a wrong password still reads Au3. The
 * owner accepted that (2026-10-12) — the account cannot be used, so the
 * confirmation opens nothing.
 *
 * `appeal` is the owner's addition to the drawn copy (2026-10-12; design
 * deltas item 62): a fallback for a runner who no longer has the email.
 */
export const ACCOUNT_CLOSED_COPY = {
  kicker: "Account closed",
  message: "This account was closed for breaking the community rules.",
  detail: "Think we got it wrong? Reply to the email we sent you.",
  appeal: `Or write to ${APPEAL_ADDRESS}.`,
} as const;
