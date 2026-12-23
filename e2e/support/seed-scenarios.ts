import { eq } from "drizzle-orm";
import { z } from "zod";

import { user } from "../../src/db/schema-auth";
import { wardrobeItems } from "../../src/db/schema-core";
import { hasRowWhere } from "../../src/lib/sql/keyed-read";
import { seedItem } from "../conformance/logging-fixtures";
import { withLocalDb } from "./local-db";

/**
 * What the seed server can put in a runner's account (#1917): each
 * scenario parses its own parameters and answers the ids of the rows it
 * made, all owned by that runner. Two to start with; a journey that needs
 * another adds it here.
 */

/**
A request the seed server turns down, with the status it answers.
*/
export class SeedRefused extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "SeedRefused";
    this.status = status;
  }
}

/**
A request's body as `schema` reads it, or a 400 saying what is wrong.
*/
export function parseBody<Schema extends z.ZodType>(
  schema: Schema,
  body: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new SeedRefused(400, z.prettifyError(parsed.error));
  }
  return parsed.data;
}

type SeededIds = Readonly<Record<string, string>>;
type Scenario = (body: unknown) => Promise<SeededIds>;

const runnerSchema = z.object({ userId: z.string().min(1) });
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
async function emptyCloset(body: unknown): Promise<SeededIds> {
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

async function closetPiece(body: unknown): Promise<SeededIds> {
  const { userId, name, category } = parseBody(pieceSchema, body);
  await checkRunner(userId);
  const seeded = { userId, runIds: [], itemIds: [], entryIds: [] };
  return { pieceId: await seedItem(seeded, name, category) };
}

const SCENARIOS: ReadonlyMap<string, Scenario> = new Map([
  ["empty-closet", emptyCloset],
  ["closet-piece", closetPiece],
]);

/**
Runs the scenario `name` with the request's body as its parameters.
*/
export async function seedScenario(
  name: string,
  body: unknown,
): Promise<SeededIds> {
  const scenario = SCENARIOS.get(name);
  if (scenario === undefined) {
    const known = Array.from(SCENARIOS, ([each]) => each);
    throw new SeedRefused(
      404,
      `no scenario "${name}"; there are: ${known.join(", ")}`,
    );
  }
  return scenario(body);
}
