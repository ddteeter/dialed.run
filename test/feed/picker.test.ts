import { beforeEach, describe, expect, it } from "vitest";
import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";

import { wardrobeItems } from "../../src/db/schema-core";
import { env } from "../../src/env";
import { pickerGroups } from "../../src/modules/feed/attach/picker";
import type { Conditions } from "../../src/modules/feed/conditions/conditions";
import { makeItem, makeUser, resetTables } from "./helpers";

/**
 * A2b, the kit picker shown when there is no confident prefill. Forty-five
 * mutants, none of them covered — nothing imported this file.
 *
 * The decision it makes is which of a runner's garments are plausible for
 * the conditions in front of them, and the packet is specific about the
 * failure mode to avoid: an item with no recorded range is `[UNTESTED]` and
 * is **shown**, not hidden. Hiding it is how a picker quietly stops
 * offering half the closet.
 */

/**
 * The filter reads the run's **feels-like** (#1256; the owner,
 * 2026-11-28: "Everyone is going to be perceiving everything through
 * perceived temp"). The air is set well away from it, so every range test
 * below fails if the air reaches the match instead: 12° is outside 0–10
 * and inside 10–20.
 */
const CONDITIONS: Conditions = {
  tempC: 12,
  feelsLikeC: 5,
  precipMm: 0,
  windKph: 10,
  condition: "clear",
  source: "visualcrossing",
  span: { minTempC: 12, maxTempC: 12, minFeelsLikeC: 5, maxFeelsLikeC: 5 },
};

function db() {
  return drizzle(env.DIALED_CORE);
}

async function withRange(
  itemId: string,
  estTempLowC: number,
  estTempHighC: number,
): Promise<void> {
  await db()
    .update(wardrobeItems)
    .set({ estTempLowC, estTempHighC })
    .where(eq(wardrobeItems.id, itemId));
}

beforeEach(async () => {
  await resetTables();
});

