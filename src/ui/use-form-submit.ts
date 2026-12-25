import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode, RefObject } from "react";
import { z } from "zod";

import {
  isAuthRequired,
  isTermsRefusal,
  isUnconfirmedRefusal,
} from "../lib/auth-signal";
import type { ConfirmTrigger } from "../lib/auth-signal";
import type { CarriedForm } from "../lib/carried-form";
import { controlRefusalMessage } from "../lib/control-refusal";
import { isModuleLoadFailure } from "../lib/import-failure";
import { COUNT_MAX, listUpTo, textUpTo } from "../lib/sized";
import {
  WIRE_ISSUES_MAX,
  WIRE_MESSAGE_MAX,
  WIRE_PATH_DEPTH_MAX,
  WIRE_PATH_KEY_MAX,
} from "../lib/wire-error";
import { DURATION } from "./motion";
import { useSessionLapse } from "./session-lapse";
import type { AnswerSessionLapse } from "./session-lapse";
import { useTermsRefusal } from "./terms-refusal";
import type { AnswerTermsRefusal } from "./terms-refusal";
import { useUnconfirmedRefusal } from "./unconfirmed-refusal";

/**
 * The submit half of the Forms & failure contract (docs/product.md).
 *
 * Ported from `design/src/ui/FormField.tsx`. Two differences from the
 * reference, both forced by this codebase rather than chosen:
 *
 * 1. **`action` returns its result and throws on failure**, instead of the
 *    reference's `ActionResult<T>` union. Our server functions are
 *    `createServerFn().validator(schema.parse)`, so a bad input rejects —
 *    there is no result shape to inspect. Making forty server functions
 *    return a union to satisfy the primitive would be the tail wagging the
 *    dog; the primitive absorbs the throw instead.
 * 2. **A thrown zod error is detected structurally, never with
 *    `instanceof`.** A rejection from a server function crosses a
 *    structured clone, so the class identity is gone by the time it
 *    arrives: `error instanceof ZodError` is false for a real ZodError
 *    thrown on the server. Same reason `modules/auth` detects its own error
 *    by `code`.
 *
 * Everything else is the contract as written: one live region, one sentence
 * per outcome, announce-then-move, errors clear on input, and the
 * double-submit guard lives here rather than on a `disabled` attribute.
 */

/**
Field name -> the one sentence to show under it.
*/
export type FieldErrors = Record<string, string>;

export interface FormFailure {
  kind:
    | "network"
    | "load"
    | "server"
    | "session"
    | "terms"
    | "unconfirmed"
    | "refused";
  message: string;
  /**
   * Whether the screen's status region is saying this failure now, as
   * `useFormSubmit` holds it: its band's words are then hidden from a
   * reader (#1123), and come back on the first input, which clears the
   * sentence (R-179).
   */
  isHeard?: boolean | undefined;
}

/**
 * What `field(name)` returns — spread onto a control. Named so components
 * can accept it without restating five attribute types.
 */
export interface FieldProps {
  name: string;
  readOnly: boolean;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
  onInput: () => void;
}

/**
 * The id of the sentence a failing control shows, built from the control's
 * id: what `field()`'s `aria-describedby` names and what `FieldMessage`
 * wears. One function, so the pointer and the thing pointed at cannot
 * drift apart.
 */
export function messageIdFor(controlId: string): string {
  return `${controlId}-message`;
}

/**
 * The id of the hint under a control, built the way `messageIdFor` builds
 * the message's: what `FieldShell`'s hint wears and what `describedByFor`
 * names.
 */
export function hintIdFor(controlId: string): string {
  return `${controlId}-hint`;
}

/**
 * What a labelled control's `aria-describedby` names: whichever of its
 * two sentences is on screen, then anything else the caller passes.
 *
 * `FieldShell` shows the hint, or the message once the field fails, and
 * never both — so its part is one id or the other, and only ever the id
 * of an element that was rendered. A pointer at a missing element
 * describes nothing and fails axe. It reads the same `hint` and `error`
 * the shell is given, rather than the form's own errors, because those
 * are what decide what is drawn.
 *
 * `also` is what the control was already described by — `field()`'s own
 * answer, which may carry a caller's extra id such as a counter. The
 * message id it may also hold is said once, not twice.
 */
