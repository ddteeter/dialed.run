import { useId, useRef, useState } from "react";
import type { JSX } from "react";

import { THEME_CHOICES } from "../lib/contracts";
import type { ThemeChoice } from "../lib/contracts";
import { applyTheme } from "../lib/browser/theme";
import { ChoiceList, FailureBand } from "./form";
import { useLoadedState } from "./loaded-state";
import type { FieldProps } from "./use-form-submit";

/**
 * U1 › Display › Theme (R48·133, design 185).
 *
 * "Three-way segmented control, a radiogroup with arrow keys (three short
 * options, so not the 104 select): SYSTEM / LIGHT / DARK. Changes the page
 * at once and saves at once, with no Save." So the group is
 * `ChoiceList`'s joined segmented track (#672 F-05) — native radios, which
 * is where the arrow keys come from — and a change puts the theme on the
 * page before it asks the server anything. The words are MONO.sm capitals
 * like every name label (R54·166.5, after R50·143.3's xs); `THEME_LABELS`
 * stays sentence case, which is what a screen reader says (round 52's
 * Theme row).
 *
 * "If saving fails, the page keeps the theme and the row's message band
 * shows 'Couldn't save. This device will keep it.'" It keeps it because
 * the device already has it (`applyTheme` cached it), so the failure is
 * about the account alone, and Try again sends the same choice.
 *
 * **Saves run one after another**, so a quick System → Dark → Light ends
 * with Light stored: two requests in flight could land in either order.
 */
export const THEME_LABELS: Readonly<Record<ThemeChoice, string>> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

/**
The row's title and the group's name: one word, written once.
*/
const THEME_LEGEND = "Theme";

export const THEME_SAVE_KICKER = "Couldn't save.";
export const THEME_SAVE_MESSAGE = "This device will keep it.";

type SaveTheme = (input: { data: { theme: ThemeChoice } }) => Promise<unknown>;

/**
 * The one chain every save joins, and whether the latest one failed.
 *
 * A new choice clears the band at once: it is about a save the runner has
 * moved past. A failure is shown only for the latest save, so an older one
 * failing while a newer is still in flight says nothing. Saves are told
 * apart by a token, not by their theme: Dark, Light, Dark again is three
 * saves, and the first Dark's failure is not the third's. Each save holds
 * a token of its own, and only the latest token's failure is shown.
 */
function useThemeSave(save: SaveTheme): {
  failed: boolean;
  store: (theme: ThemeChoice) => void;
} {
  const [failed, setFailed] = useState(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const latest = useRef<object | undefined>(undefined);
  const store = (theme: ThemeChoice): void => {
    // A fresh token per save, compared by identity.
    const attempt = {};
    latest.current = attempt;
    setFailed(false);
    const previous = chain.current;
    chain.current = (async () => {
      await previous;
      try {
        await save({ data: { theme } });
      } catch {
        if (latest.current === attempt) setFailed(true);
      }
    })();
  };
  return { failed, store };
}

/**
 * `field()`'s `onInput` clears a form's stale error as a person types. A
 * choice that saves at once has no form and no stale error to clear.
 */
function ignoreInput(): void {
  // Nothing to clear: the band is the save's, and the next save decides it.
}

export function ThemeSwitch({
  initial,
  save,
}: Readonly<{
  /**
  The account's choice, as the settings page loaded it.
  */
  initial: ThemeChoice;
  save: SaveTheme;
}>): JSX.Element {
  // Follows the choice the page loads (#2285).
  const [choice, setChoice] = useLoadedState(initial);
  const { failed, store } = useThemeSave(save);
  const bandId = useId();
  const field = (name: string): FieldProps => ({
    name,
    readOnly: false,
    "aria-invalid": undefined,
    "aria-describedby": failed ? bandId : undefined,
    onInput: ignoreInput,
  });
  return (
    <div data-part="theme-row" className="flex flex-col gap-2">
      {/* "Theme" is the row's bold title, as every settings row's label
          is (#630 F-05), not a second mono kicker under DISPLAY. Drawn
          here and heard once, from the group's legend. */}
      <span aria-hidden="true" className="text-body font-semibold">
        {THEME_LEGEND}
      </span>
      <ChoiceList
        name="theme"
        legend={THEME_LEGEND}
        isLegendHeading
        options={THEME_CHOICES}
        optionLabels={THEME_LABELS}
        // U1's joined control, not three detached pills, in MONO.sm as
        // every name label is (#672 F-05; R54·166.5).
        optionStep="sm"
        layout="segmented"
        value={choice}
        field={field}
        onChange={(next) => {
          setChoice(next);
          applyTheme(next);
          store(next);
        }}
      />
      {failed ? (
        <div id={bandId}>
          <FailureBand
            kicker={THEME_SAVE_KICKER}
            message={THEME_SAVE_MESSAGE}
            part="control-failure"
            onRetry={() => {
              store(choice);
            }}
          />
        </div>
      ) : undefined}
    </div>
  );
}
