/**
 * "Continue with Google", shared by the log-in and create-account pages,
 * and by Delete account's sign-in again.
 * Like client.ts, deliberately NOT exported from index.ts — route
 * components import this file directly.
 */
import { useRef, useState } from "react";
import type { JSX } from "react";

import { ACCOUNT_CLOSED_CODE } from "../../../lib/contracts/access";
import { PendingLabel, inFlight, useControlAction } from "../../../ui";
import type { ControlAction } from "../../../ui";
import {
  AUTH_COPY,
  AUTH_KICKER,
  AccessRefused,
  GOOGLE_NOT_LINKED,
  SIGNUP_DISABLED,
  googleRefusals,
  NOT_CREATED,
  reauthBand,
  type AuthBand,
} from "../auth-copy";
import { GoogleBand } from "../google-band";
import { googleConsentUrl, type Admission } from "../credentials";
import { didGoogleFail } from "../sign-in-search";

/**
 * The Google attempt: `useControlAction`'s state, plus a way to abandon it.
 */
export interface GoogleSignIn extends ControlAction<[]> {
  /**
   * The band to draw: Au6's failure, which offers Try again, or one of
   * round 28 #9's refusals, which do not.
   */
  failure: AuthBand | undefined;
  /**
   * Google's round trip came back refused by the ban gate
   * (`?error=ACCOUNT_CLOSED`, task 128 · SAF-4). Not a band under this
   * button: design-deltas item 23's notice, which the page draws above
   * the form.
   */
  closed: boolean;
  /**
   * Au5: *"The other form stays live: tapping Log in cancels the Google
   * attempt."* An answer for a cancelled attempt is dropped rather than
   * followed, so the runner is not carried off to Google mid-submit, and
   * a refusal Google's round trip brought back is cleared with it. The
   * next press of Google is a fresh attempt (#696).
   */
  cancel: () => void;
}

/**
Every other failure of the attempt: Au6's sentence.
*/
const FAILED: AuthBand = {
  kicker: AUTH_KICKER,
  message: AUTH_COPY.google,
};

/**
 * The returned refusals whose kicker follows the page rather than the
 * refusal: NOT LOGGED IN on Au1, NOT CREATED on Au2.
 */
const PAGE_KICKED: ReadonlySet<string | undefined> = new Set([
  GOOGLE_NOT_LINKED,
  SIGNUP_DISABLED,
]);

/**
 * The band for a failure Google's round trip brought back, rather than one
 * this page saw happen. Same kicker, same sentence — the runner cannot
 * tell the two apart and should not have to — except for round 28 #9's
 * refusals (`googleRefusals()`): an address with no account, told where
 * accounts are made; and, from Au2, a new Google account with no code (or
 * one spent while the runner was at Google).
 */
function returnedFailure(
  error: string | undefined,
  isSignUp: boolean,
): AuthBand {
  const band = googleRefusals().get(error) ?? FAILED;
  // R60·324: the password account's kicker follows the page, NOT CREATED
  // on Au2, where the press was to make an account; and so does an address
  // with no account (round 28 #9; Design 421, owner, 2026-12-09).
  return isSignUp && PAGE_KICKED.has(error)
    ? { ...band, kicker: NOT_CREATED }
    : onThePage(band, isSignUp);
}

/**
 * A band that opens "Not signed in" on Au1 (Au6's fault, Google busy)
 * opens NOT CREATED on Au2, as every refusal band there does, a fault
 * included (Round 71 · 421; owner, 2026-12-09). A refusal with words of
 * its own keeps them. Built field by field, not spread: a refusal the
 * way in threw is an `Error`, whose message a spread does not copy.
 */
function onThePage(band: AuthBand, isSignUp: boolean): AuthBand {
  return isSignUp && band.kicker === AUTH_KICKER
    ? { kicker: NOT_CREATED, message: band.message, retry: band.retry }
    : band;
}

