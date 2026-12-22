/**
 * The closet port over `/v1` (design 371, B3): the pieces are read from
 * `/v1/pieces`, every page, parsed with the contract's own schema. A
 * write, and what `/v1` does not answer yet, goes to the in-process port
 * (`notYetOnHttp` in `acceptance/behaviours.ts` lists each).
 */
import type { z } from "zod";

import type { ClosetPort, PieceView } from "../../dsl";
import {
  PAGE_MAX,
  piecesPageSchemas,
} from "../../../src/lib/contracts/api-v1/reads";
import type { Read } from "./transport";

type Piece = z.output<
  ReturnType<typeof piecesPageSchemas>["everything"]
>["data"][number];

/**
Every piece `/v1/pieces` lists, page after page.
*/
async function listed(read: Read): Promise<readonly Piece[]> {
  const pieces: Piece[] = [];
  let query = `?limit=${String(PAGE_MAX)}`;
  for (;;) {
    const page = piecesPageSchemas().everything.parse(
      await read(`/v1/pieces${query}`),
    );
    pieces.push(...page.data);
    if (page.next === undefined) return pieces;
    query = `?limit=${String(PAGE_MAX)}&cursor=${page.next}`;
  }
}

export function httpCloset(read: Read, inProcess: ClosetPort): ClosetPort {
  return {
    addPiece: (input) => inProcess.addPiece(input),
    retirePiece: (pieceId) => inProcess.retirePiece(pieceId),
    pieces: async () => {
      // A piece's runs and miles are not in /v1 yet: they are read in
      // process, by the piece's id.
      const inProcessPieces = await inProcess.pieces();
      const counted = new Map(
        inProcessPieces.map((piece) => [piece.pieceId, piece]),
      );
      const overHttp = await listed(read);
      return overHttp.map((piece): PieceView => {
        const { retired } = piece;
        if (retired === undefined) {
          throw new Error(
            `/v1/pieces did not say whether ${piece.id} is retired`,
          );
        }
        return {
          pieceId: piece.id,
          name: piece.name,
          category: piece.category,
          retired,
          runCount: counted.get(piece.id)?.runCount ?? 0,
          distanceKm: counted.get(piece.id)?.distanceKm ?? 0,
        };
      });
    },
  };
}
