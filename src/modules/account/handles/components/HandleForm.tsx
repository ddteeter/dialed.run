import { useState } from "react";
import type { SyntheticEvent, JSX } from "react";

import type { CarriedForm } from "../../../../lib/carried-form";
import { normalizeUsername, usernameInput } from "../../../../lib/contracts";
import {
  describedByFor,
  FailureBand,
  FormField,
  FormFailureBand,
  FormStatus,
  Spoken,
  SubmitButton,
  useFormSubmit,
  useIdempotencyKey,
} from "../../../../ui";
import { useLoadedState } from "../../../../ui/loaded-state";
import { capRefusal, capSaid, HANDLE_COPY, takenMessage } from "../handle-copy";
import { whileFresh } from "../../../../lib/seen-revision";
import type { HandleClaim } from "../username";

/**
 * The server's refusal, shaped the way `useFormSubmit` lands a field issue:
 * the fix is in the field, so it is the field's yellow and not the form's
 * band ("The server rule arrives through the field (§3)").
 */
class HandleTaken extends Error {
  readonly issues: readonly { path: string[]; message: string }[];

  constructor(message: string) {
    super(message);
    this.issues = [{ path: ["username"], message }];
  }
}

/**
 * The "@" drawn inside the field box, ahead of what is typed — a mark on
 * the control, never part of the value. `normalizeUsername` is what strips
 * one back out if a runner pastes it in.
 */
function AtMark(): JSX.Element {
  return (
    <span aria-hidden="true" className="shrink-0 text-body text-muted">
      @
    </span>
  );
}

/**
 * The field's hint: the rule, said in words (`HANDLE_COPY.rule`), then
 * why it matters unless this is the re-pick, which says the rule alone.
 * Off the settings form it ends on where the handle changes later; the
 * settings form is that place (B-16).
 */
function HandleHint({
  isRuleOnly,
  isSettings,
}: Readonly<{ isRuleOnly: boolean; isSettings: boolean }>): JSX.Element {
  return (
    <>
      <Spoken {...HANDLE_COPY.rule} />
      {isRuleOnly ? undefined : ` ${HANDLE_COPY.ruleReason}`}
      {isRuleOnly || isSettings ? undefined : ` ${HANDLE_COPY.changeLater}`}
    </>
  );
}

/**
 * The claim as the server function takes it: the handle typed, and the
 * one the page showed (`shown`).
 */
export type Claim = (input: {
  data: {
    username: string;
    shown?: string | undefined;
    idempotencyKey: string;
  };
}) => Promise<HandleClaim>;

/**
 * What a claim press carries beyond the handle typed (#1408): its key,
 * resent on a retry and new once a claim lands or the handle is edited,
 * and the handle the runner holds as this form last knew it. That is the
 * page's `shown` until a claim from this form lands; Settings stays
 * mounted after a save, so its next change is held to the handle just
 * saved, until the page shows another.
 */
function useClaimPress(shown: string | undefined) {
  const { idempotencyKey, rotate } = useIdempotencyKey();
  const [landed, setLanded] = useState<
    { from: string | undefined; to: string } | undefined
  >();
  const held =
    landed !== undefined && landed.from === shown ? landed.to : shown;
  return {
    press: (username: string) => ({ username, shown: held, idempotencyKey }),
    claimed: (username: string) => {
      setLanded({ from: shown, to: username });
      rotate();
    },
    edited: rotate,
  };
}

/**
 * The handle field and its one submit — O0 and Settings › Username are
 * this form with different words on the button (round 26 #7: "Settings ›
 * Username uses the same field and rule").
 *
 * **Checked on Next, not while typing**: the schema runs at submit, and
 * the server says taken or not only then. **Lowercased as typed**, so what
 * the runner sees is what is stored. The "@" sits in the box, before the
 * input, and is not part of the value.
 */