export function describedByFor(
  controlId: string,
  sentences: Readonly<{
    hint?: ReactNode;
    error?: string | undefined;
  }>,
  also = "",
): string | undefined {
  const own = ownSentenceId(controlId, sentences);
  const rest = also.split(" ").filter((id) => id !== "" && id !== own);
  const ids = own === undefined ? rest : [own, ...rest];
  return ids.length === 0 ? undefined : ids.join(" ");
}

/**
The id of the one sentence `FieldShell` is showing under a control.
*/
function ownSentenceId(
  controlId: string,
  sentences: Readonly<{
    hint?: ReactNode;
    error?: string | undefined;
  }>,
): string | undefined {
  if (sentences.error !== undefined) return messageIdFor(controlId);
  if (sentences.hint !== undefined) return hintIdFor(controlId);
  return undefined;
}

/**
 * `useFormSubmit`'s `field`, as a control with a per-instance id takes it
 * (`TextField`, `ChoiceField`). The control passes its id — not its `name`
 * on a field repeated on every row of a list (R-165) — so the description
 * points at this row's message and not the first row's.
 */
export type FieldOf = (name: string, id: string) => FieldProps;

/**
 * A field's name in the error summary: words, or a name drawn one way and
 * said another, rendered with `Spoken` (#1634 A31: "Distance (mi)" drawn,
 * "Distance in miles" said).
 */
type SummaryLabel = string | Readonly<{ shown: string; said: string }>;

export interface SummaryRow {
  name: string;
  label: SummaryLabel;
  message: string;
}

/**
First issue per field. A field shows one message, never a stack.
*/
function toFieldErrors(issues: readonly FieldIssue[]): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of issues) {
    const key = issue.path.join(".");
    if (key !== "" && out[key] === undefined) out[key] = issue.message;
  }
  return out;
}

/**
 * A refusal's field errors, kept only for fields the form draws (#1463).
 * A field is drawn when the form names it in `labels`, or has a control by
 * its name, the one `focusField` reaches. An issue naming neither (a tab
 * open across a deploy that added a required field) is no fix the runner
 * can make, so it joins the issues that name no field and goes to the
 * band.
 *
 * Both, because neither is the whole list: VerdictForm labels its tags,
 * which have no control by that name, and HandleForm passes `{}` while it
 * draws `username`. A form that passes no `labels` keeps every issue: it
 * gave nothing to check against, and DeleteAccount's reauth group is drawn
 * only once its error exists.
 */
function drawnFieldErrors(
  issues: readonly FieldIssue[] | undefined,
  form: HTMLFormElement | null,
  labels: Readonly<Record<string, SummaryLabel>> | undefined,
): FieldErrors {
  const named = toFieldErrors(issues ?? []);
  return labels === undefined
    ? named
    : Object.fromEntries(
        Object.entries(named).filter(
          ([name]) =>
            Object.hasOwn(labels, name) ||
            form?.querySelector(`[name="${CSS.escape(name)}"]`) !== null,
        ),
      );
}

/**
 * The shape of a zod issue, re-declared and *parsed* rather than cast.
 *
 * A rejection from a server function has crossed a structured clone, so it
 * is a plain object with no prototype and no class identity — `instanceof
 * ZodError` is false for a real one. Asserting `as ZodIssue[]` over
 * something that arrived from the wire is the structural cast the diff
 * auditor exists to reject, and it would be wrong here anyway: nothing
 * guarantees the far side sent issues in that shape.
 */
const pathSegmentSchema = z.union([
  textUpTo(WIRE_PATH_KEY_MAX),
  z.number().lte(COUNT_MAX),
  z.symbol(),
]);
const fieldIssueSchema = z.object({
  path: listUpTo(pathSegmentSchema, WIRE_PATH_DEPTH_MAX),
  message: textUpTo(WIRE_MESSAGE_MAX),
});
type FieldIssue = z.infer<typeof fieldIssueSchema>;
const issueListSchema = listUpTo(fieldIssueSchema, WIRE_ISSUES_MAX);
const errorWithIssuesSchema = z.object({ issues: issueListSchema });

function zodIssuesOf(error: unknown): readonly FieldIssue[] | undefined {
  // One parse, no hand-written narrowing. This was `typeof error !==
  // "object" || error === null || !("issues" in error)` ahead of the
  // parse — three conditions the compiler needed and no input could
  // distinguish, because `safeParse` already rejects every one of them.
  // Exactly the finding `lib/auth-signal.ts` records for `isAuthRequired`,
  // arrived at again from the other direction: the guard's mutants were
  // unkillable because the guard was redundant.
  const parsed = errorWithIssuesSchema.safeParse(error);
  return parsed.success ? parsed.data.issues : undefined;
}

