import { describe, expect, it } from "vitest";

import {
  failIfReached,
  NETWORK_REFUSED,
  refusingFetch,
} from "./refuse-network";

/**
 * No worker test reaches the network (`./refuse-network.ts`): every host
 * is refused, a real one as much as one nobody registered, and the test
 * that asked fails even when the code under it caught the refusal.
 */
describe("the test pool's network", () => {
  it("is the refusing fetch in every worker test", () => {
    expect(globalThis.fetch).toBe(refusingFetch);
  });

  it("refuses a host a sink really calls, and fails the test that asked even when the refusal was caught", async () => {
    await expect(
      fetch("https://api.openai.com/v1/moderations", { method: "POST" }),
    ).rejects.toThrow(
      new TypeError(`${NETWORK_REFUSED}: https://api.openai.com`),
    );
    expect(() => {
      failIfReached();
    }).toThrow(
      new Error(`${NETWORK_REFUSED}; this test asked https://api.openai.com`),
    );
  });

  it("refuses a host no sink names, by a Request or a URL, naming each origin once", async () => {
    try {
      await fetch(new Request("https://fonts.example/a.woff"));
    } catch {
      // Caught, as a sink that degrades catches it.
    }
    try {
      await fetch(new URL("https://fonts.example/b.woff"));
    } catch {
      // Caught again.
    }
    try {
      await fetch("not a url");
    } catch {
      // Named as it was asked.
    }
    expect(() => {
      failIfReached();
    }).toThrow(
      new Error(
        `${NETWORK_REFUSED}; this test asked https://fonts.example, not a url`,
      ),
    );
  });

  it("passes a test that asked for nothing", () => {
    expect(() => {
      failIfReached();
    }).not.toThrow();
  });
});
