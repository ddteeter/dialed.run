import { useState } from "react";
import type { ComponentProps, JSX, ReactNode } from "react";

import { focusOnMount, Mono, SECONDARY_PILL } from "../../../ui";
import { NamePieces } from "./NamePieces";

/**
"Add by hand", and the step's Skip or Next: the secondary pill, at the 44px target.
*/
function secondaryClass() {
  const classes = `target ${SECONDARY_PILL}`;
  return classes;
}

/**
 * P2.5, led by bulk paste (Design 390.5; Round 67's 393 and 394): the
 * paste box and its drafts first, since pasting is how a closet is
 * seeded, then "Add by hand", then the step's way on.
 *
 * - **"Add by hand" opens the naming list in place** (393): under the
 *   paste and its drafts, below the kicker OR NAME THEM. The button goes,
 *   and focus moves to the list's first control, "Name it" on its first
 *   piece.
 * - **The step always shows** (394). With nothing to name there is no
 *   "Add by hand", and nothing in its place.
 * - **One way on** (394): Skip holds the secondary slot and reads "Next"
 *   once a draft exists; the primary on the step is the paste's "Read
 *   links". The naming list, once open, shares it (a guess under 393).
 *   Never a gate (rule 04): it is live from the start, and the step can
 *   be left while drafts read (390.5).
 *
 * The paste is handed in as `bulk`, which reports how many drafts there
 * are as they change: it is the closet's, and onboarding reaches no
 * other module's component.
 */
export function PasteFirst({
  bulk,
  initialDrafts,
  naming,
  onDone,
}: Readonly<{
  bulk: (onDrafts: (count: number) => void) => ReactNode;
  /**
  The drafts the page loaded with, so Next shows from the first paint.
  */
  initialDrafts: number;
  naming: ComponentProps<typeof NamePieces>;
  /**
  Skip and Next both land on P3 (rule 06).
  */
  onDone: () => void;
}>): JSX.Element {
  const [drafts, setDrafts] = useState(initialDrafts);
  const hasNaming = naming.offer.items.length > 0;
  return (
    <div className="flex flex-col gap-6">
      {bulk(setDrafts)}
      {hasNaming && <ByHand naming={naming} />}
      <button type="button" className={secondaryClass()} onClick={onDone}>
        {drafts > 0 ? "Next" : "Skip for now"}
      </button>
    </div>
  );
}

/**
 * "Add by hand", which gives way to the naming list under OR NAME THEM
 * and hands focus to its first control.
 */
function ByHand({
  naming,
}: Readonly<{ naming: ComponentProps<typeof NamePieces> }>): JSX.Element {
  const [isOpen, setIsOpen] = useState(false);
  if (!isOpen) {
    return (
      <button
        type="button"
        className={secondaryClass()}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        Add by hand
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-3">
      {/* A heading, drawn as the kicker it was: the second way in is what
          moving by heading should reach (#1638 A58; EntryDetail's Kit). */}
      <h2 className="m-0">
        <Mono step="xs">Or name them</Mono>
      </h2>
      <NamePieces {...naming} firstRef={focusOnMount} />
    </div>
  );
}
