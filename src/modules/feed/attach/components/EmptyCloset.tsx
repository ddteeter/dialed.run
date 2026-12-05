import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX, ReactNode } from "react";

import { Mono, Sheet } from "../../../../ui";
import { CATEGORY_CHIP_CLASS } from "./KitPicker";

/**
 * F, as the route draws it in A2's sheet: handed the call to make once a
 * piece is saved, with its id. A render slot, because this module may not
 * reach the closet's.
 */
export type RenderAddPiece = (onAdded: (itemId: string) => void) => ReactNode;

/**
 * F's name, the sheet's title and the chip's words (the owner, 2026-12-05:
 * as the closet's add tile and F's heading say it).
 */
const ADD_A_PIECE = "Add a piece";

/**
 * A2 with an empty closet (Round 22 Coverage, #1106): "A runner with an
 * empty closet gets + ADD A GARMENT only, which opens F in a sheet and
 * returns here." The one chip, drawn as the category chips are, opens F in
 * a sheet; a save closes it, reads the closet again, and picks the piece.
 */
export function EmptyCloset({
  renderAddPiece,
  onAdded,
}: Readonly<{
  renderAddPiece: RenderAddPiece;
  /**
  Pick the saved piece, as a tap on its tile would.
  */
  onAdded: (itemId: string) => void;
}>): JSX.Element {
  const router = useRouter();
  const [isAdding, setIsAdding] = useState(false);

  async function added(itemId: string): Promise<void> {
    setIsAdding(false);
    onAdded(itemId);
    // The context, with the new piece in its group.
    await router.invalidate();
  }

  return (
    <section
      data-slot="closet-picker"
      data-state="empty"
      aria-labelledby="closet-picker-heading"
      className="flex flex-col gap-3"
    >
      {/* No suggestion can come from an empty closet, so no "Or". */}
      <h2 id="closet-picker-heading" className="m-0 text-muted">
        <Mono step="xs">From the closet</Mono>
      </h2>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => {
            setIsAdding(true);
          }}
          className={`target ${CATEGORY_CHIP_CLASS.resting}`}
        >
          <Mono step="xs">+ {ADD_A_PIECE}</Mono>
        </button>
      </div>
      <Sheet
        open={isAdding}
        onClose={() => {
          setIsAdding(false);
        }}
        label={ADD_A_PIECE}
      >
        {/* Mounted only while open, so each add starts at the paste. */}
        {isAdding
          ? renderAddPiece((itemId) => {
              void added(itemId);
            })
          : undefined}
      </Sheet>
    </section>
  );
}