/**
 * Round 22, Au5–Au6: *"Google is a submit button"* — so it goes through
 * the control-failure pattern rather than a pink line under it. Not
 * optimistic, the in-flight label while it waits, and a band that names
 * what is still true: `Not signed in`.
 *
 * `leave` is how the page goes to Google once the consent URL is back —
 * the route's to supply, so a test can observe the departure without the
 * test runner's own document being navigated away.
 *
 * **Two ways to fail.** Asking Google for its consent URL can fail here,
 * in the page. Or the runner goes to Google and comes back refused, and
 * then the failure arrives as `returnedError` on a fresh page load — which
 * shows the same band, unless it is the runner's own "cancel" (see
 * `didGoogleFail`).
 */
export function useGoogleSignIn({
  callbackURL,
  errorCallbackURL,
  returnedError,
  leave,
  admission,
}: Readonly<{
  /**
  Where Google's success lands — `/`, or the path Au7 carried.
  */
  callbackURL: string;
  /**
  Where a refusal comes back to: this page, with its own search.
  */
  errorCallbackURL: string;
  /**
  The `error` the refusal came back with, if this load is one.
  */
  returnedError: string | undefined;
  leave: (url: string) => void;
  /**
   * Au2's: the code and Turnstile token, read at the press. Present, the
   * attempt asks to make an account (ACC-5); absent (Au1), it only signs
   * in.
   */
  admission?: (() => Admission) | undefined;
}>): GoogleSignIn {
  // How to abandon the attempt in flight: settling this ends its wait for
  // Google at once, so `useControlAction`'s one-at-a-time lock comes off
  // and the next press starts a fresh attempt (#696). The abandoned
  // answer, whenever it lands, loses the race and is never read — neither
  // a trip to Google mid-submit nor a band for a button the runner left.
  const abandon = useRef<(() => void) | undefined>(undefined);
  const [showsReturned, setShowsReturned] = useState(() =>
    didGoogleFail(returnedError),
  );
  // What the way in said, when it refused the attempt: its own words in
  // the band, rather than Au6's "Google didn't answer".
  const [refusal, setRefusal] = useState<AuthBand>();
  const control = useControlAction<[]>({
    kicker: AUTH_KICKER,
    action: async () => {
      const abandoned = new Promise<undefined>((resolve) => {
        abandon.current = () => {
          resolve(undefined);
        };
      });
      setShowsReturned(false);
      setRefusal(undefined);
      try {
        const url = await Promise.race([
          googleConsentUrl(callbackURL, errorCallbackURL, admission?.()),
          abandoned,
        ]);
        if (url !== undefined) leave(url);
      } catch (error: unknown) {
        if (error instanceof AccessRefused) setRefusal(error);
        throw error;
      }
    },
  });
  const isSignUp = admission !== undefined;
  const failed =
    control.failure === undefined
      ? undefined
      : onThePage(refusal ?? FAILED, isSignUp);
  // A closed account's return is the page's notice, not this button's band.
  const isClosed = showsReturned && returnedError === ACCOUNT_CLOSED_CODE;
  const failure =
    failed ??
    (showsReturned && !isClosed
      ? returnedFailure(returnedError, isSignUp)
      : undefined);

  return {
    ...control,
    failure,
    closed: isClosed,
    // Always a fresh attempt: Google's takes no arguments, so repeating
    // the failed one and starting anew are the same call — and a failure
    // Google's round trip brought back has no attempt of this page's to
    // repeat at all.
    retry: () => {
      void control.run();
    },
    cancel: () => {
      abandon.current?.();
      // What Google's last round trip brought back is old news once the
      // runner submits the form: a closed account's notice beside the
      // form's own Au4 band would be two answers to one press.
      setShowsReturned(false);
    },
  };
}

/**
 * Google's attempt on Delete account's sign-in again (ACC-9): the same
 * attempt as log-in's, for a runner already logged in, so its band says
 * NOT CONFIRMED and offers no email form (`reauthBand`).
 */
