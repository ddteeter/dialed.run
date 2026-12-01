import { useState } from "react";
import type { ComponentProps, JSX, ReactNode } from "react";

import { SECONDARY_PILL } from "../../../ui";
import { NamePieces, NextAndSkip } from "./NamePieces";

/**
"Add by hand": the secondary pill, at the 44px target.
*/
const BY_HAND_CLASS = `target ${SECONDARY_PILL}`;

/**
 * P2.5, led by bulk paste (Design 390.5): the paste box and its drafts
 * first, since pasting is how a closet is seeded, then "Add by hand".
 *
 * - **"Add by hand" opens the naming list in place** (Design 393, #1438,
 *   a guess until Round 67): today's P2.5, naming the tap list's generic
 *   pieces, below the drafts. It brings its own Next and Skip.
 * - **The step always shows, and "Add by hand" only with something to
 *   name** (Design 394, #1439, a guess): a runner whose tap list left no
 *   generic piece still seeds a closet here.
 * - **Never a gate** (rule 04, and 390.5's "the step can be left while
 *   drafts read"): Next and Skip are live from the start.
 *
 * The paste is handed in as `bulk`: it is the closet's, and onboarding
 * reaches no other module's component.
 */
export function PasteFirst({
  bulk,
  naming,
  onDone,
}: Readonly<{
  bulk: ReactNode;
  naming: Omit<ComponentProps<typeof NamePieces>, "onDone">;
  /**
  Next and Skip, which both land on P3 (rule 06).
  */
  onDone: () => void;
}>): JSX.Element {
  const [isByHand, setIsByHand] = useState(false);
  const hasNaming = naming.offer.items.length > 0;
  return (
    <div className="flex flex-col gap-6">
      {bulk}
      {isByHand ? (
        <NamePieces {...naming} onDone={onDone} />
      ) : (
        <>
          {hasNaming && (
            <button
              type="button"
              className={BY_HAND_CLASS}
              onClick={() => {
                setIsByHand(true);
              }}
            >
              Add by hand
            </button>
          )}
          <NextAndSkip onDone={onDone} />
        </>
      )}
    </div>
  );
}
