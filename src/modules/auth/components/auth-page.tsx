import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX, ReactNode } from "react";
import type { z } from "zod";

import {
  CHALK_PILL,
  FailureBand,
  FormErrorSummary,
  labelIdFor,
  FormStatus,
  Mono,
  SubmitButton,
  TextField,
  useFormSubmit,
} from "../../../ui";
import { SignedOutPanel } from "../../../ui/SignedOutPanel";
import type { ControlFailure, FormShell } from "../../../ui";
import {
  ACCOUNT_CLOSED_COPY,
  IS_INVITE_ONLY,
  regionBlockedCopy,
} from "../../../lib/contracts/access";
import { AGE_LINE } from "../../../lib/contracts/age";
import {
  authFailure,
  authStatus,
  bandSaid,
  isAccountClosed,
} from "../auth-copy";
import type { AuthBand } from "../auth-copy";
import { GoogleButton, type GoogleSignIn } from "./google-button";
import { PasswordField } from "../../../ui/PasswordField";
import type { CarriedForm } from "../../../lib/carried-form";

/**
 * The shell both auth screens wear — Au1 and Au2, and every state drawn
 * on them (round 22, `design/Auth.dc.html`).
 *
 * Sign-in and sign-up were the same page twice — wordmark, heading, the
 * form scaffolding, the "or" divider, the Google button, and a link to the
 * other one — differing by a field and a few words of copy. *"Mirror of
 * Au1: same order, same heights, so switching pages never moves the Google
 * button"* is the board's word for why they are one component.
 *
 * It takes the form's own state rather than owning it, because the two
 * pages genuinely do submit different things to different endpoints. What
 * is shared is the shape, not the submission.
 *
 * **The regions carry the board's `data-part` names** — header, wordmark,
 * form, or-divider, google, cross-link — so the conformance specs compare
 * region to region against the drawing rather than against memory.
 */
