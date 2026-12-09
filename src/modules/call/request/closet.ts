/**
 * The pieces the Call may choose: the runner's closet as it is now
 * (design 303). Read through closet's door, so a piece's group and
 * estimate are the ones the closet shows: the stored range, else the
 * thermal tables' guess from the garment's attributes with its product's
 * defaults merged in.
 *
 * `piecesOf` leaves retired pieces out, which is what the contract wants:
 * a retired piece is history, never a pick. It reads no piece's record,
 * which the Call has no use for (#1168, design 344).
 */
import type { coreDb } from "../../../env";
import { piecesOf } from "../../closet/pieces";
import type { ClosetPiece } from "../contract";

type CoreDb = ReturnType<typeof coreDb>;

/**
 * The closet the request carries, and each piece's name as the closet
 * grid shows it, which the screen says the Call in (`B2Options.names`).
 * One read gives both (design 361).
 */
export interface ClosetAtHand {
  closet: ClosetPiece[];
  names: ReadonlyMap<string, string>;
}

export async function closetOf(
  db: CoreDb,
  runnerId: string,
): Promise<ClosetAtHand> {
  const pieces = await piecesOf(db, runnerId);
  return {
    closet: pieces.map((piece) => ({
      pieceId: piece.id,
      group: piece.group,
      estimate: piece.range,
    })),
    names: new Map(pieces.map((piece) => [piece.id, piece.label])),
  };
}
