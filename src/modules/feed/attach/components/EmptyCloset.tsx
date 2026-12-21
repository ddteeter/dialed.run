import { useRouter } from "@tanstack/react-router";
import { useState } from "react";
import type { JSX, ReactNode } from "react";

import { Mono } from "../../../../ui";
import { CATEGORY_CHIP_CLASS } from "./KitPicker";

/**
 * F in its sheet, as the route draws it: open or not, and the two ways it
 * closes, the second with the saved piece's id. A render slot, because
 * this module may not reach the closet's.
 */
export type RenderAddPiece = (
  sheet: Readonly<{
    open: boolean;
    onClose: () => void;
    onAdded: (itemId: string) => void;
  }>,
) => ReactNode;

/**
 * The chip's words (the owner, 2026-12-05: as the closet's add tile and
 * F's heading say it). The "+" before them is drawn only, as the closet's
 * tile draws its glyph: heard "Add a piece" (#1634 A37).
 */
function addAPiece() {
  return "Add a piece";
}

/**
 * A2 with an empty closet (Round 22 Coverage, #1106): "A runner with an
 * empty closet gets + ADD A GARMENT only, which opens F in a sheet and
 * returns here." The one chip, drawn as the category chips are, opens F in
 * the route's sheet; a save closes it, reads the closet again, and picks
 * the piece.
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
          <Mono step="xs">
            <span aria-hidden="true">+ </span>
            {addAPiece()}
          </Mono>
        </button>
      </div>
      {renderAddPiece({
        open: isAdding,
        onClose: () => {
          setIsAdding(false);
        },
        onAdded: (itemId) => {
          void added(itemId);
        },
      })}
    </section>
  );
}
