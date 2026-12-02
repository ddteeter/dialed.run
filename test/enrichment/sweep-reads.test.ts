import { describe, expect, it, vi } from "vitest";

import { linkReads } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import type { EnrichmentMessage } from "../../src/modules/enrichment/queue-messages";
import { redispatchStalledEnrichments } from "../../src/modules/enrichment/sweep";

/**
 * The hourly enrichment sweep re-drives a link's read as well as a product
 * (design 318): `redispatchStalledEnrichments` hands the read sweep the same
 * queue and reporter it was given.
 */
describe("redispatchStalledEnrichments: a link's reads", () => {
  it("sends a stalled read down the queue it was handed", async () => {
    const now = nowSeconds();
    const readId = newUlid();
    await primaryCoreDb()
      .insert(linkReads)
      .values({
        id: readId,
        url: "https://shop.example.com/products/stalled",
        status: "pending",
        claimedAt: now - 16 * 60,
        createdAt: now - 16 * 60,
      });
    const sent: EnrichmentMessage[] = [];
    const queue = {
      send: (message: EnrichmentMessage) => {
        sent.push(message);
        return Promise.resolve();
      },
    };

    await redispatchStalledEnrichments([], queue, vi.fn());

    expect(sent).toContainEqual({ type: "read-link", readId });
  });
});
