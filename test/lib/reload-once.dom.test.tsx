import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  RELOAD_WINDOW_SECONDS,
  didReloadOnce,
} from "../../src/lib/browser/reload-once";

/**
 * The guard on `RouteFailed`'s recovery reload (#1251). A DOM test, for a
 * real `sessionStorage`: the one that survives the reload it guards.
 */

const START = 1_800_000_000;

const storage = () => globalThis.sessionStorage;

function refused(): Storage {
  throw new DOMException("blocked", "SecurityError");
}

beforeEach(() => {
  sessionStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("didReloadOnce", () => {
  it("reloads the first time", () => {
    const reload = vi.fn();

    expect(didReloadOnce({ storage, now: START, reload })).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("refuses a second reload inside the window, so it never loops", () => {
    const reload = vi.fn();
    didReloadOnce({ storage, now: START, reload });

    expect(
      didReloadOnce({
        storage,
        now: START + RELOAD_WINDOW_SECONDS - 1,
        reload,
      }),
    ).toBe(false);
    expect(reload).toHaveBeenCalledOnce();
  });

  it("reloads again once the window has passed, for a later deploy", () => {
    const reload = vi.fn();
    didReloadOnce({ storage, now: START, reload });

    expect(
      didReloadOnce({ storage, now: START + RELOAD_WINDOW_SECONDS, reload }),
    ).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it("is a minute", () => {
    expect(RELOAD_WINDOW_SECONDS).toBe(60);
  });

  it("keeps its own key, and leaves the rest of the tab's storage alone", () => {
    sessionStorage.setItem("other", "kept");
    didReloadOnce({ storage, now: START, reload: vi.fn() });

    expect(sessionStorage.getItem("dialed.run:reloaded-at")).toBe(
      String(START),
    );
    expect(sessionStorage.getItem("other")).toBe("kept");
  });

  it("does not reload where storage is refused, since nothing could stop a loop", () => {
    const reload = vi.fn();

    expect(didReloadOnce({ storage: refused, now: START, reload })).toBe(false);
    vi.spyOn(sessionStorage, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(didReloadOnce({ storage, now: START, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});
