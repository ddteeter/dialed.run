import { describe, expect, it } from "vitest";

import { newUlid } from "../../src/lib/ids";
import { LAST_MILLISECOND } from "../../src/lib/sized";
import { enrichmentMessageSchema } from "../../src/modules/enrichment/queue-messages";

/**
 * The wire format between two deploys (law 9): every message an earlier
 * deploy could have sent still parses.
 */
describe("enrichmentMessageSchema", () => {
  it("parses the longest message of each kind an earlier deploy could send", () => {
    const messages = [
      { type: "enrich", productId: newUlid(), askedAt: LAST_MILLISECOND },
      { type: "read-link", readId: newUlid() },
    ];
    for (const message of messages) {
      expect(enrichmentMessageSchema.parse(message)).toStrictEqual(message);
    }
  });

  it("refuses an ask past the last millisecond a Date holds", () => {
    expect(
      enrichmentMessageSchema.safeParse({
        type: "enrich",
        productId: newUlid(),
        askedAt: LAST_MILLISECOND + 1,
      }).success,
    ).toBe(false);
  });
});