export function HandleForm({
  initial = "",
  shown,
  onStale,
  isRuleOnly = false,
  claim,
  submitLabel,
  pendingLabel,
  successMessage,
  onClaimed,
  carry,
}: Readonly<{
  initial?: string | undefined;
  /**
   * The handle the page showed the runner holding, or none for a first
   * pick (#1408): the claim is held to it, so a late duplicate from a tab
   * whose handle has changed since is refused and takes nothing back.
   */
  shown?: string | undefined;
  /**
  Reads the page again when a claim was refused for that.
  */
  onStale?: (() => void) | undefined;
  /**
  The re-pick's shorter hint, the rule alone; O0's and Settings' by default.
  */
  isRuleOnly?: boolean | undefined;
  claim: Claim;
  submitLabel: string;
  pendingLabel: string;
  successMessage: string;
  /**
   * Where the form goes next, handed the handle now held. A prop, because
   * the contract is announce-then-move. It returns the navigation, so the
   * button keeps working until the page has gone (#1254).
   */
  onClaimed?: ((username: string) => void | Promise<void>) | undefined;
  /**
   * Au7's noun, should the session lapse (D-155): Settings › Username is
   * a settings form, O0 is not one of the three and carries the page.
   */
  carry: CarriedForm;
}>): JSX.Element {
  const onSuccess =
    onClaimed ??
    (() => {
      // Settings › Username stays on its page: the status says it saved.
    });
  // Follows the handle the page loads (#2285), as `shown` does.
  const [typed, setTyped] = useLoadedState(initial);
  const press = useClaimPress(shown);
  // The last refused claim; drawn only when it is the cap's.
  const [limited, setLimited] = useState<HandleClaim | undefined>();
  /**
   * Where a claim's answer goes, for a save and the cap's refusal alike:
   * a held handle moves on, and the cap's answer is kept for its band.
   * One handler for both, so neither branch is one the hook never takes.
   */
  function settle(result: HandleClaim): void | Promise<void> {
    if (result.kind === "claimed") {
      press.claimed(result.username);
      return onSuccess(result.username);
    }
    setLimited(result);
  }
  const form = useFormSubmit({
    schema: usernameInput(),
    action: async (values) => {
      setLimited(undefined);
      const result = await whileFresh(
        () => claim({ data: press.press(values.username) }),
        onStale,
      );
      if (result.kind === "taken") {
        throw new HandleTaken(takenMessage(result.username, result.suggestion));
      }
      return result;
    },
    successMessage,
    onSuccess: settle,
    // Past the rename cap or the hour's claims no edit to the field fixes
    // it, so it is the band above Save, not a field error (R60, #820),
    // and nothing is announced as saved.
    refusal: {
      matches: (result) => capRefusal(result) !== undefined,
      // A refusal's answer is not awaited; only a save's move is (#1254).
      answer: (result) => {
        void settle(result);
      },
      said: capSaid,
    },
    carry,
    // No summary labels: the summary appears only for two or more failing
    // fields, and this form has one (SharingForm's reasoning).
    labels: {},
  });

  /**
   * The browser's own submit is prevented and what travels is the typed,
   * lowercased handle — a named handler (rather than an inline `onSubmit`)
   * because `typed` is closed over here and nowhere else needs it.
   */
  function submitTyped(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    void form.submit({ username: typed });
  }

  const error = form.fieldErrors.username;
  const capped = limited === undefined ? undefined : capRefusal(limited);
  const hint = (
    <HandleHint isRuleOnly={isRuleOnly} isSettings={carry === "settings"} />
  );
  const field = form.field("username");

  return (
    <form
      method="post"
      noValidate
      ref={form.formRef}
      className="flex flex-col gap-6"
      onSubmit={submitTyped}
    >
      <FormStatus>{form.status}</FormStatus>
      <FormField
        name="username"
        label={HANDLE_COPY.label}
        hint={hint}
        error={error}
      >
        <AtMark />
        <input
          {...field}
          // Its hint or its message, whichever shows: `field`'s own
          // pointer is only ever that message's id, so it is not passed on.
          aria-describedby={describedByFor("username", { hint, error })}
          id="username"
          type="text"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={typed}
          onChange={(event) => {
            setTyped(normalizeUsername(event.target.value));
            // An edited handle is another press: the first may have
            // landed with its answer lost, and its key would answer this
            // one as claimed.
            press.edited();
          }}
          className="w-full border-none bg-transparent"
        />
      </FormField>
      {/* No Try again: Save is refused again until the date (R60). */}
      {capped === undefined ? undefined : (
        <FailureBand
          kicker={HANDLE_COPY.notChanged}
          message={capped}
          // Said once, by the status region: drawn here too, it was heard
          // twice, the first time before its field (#1637 A25; #1123).
          // Always, not "while the region says it": the band is drawn only
          // after the cap's refusal, which is what put `capSaid` in the
          // region, and the next submit clears both.
          isHeard
        />
      )}
      <FormFailureBand
        failure={form.failure}
        onRetry={form.retry}
        retryRef={form.retryRef}
      />
      {/* Settings › Username saves as every settings form does, with the
          ink pill; O0 is a step of the product flow and keeps the pink
          caps (R54·167.1, D-186). `carry` already says which. */}
      <SubmitButton
        tone={carry === "settings" ? "ink" : "action"}
        label={submitLabel}
        pendingLabel={pendingLabel}
        pending={form.pending}
      />
    </form>
  );
}
