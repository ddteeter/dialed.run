import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { useLoadedState } from "../../src/ui/loaded-state";

interface Units {
  temp: string;
  distance: string;
}

function following(loaded: Units | undefined) {
  return renderHook(
    (props: { loaded: Units | undefined }) => useLoadedState(props.loaded),
    { initialProps: { loaded } },
  );
}

describe("useLoadedState (#2285)", () => {
  it("starts at what was loaded, and keeps what is set", () => {
    const hook = following({ temp: "f", distance: "mi" });
    expect(hook.result.current[0]).toStrictEqual({ temp: "f", distance: "mi" });

    act(() => {
      hook.result.current[1]({ temp: "c", distance: "mi" });
    });

    expect(hook.result.current[0]).toStrictEqual({ temp: "c", distance: "mi" });
  });

  it("starts again when the page loads something else", () => {
    const hook = following({ temp: "f", distance: "mi" });
    act(() => {
      hook.result.current[1]({ temp: "c", distance: "mi" });
    });

    hook.rerender({ loaded: { temp: "f", distance: "km" } });

    expect(hook.result.current[0]).toStrictEqual({ temp: "f", distance: "km" });
  });

  it("keeps what is set when the page loads the same values again, in another object", () => {
    const hook = following({ temp: "f", distance: "mi" });
    act(() => {
      hook.result.current[1]({ temp: "c", distance: "mi" });
    });

    hook.rerender({ loaded: { temp: "f", distance: "mi" } });

    expect(hook.result.current[0]).toStrictEqual({ temp: "c", distance: "mi" });
  });

  it("follows the loaded value once only: what is set after a new load stays", () => {
    const hook = following({ temp: "f", distance: "mi" });
    const next = { temp: "f", distance: "km" };
    hook.rerender({ loaded: next });
    act(() => {
      hook.result.current[1]({ temp: "c", distance: "km" });
    });

    hook.rerender({ loaded: next });

    expect(hook.result.current[0]).toStrictEqual({ temp: "c", distance: "km" });
  });

  it("follows a value that arrives or goes", () => {
    const hook = following(undefined);
    hook.rerender({ loaded: { temp: "f", distance: "mi" } });
    expect(hook.result.current[0]).toStrictEqual({ temp: "f", distance: "mi" });

    hook.rerender({ loaded: undefined });

    expect(hook.result.current[0]).toBeUndefined();
  });
});
