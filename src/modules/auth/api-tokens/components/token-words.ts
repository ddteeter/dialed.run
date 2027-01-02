/**
What API tokens says about a token, with its dates on the runner's clock.
*/
import { API_TOKEN_SCOPE_WORDS } from "../../../../lib/contracts/api-tokens";
import { monthDayLabelWithYear } from "../../../../lib/dates";
import type { ApiTokenView } from "../view";

/**
 * A day as a token's row says it, "Sep 12", with its year when that is not
 * this year's: "Mar 1, 2028" (Round 70 #411.4).
 */
export function tokenDay(
  at: number,
  zone: string | undefined,
  now: number,
): string {
  return monthDayLabelWithYear(at, zone, now);
}

export function hasExpired(token: ApiTokenView, now: number): boolean {
  return now >= (token.expiresAt ?? Infinity);
}

/**
 * The tokens that still work: Account's row counts them, expired ones
 * aside (Round 70 #411.12). Revoked ones are never in the list.
 */
export function liveTokenCount(
  tokens: readonly ApiTokenView[],
  now: number,
): number {
  return liveTokens(tokens, now).length;
}

/**
 * The tokens that still work, in the list's order: what the recovery
 * lists name (Round 70 #411.8).
 */
export function liveTokens(
  tokens: readonly ApiTokenView[],
  now: number,
): readonly ApiTokenView[] {
  return tokens.filter((token) => !hasExpired(token, now));
}

/**
The day a token was last used, as a row says it; none for one never used.
*/
export function usedDay(
  token: ApiTokenView,
  zone: string | undefined,
  now: number,
): string | undefined {
  return token.lastUsedAt === undefined
    ? undefined
    : tokenDay(token.lastUsedAt, zone, now);
}

/**
 * A token's expiry as its row and the shown-once line say it: the last
 * day it works, the day before the instant it stops (the day the runner
 * chose). "Expires Mar 1", or "Expired Nov 1" once it has.
 */
export function expiryWords(
  token: ApiTokenView,
  zone: string | undefined,
  now: number,
): string | undefined {
  if (token.expiresAt === undefined) return undefined;
  const day = tokenDay(token.expiresAt - 1, zone, now);
  return hasExpired(token, now) ? `Expired ${day}` : `Expires ${day}`;
}

/**
 * A row's facts: "Created Sep 12", "Used Oct 2" (or "Used never"), and its
 * expiry if it has one. The mono step sets them in capitals.
 */
export function rowFacts(
  token: ApiTokenView,
  zone: string | undefined,
  now: number,
): { readonly made: readonly string[]; readonly expiry?: string } {
  const used = `Used ${usedDay(token, zone, now) ?? "never"}`;
  const made = [`Created ${tokenDay(token.createdAt, zone, now)}`, used];
  const expiry = expiryWords(token, zone, now);
  return expiry === undefined ? { made } : { made, expiry };
}

/**
The line under a token shown once: "biglongrun build · Shared only · Expires Mar 1".
*/
export function shownOnceFacts(
  token: ApiTokenView,
  zone: string | undefined,
  now: number,
): readonly string[] {
  const expiry = expiryWords(token, zone, now);
  const facts = [token.name, API_TOKEN_SCOPE_WORDS[token.scope].short];
  return expiry === undefined ? facts : [...facts, expiry];
}