export function AuthPage(
  props: Readonly<{
    heading: string;
    /**
     * What a refused submit opens with, in the status region and in the
     * band of a server or network fault: "Not signed in" on Au1
     * (`AUTH_KICKER`), "Not created" on Au2 (`NOT_CREATED`, Round 71 ·
     * 421; owner, 2026-12-09).
     */
    kicker: string;
    submitLabel: string;
    pendingLabel: string;
    /**
     * The form's own state, as one prop — see `FormShell`, which is picked
     * off the hook rather than restated.
     */
    form: FormShell;
    /**
  What the last failed submit threw, so the band can name it (Au4).
  */
    cause: unknown;
    onSubmit: () => void;
    google: GoogleSignIn;
    /**
     * Design-deltas item 23's notice for a banned runner (safety's
     * `AccountClosed`), drawn above the form only when the ban gate
     * refused — a password log-in or Google's round trip alike. Passed
     * in rather than imported, because it is another module's component
     * and a route may pass it but not choose when it shows.
     */
    closed: ReactNode;
    /**
  Au7's notice, above the heading. Absent on every ordinary visit.
  */
    notice?: ReactNode;
    /**
  Au1's legal line, at micro, above the cross-link.
  */
    legal?: ReactNode;
    /**
     * The link to the other page. Absent on Au7: *"No cross-link: a
     * signed-out runner has an account."*
     */
    crossLink?: ReactNode;
    /**
     * Au2's Turnstile (round 27 #12): managed, directly above the primary.
     * It covers Google too — the Google attempt carries its token, checked
     * before the redirect. Not on Au1.
     */
    turnstile?: ReactNode;
    /**
  Au2's "No code? Request access", under Google (round 26 #20).
  */
    requestLink?: ReactNode;
    /**
  Au2's line under the title (`InviteOnlyLine`), first in the form's column.
  */
    intro?: ReactNode;
    children: ReactNode;
  }>,
): JSX.Element {
  // The slots (notice, legal, cross-link, Turnstile, request link) are read
  // off `props` where they are placed; the rest are the page's own.
  const { heading, submitLabel, pendingLabel, form, cause } = props;
  const { band, google, isFormLast, pressForm } = useOneBand(
    authFailure(form.failure, cause, props.kicker),
    props.google,
  );
  // Item 23: "D4's band on Au1, over the empty form". Neither the form's
  // band nor Google's speaks for it — there is nothing to try again — so
  // the status region says the notice's own words. A closed account never
  // has a band beside it: the ban gate's refusal draws none and goes once
  // Google is pressed after it, and Google's closed return is cleared by
  // the submit any band would come from.
  const isClosed =
    google.closed || (isFormLast && isAccountClosed(form.failure, cause));
  const isRetry = band !== undefined && band.retry !== false;
  const said = isClosed
    ? CLOSED_SAID
    : authStatus({
        status: form.status,
        band,
        google: google.failure,
        kicker: props.kicker,
      });

  return (
    <SignedOutPanel heading={heading} notice={props.notice}>
      <div
        data-part="form"
        data-state={formState(band, form.summaryRows.length)}
        className="flex flex-col gap-4"
      >
        {props.intro}
        {isClosed ? props.closed : undefined}
        {/* noValidate: the browser's own bubbles are a second, unstyled
              error system that fires before ours and says "Please fill in
              this field" — banned copy, and it would pre-empt the schema. */}
        <form
          method="post"
          ref={form.formRef}
          noValidate
          className="flex flex-col gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            pressForm();
            google.cancel();
            props.onSubmit();
          }}
        >
          <FormStatus>{said}</FormStatus>
          <FormErrorSummary
            rows={form.summaryRows}
            onFocusField={form.focusField}
            summaryRef={form.summaryRef}
          />
          {props.children}
          {/* The form band with Auth's two words (round 22): "Not signed
                in", not "Nothing saved". Same block, same place, and no
                button of its own (round 47 #121): the retry is the
                primary below it. Au4: *"the primary's label becomes Try
                again (same cell, width fixed) and takes focus."* A refusal
                no retry can change (under 18, round 35 #56c) keeps the
                primary's own label and moves focus nowhere. */}
          {band === undefined ? undefined : (
            <FailureBand
              kicker={band.kicker}
              message={band.message}
              isHeard={said === bandSaid(band)}
              messageId={BAND_MESSAGE_ID}
            />
          )}
          {props.turnstile}
          <SubmitButton
            label={isRetry ? "Try again" : submitLabel}
            pendingLabel={pendingLabel}
            pending={form.pending}
            tone="ink"
            ref={isRetry ? form.retryRef : undefined}
            // Au4's retry is read with what failed, which the band hides
            // while the status region says it (#1639 A12).
            describedBy={isRetry ? BAND_MESSAGE_ID : undefined}
          />
        </form>
        <OrDivider />
        <GoogleButton google={google} />
        {props.requestLink}
        {props.legal}
        {props.crossLink}
      </div>
    </SignedOutPanel>
  );
}

/**
The form band's message, which Au4's Try again is described by.
*/
const BAND_MESSAGE_ID = "auth-band-message";

/**
 * Round 55 · 177: one band at a time. The newest failure replaces the
 * older one, each at the control that failed — the form's above its
 * primary, Google's under its button — so the band shown is the last
 * pressed control's. Pressing either control again clears the other's.
 * Before either is pressed, a refusal Google's round trip brought back
 * shows on its own.
 */
function useOneBand(
  formBand: AuthBand | undefined,
  google: GoogleSignIn,
): {
  band: AuthBand | undefined;
  google: GoogleSignIn;
  /**
  Whether what the form said still stands: Google was not pressed after it.
  */
  isFormLast: boolean;
  pressForm: () => void;
} {
  const [pressed, setPressed] = useState<"form" | "google">();
  const isFormLast = pressed !== "google";
  return {
    band: isFormLast ? formBand : undefined,
    isFormLast,
    google: {
      ...google,
      failure: pressed === "form" ? undefined : google.failure,
      // Google's own Try again needs no wrapping: its band shows only
      // while Google was the last pressed, or before anything was.
      run: async () => {
        setPressed("google");
        await google.run();
      },
    },
    pressForm: () => {
      setPressed("form");
    },
  };
}

