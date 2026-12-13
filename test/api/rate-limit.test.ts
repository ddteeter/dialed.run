import { describe, expect, it, vi } from "vitest";

import { isWithinReadLimit } from "../../src/modules/api/rate-limit";

/**
 * The read API's per-token ceiling (design 346 gate step 7): the limiter
 * is asked by the token's id, and its answer is the answer.
 */
function limiter(isAllowed: boolean) {
  const limit = vi.fn<RateLimit["limit"]>(() =>
    Promise.resolve({ success: isAllowed }),
  );
  return { limit };
}

describe("isWithinReadLimit", () => {
  it("asks the limiter by the token's id, and allows what it allows", async () => {
    const allowing = limiter(true);
    await expect(isWithinReadLimit("t1", allowing)).resolves.toBe(true);
    expect(allowing.limit).toHaveBeenCalledExactlyOnceWith({ key: "t1" });
  });

  it("refuses what it refuses", async () => {
    await expect(isWithinReadLimit("t1", limiter(false))).resolves.toBe(false);
  });

  it("reads the Worker's own binding by default", async () => {
    await expect(isWithinReadLimit("a-fresh-token-id")).resolves.toBe(true);
  });
});
