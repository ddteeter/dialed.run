import type { JSX } from "react";

import { Sheet } from "../../../ui";
import type { ViewerZone } from "../../../lib/dates";
import type { TempUnit } from "../../../lib/contracts";
import { AddPiece, type AddPieceProps } from "./AddPiece";

/**
 * F's heading (Design 390.1), here the sheet's title.
 */
const HEADING = "Add a piece";

export interface AddPieceSheetState {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onAdded: (itemId: string) => void;
}

/**
 * F laid in a sheet over another screen (A2 with an empty closet, Round 22
 * Coverage, #1106): the closet's add, in the closet's words, with no
 * heading, back link, bell or rail of its own. The sheet's title is F's
 * heading, so the h1 scans do not follow into this file
 * (`test/architecture/headings.ts`); `test/closet/add-piece.dom.test.tsx`
 * asserts it draws none.
 */
export function AddPieceInSheet({
  sheet,
  actions,
  zone,
  tempUnit,
}: Readonly<{
  /**
   * Whether it is open, and the two ways it closes: the ✕ or Escape, and
   * a save, with the saved piece's id.
   */
  sheet: AddPieceSheetState;
  /**
   * The paste's read and poll, the save, the brand lookup and the photo's
   * writes, as the server functions' own shapes.
   */
  actions: Pick<AddPieceProps, "read" | "poll"> & {
    save: AddPieceProps["form"]["save"];
    change: AddPieceProps["form"]["change"];
    searchBrands: AddPieceProps["form"]["searchBrands"];
    photo: AddPieceProps["form"]["photo"];
  };
  zone: ViewerZone;
  tempUnit: TempUnit;
}>): JSX.Element {
  return (
    <Sheet open={sheet.open} onClose={sheet.onClose} label={HEADING}>
      {/* Mounted only while open, so each add starts at the paste. */}
      {sheet.open ? (
        <AddPiece
          read={actions.read}
          poll={actions.poll}
          zone={zone}
          form={{
            heading: HEADING,
            isInSheet: true,
            tempUnit,
            save: actions.save,
            change: actions.change,
            onSaved: (created) => {
              sheet.onAdded(created.id);
              return Promise.resolve();
            },
            searchBrands: actions.searchBrands,
            submitLabel: "Add to closet",
            pendingLabel: "Adding",
            successMessage: "Added to your closet.",
            photo: actions.photo,
          }}
        />
      ) : undefined}
    </Sheet>
  );
}