/**
 * Au2's kicker on load in a closed state (round 39 #69): the state that is
 * true, as the refusal's NOT CREATED is the thing that did not happen.
 */
export const SIGN_UP_CLOSED_HERE = "Sign-up closed here";

/**
 * Au2 when the request is placed in a state sign-up is closed in (D-141,
 * R-159; round 39 #69): *"We know the place when the page loads, so
 * letting someone type their birth date, email and password only to be
 * refused costs them and buys nothing."* In place of the form, Turnstile
 * and Google, the refusal's band — the same sentence, so the refusal a
 * runner may still meet later never says something new — under SIGN-UP
 * CLOSED HERE, then Ask for access (Au5, which takes the request and tags
 * its state) and the cross-link to log in. Nothing to retry.
 *
 * The refusals stay (`regionRefused`, Google's REGION_BLOCKED) for a
 * place that changes between load and submit.
 */
export function SignUpClosedHere({
  heading,
  isClosed,
  crossLink,
  children,
}: Readonly<{
  heading: string;
  /**
   * Whether the request is placed in a closed state. Not, and this is the
   * form (`children`) untouched: the choice is made here, not in the route,
   * which may only wire.
   */
  isClosed: boolean;
  crossLink: ReactNode;
  children: ReactNode;
}>): JSX.Element {
  if (!isClosed) return <>{children}</>;
  return (
    <SignedOutPanel heading={heading}>
      <div data-part="region-closed" className="flex flex-col gap-4">
        <FailureBand
          kicker={SIGN_UP_CLOSED_HERE}
          message={regionBlockedCopy()}
          state="region-closed"
        />
        <Link
          to="/account/request-access"
          className={`target no-underline ${CHALK_PILL}`}
        >
          Ask for access
        </Link>
      </div>
      {crossLink}
    </SignedOutPanel>
  );
}

/**
 * Item 23's notice as the status region says it: the kicker alone. The
 * band above the form carries the sentence and both appeal lines, and a
 * screen reader in browse mode reads the band; the region saying them all
 * again had them heard twice. The band draws its kicker for the eye only
 * (`AccountClosed`, #1547), so the kicker is heard once too, from here.
 */
const CLOSED_SAID = `${ACCOUNT_CLOSED_COPY.kicker}.`;

/**
 * Which of the board's form states this is, by its own `data-state`
 * names: a band is `form-failure` (Au4), a marked field `field-failure`
 * (Au3), and rest is no state at all.
 */
function formState(
  band: ControlFailure | undefined,
  fieldErrors: number,
): string | undefined {
  if (band !== undefined) return "form-failure";
  return fieldErrors > 0 ? "field-failure" : undefined;
}

/**
 * "OR", between two hairlines. The rules are drawn, not bordered, so the
 * word sits on their centre line; they are decoration, and the word is
 * what a reader hears.
 */
function OrDivider(): JSX.Element {
  return (
    <div data-part="or-divider" className="flex items-center gap-3">
      <span aria-hidden="true" className="h-px flex-1 bg-hairline" />
      <Mono step="xs" className="text-muted">
        or
      </Mono>
      <span aria-hidden="true" className="h-px flex-1 bg-hairline" />
    </div>
  );
}

/**
 * The cross-link, so neither page hard-codes the other's path.
 *
 * *"Cross-link is a text link, pinned to the foot."* The prompt is quiet
 * and the link is ink, bold, underlined — never pink, which is the
 * product's own verbs and not a way between two forms.
 */
