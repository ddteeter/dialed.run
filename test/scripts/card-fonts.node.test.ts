import { describe, expect, it } from "vitest";

import {
  SLICE_CODEPOINTS,
  SLICE_GAP,
  sliceCodepoints,
} from "../../scripts/card-fonts/slices";

/**
 * How a card's fallback face is cut into slices (#966, design 343): each
 * slice a span of the face's characters, small enough to read for one
 * card, and ended at a gap so it covers little the face does not hold.
 */

function run(first: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => first + index);
}

describe("sliceCodepoints", () => {
  it("is no slices for no characters", () => {
    expect(sliceCodepoints([])).toStrictEqual([]);
  });

  it("spans a short run from its first character to its last", () => {
    expect(sliceCodepoints([0x30_a3, 0x30_a1, 0x30_a2])).toStrictEqual([
      [0x30_a1, 0x30_a3],
    ]);
  });

  it("reads each character once, however often the face maps it", () => {
    expect(sliceCodepoints([5, 5, 6])).toStrictEqual([[5, 6]]);
  });

  it("spans a gap of the limit, and ends a slice at a wider one", () => {
    expect(sliceCodepoints([100, 100 + SLICE_GAP])).toStrictEqual([
      [100, 100 + SLICE_GAP],
    ]);
    expect(sliceCodepoints([100, 101 + SLICE_GAP])).toStrictEqual([
      [100, 100],
      [101 + SLICE_GAP, 101 + SLICE_GAP],
    ]);
  });

  it("holds at most its share of characters, and starts the next with the rest", () => {
    const whole = run(0x4e_00, SLICE_CODEPOINTS);
    expect(sliceCodepoints(whole)).toStrictEqual([
      [0x4e_00, 0x4e_00 + SLICE_CODEPOINTS - 1],
    ]);
    expect(
      sliceCodepoints(run(0x4e_00, SLICE_CODEPOINTS * 2 + 1)),
    ).toStrictEqual([
      [0x4e_00, 0x4e_00 + SLICE_CODEPOINTS - 1],
      [0x4e_00 + SLICE_CODEPOINTS, 0x4e_00 + SLICE_CODEPOINTS * 2 - 1],
      [0x4e_00 + SLICE_CODEPOINTS * 2, 0x4e_00 + SLICE_CODEPOINTS * 2],
    ]);
  });

  it("counts a slice's share afresh after a gap", () => {
    const before = run(0, 10);
    const after = run(1000, SLICE_CODEPOINTS);
    expect(sliceCodepoints([...before, ...after])).toStrictEqual([
      [0, 9],
      [1000, 1000 + SLICE_CODEPOINTS - 1],
    ]);
  });

  it("is a thousand characters and a gap of sixty-four", () => {
    expect(SLICE_CODEPOINTS).toBe(1000);
    expect(SLICE_GAP).toBe(64);
  });
});