/**
The one sentence for a dropped connection, said from two branches below.
*/
const DROPPED: FormFailure = {
  kind: "network",
  message: "Your connection dropped.",
};

/**
 * What the user is told, in their terms — never the upstream message.
 *
 * Copy rules (§6): one sentence, under ten words, sentence case, no
 * "please", no "error", no exclamation.
 */
/**
 * Exported because a *non-form* action needs the same classification.
 * "Mark all read" is not a form and has no schema, but a D1 failure there
 * should read exactly as it does under a submit button — a second
 * hand-written sentence would be the drift `docs/product.md` §Forms &
 * failure exists to stop, one layer down.
 */
export function classifyFailure(error: unknown): FormFailure {
  // Session is decided by a code, not by the message text. The reference
  // matched /401|403|session|unauthenticated/ against a string, which
  // stops working the day an upstream reworded something and does so
  // silently — and this is the one branch with real consequences, since
  // the contract routes an expired session to sign-in carrying the pending
  // payload rather than leaving the user on a dead form.
  if (isAuthRequired(error)) {
    return { kind: "session", message: "You were logged out." };
  }
  // Behind on the terms (ACC-6), also by its code. Not a failure: where a
  // root provides `ui/terms-refusal`'s answer, the form and control hooks
  // open the terms prompt instead of showing this (decision D-96), and the
  // sentence is the server's own, for anywhere that shows a cause line.
  if (isTermsRefusal(error)) {
    return { kind: "terms", message: "Accept the current terms first." };
  }
  // An address not confirmed yet (design 133, D-113), by its code too, and
  // not a failure either: under the root's `ui/unconfirmed-refusal` answer
  // the hooks open "Confirm your email first" instead of showing this.
  if (isUnconfirmedRefusal(error)) {
    return { kind: "unconfirmed", message: "Confirm your email first." };
  }
  // A refusal in the server's own words (`lib/control-refusal`): the
  // sentence is the cause line, by its code like the three above.
  const refusal = controlRefusalMessage(error);
  if (refusal !== undefined) return { kind: "refused", message: refusal };
  // Offline is a dropped connection whatever was thrown, a failed import
  // included: the reload "load" asks for would fail the same way.
  if (!navigator.onLine) return DROPPED;
  // A script that failed to load (#1251) is a TypeError too, so it is read
  // first. Its words are the owner's (2026-11-29): a reload is what fixes
  // it, and a connection that worked is not to blame.
  if (isModuleLoadFailure(error)) {
    return { kind: "load", message: "The app needs a reload." };
  }
  // `fetch` rejects with a TypeError, and it rejects *here* — client-side,
  // never having crossed a structured clone — so the prototype is intact
  // and `instanceof` is safe in a way it is not for a server rejection.
  if (error instanceof TypeError) return DROPPED;
  return {
    kind: "server",
    message: "We had a problem on our end. Nothing changed.",
  };
}

/**
 * The answer, where a root provides one, to a refusal that is not a
 * failure: behind on the terms opens the terms prompt (D-96), and an
 * unconfirmed address opens "Confirm your email first", led by `trigger`
 * (D-113). `true` when it was answered, and the hook then shows nothing
 * of its own — not saved, and not failed. Shared by the form and control
 * hooks, so the two cannot answer a refusal differently. `isSave` says the
 * refused call was a save, which D-102's line warns lost what was typed.
 */
export function didAnswerRefusal(
  kind: FormFailure["kind"],
  answers: Readonly<{
    terms: AnswerTermsRefusal | undefined;
    unconfirmed: ((trigger: ConfirmTrigger | undefined) => void) | undefined;
    /**
    A carrying form's lapsed session (Au7); a control never carries.
    */
    session?: (() => void) | undefined;
  }>,
  trigger: ConfirmTrigger | undefined,
  isSave: boolean,
): boolean {
  if (kind === "terms" && answers.terms !== undefined) {
    answers.terms(isSave);
    return true;
  }
  if (kind === "unconfirmed" && answers.unconfirmed !== undefined) {
    answers.unconfirmed(trigger);
    return true;
  }
  if (kind === "session" && answers.session !== undefined) {
    answers.session();
    return true;
  }
  return false;
}

