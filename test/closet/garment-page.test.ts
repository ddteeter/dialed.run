import { afterEach, describe, expect, it, vi } from "vitest";

import type { Units } from "../../src/lib/contracts";
import { garmentLoader } from "../../src/modules/closet/garment-page";

const FAHRENHEIT: Units = { temp: "f", distance: "mi" };
const BELL = { unreadCount: 2, verdictsWaiting: 1 };
const AT_DETAIL = { params: { itemId: "01ITEM" } };

afterEach(() => {
  vi.useRealTimers();
});

describe("garmentLoader", () => {
  it("answers the piece it was asked for and the viewer's units, and the clock", async () => {
    vi.useFakeTimers({ now: 1_789_257_000_900, toFake: ["Date"] });
    const asked: string[] = [];
    const load = garmentLoader(
      (itemId) => {
        asked.push(itemId);
        return Promise.resolve({ id: itemId });
      },
      () => Promise.resolve(FAHRENHEIT),
      () => Promise.resolve(BELL),
    );

    await expect(load(AT_DETAIL)).resolves.toStrictEqual({
      detail: { id: "01ITEM" },
      units: FAHRENHEIT,
      bell: BELL,
      now: 1_789_257_000,
    });
    expect(asked).toStrictEqual(["01ITEM"]);
  });

  it("asks for the units and the bell before the piece has come back", async () => {
    let isUnitsAsked = false;
    let isBellAsked = false;
    const detail = Promise.withResolvers<string>();
    const page = garmentLoader(
      () => detail.promise,
      () => {
        isUnitsAsked = true;
        return Promise.resolve(FAHRENHEIT);
      },
      () => {
        isBellAsked = true;
        return Promise.resolve(BELL);
      },
    )(AT_DETAIL);

    // The piece is still outstanding.
    expect(isUnitsAsked).toBe(true);
    expect(isBellAsked).toBe(true);
    detail.resolve("01ITEM");
    await expect(page).resolves.toMatchObject({
      detail: "01ITEM",
      units: FAHRENHEIT,
      bell: BELL,
    });
  });
});
