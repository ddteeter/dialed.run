import { screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * A dom test's `waitFor` and `findBy` wait a share of the test's own
 * deadline, not Testing Library's one second (`test/dom-setup.ts`, #1339).
 *
 * On a fake clock, which `waitFor` steps itself, so the waits take no time.
 */
describe("how long a dom test waits", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits a twelfth of the test's deadline, which is five seconds", async ({
    task,
  }) => {
    vi.useFakeTimers();
    const started = Date.now();
    await expect(screen.findByText("Request sent.")).rejects.toThrow(
      "Unable to find an element with the text: Request sent.",
    );
    expect(Date.now() - started).toBe(task.timeout / 12);
    expect(Date.now() - started).toBe(5000);
  });

  it("still fails for a request that never comes", async () => {
    vi.useFakeTimers();
    const request = vi.fn<() => void>();
    await expect(
      waitFor(() => {
        expect(request).toHaveBeenCalledOnce();
      }),
    ).rejects.toThrow("to be called once, but got 0 times");
  });

  it("sees a request that comes after four seconds", async () => {
    vi.useFakeTimers();
    const request = vi.fn<() => void>();
    setTimeout(request, 4000);
    await waitFor(() => {
      expect(request).toHaveBeenCalledOnce();
    });
    expect(request).toHaveBeenCalledOnce();
  });
});
