import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, it } from "vitest";

import { products, wardrobeItems } from "../../../src/db/schema-core";
import { env, primaryCoreDb } from "../../../src/env";
import { estimateTempRange } from "../../../src/lib/contracts/thermal";
import { newUlid } from "../../../src/lib/ids";
import {
  callRequestFor,
  runnerHalfOf,
} from "../../../src/modules/call/request/build";
import { createItem, retireItem } from "../../../src/modules/closet/service";
import {
  aGarment,
  aLoggedRun,
  AN_HOUR,
  aRunner,
  NOW,
  resetTables,
  settled,
  NO_DROPS,
} from "./fixtures";

/**
 * The pieces the Call may choose: the runner's closet through closet's
 * own door, so each piece's group and estimate are the closet's.
 */
beforeEach(async () => {
  await resetTables();
});

function core() {
  return drizzle(env.DIALED_CORE);
}

async function closetOf(runnerId: string) {
  const request = await callRequestFor(
    runnerId,
    {
      hourStart: NOW,
      conditions: AN_HOUR,
    },
    NO_DROPS,
  );
  return request.closet.toSorted((a, b) => a.pieceId.localeCompare(b.pieceId));
}

describe("the request's closet", () => {
  it("names each piece by its id, for the view's lines", async () => {
    const userId = await aRunner();
    await aGarment({ userId, id: "c-tee" });

    const { names } = await runnerHalfOf(userId, NO_DROPS);

    expect([...names]).toStrictEqual([["c-tee", "A piece"]]);
  });

  it("is every current piece, with its group and no estimate where nothing gives one", async () => {
    const userId = await aRunner();
    await aGarment({ userId, id: "c-tee" });
    await aGarment({ userId, id: "a-shell", layer: "outer" });
    await aGarment({ userId, id: "b-shoes", category: "shoes" });

    expect(await closetOf(userId)).toStrictEqual([
      { pieceId: "a-shell", group: "outer", estimate: undefined },
      { pieceId: "b-shoes", group: "shoes", estimate: undefined },
      { pieceId: "c-tee", group: "tops", estimate: undefined },
    ]);
  });

  it("carries the range the runner set on a piece", async () => {
    const userId = await aRunner();
    const piece = await createItem(primaryCoreDb(), userId, {
      category: "top",
      name: "Set by hand",
      weight: "heavy",
      estTempLowC: 1,
      estTempHighC: 9,
    });

    expect(await closetOf(userId)).toStrictEqual([
      { pieceId: piece.id, group: "tops", estimate: { lowC: 1, highC: 9 } },
    ]);
  });

  it("carries the thermal tables' guess for a piece with a weight and no range of its own", async () => {
    const userId = await aRunner();
    const tights = { category: "bottom", weight: "mid" } as const;
    const piece = await createItem(primaryCoreDb(), userId, {
      ...tights,
      name: "Mid tights",
    });

    const [only] = await closetOf(userId);

    expect(only).toStrictEqual({
      pieceId: piece.id,
      group: "bottoms",
      estimate: estimateTempRange(tights),
    });
    expect(only?.estimate).toStrictEqual({ lowC: -2, highC: 12 });
  });

  it("reads a linked piece's weight from its product, as the closet does", async () => {
    const userId = await aRunner();
    const productId = newUlid();
    await core().insert(products).values({
      id: productId,
      brandId: newUlid(),
      name: "A light tee",
      normalizedName: "a light tee",
      weight: "light",
      createdBy: userId,
      createdAt: NOW,
    });
    await core().insert(wardrobeItems).values({
      id: "linked-tee",
      userId,
      category: "top",
      name: "A light tee",
      productId,
      createdAt: NOW,
    });

    expect(await closetOf(userId)).toStrictEqual([
      {
        pieceId: "linked-tee",
        group: "tops",
        estimate: estimateTempRange({ category: "top", weight: "light" }),
      },
    ]);
  });

  it("leaves a retired piece out, though it stays in the runs it was worn on", async () => {
    const userId = await aRunner();
    const kept = await aGarment({ userId, id: "kept" });
    const retired = await aGarment({ userId, id: "retired" });
    await aLoggedRun({
      userId,
      kit: { verdict: 0, pieces: [{ itemId: kept }, { itemId: retired }] },
    });
    await retireItem(primaryCoreDb(), userId, retired);
    await settled();

    const request = await callRequestFor(
      userId,
      {
        hourStart: NOW,
        conditions: AN_HOUR,
      },
      NO_DROPS,
    );

    expect(request.closet.map((piece) => piece.pieceId)).toStrictEqual([
      "kept",
    ]);
    expect(
      request.history.map((run) => run.worn.map((piece) => piece.pieceId)),
    ).toStrictEqual([["kept", "retired"]]);
  });

  it("is the asking runner's own, never another's", async () => {
    const mine = await aRunner();
    const theirs = await aRunner();
    await aGarment({ userId: theirs, id: "theirs" });
    await aGarment({ userId: mine, id: "mine" });

    const closet = await closetOf(mine);

    expect(closet.map((piece) => piece.pieceId)).toStrictEqual(["mine"]);
  });

  it("is empty for a runner with no pieces", async () => {
    expect(await closetOf(await aRunner())).toStrictEqual([]);
  });
});
