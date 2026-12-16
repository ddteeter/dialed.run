import { describe, expect, it } from "vitest";

import { takedownRequests } from "../../src/db/schema-core";
import { HOLD_STATES } from "../../src/lib/contracts/hold-states";

describe("a removal request's hold states", () => {
  it("are what the column takes", () => {
    expect(HOLD_STATES).toStrictEqual(takedownRequests.holdState.enumValues);
  });
});
