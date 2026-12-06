/**
 * The closet's pieces as the Call reads them (#1168, design 344): each
 * current piece with the group and working range the closet shows and the
 * name the closet grid gives it, and no record, so no read of the
 * runner's history.
 */
import type { drizzle } from "drizzle-orm/d1";

import type { UiGroup } from "../../../lib/contracts";
import type { TempRange } from "../../../lib/contracts/thermal";
import { garmentLabel } from "../../../lib/garment-label";
import { getProductAttributeDefaultsBulk } from "../../products";
import {
  closetRows,
  defaultsOfRow,
  linkedProductIdsOf,
  toItemView,
} from "../service";

type Db = ReturnType<typeof drizzle>;

/**
 * A current piece: its id, the group and working range the closet shows,
 * and the name the closet grid gives it. Product names are user-generated:
 * the label is for this runner's own screen, never kept.
 */
export interface PieceAtHand {
  id: string;
  group: UiGroup;
  range: TempRange | undefined;
  label: string;
}

/**
 * The runner's current pieces in the order they were added, each with its
 * product's defaults merged in as the closet does. Retired pieces are left
 * out. One read of the garments, one of the linked products' defaults
 * (none when nothing is linked).
 */
export async function piecesOf(db: Db, userId: string): Promise<PieceAtHand[]> {
  const rows = await closetRows(db, userId, {});
  const defaultsByProduct = await getProductAttributeDefaultsBulk(
    db,
    linkedProductIdsOf(rows),
  );
  return rows.map((row) => {
    const view = toItemView(
      row,
      defaultsOfRow(defaultsByProduct, row),
      undefined,
    );
    return {
      id: row.id,
      group: view.uiGroup,
      range: view.tempRange,
      label: garmentLabel({
        name: row.name,
        brand: row.brand,
        isGeneric: view.isGeneric,
      }),
    };
  });
}
