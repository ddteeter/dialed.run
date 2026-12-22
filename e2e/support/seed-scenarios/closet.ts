import { eq } from "drizzle-orm";
import { z } from "zod";

import { user } from "../../../src/db/schema-auth";
import { wardrobeItems } from "../../../src/db/schema-core";
import type { Garment } from "../../../src/lib/contracts";
import { hasRowWhere } from "../../../src/lib/sql/keyed-read";
import { seedReadLinks } from "../../closet/drafts-support";
import { seedItem } from "../../conformance/logging-fixtures";
import { withLocalDb } from "../local-db";
import {
  parseBody,
  runnerSchema,
  SeedRefused,
  type Scenario,
  type SeededIds,
} from "./scenario";
import {
  addPiece,
  earlierToday,
  logJudgedRun,
  onboard,
  retirePiece,
} from "./steps";

const pieceSchema = runnerSchema.extend({
  name: z.string().min(1).default("Seed shell"),
  category: z.enum(["top", "bottom"]).default("top"),
});

/**
Refuses rows for a runner this database does not have.
*/
async function checkRunner(userId: string): Promise<void> {
  const isKnown = await withLocalDb(({ core }) =>
    hasRowWhere(core, user, user.id, eq(user.id, userId)),
  );
  if (!isKnown) throw new SeedRefused(404, `no runner ${userId}`);
}

/**
 * A new account's closet is already empty, so this writes nothing. It
 * holds the runner to it: a journey that asks for an empty closet and
 * would open a full one hears so here.
 */
async function emptyCloset(_world: unknown, body: unknown): Promise<SeededIds> {
  const { userId } = parseBody(runnerSchema, body);
  await checkRunner(userId);
  const hasPiece = await withLocalDb(({ core }) =>
    hasRowWhere(
      core,
      wardrobeItems,
      wardrobeItems.id,
      eq(wardrobeItems.userId, userId),
    ),
  );
  if (hasPiece) throw new SeedRefused(409, `${userId} has a piece already`);
  return {};
}

async function closetPiece(_world: unknown, body: unknown): Promise<SeededIds> {
  const { userId, name, category } = parseBody(pieceSchema, body);
  await checkRunner(userId);
  const seeded = { userId, runIds: [], itemIds: [], entryIds: [] };
  return { pieceId: await seedItem(seeded, name, category) };
}

/**
The full closet's pieces, by the name each one's id is answered under.
*/
const FULL_CLOSET = [
  ["top", { category: "top", type: "tee", name: "Cotton tee" }],
  ["bottom", { category: "bottom", type: "shorts", name: "Split shorts" }],
  [
    "outer",
    { category: "top", type: "jacket", layer: "outer", name: "Rain shell" },
  ],
  ["headwear", { category: "headwear", type: "cap", name: "Mesh cap" }],
  ["shoes", { category: "shoes", type: "shoes", name: "Road flats" }],
  ["socks", { category: "socks", type: "socks", name: "Wool socks" }],
] as const satisfies readonly (readonly [string, Garment])[];

/**
 * A piece in each of the closet's groups. The tee and the shorts were worn
 * on one dialed run, the rest never, and one more top is retired. `link`
 * is a shop page already read, so adding by it fills at once with no
 * internet.
 */
const fullCloset: Scenario = async (world, body) => {
  const { userId } = parseBody(runnerSchema, body);
  return world.asRunner(userId, async (runner) => {
    await onboard(runner, { atHome: true });
    const pieces: Record<string, string> = {};
    const worn: string[] = [];
    for (const [key, garment] of FULL_CLOSET) {
      const itemId = await addPiece(runner, garment);
      pieces[key] = itemId;
      if (key === "top" || key === "bottom") worn.push(itemId);
    }
    const retired = await addPiece(runner, {
      category: "top",
      type: "singlet",
      name: "Old race singlet",
    });
    await retirePiece(runner, retired);
    const { runId, entryId } = await logJudgedRun(runner, {
      startedAt: earlierToday(),
      itemIds: worn,
      verdict: 0,
      audience: "private",
    });
    const { halfZip: link } = await seedReadLinks();
    return { ...pieces, retired, runId, entryId, link };
  });
};

export const closetScenarios = [
  ["empty-closet", emptyCloset],
  ["closet-piece", closetPiece],
  ["full-closet", fullCloset],
] as const satisfies readonly (readonly [string, Scenario])[];
