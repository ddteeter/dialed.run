import { describe, expect, it, vi } from "vitest";

import { controlRefusalMessage } from "../../src/lib/control-refusal";
import {
  changedSinceLoaded,
  seenRevisionSchema,
  seenTimeSchema,
  whileFresh,
} from "../../src/lib/seen-revision";
import { COUNT_MAX, LAST_SECOND } from "../../src/lib/sized";

/**
 * The state a screen saw, sent back with a press (design 321, #1403,
 * #1404): its revision's shape, the refusal of a press that holds an old
 * one, and the page read again after it.
 */
describe("seenRevisionSchema", () => {
  it("takes a whole revision from 0 up, and nothing else", () => {
    expect(seenRevisionSchema.parse(0)).toBe(0);
    expect(seenRevisionSchema.parse(12)).toBe(12);
    for (const refused of [-1, 1.5, "3", undefined]) {
      expect(seenRevisionSchema.safeParse(refused).success).toBe(false);
    }
  });

  it("takes a revision up to a billion, and none past it", () => {
    expect(seenRevisionSchema.parse(COUNT_MAX)).toBe(COUNT_MAX);
    expect(seenRevisionSchema.safeParse(COUNT_MAX + 1).success).toBe(false);
  });
});

describe("seenTimeSchema", () => {
  it("takes a whole second from 0 to the last a Date holds, and nothing else", () => {
    expect(seenTimeSchema.parse(0)).toBe(0);
    expect(seenTimeSchema.parse(LAST_SECOND)).toBe(LAST_SECOND);
    for (const refused of [-1, 1.5, "3", LAST_SECOND + 1]) {
      expect(seenTimeSchema.safeParse(refused).success).toBe(false);
    }
  });
});

describe("changedSinceLoaded", () => {
  it("is a control refusal in the owner's words", () => {
    expect(controlRefusalMessage(changedSinceLoaded())).toBe(
      "This changed since the page loaded.",
    );
  });
});

describe("whileFresh", () => {
  it("answers what the press answered, and reads nothing again", async () => {
    const onStale = vi.fn();
    expect(await whileFresh(() => Promise.resolve(7), onStale)).toBe(7);
    expect(onStale).not.toHaveBeenCalled();
  });

  it("reads the page again for a refusal, and still throws it", async () => {
    const onStale = vi.fn();
    const refusal = changedSinceLoaded();
    await expect(
      whileFresh(() => Promise.reject(refusal), onStale),
    ).rejects.toBe(refusal);
    expect(onStale).toHaveBeenCalledOnce();
  });

  it("reads nothing again for any other failure", async () => {
    const onStale = vi.fn();
    const failure = new Error("D1 unavailable");
    await expect(
      whileFresh(() => Promise.reject(failure), onStale),
    ).rejects.toBe(failure);
    expect(onStale).not.toHaveBeenCalled();
  });

  it("throws a refusal with nothing to read the page again", async () => {
    const refusal = changedSinceLoaded();
    await expect(
      whileFresh(() => Promise.reject(refusal), undefined),
    ).rejects.toBe(refusal);
  });
});
