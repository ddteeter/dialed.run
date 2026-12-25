import {
  ADDRESS_CLOSED_CODE,
  addressClosedCopy,
  ACCESS_CODES,
  INVITE_COPY,
  REGION_BLOCKED_CODE,
  regionBlockedCopy,
  TURNSTILE_REFUSED,
} from "../../lib/contracts/access";
import { AGE_CODES, AGE_COPY } from "../../lib/contracts/age";
import type { ControlFailure, FormFailure } from "../../ui";

/**
 * Every sentence the two auth forms say about a failure, from the Auth
 * board (round 22, items 1–2), in one place.
 *
 * These are the server's answers put into words, so there is no schema to
 * hold them — the schema's messages are for what the form can check
 * before the round trip ("Enter your password."), and these are for what
 * only the server knows. One table rather than a sentence at each throw
 * site, so the page and its tests read the same string.
 */
export const AUTH_COPY = {
  /**
   * Au3. *"One message, never 'email or password is wrong' split across
   * two fields"* — and an unknown email reads the same sentence on
   * Password, so the form never confirms which emails have accounts.
   */
  wrongPassword: "That password doesn't match this email.",
  /**
   * The breach screen's refusal, on Password (NIST SP 800-63B §3.1.1.2).
   * Placeholder copy until design words it (design-deltas).
   */
  passwordBreached:
    "That password has turned up in a data breach. Pick another.",
  /**
  Au4, a server fault.
  */
  server: "We had a problem on our end. Try again in a moment.",
  /**
  Au4: *"Rate limit is a form failure too … no countdown."*
  */
  rateLimited: "Too many tries. Wait a minute, then try again.",
  /**
  Au4: the connection line, the Form Contract's own.
  */
  network: "Your connection dropped.",
  /**
  Au6, the band that belongs to the Google button.
  */
  google: "Google didn't answer. Try again, or use your email.",
  /**
   * Google from the log-in page, for an address with no account: Better
   * Auth refuses to make one there (`disableImplicitSignUp`), because an
   * account is made on Au2, with a code (round 28 #9, confirmed).
   */
  googleNoAccount: "No account uses that Google address. Create one first.",
  /**
   * Google for an address whose account was made with a password and has
   * no Google login: Better Auth links nothing implicitly (`createAuth`),
   * so the way in is the password, or Forgot it? (owner, 2026-11-15).
   */
  googleNotLinked:
    "That address already has an account. Log in with your password, or reset it.",
  /**
  Round 28 #9: Google on Au2 with the code field empty.
  */
  googleNoCode: "Enter your invite code above, then continue with Google.",
  /**
   * Design 134: Google on Au2 with the date of birth empty, for an address
   * with no account. Placeholder copy, `googleNoCode`'s shape (design
   * deltas).
   */
  googleNoBirthDate:
    "Enter your date of birth above, then continue with Google.",
  /**
   * Google on either page once the hour's Google sign-ins are all taken
   * (`GOOGLE_STARTS_PER_HOUR`; owner, 2026-11-21).
   */
  googleBusy:
    "Lots of people are logging in with Google right now. Try again in a few minutes, or use your email.",
} as const;

/**
 * Round 27 #12: a Turnstile refusal is `NOT SENT`, on Au2 and Au5 alike —
 * nothing reached the server's decision, so "not signed in" would be the
 * wrong fact.
 */
export const NOT_SENT = "Not sent";

/**
 * Round 28 #9's kickers for Google's refusals: Au2's account was not
 * made, Au1's runner was not logged in.
 */
export const NOT_CREATED = "Not created";
export const NOT_LOGGED_IN = "Not logged in";

/**
 * *"'Not signed in', not 'Nothing saved'. Auth saves nothing, so the
 * contract's opener would be false. Same block, same place, same Try
 * again. This is the only form that changes the two words."*
 */
export const AUTH_KICKER = "Not logged in";

/**
 * A band about the way in. `retry` is false for a refusal whose fix is
 * not pressing again — the code field above, or another page — so its
 * band carries no Try again (round 28 #9).
 *
 * **No band names a page to go to** (Round 55 · 177): "a band never
 * repeats a line the page already shows", and the page always shows it —
 * Au2's "No code? Request access" under the Google band, and Au1's "New
 * here? Create an account" at its foot.
 */
export interface AuthBand extends ControlFailure {
  readonly retry?: false | undefined;
}