/**
 * A form's answer to its lapsed session: the root's, under the form's own
 * noun — or none, when the form carries nothing or no root answers, and
 * the lapse is the band.
 */
function carryAway(
  answer: AnswerSessionLapse | undefined,
  carry: CarriedForm | undefined,
): (() => void) | undefined {
  if (answer === undefined || carry === undefined) return undefined;
  return () => {
    answer(carry);
  };
}

/**
 * A macrotask's grace, so a `setStatus` has been committed before anything
 * is allowed to unmount what it filled.
 *
 * The contract's rule is *announce, then move* (§1). `onSuccess` almost
 * always navigates, and navigation unmounts the `role="status"` region —
 * so without this the success sentence was set and destroyed inside one
 * commit and no screen reader could read it. Recorded as R-44; every form
 * in the app that navigates on success had the shape, which is why the
 * wait lives in the hook and not in any of them.
 *
 * `DURATION.instant` because the failure path below already defers its
 * focus move by exactly this, for exactly this reason.
 */
function announced(): Promise<void> {
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, DURATION.instant);
  });
}

export interface UseFormSubmitOptions<TSchema extends z.ZodType, TResult> {
  /**
   * The same schema object the server function validates with. Not a copy
   * of its rules — the contract's "one schema, run twice" is the whole
   * reason a client pre-check is allowed at all.
   */
  schema: TSchema;
  action: (values: z.output<TSchema>) => Promise<TResult>;
  /**
   * Runs after the success is announced, with the form still pending. One
   * that navigates **returns the navigation's promise**, so the button
   * keeps working until the page has gone (#1254); a `void navigate(…)`
   * brings it to rest under a page that is leaving.
   */
  onSuccess?: (data: TResult) => void | Promise<void>;
  /**
   * The live-region sentence on success, e.g. "Run logged.", or one read
   * from what the action answered, for a sentence that counts what it did.
   */
  successMessage: string | ((data: TResult) => string);
  /**
  Field name -> human label, for the summary rows: words, or drawn and
  said halves (`SummaryLabel`).
  */
  labels?: Readonly<Record<string, SummaryLabel>>;
  /**
   * An answer that is neither a success nor a failure: the server
   * declined for a reason the screen answers itself — a report from a
   * runner whose address is not confirmed, which opens "Confirm your
   * email first" (seam 7). Nothing was saved, so nothing is announced as
   * done and `onSuccess` does not run; nothing failed, so there is no
   * band. The form stays as it was, ready to send again.
   */
  refusal?: {
    matches: (result: TResult) => boolean;
    answer: (result: TResult) => void;
    /**
     * What the status region says for it, where the screen answers with a
     * band of its own (the handle's rename cap, R60): the form's one
     * region (rule 08) says the band too. Nothing, without it.
     */
    said?: ((result: TResult) => string | undefined) | undefined;
  };
  /**
   * Which control this form is, should the server refuse it for want of a
   * confirmed address (design 133): the sentence "Confirm your email
   * first" leads with. The refusal opens the sheet whether or not this is
   * given; without it the sheet shows the address alone.
   */
  confirmTrigger?: ConfirmTrigger | undefined;
  /**
   * What is already wrong when the form opens: Edit on a piece whose stored
   * link was denied since it was saved (round 43 #93). Shown at once, and
   * the field takes focus, as a failed submit's one error would; it clears
   * on input like any other.
   */
  initialErrors?: FieldErrors | undefined;
  /**
   * The noun Au7's notice names this form by, should its save be refused
   * because the session lapsed: the root then sends the runner to log-in
   * (`ui/session-lapse`) instead of showing the band. Without it, the
   * lapse is the band.
   */
  carry?: CarriedForm | undefined;
}

/**
 * The root's answers to the two refusals that are not failures — behind on
 * the terms, and an address not confirmed yet — read together, because the
 * form and control hooks both hand the pair to `didAnswerRefusal`.
 */
export function useRefusalAnswers() {
  return { terms: useTermsRefusal(), unconfirmed: useUnconfirmedRefusal() };
}

/**
 * A form's field errors, and the per-field props that show and clear them.
 * `isPending` makes every control read-only while a submit is in flight.
 */
