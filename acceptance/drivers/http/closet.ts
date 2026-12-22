/**
 * The closet port over `/v1`, as each of the API's two callers reads it
 * (designs 371 and 395), every answer parsed with the contract's own
 * schema: a personal token's reads (`/v1/pieces`, every page, and each
 * piece's runs), and the app's closet on its session
 * (`/v1/closet/pieces`). What a caller cannot do goes to the in-process
 * port.
 */
import type { z } from "zod";

import {
  attempt,
  type ClosetPort,
  type LinkRead,
  type PieceView,
} from "../../dsl";
import {
  addedPieceSchema,
  closetPieceBandsSchema,
  closetSchemas,
} from "../../../src/lib/contracts/api-v1/closet";
import { apiLinkReadSchema } from "../../../src/lib/contracts/api-v1/links";
import {
  onePieceSchemas,
  PAGE_MAX,
  piecesPageSchemas,
} from "../../../src/lib/contracts/api-v1/reads";
import { runPages } from "./runs";
import { type Read, refusalOf, type Write } from "./transport";

type Piece = z.output<
  ReturnType<typeof piecesPageSchemas>["everything"]
>["data"][number];

type ClosetPiece = z.output<
  ReturnType<typeof closetSchemas>["list"]
>["data"][number];

const METRES_PER_KM = 1000;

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

/**
A piece with its runs counted and its miles summed from its own runs.
*/
async function withRuns(read: Read, piece: Piece): Promise<PieceView> {
  const { id, name, category, retired } = piece;
  if (retired === undefined) {
    throw new Error(`/v1/pieces did not say whether ${id} is retired`);
  }
  const runs = await runPages(read, `/v1/pieces/${id}/runs`);
  return {
    pieceId: id,
    name,
    category,
    retired,
    runCount: runs.length,
    distanceKm: runs.reduce((sum, { distance }) => sum + distance.km, 0),
  };
}

/**
What `open` answers, or none for an id the API does not find.
*/
async function unlessNotFound(
  open: () => Promise<PieceView>,
): Promise<PieceView | undefined> {
  const opened = await attempt(open, refusalOf);
  return opened.ok ? opened.value : undefined;
}

/**
The closet as a personal token reads it.
*/
export function tokenCloset(read: Read, inProcess: ClosetPort): ClosetPort {
  return {
    // A token reads its pieces and their runs, and nothing else.
    ...inProcess,
    addPiece: (input) => inProcess.addPiece(input),
    retirePiece: (pieceId) => inProcess.retirePiece(pieceId),
    pieces: async () => {
      const views: PieceView[] = [];
      const pieces = await listed(read);
      for (const piece of pieces) {
        views.push(await withRuns(read, piece));
      }
      return views;
    },
    openPiece: (pieceId) =>
      unlessNotFound(async () => {
        const { data } = onePieceSchemas().everything.parse(
          await read(`/v1/pieces/${pieceId}`),
        );
        return withRuns(read, data);
      }),
  };
}

/**
A link's read as `/v1/link-reads` answers it, less what it fills.
*/
function linkReadOf(body: unknown): LinkRead {
  const { readId, state } = apiLinkReadSchema().parse(body);
  return { readId, state };
}

function viewOf(
  piece: Pick<ClosetPiece, "id" | "name" | "category" | "retired" | "record">,
): PieceView {
  return {
    pieceId: piece.id,
    name: piece.name,
    category: piece.category,
    retired: piece.retired,
    runCount: piece.record?.runCount ?? 0,
    distanceKm: (piece.record?.mileageM ?? 0) / METRES_PER_KM,
  };
}

/**
The closet as the app reads and fills it.
*/
export function appCloset(
  read: Read,
  write: Write,
  inProcess: ClosetPort,
): ClosetPort {
  return {
    addPiece: (input) =>
      attempt(async () => {
        const { data } = addedPieceSchema().parse(
          await write("/v1/closet/pieces", { garment: input }),
        );
        return { pieceId: data.id };
      }, refusalOf),
    retirePiece: (pieceId) => inProcess.retirePiece(pieceId),
    pieces: async () => {
      const { data } = closetSchemas().list.parse(
        await read("/v1/closet/pieces?includeRetired=true"),
      );
      return data.map((piece) => viewOf(piece));
    },
    openPiece: (pieceId) =>
      unlessNotFound(async () => {
        const { data } = closetSchemas().one.parse(
          await read(`/v1/closet/pieces/${pieceId}`),
        );
        return viewOf(data);
      }),
    pasteLink: (url) =>
      attempt(
        async () => linkReadOf(await write("/v1/link-reads", { url })),
        refusalOf,
      ),
    linkRead: async (readId) =>
      linkReadOf(await read(`/v1/link-reads/${readId}`)),
    bandsWorn: async (pieceId) => {
      const { data } = closetPieceBandsSchema().parse(
        await read(`/v1/closet/pieces/${pieceId}/bands`),
      );
      return data.bandCount;
    },
  };
}
