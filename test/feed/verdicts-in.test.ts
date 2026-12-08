import { describe, expect, it } from "vitest";

import { verdictsIn } from "../../src/modules/feed/consensus";

/**
 * A band's verdicts, as YOUR COVERAGE's rung counts them (design 361):
 * cold, dialed and warm alike.
 */
describe("verdictsIn", () => {
  it("counts every verdict in the band, whichever way it went", () => {
    expect(
      verdictsIn({
        bandFloorC: 5,
        label: "41–50°",
        said: "41 to 50 degrees",
        cold: 2,
        dialed: 3,
        warm: 7,
      }),
    ).toBe(12);
  });
});
