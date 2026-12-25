import { redirect } from "@tanstack/react-router";
import { z } from "zod";

import { MAX_RUN_START } from "../../lib/contracts";
import { tokenLinkInput } from "../../lib/contracts/api-tokens";
import { textUpTo } from "../../lib/sized";
import { isOpenWebPath } from "../../lib/open-web";
import { returnPathSchema } from "../../lib/return-path";
import {
  isRememberedForSession,
  noteSessionOwner,
  rememberForSession,
} from "../../lib/browser/session-memo";
import type { LeavingView } from "./data/deletion";
import type { TermsPromptView } from "./terms/terms-acceptance";
import type { LegalDoc } from "./terms/legal-markdown";
import type { HandleGateAnswer } from "./ops/gate";
import type { ViewerZone } from "../../lib/dates";

/**
 * The pages an emailed link opens, which finish something the runner
 * started elsewhere (#1287, #1335): confirming an address, resetting a
 * password, unsubscribing, confirming an access request, a deletion
 * link, a takedown's confirm link, and the legal texts every footer
 * links. Neither the handle gate nor the terms gate may stand in front of
 * one: each redirects, and drops the link's token on the way.
 *
 * `test/architecture/email-link-landings.test.ts` holds every link the
 * app builds on its origin to this list or to an exempt one with a
 * reason, so a new emailed link cannot land behind a gate unseen.
 */
export const EMAIL_LINK_LANDINGS: readonly string[] = [
  "/account/verify",
  "/account/reset",
  "/account/unsubscribe",
  "/account/confirm-access",
  "/account/deletion",
  "/takedown/confirm",
  // A read token's "This wasn't me" (design 346): it asks before it
  // revokes, and Revoke stays open behind the terms (D-103).
  "/account/tokens",
  "/privacy",
  "/terms",
  "/copyright",
];

/**
 * The pages a signed-in runner with no handle may still reach: O0 itself,
 * or the redirect would loop; Au4, where sign-up ends; the open-source
 * list beside the legal texts; and every page an emailed link opens.
 */
const OPEN_WITHOUT_HANDLE: ReadonlySet<string> = new Set([
  "/onboarding/handle",
  "/account/check-email",
  "/open-source",
  ...EMAIL_LINK_LANDINGS,
]);

/**
 * …and the auth pages: signing out, or finishing what a sign-in started,
 * must not need a handle first.
 */
function isOpenWithoutHandle(pathname: string): boolean {
  return OPEN_WITHOUT_HANDLE.has(pathname) || pathname.startsWith("/auth/");
}

/**
 * Every page's first decision about a signed-in runner: no handle yet
 * means O0, before O1 or anything else (round 26 #7 — "Everyone, email or
 * Google, picks a handle at O0, the first step of onboarding").
 *
 * The root route asks it on every navigation, so there is no road around
 * O0: a sign-in carrying `?redirect=`, a bookmark or a typed URL all pass
 * through the root first. It used to be `/`'s alone, and a sign-in that
 * went straight to its `redirect` never met it.
 *
 * Here rather than in the route for the reason `onboarding/route-decisions`
 * gives: a route file cannot be imported by a test, and this can.
 */
export function startHandleIfNeeded(
  requiresHandle: boolean,
  pathname: string,
): void {
  if (requiresHandle && !isOpenWithoutHandle(pathname)) {
    // `throw: true` is TanStack's own throwing form; a bare `throw
    // redirect(...)` trips `only-throw-error`.
    redirect({ to: "/onboarding/handle", throw: true });
  }
}

/**
 * The fact the browser remembers once it has heard it (`lib/browser/session-memo`).
 */
const HANDLE_CLAIMED = "has-handle";

/**
 * The root route's `beforeLoad`: ask whether this visitor needs O0, and
 * send them there if so.
 *
 * **Asked once per session in the browser, not on every navigation.**
 * The question is a server round trip, and it used to be paid before
 * every page. Its one answer kept is "has a handle" — a handle is renamed,
 * never cleared — so the browser keeps that one and skips the trip
 * afterwards, until a refusal says it went stale: newer terms published
 * under an open tab (`lib/browser/session-memo`, decision D-96). The other two answers are
 * asked again each time: "signed out" and "no handle yet" both end the
 * moment the runner signs in or claims one. Signing in or out forgets the
 * memo (`auth/credentials`), and the memo is keyed to the runner the
 * server named, so a switch of account in another tab is asked about too.
 *
 * `isInBrowser` is the caller's to say, because on the server the memo
 * would be shared by every request the isolate serves.
 *
 * **Never on the open web** (design 163, D-154): a public page is the same
 * for every viewer, so it reads no session and sends nobody anywhere —
 * the app's own pages are where a runner meets O0.
 */