/**
 * A refusal the way in made (ACC-5) that belongs in a band rather than on
 * a field: Turnstile's on the form, and every refusal on Au2's Google
 * button — whose band is the only place its failure can be said (Au6).
 */
export class AccessRefused extends Error implements AuthBand {
  readonly kicker: string;
  readonly retry: false | undefined;

  constructor(band: AuthBand) {
    super(band.message);
    this.name = "AccessRefused";
    this.kicker = band.kicker;
    this.retry = band.retry;
  }
}

/**
 * Better Auth's answer when Google would have made an account from the
 * log-in page, which only Au2 may do (ACC-5).
 */
export const SIGNUP_DISABLED = "signup_disabled";

/**
 * Better Auth's answer when Google names an address whose account Google
 * is not a login of.
 */
export const GOOGLE_NOT_LINKED = "account_not_linked";

/**
 * The answer when the hour's Google sign-ins are all taken: no sign-in is
 * started, and nothing is written for it.
 */
export const GOOGLE_BUSY = "google_busy";

/**
 * Design 134: under 18, on the form and on Google alike. A band, not the
 * field's line — no date typed into the field fixes it — and no Try again.
 */
const AGE_REFUSED_BAND: AuthBand = {
  kicker: NOT_CREATED,
  message: AGE_COPY.refused,
  retry: false,
};

/**
The age refusal, as a band says it.
*/
export function ageRefused(): AccessRefused {
  return new AccessRefused(AGE_REFUSED_BAND);
}

/**
 * A blocked state's refusal (owner, 2026-10-18; design-deltas item 69): a
 * band on the form and on Google alike, and no Try again — nothing typed
 * or pressed here fixes where the request came from.
 */
function regionBlockedBand(): AuthBand {
  return { kicker: NOT_CREATED, message: regionBlockedCopy(), retry: false };
}

/**
The blocked state's refusal, as a band says it.
*/
export function regionRefused(): AccessRefused {
  return new AccessRefused(regionBlockedBand());
}

/**
 * Google's refusals, by the code that names them, as round 28 #9 draws
 * them in a band under the button: no code ("enter it above"), a refused
 * code (the field's sentence; the page's own "No code? Request access"
 * sits under it), and Au1's address with no account (its foot's "New
 * here? Create an account" is the way). None offers Try again.
 */
export function googleRefusals(): ReadonlyMap<string | undefined, AuthBand> {
  return new Map([
    [
      ACCESS_CODES.missing,
      { kicker: NOT_CREATED, message: AUTH_COPY.googleNoCode, retry: false },
    ],
    [
      ACCESS_CODES.invalid,
      {
        kicker: NOT_CREATED,
        message: INVITE_COPY.invalid,
        retry: false,
      },
    ],
    [
      AGE_CODES.missing,
      {
        kicker: NOT_CREATED,
        message: AUTH_COPY.googleNoBirthDate,
        retry: false,
      },
    ],
    [AGE_CODES.refused, AGE_REFUSED_BAND],
    [REGION_BLOCKED_CODE, regionBlockedBand()],
    [
      ADDRESS_CLOSED_CODE,
      {
        kicker: NOT_CREATED,
        message: addressClosedCopy(),
        retry: false,
      },
    ],
    [
      SIGNUP_DISABLED,
      {
        kicker: NOT_LOGGED_IN,
        message: AUTH_COPY.googleNoAccount,
        retry: false,
      },
    ],
    [
      GOOGLE_NOT_LINKED,
      {
        kicker: NOT_LOGGED_IN,
        message: AUTH_COPY.googleNotLinked,
        retry: false,
      },
    ],
    [
      GOOGLE_BUSY,
      { kicker: AUTH_KICKER, message: AUTH_COPY.googleBusy, retry: false },
    ],
  ]);
}

/**
 * Google's band on Delete account's sign-in again (ACC-9; the owner's
 * wording, 2026-12-24): the runner is logged in already, so it opens NOT
 * CONFIRMED, and the sheet has no email form, so neither Au6's fault nor
 * the hour's cap offers one. Read by their sentences, since the attempt
 * keeps no code; any other refusal keeps its own words.
 */
export function reauthBand(band: AuthBand): AuthBand {
  const kicker = "Not confirmed";
  if (band.message === AUTH_COPY.googleBusy) {
    return {
      kicker,
      message:
        "Lots of people are using Google sign-in right now. Try again in a few minutes.",
      retry: false,
    };
  }
  return band.message === AUTH_COPY.google
    ? { kicker, message: "Google didn't answer. Try again." }
    : band;
}