export function AuthCrossLink({
  prompt,
  to,
  label,
  redirect,
}: Readonly<{
  prompt: string;
  to: "/auth/login" | "/auth/signup";
  label: string;
  /**
   * The way back a deep link brought to log-in, carried across to the
   * other form so a runner who makes their account with Google instead
   * still lands where they were going.
   */
  redirect?: string | undefined;
}>): JSX.Element {
  return (
    <p
      data-part="cross-link"
      className="m-0 pt-4 text-center text-body text-quiet"
    >
      {prompt}{" "}
      <Link
        data-target="inline"
        to={to}
        search={{ redirect }}
        className="font-bold text-ink underline underline-offset-4"
      >
        {label}
      </Link>
    </p>
  );
}

/**
 * Au2's cross-link, which Au7 does not have: *"No cross-link: a signed-out
 * runner has an account."*
 */
export function LoginCrossLink({
  carried,
  redirect,
}: Readonly<{
  carried: CarriedForm | undefined;
  redirect?: string | undefined;
}>): JSX.Element | undefined {
  if (carried !== undefined) return undefined;
  return (
    <AuthCrossLink
      prompt="New here?"
      to="/auth/signup"
      label="Create an account"
      redirect={redirect}
    />
  );
}

/**
 * The lines under Au2 (ACC-6, ACC-13; round 27 #12; D-52, D-71): micro,
 * muted, above the cross-link — the terms line, linking the Terms and the
 * policy, and the age line. Never under Au1 (D-52). No checkbox: creating
 * the account is the acceptance, and the server records the terms'
 * version and when as the account is made (`account/terms/terms-acceptance`).
 *
 * The terms line ends with D-108 E's disclosure (round 32, frame 2b): one
 * sentence, no checkbox and no onboarding step. "Settings" is not a link
 * on the board, and a visitor without an account has no Settings to open.
 */
export function AuthLegal(): JSX.Element {
  return (
    <div className="flex flex-col gap-1 text-micro text-muted">
      <p className="m-0">
        By creating an account you agree to the{" "}
        <Link data-target="inline" to="/terms" className={INLINE_LINK}>
          Terms
        </Link>{" "}
        and have read the{" "}
        <Link data-target="inline" to="/privacy" className={INLINE_LINK}>
          Privacy policy
        </Link>
        . {TOTALS_LINE}
      </p>
      <p className="m-0">{AGE_LINE}</p>
    </div>
  );
}

const INLINE_LINK = "text-ink underline underline-offset-4";

/**
 * Au2's anonymous-totals sentence (D-108 E): round 32's, as Round 71 · 422
 * reworded it for a visitor who has not met "the guides" yet.
 */
export const TOTALS_LINE =
  "Your runs count, without your name, in anonymous totals like the weather guides. You can turn that off in Settings.";

/**
 * Where Au7's notice says Log in returns: the carried form by its own noun,
 * or, for a form that is none of the three, the page (D-155).
 */
function backTo(carried: CarriedForm): string {
  return carried === "page" ? "back where you were" : `back on your ${carried}`;
}

/**
 * Au7's notice: *"an ink block (square, --hiviz-text eyebrow on ink only)
 * — a statement, not an error, so no yellow and no band."*
 *
 * It names where Log in returns, not why the session died, and says that
 * what was typed is gone: the form is not restored (D-155, the D-102
 * shape; the board's "What you entered is kept" is a design delta).
 * Rendered only when a form was carried: *"Arrival with nothing carried
 * shows no notice at all — just Au2."*
 */
/**
 * The ids of Au7's kicker and sentence, which the Password field is
 * described by, kicker first: focus lands in Password on arrival and skips
 * the notice above the heading, so it is heard "You were signed out. Log
 * in and you're back on your run…" (#1637 A49).
 */
export const SESSION_NOTICE_IDS = {
  kicker: "session-notice-kicker",
  sentence: "session-notice",
} as const;