export async function gateOnHandle({
  ask,
  pathname,
  href,
  isInBrowser,
}: Readonly<{
  ask: () => Promise<HandleGateAnswer>;
  pathname: string;
  /**
  The page's path and search, for a gate that sends the runner back after.
  */
  href: string;
  isInBrowser: boolean;
}>): Promise<void> {
  if (isOpenWebPath(pathname)) return;
  if (isInBrowser && isRememberedForSession(HANDLE_CLAIMED)) return;
  const answer = await ask();
  if (isInBrowser) noteSessionOwner(answer.userId);
  if (isInBrowser && answer.gate === "has-handle") {
    rememberForSession(answer.userId, HANDLE_CLAIMED);
  }
  startLeavingIfNeeded(answer.gate === "leaving", pathname, href);
  startTermsIfNeeded(answer.gate === "needs-terms", pathname);
  // A runner a moderator renamed meets O0 too, in its re-pick form (ACC-12;
  // round 27 #16), past the same open pages.
  startHandleIfNeeded(
    answer.gate === "needs-handle" || answer.gate === "renamed",
    pathname,
  );
}

/**
 * The pages a runner whose account is being deleted may still reach
 * (ACC-9; round 27 #14): "Keep your account?" itself, the auth pages —
 * Log out is how they leave it as it was — and the privacy policy.
 */
const OPEN_WHILE_LEAVING: ReadonlySet<string> = new Set([
  "/account/leaving",
  "/privacy",
  "/terms",
  "/copyright",
  "/open-source",
]);

/**
 * A runner who asked to delete their account and signed in again inside
 * the week sees "Keep your account?" before anything else: logging in
 * never cancels a deletion silently (round 27 #14). A read token's "This
 * wasn't me" link (design 346) goes there carrying itself as `from`, so
 * Keep goes back to the revoke it asked for; every other page goes home
 * after Keep, as before.
 */
export function startLeavingIfNeeded(
  isLeaving: boolean,
  pathname: string,
  href: string,
): void {
  if (isLeaving && pathname === TOKENS_PAGE) {
    redirect({ to: "/account/leaving", search: { from: href }, throw: true });
  }
  sendUnlessOpen(isLeaving, pathname, OPEN_WHILE_LEAVING, "/account/leaving");
}

/**
API tokens, where a token email's "This wasn't me" lands.
*/
const TOKENS_PAGE = "/account/tokens";

/**
 * The one shape both gates share: when the gate is up, every page but the
 * open ones and the auth pages goes to the gate's own page.
 */
function sendUnlessOpen(
  isUp: boolean,
  pathname: string,
  open: ReadonlySet<string>,
  to: "/account/leaving" | "/account/terms",
): void {
  if (isUp && !open.has(pathname) && !pathname.startsWith("/auth/")) {
    redirect({ to, throw: true });
  }
}

/**
 * The pages a runner who is behind on the terms may still reach (ACC-6):
 * the prompt itself; Settings › Account (`/account/sign-in`, U1), where
 * Delete account is, since a runner who will not accept must still be
 * able to leave; Au4; the open-source list beside the legal texts; every
 * page an emailed link opens, the texts the prompt asks them to read
 * among them; and the auth pages, Log out among them. Not O0: a handle is
 * claimed through a server function, which refuses them.
 */
const OPEN_WHILE_BEHIND: ReadonlySet<string> = new Set([
  "/account/terms",
  "/account/sign-in",
  "/account/check-email",
  "/open-source",
  ...EMAIL_LINK_LANDINGS,
]);

/**
 * A runner whose latest acceptance is below the current terms sees the
 * terms prompt before anything else, as a leaving runner sees "Keep your
 * account?".
 */
export function startTermsIfNeeded(isBehind: boolean, pathname: string): void {
  sendUnlessOpen(isBehind, pathname, OPEN_WHILE_BEHIND, "/account/terms");
}

/**
 * The longest a link's parameter is read: twice the longest token a link
 * of ours carries.
 */
const LINK_PARAM_MAX = 256;

/**
 * A link's search, as it arrives: whatever is there, strings or nothing.
 * Anything else — a repeated param, an edited URL, a value longer than
 * any link of ours carries — is dropped rather than failing the page,
 * which then says the link has run out.
 */
const optionalText = textUpTo(LINK_PARAM_MAX).optional().catch(undefined);

/**
Au4's search: the address sign-up sent the link to. SA-L14: parsed as an
address, so the page only ever prints something address-shaped; anything
else is dropped, and a signed-out visitor is sent to start over.
*/
export const checkEmailSearch = z.object({
  email: z.email().max(320).optional().catch(undefined),
});