describe("pickerGroups", () => {
  it("offers nothing for a closet with nothing in it", async () => {
    expect(await pickerGroups(await makeUser(), CONDITIONS)).toStrictEqual([]);
  });

  it("matches an item whose range contains the conditions", async () => {
    const userId = await makeUser();
    const itemId = await makeItem({ userId, name: "In range" });
    await withRange(itemId, 0, 10);

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.matchCount).toBe(1);
    expect(group?.hiddenByFilterCount).toBe(0);
    expect(group?.items[0]).toMatchObject({
      name: "In range",
      matches: true,
      untested: false,
    });
  });

  it("matches on the run's feels-like, never its air temperature", async () => {
    // A piece for the 12° air and a piece for the 5° feels-like: only the
    // second is the run's kit.
    const userId = await makeUser();
    const forTheAir = await makeItem({ userId, name: "For the air" });
    const forTheFeel = await makeItem({ userId, name: "For the feel" });
    await withRange(forTheAir, 11, 14);
    await withRange(forTheFeel, 4, 6);

    const [group] = await pickerGroups(userId, CONDITIONS);
    const matches = new Map(
      group?.items.map((item) => [item.name, item.matches]),
    );

    expect(matches.get("For the feel")).toBe(true);
    expect(matches.get("For the air")).toBe(false);
    expect(group?.matchCount).toBe(1);
  });

  it("takes both ends of the range as matching", async () => {
    // Feels 5°C against a 5–10 garment and against a 0–5 one: a runner looking
    // at exactly the boundary temperature should see both.
    const userId = await makeUser();
    const atLow = await makeItem({ userId, name: "Low bound" });
    const atHigh = await makeItem({ userId, name: "High bound" });
    await withRange(atLow, 5, 10);
    await withRange(atHigh, 0, 5);

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.matchCount).toBe(2);
  });

  it("keeps an out-of-range item, counted as hidden by the filter", async () => {
    // Not dropped: the picker shows them below the matches, because the
    // runner may know better than the estimate.
    const userId = await makeUser();
    const cold = await makeItem({ userId, name: "Too warm for today" });
    await withRange(cold, -30, -10);

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.matchCount).toBe(0);
    expect(group?.hiddenByFilterCount).toBe(1);
    expect(group?.items).toHaveLength(1);
  });

  it("shows an item with no range, marked untested and matching", async () => {
    // The packet is explicit: `[UNTESTED]` is shown, not hidden. It has no
    // range to disagree with the conditions.
    const userId = await makeUser();
    await makeItem({ userId, name: "No range" });

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.items[0]).toMatchObject({
      name: "No range",
      untested: true,
      matches: true,
    });
    expect(group?.matchCount).toBe(1);
  });

  it("treats an item with only a lower bound as untested", async () => {
    const userId = await makeUser();
    const halfRanged = await makeItem({ userId, name: "Low only" });
    await db()
      .update(wardrobeItems)
      .set({ estTempLowC: 0 })
      .where(eq(wardrobeItems.id, halfRanged));

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.items[0]).toMatchObject({ untested: true, matches: true });
  });

  it("treats an item with only an upper bound as untested too", async () => {
    // Half a range is not a range, in either direction — and the upper
    // bound alone would otherwise decide the match on its own. This one
    // ends below the conditions, so a half-honoured range would hide it.
    const userId = await makeUser();
    const halfRanged = await makeItem({ userId, name: "High only" });
    await db()
      .update(wardrobeItems)
      .set({ estTempHighC: 0 })
      .where(eq(wardrobeItems.id, halfRanged));

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.items[0]).toMatchObject({ untested: true, matches: true });
    expect(group?.matchCount).toBe(1);
  });

  it("does not match an item whose range starts above the conditions", async () => {
    // Both ends have to be checked: a 10-20 garment is wrong for feels 5 degrees
    // even though its upper bound is comfortably above.
    const userId = await makeUser();
    const tooWarm = await makeItem({ userId, name: "Summer only" });
    await withRange(tooWarm, 10, 20);

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.matchCount).toBe(0);
    expect(group?.items[0]?.matches).toBe(false);
  });

  it("matches everything when the conditions are unknown", async () => {
    // No observation resolved yet. The picker still has to offer the
    // closet rather than an empty screen.
    const userId = await makeUser();
    const cold = await makeItem({ userId, name: "Deep winter" });
    await withRange(cold, -30, -10);

    const [group] = await pickerGroups(userId, undefined);

    expect(group?.matchCount).toBe(1);
    expect(group?.items[0]?.matches).toBe(true);
  });

  it("puts the matches first within a group", async () => {
    const userId = await makeUser();
    const missing = await makeItem({ userId, name: "Out of range" });
    const matching = await makeItem({ userId, name: "In range" });
    await withRange(missing, -30, -10);
    await withRange(matching, 0, 10);

    const [group] = await pickerGroups(userId, CONDITIONS);

    expect(group?.items.map((item) => item.name)).toStrictEqual([
      "In range",
      "Out of range",
    ]);
  });

  it("splits the closet into its UI groups", async () => {
    const userId = await makeUser();
    await makeItem({ userId, category: "top", name: "A top" });
    await makeItem({ userId, category: "shoes", name: "Some shoes" });

    const groups = await pickerGroups(userId, CONDITIONS);

    expect(groups).toHaveLength(2);
    expect(new Set(groups.map((group) => group.group))).toStrictEqual(
      new Set(["tops", "shoes"]),
    );
  });

  it("carries the piece's photo as the closet serves it, and none without one", async () => {
    // Round 55 · 239: the tile shows the photo the closet's tile shows.
    const userId = await makeUser();
    const pictured = await makeItem({ userId, name: "Pictured" });
    await makeItem({ userId, name: "Bare" });
    await db()
      .update(wardrobeItems)
      .set({ photoKey: `photos/${userId}/${pictured}/v7` })
      .where(eq(wardrobeItems.id, pictured));

    const [group] = await pickerGroups(userId, CONDITIONS);
    const byName = new Map(group?.items.map((item) => [item.name, item.photo]));

    expect(byName.get("Pictured")).toBe(`/closet/photo/${pictured}/card?v=v7`);
    expect(byName.has("Bare")).toBe(true);
    expect(byName.get("Bare")).toBeUndefined();
  });

  it("names each piece by its type, else its category (R2-RUNS-03)", async () => {
    // A half-zip's word is not its category's: the derivation can't fall
    // back to "Top" for a piece that knows its type.
    const userId = await makeUser();
    const zip = await makeItem({ userId, name: "Rover" });
    await makeItem({ userId, name: "Generic" });
    await db()
      .update(wardrobeItems)
      .set({ type: "halfZip" })
      .where(eq(wardrobeItems.id, zip));

    const [group] = await pickerGroups(userId, CONDITIONS);
    const words = new Map(
      group?.items.map((item) => [item.name, item.typeWord]),
    );

    expect(words.get("Rover")).toBe("Half-zip");
    expect(words.get("Generic")).toBe("Top");
  });

  it("offers nothing that has been retired", async () => {
    const userId = await makeUser();
    const retired = await makeItem({ userId, name: "Retired" });
    await db()
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, retired));

    expect(await pickerGroups(userId, CONDITIONS)).toStrictEqual([]);
  });

  it("draws a retired piece on the kit last in its group, marked, matches first among the rest (R66·387)", async () => {
    // Made first, and first by name, and in range: only `retired` puts it
    // at the end.
    const userId = await makeUser();
    const onKit = await makeItem({ userId, name: "Aardvark tights" });
    const outside = await makeItem({ userId, name: "Middle" });
    const inRange = await makeItem({ userId, name: "Zebra" });
    await withRange(onKit, 0, 10);
    await withRange(outside, 20, 30);
    await withRange(inRange, 0, 10);
    await db()
      .update(wardrobeItems)
      .set({ retired: true })
      .where(eq(wardrobeItems.id, onKit));

    const [group] = await pickerGroups(userId, CONDITIONS, [onKit]);

    expect(
      group?.items.map(({ name, retired }) => ({ name, retired })),
    ).toStrictEqual([
      { name: "Zebra", retired: false },
      { name: "Middle", retired: false },
      { name: "Aardvark tights", retired: true },
    ]);
    expect(group?.matchCount).toBe(2);
  });

  it("offers nothing belonging to anyone else", async () => {
    const mine = await makeUser();
    const theirs = await makeUser();
    await makeItem({ userId: theirs, name: "Not mine" });

    expect(await pickerGroups(mine, CONDITIONS)).toStrictEqual([]);
  });
});