export function SessionNotice({
  carried,
}: Readonly<{ carried: CarriedForm | undefined }>): JSX.Element | undefined {
  if (carried === undefined) return undefined;
  return (
    <div
      data-part="session-notice"
      data-state="session-expired"
      data-ground="ink"
      className="flex flex-col gap-2 bg-ground p-4 text-ink"
    >
      <Mono
        id={SESSION_NOTICE_IDS.kicker}
        step="xs"
        className="text-hiviz-text"
      >
        You were signed out
      </Mono>
      {/* One string, so the sentence is one run of text and not three. */}
      <span id={SESSION_NOTICE_IDS.sentence} className="text-body">
        {`Log in and you're ${backTo(carried)}. What you typed wasn't kept.`}
      </span>
    </div>
  );
}

/**
 * The two fields both forms ask for, by the names the error summary uses.
 */
export const CREDENTIAL_LABELS = { email: "Email", password: "Password" };

/**
Au2's, with the invite code first (ACC-5).
*/
export const SIGN_UP_LABELS = {
  inviteCode: "Invite code",
  birthDate: "Date of birth",
  ...CREDENTIAL_LABELS,
};

/**
 * Design 134's question, asked of everyone whatever the invite flag says:
 * a plain date whose age only the server judges (`lib/contracts/age.ts`).
 * Undesigned — `TextField` as it is, with the platform's date control
 * (design deltas).
 */
export function BirthDateField({
  form,
  value,
  onChange,
}: Readonly<{
  form: Pick<ReturnType<typeof useFormSubmit>, "field" | "fieldErrors">;
  value: string;
  onChange: (date: string) => void;
}>): JSX.Element {
  return (
    <TextField
      name="birthDate"
      label={SIGN_UP_LABELS.birthDate}
      type="date"
      autoComplete="bday"
      value={value}
      onChange={onChange}
      field={form.field}
      error={form.fieldErrors.birthDate}
    />
  );
}

/**
 * Au2's first field, above email and Google (round 26 #20): INVITE CODE,
 * filled from `/join?code=`, under the board's one line saying why. Not
 * drawn at all when invite-only is off — the one flag (`lib/contracts/access.ts`)
 * removes it and `RequestAccessLink` together.
 */
export function InviteCodeField({
  form,
  value,
  onChange,
  isInviteOnly = IS_INVITE_ONLY,
}: Readonly<{
  form: Pick<ReturnType<typeof useFormSubmit>, "field" | "fieldErrors">;
  value: string;
  onChange: (code: string) => void;
  isInviteOnly?: boolean;
}>): JSX.Element | undefined {
  if (!isInviteOnly) return undefined;
  return (
    <TextField
      name="inviteCode"
      label={SIGN_UP_LABELS.inviteCode}
      autoComplete="off"
      value={value}
      onChange={onChange}
      field={form.field}
      error={form.fieldErrors.inviteCode}
    />
  );
}

/**
 * The invite code's one line saying why, under Au2's title (Round 55 ·
 * 178): TYPE.small in `--quiet`, 8 under the title — the panel's 28
 * between header and form, less 20. Goes with the field when the flag is
 * off.
 */
export function InviteOnlyLine({
  isInviteOnly = IS_INVITE_ONLY,
}: Readonly<{ isInviteOnly?: boolean }>): JSX.Element | undefined {
  if (!isInviteOnly) return undefined;
  return (
    <p data-part="invite-only" className="m-0 -mt-5 text-small text-quiet">
      dialed.run is invite-only for now.
    </p>
  );
}

/**
 * "No code? Request access", under Google, opening Au5 (round 26 #20).
 * Goes with the field when the flag is off.
 */
export function RequestAccessLink({
  isInviteOnly = IS_INVITE_ONLY,
}: Readonly<{ isInviteOnly?: boolean }>): JSX.Element | undefined {
  if (!isInviteOnly) return undefined;
  return (
    <p
      data-part="request-access"
      // Left, with the legal lines (Round 55 · 178): only the foot's
      // cross-link is centred.
      className="m-0 text-body text-quiet"
    >
      No code?{" "}
      <Link
        data-target="inline"
        to="/account/request-access"
        className="font-bold text-ink underline underline-offset-4"
      >
        Request access
      </Link>
    </p>
  );
}

