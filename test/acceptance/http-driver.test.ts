import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { signUp } from "../../acceptance/drivers/api/account";
import { closetPort } from "../../acceptance/drivers/api/closet";
import { tokenCloset } from "../../acceptance/drivers/http/closet";
import { readToken } from "../../acceptance/drivers/http/token";
import {
  inProcess,
  ProblemAnswered,
  reader,
  type Read,
  type Transport,
} from "../../acceptance/drivers/http/transport";
import type { ClosetPort, PieceView } from "../../acceptance/dsl";
import { runCursorOf } from "../../src/lib/contracts/api-v1/runs";

/**
 * The HTTP driver (design 371, B3): its transport is the Worker's own
 * `serveApi`, its token is made as Settings makes one, and it reads the
 * closet over `/v1`, every page, with each piece's runs and miles from
 * that piece's own runs.
 */

const AN_ID = "01J0ABCDEFGHJKMNPQRSTVWXYZ";

/**
 * A JSON body's null, parsed rather than written, as
 * `test/api/pieces.test.ts` does: `unicorn/no-null` forbids the literal.
 */
const NULL = z.null().parse(JSON.parse("null"));
const ANOTHER_ID = "01J0ABCDEFGHJKMNPQRSTVWXZ0";

/**
A piece as `/v1/pieces` lists it under `everything`.
*/
function listedPiece(id: string, name: string, retiredAt?: string) {
  return {
    id,
    name,
    brand: NULL,
    model: NULL,
    category: "shoes",
    type: NULL,
    retired: retiredAt !== undefined,
    retiredAt: retiredAt ?? NULL,
    addedAt: "2026-11-01T07:00:00.000Z",
    onSharedRun: false,
    onPublicRun: false,
    closetPublic: false,
  };
}

/**
A run of `km`, as `/v1/pieces/{id}/runs` lists it under `everything`.
*/
function listedRun(id: string, km: number) {
  return {
    id,
    startedAt: "2026-11-10T07:00:00Z",
    timeZone: NULL,
    distance: { mi: 1, km },
    durationS: 1800,
    movingS: NULL,
    elevation: NULL,
    indoor: false,
    band: NULL,
    verdict: NULL,
    kit: [],
    visibility: "private",
    title: "Morning run",
    effort: NULL,
    source: "manual",
    device: NULL,
  };
}

const PIECES_CURSOR = "MDFKMEFCQ0RFRkdISktNTlBRUlNUVldYWVo";

/**
An in-process closet that holds `pieces`, and the writes it was asked for.
*/
function holding(pieces: readonly PieceView[]) {
  const addPiece = vi.fn<ClosetPort["addPiece"]>();
  const retirePiece = vi.fn<ClosetPort["retirePiece"]>();
  const port: ClosetPort = {
    addPiece,
    retirePiece,
    pieces: () => Promise.resolve(pieces),
    openPiece: () => Promise.resolve(undefined),
    pasteLink: vi.fn(),
    linkRead: vi.fn(),
    bandsWorn: vi.fn(),
  };
  return { port, addPiece, retirePiece };
}

describe("the HTTP driver's closet", () => {
  it("reads a runner's pieces over /v1 with the token it made", async () => {
    const { userId } = await signUp();
    const port = closetPort(userId);
    const added = await port.addPiece({ name: "Wind shell", category: "top" });
    if (!added.ok) throw new Error(added.reason);
    const transport = vi.fn<Transport>(inProcess);

    const read = reader(transport, await readToken(userId));
    const pieces = await tokenCloset(read, port).pieces();

    expect(pieces).toStrictEqual([
      {
        pieceId: added.value.pieceId,
        name: "Wind shell",
        category: "top",
        retired: false,
        runCount: 0,
        distanceKm: 0,
      },
    ]);
    const asked = transport.mock.calls.map(
      ([request]) => new URL(request.url).pathname,
    );
    expect(asked).toStrictEqual([
      "/v1/pieces",
      `/v1/pieces/${added.value.pieceId}/runs`,
    ]);
  });

  it("reads every page, and each piece's runs and miles by its id", async () => {
    const runsCursor = runCursorOf(1_794_300_000, AN_ID);
    const everything = { scope: "everything" };
    const read = vi.fn<Read>();
    read
      .mockResolvedValueOnce({
        data: [listedPiece(AN_ID, "Trainers")],
        next: PIECES_CURSOR,
        ...everything,
      })
      .mockResolvedValueOnce({
        data: [listedPiece(ANOTHER_ID, "Racers", "2026-11-20T07:00:00.000Z")],
        ...everything,
      })
      .mockResolvedValueOnce({ data: [], ...everything })
      .mockResolvedValueOnce({
        data: [listedRun(AN_ID, 10), listedRun(ANOTHER_ID, 1.5)],
        next: runsCursor,
        ...everything,
      })
      .mockResolvedValueOnce({ data: [listedRun(AN_ID, 20)], ...everything });
    const { port } = holding([]);

    const pieces = await tokenCloset(read, port).pieces();

    expect(read.mock.calls).toStrictEqual([
      ["/v1/pieces?limit=200"],
      [`/v1/pieces?limit=200&cursor=${PIECES_CURSOR}`],
      [`/v1/pieces/${AN_ID}/runs?limit=200`],
      [`/v1/pieces/${ANOTHER_ID}/runs?limit=200`],
      [`/v1/pieces/${ANOTHER_ID}/runs?limit=200&cursor=${runsCursor}`],
    ]);
    expect(pieces).toStrictEqual([
      {
        pieceId: AN_ID,
        name: "Trainers",
        category: "shoes",
        retired: false,
        runCount: 0,
        distanceKm: 0,
      },
      {
        pieceId: ANOTHER_ID,
        name: "Racers",
        category: "shoes",
        retired: true,
        runCount: 3,
        distanceKm: 31.5,
      },
    ]);
  });

  it("leaves a write to the in-process closet", async () => {
    const { port, addPiece, retirePiece } = holding([]);
    const closet = tokenCloset(vi.fn<Read>(), port);

    await closet.addPiece({ name: "Cap", category: "headwear" });
    await closet.retirePiece(AN_ID);

    expect(addPiece).toHaveBeenCalledWith({
      name: "Cap",
      category: "headwear",
    });
    expect(retirePiece).toHaveBeenCalledWith(AN_ID);
  });
});

describe("the HTTP driver's reading of a refused answer", () => {
  it("is the problem the API answered", async () => {
    const read = reader(inProcess, "not-a-token");

    const refused = read("/v1/pieces");

    await expect(refused).rejects.toThrow(
      new ProblemAnswered(401, "INVALID_TOKEN"),
    );
    await expect(refused).rejects.toMatchObject({
      status: 401,
      code: "INVALID_TOKEN",
    });
  });
});
