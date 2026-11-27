/**
 * The pieces the Call may choose: the runner's closet as it is now
 * (design sprint-a7). Read through closet's door, so a piece's group and
 * estimate are the ones the closet shows: the stored range, else the
 * thermal tables' guess from the garment's attributes with its product's
 * defaults merged in.
 *
 * `listItems` leaves retired pieces out unless asked, which is what the
 * contract wants: a retired piece is history, never a pick. It also reads
 * each piece's record, which the Call has no use for (QUESTIONS.md, A7
 * Q4).
 */
import type { coreDb } from "../../../env";
import { listItems } from "../../closet";
import type { ClosetPiece } from "../contract";

type CoreDb = ReturnType<typeof coreDb>;

export async function closetOf(
  db: CoreDb,
  runnerId: string,
): Promise<ClosetPiece[]> {
  const { items } = await listItems(db, runnerId);
  return items.map((view) => ({
    pieceId: view.item.id,
    group: view.uiGroup,
    estimate: view.tempRange,
  }));
}