/**
 * Email then password — everything sign-up asks for since round 26 #7 took
 * the name to O0, and everything log-in has ever asked for. One component
 * because the two forms are now the same two fields, differing only in what
 * the password field says about itself.
 */
export function CredentialFields({
  form,
  email,
  onEmail,
  password,
  onPassword,
  passwordAutoComplete,
  passwordHint,
  focusPasswordOnArrival = false,
  hasForgotLink = false,
}: Readonly<{
  form: Pick<ReturnType<typeof useFormSubmit>, "field" | "fieldErrors">;
  email: string;
  onEmail: (email: string) => void;
  password: string;
  onPassword: (password: string) => void;
  passwordAutoComplete: "current-password" | "new-password";
  /**
  Au2's "At least 10 characters."; log-in shows none (round 26 #18).
  */
  passwordHint?: string | undefined;
  focusPasswordOnArrival?: boolean | undefined;
  /**
  Au1's "Forgot it?" (ACC-4), on log-in only: at the Password label row's
  right (A-06).
  */
  hasForgotLink?: boolean | undefined;
}>): JSX.Element {
  return (
    <>
      <TextField
        name="email"
        label={CREDENTIAL_LABELS.email}
        type="email"
        autoComplete="email"
        value={email}
        onChange={onEmail}
        field={form.field}
        error={form.fieldErrors.email}
      />
      <PasswordField
        label={CREDENTIAL_LABELS.password}
        autoComplete={passwordAutoComplete}
        value={password}
        onChange={onPassword}
        field={form.field}
        error={form.fieldErrors.password}
        hint={passwordHint}
        focusOnArrival={focusPasswordOnArrival}
        // Arrival focus is Au7's alone, and it skips Au7's notice, so the
        // field it lands in is read with the sentence it skipped.
        describedBy={
          focusPasswordOnArrival
            ? `${SESSION_NOTICE_IDS.kicker} ${SESSION_NOTICE_IDS.sentence}`
            : undefined
        }
        labelEnd={hasForgotLink ? <ForgotLink /> : undefined}
      />
    </>
  );
}

/**
 * "Forgot it?", on the Password label row (A-06). Its name is its words
 * (R57·255, D-187), and it is described by the label it sits beside, so a
 * links list says what "it" is: "Forgot it?, Password" (#1637 A18).
 */
function ForgotLink(): JSX.Element {
  return (
    <Link
      to="/account/forgot"
      aria-describedby={labelIdFor("password")}
      className="target inline-flex items-center text-small font-semibold text-ink underline underline-offset-4"
    >
      Forgot it?
    </Link>
  );
}

/**
 * `useFormSubmit`, keeping what the last failed submit threw.
 *
 * The hook classifies a throw into network / server / session, which is
 * every other form's whole need; Au4 also tells a rate limit apart from a
 * fault, and that fact is on the error. So the action is wrapped to keep
 * it, and nothing else about the hook changes — the same schema, the same
 * announce-then-move, the same double-submit guard.
 */
export function useAuthForm<TSchema extends z.ZodType>({
  schema,
  action,
  successMessage,
  labels,
  onSuccess,
}: Readonly<{
  schema: TSchema;
  action: (values: z.output<TSchema>) => Promise<void>;
  successMessage: string;
  labels: Record<string, string>;
  onSuccess: () => Promise<void>;
}>) {
  const [cause, setCause] = useState<unknown>();
  const form = useFormSubmit({
    schema,
    action: async (values: z.output<TSchema>) => {
      try {
        await action(values);
      } catch (error: unknown) {
        setCause(error);
        throw error;
      }
    },
    successMessage,
    labels,
    onSuccess,
  });
  return { form, cause };
}