/**
 * A token link's search — the confirm link's and the reset link's.
 */
export const tokenSearch = z.object({ token: optionalText });

/**
 * `/account/confirm-access?token=`: an access request's confirm link,
 * read the way every token link's search is.
 */
export function accessConfirmSearch(
  search: Record<string, unknown>,
): z.infer<typeof tokenSearch> {
  return tokenSearch.parse(search);
}

/**
 * The unsubscribe link's search, kept whole: its signature is checked on
 * the server, and a page that dropped a param here would call a good link
 * bad.
 */
export const unsubscribeSearch = z.object({
  u: optionalText,
  k: optionalText,
  s: optionalText,
});

/**
 * Au4 with nobody to be about — signed out, and no address from sign-up —
 * has nothing to say, so it is sign-up again.
 */
export function startOverIfNoAddress(
  account: { email: string } | undefined,
  searchEmail: string | undefined = "",
): void {
  if (account === undefined && searchEmail === "") {
    redirect({ to: "/auth/signup", throw: true });
  }
}

/**
 * Who Au4 is about. Signed in (back through "Log in to resend"), it is the
 * runner's own address; signed out, it is the address sign-up just sent
 * to.
 */
export function checkEmailView(
  account: { email: string; viewer: ViewerZone } | undefined,
  searchEmail: string,
): { email: string; isSignedIn: boolean; viewer: ViewerZone | undefined } {
  return {
    email: account?.email ?? searchEmail,
    isSignedIn: account !== undefined,
    // Signed out, no viewer: Au4's resend clock is the device's (R47·111).
    viewer: account?.viewer,
  };
}

/**
 * Where a Google re-authentication for deleting the account comes back
 * to (ACC-9; round 27 #14): U1 Account, with the delete sheet open again.
 */
export const DELETE_REAUTH_RETURN = "/account/sign-in?deleting=1";

/**
 * A search flag that is `true` or absent, never `false`: the router
 * writes a parsed search back into the URL, and a `deleting=false` there
 * would read as present on the next load and open the sheet on every
 * visit. And the `true` it writes back must parse as `true` again:
 * `deleting=1` is rewritten to `deleting=true` before the page renders,
 * and a schema that refused that dropped the parameter, so the sheet
 * never reopened (found by round 40 C1's demo).
 */
function returnFlag() {
  // Only what could be the flag is read at all: a boolean, a number no
  // larger than 1, or one character.
  return z
    .boolean()
    .or(z.number().lte(1))
    .or(textUpTo(1))
    .optional()
    .catch(undefined)
    .transform((value) => {
      const flagValues: readonly unknown[] = [true, 1, "1"];
      return flagValues.includes(value) ? (true as const) : undefined;
    });
}

/**
 * The account pages' search: whether this load is the way back from
 * that sign-in, the token an email's link asks to revoke, the link an
 * account with no password was emailed to make a token, and an export
 * link's refusal. Anything else is ignored.
 */
export const accountSectionSearch = z.object({
  // API tokens' emailed link (owner, 2026-12-13): a string of a link's
  // length, or dropped.
  link: tokenLinkInput().shape.link,
  // Back from Delete account's Google sign-in.
  deleting: returnFlag(),
  // The token a "This wasn't me" link names. Anything else is dropped.
  revoke: z.string().min(1).max(64).optional().catch(undefined),
  // A refused export link lands here (round 28 #15): `expired` or absent,
  // whatever else the URL says, so the row reads "That link doesn't work
  // any more." only when a download sent it.
  export: textUpTo(LINK_PARAM_MAX)
    .optional()
    .catch(undefined)
    .transform((value) =>
      value === "expired" ? ("expired" as const) : undefined,
    ),
});

/**
 * The account's settings pages (ACC-7, ACC-8, ACC-11), one route like
 * Settings' own sections: U1 Account ("sign-in"), and its Email,
 * Password and API tokens, and Notifications. Every email footer's "Email settings" is
 * `/account/notifications`.
 */
const accountSectionSchema = z.enum([
  "sign-in",
  "email",
  "password",
  "notifications",
  "tokens",
]);

export type AccountSection = z.infer<typeof accountSectionSchema>;

/**
 * A section this route has, or X1: an Error carrying the marker the
 * router's `isNotFound()` reads (`only-throw-error` rejects throwing
 * TanStack's plain `notFound()` object).
 */
export function accountSectionOrNotFound(section: string): AccountSection {
  const parsed = accountSectionSchema.safeParse(section);
  if (parsed.success) return parsed.data;
  throw notFound(`no account section "${section}"`);
}

