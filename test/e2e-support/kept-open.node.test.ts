import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { keptOpen } from "../../e2e/support/kept-open";

const IDLE_MS = 1000;

/**
Counts what is opened and closed; each opening is the next number.
*/
function counted() {
  const log: string[] = [];
  let made = 0;
  const use = keptOpen(async () => {
    made += 1;
    const value = made;
    log.push(`open ${String(value)}`);
    await Promise.resolve();
    return {
      value,
      close: async () => {
        await Promise.resolve();
        log.push(`close ${String(value)}`);
      },
    };
  }, IDLE_MS);
  return { log, use };
}

function itself(value: number): Promise<number> {
  return Promise.resolve(value);
}

describe("keptOpen", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shares one opening between calls that follow each other", async () => {
    const { log, use } = counted();
    expect(await use(itself)).toBe(1);
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(await use(itself)).toBe(1);
    // The second call started the wait again.
    await vi.advanceTimersByTimeAsync(IDLE_MS - 1);
    expect(log).toStrictEqual(["open 1"]);
  });

  it("closes once idle, and opens again for a later call", async () => {
    const { log, use } = counted();
    await use(itself);
    await vi.advanceTimersByTimeAsync(IDLE_MS);
    expect(log).toStrictEqual(["open 1", "close 1"]);
    expect(await use(itself)).toBe(2);
  });

  it("stays open while any call is still using it", async () => {
    const { log, use } = counted();
    const long = use(async () => {
      await new Promise((resolve) => setTimeout(resolve, IDLE_MS * 3));
    });
    await use(itself);
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    expect(log).toStrictEqual(["open 1"]);
    await vi.advanceTimersByTimeAsync(IDLE_MS * 2);
    await long;
    expect(log).toStrictEqual(["open 1", "close 1"]);
  });

  it("passes on a caller's failure and stays usable", async () => {
    const { log, use } = counted();
    await expect(
      use(() => Promise.reject(new Error("the row was refused"))),
    ).rejects.toThrow("the row was refused");
    expect(await use(itself)).toBe(1);
    expect(log).toStrictEqual(["open 1"]);
  });

  it("tries again after an opening that failed", async () => {
    let tries = 0;
    const use = keptOpen(() => {
      tries += 1;
      return tries === 1
        ? Promise.reject(new Error("no runtime"))
        : Promise.resolve({ value: tries, close: () => Promise.resolve() });
    }, IDLE_MS);
    await expect(use(itself)).rejects.toThrow("no runtime");
    expect(await use(itself)).toBe(2);
  });
});