function useFieldErrors(isPending: boolean, initial: FieldErrors) {
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>(initial);

  /**
  Clears on input, never on blur, and never re-validates while typing.
  */
  // Equivalent, same constant-array case as the others. A block pair
  // rather than `next-line`, because the mutant's line begins with `}` and
  // a `next-line` directive does not attach to one.
  // Stryker disable ArrayDeclaration
  const clearField = useCallback((name: string) => {
    setFieldErrors((previous) => {
      return previous[name] === undefined
        ? previous
        : Object.fromEntries(
            Object.entries(previous).filter(([key]) => key !== name),
          );
    });
  }, []);
  // Stryker restore ArrayDeclaration

  /**
  Spread onto the control: invalid state, description, and readOnly.
  */
  const field = useCallback(
    (name: string, id: string = name): FieldProps => ({
      name,
      readOnly: isPending,
      "aria-invalid": fieldErrors[name] === undefined ? undefined : true,
      "aria-describedby":
        fieldErrors[name] === undefined ? undefined : messageIdFor(id),
      onInput: () => {
        clearField(name);
      },
    }),
    [isPending, fieldErrors, clearField],
  );

  /**
   * One field's sentence, from a check the form runs itself: F's link on
   * blur (round 43 #93). A check that passes clears it.
   *
   * Not memoised: only an event handler calls it, so its identity is
   * nobody's dependency, and `[clearField]` was a list no test could tell
   * from `[]` since `clearField` never changes.
   */
  function markField(name: string, message: string | undefined) {
    if (message === undefined) clearField(name);
    else setFieldErrors((previous) => ({ ...previous, [name]: message }));
  }

  return { fieldErrors, setFieldErrors, field, markField };
}

/**
 * The form's one status sentence, and the failure sentence the runner's
 * next input inside the form takes away (R-179).
 *
 * A failure's sentence is said once and then sits in the region, so in
 * browse mode a screen reader met one error two or three times. The
 * owner's call is that it goes on the first input after the error, inside
 * this form, silently: no focus move, and nothing said about the clearing.
 * The field's own message and the summary stay until the field is fixed
 * or the form is sent again; only this sentence goes. A success, or a
 * sentence another control borrows the region for (`announce`), is not a
 * failure and stays.
 *
 * Which sentence is the failure's is held beside the sentence rather than
 * as a flag, so nothing that sets the region has to remember to lower one:
 * the listener is held exactly while the region says the failure.
 * Any input whose path runs through the form clears it, so a control not
 * wired through `field()` — a toggle, a select — clears it as well.
 *
 * **Heard on `window`, not on the form**, and this is load-bearing. A
 * browser runs microtasks between one listener and the next, so a state
 * update from a listener on the form re-rendered before React's own
 * handler, which sits higher up, had read the keystroke: the controlled
 * input was put back to its old value and the typing was lost (O0's
 * second handle, in Chromium only — happy-dom dispatches without that
 * checkpoint). `window` is the last stop on the way up, after React's root.
 */
function useStatus(formRef: RefObject<HTMLFormElement | null>) {
  const [status, setStatus] = useState("");
  const [failureSaid, setFailureSaid] = useState<string | undefined>();
  const isSayingFailure = status === failureSaid;

  useEffect(() => {
    if (!isSayingFailure) return;
    const clear = (event: Event) => {
      const path = event.composedPath();
      if (path.some((target) => Object.is(target, formRef.current))) {
        setStatus("");
      }
    };
    globalThis.addEventListener("input", clear);
    return () => {
      globalThis.removeEventListener("input", clear);
    };
  }, [isSayingFailure, formRef]);

  return { status, setStatus, setFailureSaid, isSayingFailure };
}

/**
 * The failure as its band draws it: heard while the status region says it
 * (#1123). Field by field: a failure is a plain object today, and a spread
 * would drop the `message` of one that is ever an Error.
 */
function heardAs(
  failure: FormFailure | undefined,
  isHeard: boolean,
): FormFailure | undefined {
  return failure === undefined
    ? undefined
    : { kind: failure.kind, message: failure.message, isHeard };
}

