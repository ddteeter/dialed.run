import { useState } from "react";
import type { JSX } from "react";

import { SECONDARY_PILL, Sheet, useUnconfirmedRefusal } from "../../../ui";
import type { CountInTotalsPress, CountInTotalsState } from "../inputs";
import { useFollowedState } from "./saved-switch";
import { TotalsSwitch } from "./TotalsSwitch";

/**
 * A3's sub-line in the PRIVATE state (D-108 E; round 32, frame 2a), in the
 * board's words:
 *
 * - **Unconfirmed**, round 27's line, which "takes precedence when it
 *   applies": an unconfirmed runner's run saves private (D-50), and it
 *   counts in no total either (D-108 C), so no totals sentence and no
 *   Change (round 38 #64, follow-up (a)). "Confirm your email" opens the
 *   app's one confirm-email sheet, led by the share switch's sentence.
 * - **Counted**, the disclosure, with Change.
 * - **Opted out**, the board's "just 'Only you see this run.'", now
 *   "Other runners won't see this run." (owner, D-121: private means not
 *   shown to other runners or the public; design deltas item 64). "Won't"
 *   because the run is not saved yet: the line is a promise about what
 *   happens to it. The review bands say "can't" of something already
 *   there and hidden, and the export "don't" of the rule; all three name
 *   the same audience, other runners.
 *
 * **Change opens Settings › Privacy as a sheet** (round 38 #61a/b: one
 * name for the place, on U1's row, the sub-page and this sheet), over the form rather
 * than in place of it, so the verdict, chips and tags being picked are
 * never unmounted — "returns to the form with its values kept". The sheet
 * holds the totals switch alone: the sharing default is a form of its own,
 * and a form cannot sit inside A3's.
 */
export function confirmLink() {
  return "Confirm your email";
}
function privateUnconfirmedRest() {
  return " to share. This run saves private.";
}
export function privateUnconfirmed() {
  return `${confirmLink()}${privateUnconfirmedRest()}`;
}
export function privateNotShown() {
  return "Other runners won't see this run.";
}
export function privateCounted() {
  return "Its kit and verdict still count, anonymously, in the guides.";
}
/**
Change's name: what it changes, which "Change" alone does not say.
*/
export function changeName() {
  return "Change whether runs count in the guides";
}

/**
The share switch's sub-line, set as A3's shared line is.
*/
function line() {
  return "text-small text-muted";
}

/**
 * A press inside the line, Change or "Confirm your email": ink, semibold
 * and underlined, a button set as running text. A full 44 target with its
 * box pulled back to the line (`-my-3.5`: 44 less 28 is under one
 * TYPE.small line), so a two-line sentence keeps its own spacing rather
 * than opening a gap around the line Change sits on (D2-06).
 */
function inLineButton() {
  return "target -my-3.5 cursor-pointer border-none bg-transparent p-0 text-small font-semibold text-ink underline underline-offset-4";
}

/**
 * A3's hold on the totals switch: its value and revision as A3 loaded
 * them (design 321, #1403), its save, and the page's re-read after a
 * press the switch had moved on from.
 */
export interface TotalsHold {
  countInTotals: boolean;
  revision: number;
  save: (input: { data: CountInTotalsPress }) => Promise<CountInTotalsState>;
  onStale?: (() => void) | undefined;
}

export function PrivateRunLine({
  hintId,
  isVerified,
  totals,
}: Readonly<{
  /**
   * The id A3's switch is described by. The line carries it and the sheet
   * sits beside it, so the switch's description is the sentence and never
   * the sheet's contents.
   */
  hintId: string;
  isVerified: boolean;
  totals: TotalsHold;
}>): JSX.Element {
  // A3 read again (after a refused press) brings the stored value; the
  // switch follows the revision that came with it on its own.
  const [isCounted, setIsCounted] = useFollowedState(
    totals.countInTotals,
    totals.revision,
  );
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const askToConfirm = useUnconfirmedRefusal();

  if (!isVerified) {
    // With no answer above (a render without the root) there is no sheet
    // to open, so the words stand as text rather than a press that does
    // nothing.
    return (
      <span id={hintId} className={line()}>
        {askToConfirm === undefined ? (
          confirmLink()
        ) : (
          <button
            type="button"
            onClick={() => {
              askToConfirm("share");
            }}
            className={inLineButton()}
          >
            {confirmLink()}
          </button>
        )}
        {privateUnconfirmedRest()}
      </span>
    );
  }
  return (
    <>
      {/* The id is on the sentences alone: Change sits beside them, so a
          description that names the line is never "… Change". */}
      <span className={line()}>
        <span id={hintId}>
          {isCounted
            ? `${privateNotShown()} ${privateCounted()}`
            : privateNotShown()}
        </span>
        {isCounted ? (
          <>
            {" "}
            <button
              type="button"
              // "Change" first, as drawn, then what it changes: the sheet
              // it opens holds the anonymous-totals switch alone.
              aria-label={changeName()}
              onClick={() => {
                setIsSheetOpen(true);
              }}
              className={inLineButton()}
            >
              Change
            </button>
          </>
        ) : undefined}
      </span>
      <Sheet
        open={isSheetOpen}
        onClose={() => {
          setIsSheetOpen(false);
        }}
        label="Privacy"
      >
        <div className="flex flex-col gap-6">
          <TotalsSwitch
            initial={isCounted}
            initialRevision={totals.revision}
            // The sheet opens only from Change, which only a confirmed
            // runner's line has.
            isVerified
            save={totals.save}
            onSaved={setIsCounted}
            onStale={totals.onStale}
          />
          <button
            type="button"
            onClick={() => {
              setIsSheetOpen(false);
            }}
            className={`target ${SECONDARY_PILL}`}
          >
            Done
          </button>
        </div>
      </Sheet>
    </>
  );
}
