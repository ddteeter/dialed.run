import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

import { closetDrafts, wardrobeItems } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { createItem } from "../../src/modules/closet/service";
import {
  addDraft,
  addFilledDrafts,
  FILLED_ADDS_PER_CALL,
} from "../../src/modules/closet/drafts/service";
import type { StartingValues } from "../../src/modules/enrichment/link-reads";
import { NEW_SHARED_ROWS_PER_RUNNER_PER_DAY } from "../../src/modules/ops/limits/rate-limit";
import { addAccount } from "../feed/helpers";
import { uniqueName } from "../unique-name";

/**
 * Bulk paste past the shared catalogue's count (owner, 2026-12-01, on
 * #1421): one "Add N filled pieces" can save more new brands and products
 * than a runner may make in a day (`shared-row-runner`). Every piece still
 * saves as it was filled, past the count with no shared row (law 5), and
 * no retry of any kind makes a second piece of one draft.
 *
 * Against the worker pool's real D1, with the reads' fills handed in, as
 * the server function hands in enrichment's.
 */

const PIECES = 30;
// Read when the tests run, not while the file is collected (#1844).
const clock = { now: 0 };
beforeEach(() => {
  clock.now = nowSeconds();
});

async function confirmedRunner(): Promise<string> {
  const userId = newUlid();
  await addAccount(userId, true);
  return userId;
}

/**
 * `count` FILLED drafts for the runner, each a new brand and a new model,
 * so each piece asks for two new shared rows.
 */
async function filledDrafts(userId: string, count: number) {
  const fills = new Map<string, StartingValues>();
  const expected = new Map<string, { name: string; brand: string }>();
  for (let n = 0; n < count; n += 1) {
    const readId = newUlid();
    const url = `https://shop.example/${readId}`;
    const piece = { name: uniqueName("Model"), brand: uniqueName("Brand") };
    fills.set(readId, {
      state: "filled",
      values: { ...piece, category: "top", type: "tee" },
    });
    expected.set(url, piece);
    await primaryCoreDb()
      .insert(closetDrafts)
      .values({ id: newUlid(), userId, url, readId, createdAt: clock.now + n });
  }
  const reads = {
    fills: (readIds: readonly string[]) =>
      Promise.resolve(
        new Map(
          readIds.flatMap((id) => {
            const fill = fills.get(id);
            return fill === undefined ? [] : [[id, fill] as const];
          }),
        ),
      ),
  };
  return { reads, expected };
}

async function piecesOf(userId: string) {
  return primaryCoreDb()
    .select({
      name: wardrobeItems.name,
      brand: wardrobeItems.brand,
      link: wardrobeItems.productUrl,
      productId: wardrobeItems.productId,
      type: wardrobeItems.type,
    })
    .from(wardrobeItems)
    .where(eq(wardrobeItems.userId, userId));
}

async function draftsLeft(userId: string): Promise<number> {
  const rows = await primaryCoreDb()
    .select({ id: closetDrafts.id })
    .from(closetDrafts)
    .where(eq(closetDrafts.userId, userId));
  return rows.length;
}

describe("Add N filled pieces past the shared catalogue's count", () => {
  it("saves all thirty as filled, linking only what the count allows, and a second press adds nothing", async () => {
    expect(PIECES * 2).toBeGreaterThan(NEW_SHARED_ROWS_PER_RUNNER_PER_DAY);
    const userId = await confirmedRunner();
    const { reads, expected } = await filledDrafts(userId, PIECES);

    const runs = [];
    for (let remaining = PIECES; remaining > 0;) {
      const run = await addFilledDrafts(
        primaryCoreDb(),
        userId,
        reads,
        clock.now,
      );
      runs.push(run);
      ({ remaining } = run);
    }
    expect(runs).toStrictEqual([
      { added: FILLED_ADDS_PER_CALL, remaining: 20 },
      { added: FILLED_ADDS_PER_CALL, remaining: 10 },
      { added: FILLED_ADDS_PER_CALL, remaining: 0 },
    ]);

    const pieces = await piecesOf(userId);
    expect(pieces).toHaveLength(PIECES);
    for (const piece of pieces) {
      const filled = expected.get(piece.link ?? "");
      expect(filled).toBeDefined();
      expect({
        name: piece.name,
        brand: piece.brand,
        type: piece.type,
      }).toStrictEqual({ ...filled, type: "tee" });
    }
    const linked = pieces.filter((piece) => piece.productId !== null);
    expect(linked).toHaveLength(NEW_SHARED_ROWS_PER_RUNNER_PER_DAY / 2);
    expect(await draftsLeft(userId)).toBe(0);

    expect(
      await addFilledDrafts(primaryCoreDb(), userId, reads, clock.now),
    ).toStrictEqual({ added: 0, remaining: 0 });
    expect(await piecesOf(userId)).toHaveLength(PIECES);
  });

  it("makes one piece a draft under a double press", async () => {
    const userId = await confirmedRunner();
    const { reads } = await filledDrafts(userId, 3);
    const [first, second] = await Promise.all([
      addFilledDrafts(primaryCoreDb(), userId, reads, clock.now),
      addFilledDrafts(primaryCoreDb(), userId, reads, clock.now),
    ]);
    expect(first.added).toBe(3);
    expect(second.added).toBe(3);
    expect(await piecesOf(userId)).toHaveLength(3);
    expect(await draftsLeft(userId)).toBe(0);
  });

  it("answers a late duplicate add with the piece the first one made", async () => {
    const userId = await confirmedRunner();
    const draftId = newUlid();
    const garment = { category: "top", name: "Late tee", type: "tee" } as const;
    await primaryCoreDb().insert(closetDrafts).values({
      id: draftId,
      userId,
      url: "https://shop.example/late",
      createdAt: clock.now,
    });
    const made = await addDraft(primaryCoreDb(), userId, draftId, garment);
    const late = await addDraft(primaryCoreDb(), userId, draftId, garment);
    expect(late.id).toBe(made.id);
    expect(await piecesOf(userId)).toHaveLength(1);
  });
});

describe("createItem under one key at once", () => {
  it("makes one piece, and both saves answer with it", async () => {
    const userId = await confirmedRunner();
    const key = newUlid();
    const garment = { category: "top", name: "Twice", type: "tee" } as const;
    const [one, two] = await Promise.all([
      createItem(primaryCoreDb(), userId, garment, "manual", key),
      createItem(primaryCoreDb(), userId, garment, "manual", key),
    ]);
    expect(two.id).toBe(one.id);
    expect(await piecesOf(userId)).toHaveLength(1);
  });

  it("makes a new piece each time with no key", async () => {
    const userId = await confirmedRunner();
    const garment = { category: "top", name: "Keyless", type: "tee" } as const;
    const one = await createItem(primaryCoreDb(), userId, garment);
    const two = await createItem(primaryCoreDb(), userId, garment);
    expect(two.id).not.toBe(one.id);
    expect(await piecesOf(userId)).toHaveLength(2);
  });
});
