import { render } from "@testing-library/react";
import type { JSX } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { useIsHydrated } from "../../src/ui/use-is-hydrated";

/**
 * Every value `useIsHydrated` returns, render by render, so the first
 * render's answer is read on its own and not only the settled one.
 */
function renders(): boolean[] {
  const seen: boolean[] = [];
  function Probe(): JSX.Element {
    seen.push(useIsHydrated());
    return <span />;
  }
  render(<Probe />);
  return seen;
}

afterEach(() => {
  delete document.documentElement.dataset.hydrated;
});

describe("useIsHydrated", () => {
  it("is false in the hydration render, and true from its effect on", () => {
    // Nothing stamped yet: the page's own hydration, which must agree
    // with the server's draw.
    const seen = renders();
    expect([seen[0], seen.at(-1)]).toStrictEqual([false, true]);
  });

  it("is true in the first render of a client navigation (#1350)", () => {
    // The root stamped itself when the page hydrated, so a screen mounted
    // by a later navigation draws its scripted controls on its first frame.
    document.documentElement.dataset.hydrated = "true";
    expect(renders()).not.toContain(false);
  });
});