export function useGoogleReauth(
  options: Parameters<typeof useGoogleSignIn>[0],
): GoogleSignIn {
  const google = useGoogleSignIn(options);
  return {
    ...google,
    failure:
      google.failure === undefined ? undefined : reauthBand(google.failure),
  };
}

/**
 * Google's own full-colour "G" — **a sanctioned one-off brand exception**
 * (owner, PR #104), and the only mark in the product that is not ours.
 *
 * Google's Sign in with Google branding guidelines are explicit: "Don't
 * create your own icon for the button", "Don't use monochrome versions of
 * the Google 'G'", and it "must be the standard color version". The ring-
 * and-letter mark the Auth board drew broke all three. So this is Google's
 * official asset, unaltered (`public/brand/google-g.png`, from
 * developers.google.com/identity/branding-guidelines' sign-in assets),
 * with its own fixed colours: it lives on this one button, outside the
 * icon manifest and outside T1, and nothing else may borrow it.
 * Design is asked to redraw the button around it (design-deltas item 29).
 *
 * Decoration: the button's words are its name.
 */
function GoogleMark(): JSX.Element {
  return (
    <img
      src="/brand/google-g.png"
      alt=""
      width={20}
      height={20}
      className="block size-5 shrink-0"
    />
  );
}

/**
 * Google's own light and dark specs in our pill (round 26 #13; decision
 * D-49), the same width as the primary and 48 high to match our pills
 * (Google's minimum is 40): fill `#FFFFFF`, a 1px `#747775` stroke and
 * `#1F1F1F` text on light; `#131314`, `#8E918F` and `#E3E3E3` on dark.
 * **These colours are Google's, not T1's**, and `data-part="google-button"`
 * is the one element exempt from the palette check for that reason —
 * nothing else may borrow them. The dark set is `dark:`, which
 * `src/styles.css` defines as the page being dark, pinned or following
 * the system (design 185).
 *
 * **The label is Archivo, not Roboto** (decision D-49): the stack has
 * three families by rule. Google's guidelines (updated 2026-07-07) give the
 * label as Google Sans Medium, not Roboto, and their "don't" list names no
 * font — so this builds to D-49 and the PR asks the owner to confirm. At
 * the weights that exist here (never 500), semibold.
 *
 * In flight the glyph drops for the label, so the width holds (Au5).
 * **Every band Google owns sits directly under this button** (round 29
 * #13, design-deltas item 43), as a control failure (`GoogleBand`; Au6 as
 * round 33 redrew it): the fault, with Try again, and a refusal
 * (`retry: false`), which offers none — its fix is the field above or the
 * page it links. §4a puts a band under the control it belongs to, and
 * never above Log in, because *"the band belongs to the button that
 * failed"* (Au6). No pink anywhere on either.
 */
/**
 * Google's colours, stroke and shape, light then dark. Held in a constant
 * so the contract the doc comment above states is one a test can read.
 */
export const GOOGLE_BUTTON_CLASS =
  "target flex h-12 w-full cursor-pointer items-center justify-center rounded-pill border border-[#747775] bg-[#FFFFFF] px-6 text-body font-semibold text-[#1F1F1F] dark:border-[#8E918F] dark:bg-[#131314] dark:text-[#E3E3E3]";

export function GoogleButton({
  google,
}: Readonly<{ google: GoogleSignIn }>): JSX.Element {
  const { failure } = google;
  return (
    <>
      <button
        type="button"
        data-part="google-button"
        data-state={google.pending ? "pending" : undefined}
        {...inFlight(google.pending)}
        onClick={() => {
          void google.run();
        }}
        className={GOOGLE_BUTTON_CLASS}
      >
        <PendingLabel
          label={
            <span className="flex items-center gap-3">
              <GoogleMark />
              Continue with Google
            </span>
          }
          pendingLabel="Opening Google"
          pending={google.pending}
        />
      </button>
      {failure === undefined ? undefined : (
        <GoogleBand
          band={failure}
          onRetry={google.retry}
          retryRef={google.retryRef}
        />
      )}
    </>
  );
}