/**
The heading each section's page wears.
*/
export const ACCOUNT_SECTION_TITLES: Readonly<Record<AccountSection, string>> =
  {
    "sign-in": "Account",
    email: "Email",
    password: "Password",
    notifications: "Notifications",
    tokens: "API tokens",
  };

/**
 * Where each section's back link goes (Round 62 · 361.2): Account and
 * Notifications are Settings' own rows; email and password are rows on
 * Account, so they go back to it.
 */
export const ACCOUNT_SECTION_BACKS: Readonly<
  Record<AccountSection, "settings" | "account">
> = {
  "sign-in": "settings",
  email: "account",
  password: "account",
  notifications: "settings",
  tokens: "account",
};

/**
 * Whether a section's page reads the runner's read tokens (design 346):
 * Account, for its row's count and the list beside Sign out everywhere;
 * API tokens; and Password, for the list it shows once changed.
 */
const READS_TOKENS: Readonly<Record<AccountSection, boolean>> = {
  "sign-in": true,
  email: false,
  password: true,
  notifications: false,
  tokens: true,
};

export function doesReadTokens(section: AccountSection): boolean {
  return READS_TOKENS[section];
}

/**
 * The emailed link API tokens reads (owner, 2026-12-13): the search's,
 * on that page alone. Every other page reads none.
 */
export function tokenLinkOn(
  section: AccountSection,
  link: string | undefined,
): string | undefined {
  return section === "tokens" ? link : undefined;
}

/**
 * X1 for a page with nothing to show, by the same marker
 * `accountSectionOrNotFound` throws.
 */
function notFound(what: string): Error {
  return Object.assign(new Error(what), { isNotFound: true });
}

/**
 * A legal page's text, or X1 while the text is unfinished (`legal.ts`): a
 * page with a placeholder where the policy should be is worse than no
 * page.
 */
export function legalDocOrNotFound(doc: LegalDoc | undefined): LegalDoc {
  if (doc === undefined) throw notFound("no published legal text");
  return doc;
}

/**
 * D7 Access's search: `after`, the page the list starts after, as the
 * last request of the page before (`<created_at>.<id>`, the Desk's own
 * `next`). Anything else is dropped, and the list starts at the oldest.
 */
const AFTER_MAX = 43;
export const deskAccessSearch = z.object({
  after: textUpTo(AFTER_MAX)
    .regex(/^\d{1,16}\.[0-9A-HJKMNP-TV-Z]{26}$/u)
    .optional()
    .catch(undefined),
});

/**
 * `/account/leaving`'s search: the date a request just answered (epoch
 * seconds), for the signed-out "Your account will be deleted on …", and the zone the
 * runner's home is in, so that page names the same day the sheet and the
 * email did (R-96 (3)) — the runner is signed out by then, so there is no
 * profile to read it from. Only a zone `Intl` accepts is used (see
 * `homeZoneOf`), so a crafted link can pick a real zone and nothing else.
 * Anything else is dropped, and the page answers as it would with none.
 */
export const leavingSearch = z.object({
  // Up to the last instant a `Date` holds, so the page can name its day.
  on: z.coerce
    .number()
    .int()
    .positive()
    .max(MAX_RUN_START)
    .optional()
    .catch(undefined),
  zone: z.string().max(64).optional().catch(undefined),
  // The page the gate turned a runner away from, for Keep to return to:
  // a token email's revoke (design 346). A path on this site, or nothing.
  from: returnPathSchema.optional().catch(undefined),
});

/**
 * The longest page name D-102's line carries: "Edit " and the longest
 * garment name (80), with room to spare.
 */
const SAVED_PAGE_MAX = 100;

/**
 * `/account/terms`' search: where the runner was when a stale tab's call
 * was refused (`ui/terms-refusal`, decision D-96), for Accept to return
 * them to — a path on this site, or nothing, and Accept goes home.
 */
export const termsPromptSearch = z.object({
  from: returnPathSchema.optional().catch(undefined),
});

/**
 * The page a refused save left, by name, for D-102's line: from the
 * navigation's history state (`useSavedPage`), never the URL (SA-L13,
 * design 230). A name is a heading's worth of words; anything longer, or
 * empty, is dropped and the line with it.
 */
export const savedPageSchema = z
  .string()
  .trim()
  .min(1)
  .max(SAVED_PAGE_MAX)
  .optional()
  .catch(undefined);

/**
 * Home, when the page has nothing to say: on `/account/leaving`, a runner
 * with no deletion pending or a signed-out visitor with no date; on
 * `/account/terms`, a runner who is current, or nobody.
 */
export function homeIfNothingToSay(view: LeavingView | TermsPromptView): void {
  if (view.state === "none") redirect({ to: "/", throw: true });
}
