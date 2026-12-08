import { useCallback, useState } from "react";
import type { JSX, ReactNode } from "react";

import { PASSWORD_MIN_LENGTH } from "../lib/contracts";
import { FormField, labelIdFor } from "./form";
import { describedByFor } from "./use-form-submit";
import type { FieldProps } from "./use-form-submit";

/**
 * The password field: the Form Contract's field with a Show control
 * inside the box (Au1–Au7 all draw it), and every "Current password"
 * on Settings › Account (P1-02).
 *
 * `FormField` rather than `TextField` because the box holds two things;
 * every attribute `TextField` would have set is set here from the same
 * `field()` helper, which is the part a hand-rolled field loses.
 *
 * `focusOnArrival` is Au7's *"focus in Password"*: the email is already
 * there, so the password is the one thing left to type.
 */
export function PasswordField({
  name = "password",
  label,
  value,
  onChange,
  field,
  error,
  hint,
  autoComplete,
  focusOnArrival = false,
  describedBy,
  labelEnd,
}: Readonly<{
  /**
   * The field's name and id: `password` everywhere but Change password,
   * which asks for the current one too (ACC-7).
   */
  name?: string | undefined;
  label: string;
  value: string;
  onChange: (value: string) => void;
  field: (name: string) => FieldProps;
  error?: string | undefined;
  hint?: string | undefined;
  autoComplete: "current-password" | "new-password";
  focusOnArrival?: boolean | undefined;
  /**
   * The id of a sentence elsewhere on the page that the field should be
   * read with, after its own: Au7's notice, which arrival focus skips.
   */
  describedBy?: string | undefined;
  /**
  A link at the label row's right: log-in's "Forgot it?" (A-06).
  */
  labelEnd?: ReactNode;
}>): JSX.Element {
  const [isShown, setIsShown] = useState(false);
  // Arrival is once. An inline callback ref here was a new function on
  // every render, so React re-ran it on every keystroke anywhere on the
  // page and pulled the cursor out of Email into Password mid-word. Held
  // stable, React calls it when the input mounts (and hands it `null` on
  // the way out) — and again only if `focusOnArrival` itself changes.
  const focusOnArrivalRef = useCallback(
    (node: HTMLInputElement | null) => {
      if (focusOnArrival) node?.focus();
    },
    [focusOnArrival],
  );

  return (
    <FormField
      name={name}
      label={label}
      error={error}
      hint={hint}
      labelEnd={labelEnd}
    >
      <input
        {...field(name)}
        // Whichever of its own hint and message is showing, then the
        // page's sentence.
        aria-describedby={describedByFor(name, { hint, error }, describedBy)}
        ref={focusOnArrivalRef}
        id={name}
        type={isShown ? "text" : "password"}
        autoComplete={autoComplete}
        value={value}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="w-full border-none bg-transparent"
      />
      {/* The 44px target must not grow the box (task 126 PR B: it made
            the field 70 tall against a text field's 50). The box has no
            vertical padding (plan 161, step 6), so `self-stretch` makes the
            toggle's own box the full 48 inside the border, and
            `min-h-field` holds the box at 50. The hit area is
            the element itself, at least 44 each way (Accessibility 03:
            "pad the target, not the glyph"), with no pseudo-element. */}
      <button
        type="button"
        aria-controls={name}
        // Read with the field it shows: "Show, Password" in a buttons
        // list, where `aria-controls` is not spoken (#1637 A18).
        aria-describedby={labelIdFor(name)}
        onClick={() => {
          setIsShown((shown) => !shown);
        }}
        className="target shrink-0 cursor-pointer self-stretch border-none bg-transparent p-0 text-small font-semibold text-ink"
      >
        {/* The visible word and nothing more (R57·255): the name holds
            only what is on screen; the label it is described by says
            which field it shows. */}
        {isShown ? "Hide" : "Show"}
      </button>
    </FormField>
  );
}

/**
 * A password being set — sign-up's floor, said as its hint (round 26 #18:
 * "At least 10 characters."). Reset and Change password both ask for one.
 */
export function NewPasswordField({
  value,
  onChange,
  field,
  error,
}: Readonly<{
  value: string;
  onChange: (value: string) => void;
  field: (name: string) => FieldProps;
  error?: string | undefined;
}>): JSX.Element {
  return (
    <PasswordField
      label="New password"
      autoComplete="new-password"
      value={value}
      onChange={onChange}
      field={field}
      error={error}
      hint={`At least ${String(PASSWORD_MIN_LENGTH)} characters.`}
    />
  );
}