/**
Turnstile's refusal, as a band says it.
*/
export function turnstileRefused(): AccessRefused {
  return new AccessRefused({ kicker: NOT_SENT, message: TURNSTILE_REFUSED });
}

/**
 * What the server said, kept by the form so the band can name it.
 *
 * `useFormSubmit` classifies a throw into network / server / session and
 * nothing finer, which is right for every other form and one short here:
 * Au4 tells a rate limit apart from a fault. The status is the one extra
 * fact, and it travels on the error rather than through a second channel.
 */
export class AuthRejected extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`auth rejected with status ${String(status)}`);
    this.name = "AuthRejected";
    this.status = status;
  }
}

/**
 * The ban gate refused the sign-in (task 128 · SAF-4): the credentials
 * were right and the account is closed. Not a failure the form's band
 * says — there is nothing to try again — but design-deltas item 23's
 * notice, drawn above the form (`AuthPage`'s `closed`).
 */
export class AccountClosedRefusal extends Error {
  constructor() {
    super("account closed");
    this.name = "AccountClosedRefusal";
  }
}

/**
Whether the last submit was refused because the account is closed.
*/
export function isAccountClosed(
  failure: FormFailure | undefined,
  cause: unknown,
): boolean {
  return failure !== undefined && cause instanceof AccountClosedRefusal;
}

/**
 * The band for a failed submit — its kicker and its sentence — or nothing
 * when there is no band to show. A closed account has none: its notice
 * sits above the form instead (design-deltas item 23).
 *
 * A fault (the server's, the connection's, a rate limit) opens with the
 * page's `kicker`: "Not signed in" on Au1, "Not created" on Au2, where
 * every refusal band says what did not happen (Round 71 · 421; owner,
 * 2026-12-09). A refusal of the way in keeps its own.
 */
export function authFailure(
  failure: FormFailure | undefined,
  cause: unknown,
  kicker: string,
): AuthBand | undefined {
  if (failure === undefined || cause instanceof AccountClosedRefusal)
    return undefined;
  if (cause instanceof AccessRefused) return cause;
  return { kicker, message: authFailureMessage(failure, cause) };
}

function authFailureMessage(failure: FormFailure, cause: unknown): string {
  if (failure.kind === "network") return AUTH_COPY.network;
  return cause instanceof AuthRejected && cause.status === 429
    ? AUTH_COPY.rateLimited
    : AUTH_COPY.server;
}

/**
The Form Contract's opener, as `useFormSubmit` announces it.
*/
const CONTRACT_OPENER = "Nothing saved.";

/**
 * The screen's one status sentence, with the auth opener.
 *
 * `useFormSubmit` announces "Nothing saved. One field needs a fix." — the
 * Form Contract's opener, which the Auth board replaces for these two
 * forms only (Au3: *"Status region: 'Not signed in. One field needs a
 * fix.'"*). A band's sentence is the band's own, so the region and the
 * block say the same words — and the screen has one region, so Google's
 * band (Au6) speaks through it too, after the form's own if both failed.
 *
 * The form's band speaks only while the form's sentence does: that
 * sentence goes on the runner's first input after the failure (R-179), and
 * the band, which stays drawn, must not keep saying it in its place.
 *
 * **The opener is the page's** (Round 71 · 421): "Not signed in" on Au1,
 * and "Not created" on Au2, as its Google refusals say, since a runner
 * creating an account was never signing in.
 */
export function authStatus({
  status,
  band,
  google,
  kicker,
}: Readonly<{
  status: string;
  band: ControlFailure | undefined;
  google: ControlFailure | undefined;
  /**
  The page's opener: `AUTH_KICKER` on Au1, `NOT_CREATED` on Au2.
  */
  kicker: string;
}>): string {
  const said = (status === "" ? undefined : band) ?? google;
  if (said !== undefined) return bandSaid(said);
  return status.startsWith(CONTRACT_OPENER)
    ? `${kicker}.${status.slice(CONTRACT_OPENER.length)}`
    : status;
}

/**
 * A band's words as the status region says them: the kicker, then the
 * message. A band is heard through the region while the region says this
 * (#1123), so its drawn words are hidden then (`FailureBand`'s `isHeard`).
 */
export function bandSaid(band: ControlFailure): string {
  return `${band.kicker}. ${band.message}`;
}