export function useFormSubmit<TSchema extends z.ZodType, TResult>({
  schema,
  action,
  onSuccess,
  successMessage,
  labels,
  refusal,
  confirmTrigger,
  initialErrors = {},
  carry,
}: UseFormSubmitOptions<TSchema, TResult>) {
  const [pending, setPending] = useState(false);
  const { fieldErrors, setFieldErrors, field, markField } = useFieldErrors(
    pending,
    initialErrors,
  );
  const [failure, setFailure] = useState<FormFailure | undefined>();
  const formRef = useRef<HTMLFormElement>(null);
  const { status, setStatus, setFailureSaid, isSayingFailure } =
    useStatus(formRef);
  const summaryRef = useRef<HTMLDivElement>(null);
  const retryRef = useRef<HTMLButtonElement>(null);
  const inFlight = useRef(false);
  const lastValues = useRef<unknown>(undefined);
  const { terms: answerTermsRefusal, unconfirmed: answerUnconfirmed } =
    useRefusalAnswers();
  const answerLapse = useSessionLapse();

  // Two equivalent mutants in here. `formRef.current` is null only before
  // the form has mounted, and nothing can call `focusField` until it has —
  // the chain is the compiler's, because a ref is typed nullable whatever
  // the lifecycle says. And stryker's replacement for an empty dependency
  // array is a constant array, which is exactly as stable as `[]`, so the
  // callback keeps its identity either way.
  // Stryker disable OptionalChaining,ArrayDeclaration
  const focusField = useCallback((name: string) => {
    formRef.current
      ?.querySelector<HTMLElement>(`[name="${CSS.escape(name)}"]`)
      // No `{ preventScroll: false }`: that is the default, so passing it
      // was an object no input could distinguish from an absent one.
      ?.focus();
  }, []);
  // Stryker restore OptionalChaining,ArrayDeclaration

  // A form that opens with an error lands on it, once (round 43 #93).
  const openedOn = Object.keys(initialErrors)[0];
  useEffect(() => {
    if (openedOn !== undefined) focusField(openedOn);
  }, [openedOn, focusField]);

  /**
  Announce, then move. Never move without announcing.
  */
  const land = useCallback(
    (errors: FieldErrors) => {
      // No `setFailure(undefined)` here: `submit` clears it on entry, and
      // every path into `land` comes through `submit`. The second call was
      // a statement nothing could observe.
      const names = Object.keys(errors);
      setFieldErrors(errors);
      const sentence =
        names.length === 1
          ? "Nothing saved. One field needs a fix."
          : `Nothing saved. ${String(names.length)} fields need a fix.`;
      setStatus(sentence);
      setFailureSaid(sentence);
      // One error focuses its field; two or more focus the summary, which
      // is the only thing that lists them all.
      const only = names.length === 1 ? names[0] : undefined;
      // Equivalent, and only since the caller stopped passing empty
      // error sets: `only === undefined` now means two or more, which is
      // exactly when the summary renders — so the ref is populated
      // whenever this line runs. The chain narrows a nullable ref for the
      // compiler and nothing else. The dependency array below is the same
      // constant-array case as `focusField`.
      // Stryker disable OptionalChaining,ArrayDeclaration
      globalThis.setTimeout(() => {
        if (only === undefined) summaryRef.current?.focus();
        else focusField(only);
      }, DURATION.instant);
    },
    [focusField, setStatus, setFailureSaid],
  );
  // Stryker restore OptionalChaining,ArrayDeclaration

  const submit = useCallback(
    async (values: unknown) => {
      // Double-submit dies here, not on a `disabled` attribute — a disabled
      // button drops focus and stops announcing (§5).
      if (inFlight.current) return;
      inFlight.current = true;
      lastValues.current = values;
      setFailure(undefined);
      setStatus("");

      // Courtesy pre-check, on submit only. The server check always runs;
      // this saves a round trip and is not a live critic.
      const pre = schema.safeParse(values);
      if (!pre.success) {
        inFlight.current = false;
        land(toFieldErrors(pre.error.issues));
        return;
      }

      setPending(true);
      try {
        const result = await action(pre.data);
        if (refusal?.matches(result) === true) {
          refusal.answer(result);
          // The status was emptied when the submit began.
          setStatus(refusal.said?.(result) ?? "");
          return;
        }
        setFieldErrors({});
        setStatus(
          typeof successMessage === "string"
            ? successMessage
            : successMessage(result),
        );
        // Announce, then move — see `announced` above (R-44). Still
        // pending, guard held, until `onSuccess` settles (#1254): one that
        // navigates hands back the navigation, and the form unmounts with
        // its button still working; one that stays settles at once, and
        // the `finally` brings the form to rest. A press meanwhile is
        // dropped, as any press is while the button says it is working.
        await announced();
        await onSuccess?.(result);
      } catch (error: unknown) {
        // Both halves of "this is not something to mark a field with":
        // an error that carries no issues at all, and one whose issues
        // name no field. The second used to reach `land` with nothing in
        // it and announce "Nothing saved. 0 fields need a fix." — a
        // sentence pointing at a fix that is nowhere on screen.
        const named = drawnFieldErrors(
          zodIssuesOf(error),
          formRef.current,
          labels,
        );
        if (Object.keys(named).length === 0) {
          const classified = classifyFailure(error);
          setFieldErrors({});
          // A stale tab behind on the terms (D-96), or an address not
          // confirmed yet (D-113): the root's answer, with nothing
          // announced and no band. The form stays as it was, ready to send
          // again. A form's refused call is always a save (D-102). A
          // carrying form's lapsed session goes to log-in (Au7).
          const answers = {
            terms: answerTermsRefusal,
            unconfirmed: answerUnconfirmed,
            session: carryAway(answerLapse, carry),
          };
          if (
            didAnswerRefusal(classified.kind, answers, confirmTrigger, true)
          ) {
            return;
          }
          setFailure(classified);
          const sentence = `Nothing saved. ${classified.message}`;
          setStatus(sentence);
          setFailureSaid(sentence);
          globalThis.setTimeout(() => {
            retryRef.current?.focus();
          }, DURATION.instant);
        } else {
          land(named);
        }
      } finally {
        setPending(false);
        inFlight.current = false;
      }
    },
    // Equivalent: stryker's replacement dependency array is a constant, so
    // the callback is exactly as stable as this list makes it.
    // Stryker disable next-line ArrayDeclaration
    [
      schema,
      action,
      onSuccess,
      successMessage,
      land,
      refusal,
      setStatus,
      setFailureSaid,
      answerTermsRefusal,
      answerUnconfirmed,
      confirmTrigger,
      answerLapse,
      carry,
    ],
  );

  const heardFailure = heardAs(failure, isSayingFailure);

  const summaryRows: SummaryRow[] = Object.entries(fieldErrors).map(
    ([name, message]) => ({ name, label: labels?.[name] ?? name, message }),
  );

  return {
    formRef,
    submit,
    /**
     * Put a sentence in the screen's status region.
     *
     * **The screen's, not the form's** — Accessibility Contract rule 08 is
     * *"one `role="status"` region per screen"*, and `FormStatus` is the
     * one this form already mounts. The verdict screen had two: the form's,
     * and a second `aria-live` paragraph inside `PhotoBlur` for W3's three
     * face-sentences. Two regions firing means one of them is lost, which
     * is the failure the contract's "never twice" is about.
     *
     * So a non-form announcement borrows the form's region rather than
     * opening its own, and it travels as a prop the way every other piece
     * of behaviour does here. `submit` clears the region on entry, so a
     * blur sentence never outlives the save it preceded.
     */
    announce: setStatus,
    pending,
    fieldErrors,
    failure: heardFailure,
    status,
    summaryRows,
    summaryRef,
    retryRef,
    field,
    markField,
    focusField,
    retry: () => {
      // Equivalent: `retry` is only reachable from the failure band, and
      // the band only renders after a submit that recorded its values. The
      // guard narrows `unknown` for the compiler — there is no state in
      // which a user can reach this with nothing to resend.
      // Stryker disable next-line ConditionalExpression
      if (lastValues.current !== undefined) void submit(lastValues.current);
    },
  };
}

/**
 * The part of `useFormSubmit`'s result a form *shell* needs — everything
 * that renders the contract's scaffolding (status region, error summary,
 * failure band, submit button) and nothing that belongs to a particular
 * field.
 *
 * `AuthPage` took these as nine separate props and both auth routes
 * forwarded all nine, which is the whole of what a clone detector saw
 * there. One prop instead.
 *
 * **Derived, not restated.** `Pick<ReturnType<typeof useFormSubmit>, …>`
 * reads the shape off the hook, so a field that changes type cannot leave
 * a hand-written copy behind disagreeing with it in silence (CLAUDE.md,
 * "derive, don't mirror"). The picked members are the ones that do not
 * mention either type parameter, so instantiating the generic at its
 * constraints to read them is sound — `submit` is deliberately not among
 * them.
 */
export type FormShell = Pick<
  ReturnType<typeof useFormSubmit>,
  | "formRef"
  | "pending"
  | "failure"
  | "status"
  | "summaryRows"
  | "summaryRef"
  | "retryRef"
  | "focusField"
  | "retry"
>;
