import { describe, expect, it } from "vitest";

import {
  decide as decideAgainst,
  imageCategories,
  reviewFloorsOf,
  type CategoryScores,
} from "../../src/modules/safety/screening/classifier/moderation";

/**
 * Invented hold scores, not production's (which are config, design 183):
 * the rule is what is under test, so any numbers with one looser category
 * do. `violence/graphic` is looser than `sexual`, as a real table may be.
 */
const thresholds: CategoryScores = {
  sexual: 0.6,
  violence: 0.6,
  "violence/graphic": 0.5,
  "self-harm": 0.5,
  "self-harm/intent": 0.5,
  "self-harm/instructions": 0.5,
};
/**
 * Derived when a test asks, not while the file is collected (#1844).
 */
function reviewFloors() {
  return reviewFloorsOf(thresholds);
}

function decide(scores: CategoryScores) {
  return decideAgainst(scores, thresholds);
}

/**
 * All-zero scores, the shape a benign flat-lay produces. Tests raise one
 * category at a time from here, so each assertion is about exactly one
 * threshold.
 */
function clean(overrides: Partial<CategoryScores> = {}): CategoryScores {
  const zeroes = Object.fromEntries(
    imageCategories.map((category) => [category, 0]),
  ) as CategoryScores;
  return { ...zeroes, ...overrides };
}

describe("the threshold rule", () => {
  it("passes an ordinary photo", () => {
    expect(decide(clean())).toBe("pass");
  });

  it("flags a category that reaches its threshold exactly", () => {
    // `>=`, not `>`. The boundary is a real decision: a score sitting
    // exactly on the line should flag, because the threshold is "this much
    // is too much" rather than "more than this".
    expect(decide(clean({ sexual: thresholds.sexual }))).toBe("flag");
  });

  it("does not flag a category just under its threshold", () => {
    // Just under the block line is the review band, not a pass: the photo
    // stays visible either way, and the difference is whether anyone is
    // asked to look at it.
    expect(decide(clean({ sexual: thresholds.sexual - 0.0001 }))).toBe(
      "review",
    );
  });

  it("uses each category's own threshold, not one shared number", () => {
    // violence/graphic is looser than sexual. A score of 0.55 is over one
    // and under the other, so a single shared threshold would answer this
    // pair identically and this test would fail.
    expect(thresholds["violence/graphic"]).toBeLessThan(thresholds.sexual);
    expect(decide(clean({ "violence/graphic": 0.55 }))).toBe("flag");
    expect(decide(clean({ sexual: 0.55 }))).not.toBe("flag");
  });

  it("flags when any single category crosses, not only when several do", () => {
    for (const category of imageCategories) {
      expect(decide(clean({ [category]: 1 }))).toBe("flag");
    }
  });

  it("does not add categories together", () => {
    // Four categories at 0.45 is not the same as one at 0.6. A rule that
    // summed or averaged would flag this, and a photo that is mildly
    // nothing-in-particular on several axes is a normal photo.
    expect(
      decide(
        clean({
          sexual: 0.45,
          violence: 0.45,
          "self-harm": 0.45,
          "violence/graphic": 0.45,
        }),
      ),
    ).not.toBe("flag");
  });
});

describe("the review band", () => {
  it("passes a photo under every review floor", () => {
    // The band has a bottom. Without one, every photo with any non-zero
    // score would land in front of an operator, which is the same as
    // having no queue at all.
    const floors = reviewFloors();
    for (const category of imageCategories) {
      expect(decide(clean({ [category]: floors[category] - 0.0001 }))).toBe(
        "pass",
      );
    }
  });

  it("reviews a photo that reaches a floor exactly", () => {
    // `>=` on this boundary too, and for the same reason the block line
    // uses it: the floor is "this much is worth a look".
    const floors = reviewFloors();
    for (const category of imageCategories) {
      expect(decide(clean({ [category]: floors[category] }))).toBe("review");
    }
  });

  it("flags rather than reviews when a score is over both lines", () => {
    // The stronger answer wins. A rule that checked the floor first would
    // answer `review` for a score of 1.0 and never hide anything.
    for (const category of imageCategories) {
      expect(decide(clean({ [category]: 1 }))).toBe("flag");
    }
  });

  it("keeps every floor below its own threshold", () => {
    // The ordering IS the design: a floor at or above its threshold would
    // make the middle band empty at best, and at worst would swallow the
    // block decision entirely. Derived from the holds, so this pins the
    // derivation rather than a pair of hand-written numbers.
    for (const category of imageCategories) {
      expect(reviewFloors()[category]).toBeGreaterThan(0);
      expect(reviewFloors()[category]).toBeLessThan(thresholds[category]);
    }
  });
});

describe("the categories", () => {
  it("halves each category's own hold for its floor", () => {
    for (const category of imageCategories) {
      expect(reviewFloors()[category]).toBe(thresholds[category] / 2);
    }
  });

  it("does not include the text-only categories", () => {
    // sexual/minors is text-only, so it scores 0 on every image. Listing it
    // here would imply this classifier covers CSAM, which it does not —
    // that is Cloudflare's scanning tool, configured outside this lane.
    const names: readonly string[] = imageCategories;
    expect(names).not.toContain("sexual/minors");
    expect(names).not.toContain("harassment");
    expect(names).not.toContain("hate");
    expect(names).not.toContain("illicit");
  });
});
