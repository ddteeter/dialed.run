import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  noReadsLeft,
  READ_MISSED,
  ReadingMark,
  ReadMissBand,
} from "../../src/modules/closet/components/FromLink";

/**
 * The link's two marks on F (Design 390.2–390.3), alone: [READING], and
 * the miss band's one announcement.
 */

const SAID =
  "Couldn't read the page. Fill in the rest yourself. The link stays on the piece.";

describe("ReadingMark", () => {
  it("is the pending verb alone, holding no reserve for a resting word", () => {
    const { container } = render(<ReadingMark />);
    const mark = container.querySelector("[data-part='reading']");

    expect(mark).toHaveTextContent(/^\[Reading\]$/u);
    // A reserved label would stack a hidden resting word under the verb.
    expect(mark?.querySelector("[style]")).toBeNull();
    expect(mark?.querySelectorAll("[aria-hidden='true']")).toHaveLength(2);
  });
});

describe("ReadMissBand", () => {
  it("says itself once, through the region it is handed", () => {
    const announce = vi.fn<(sentence: string) => void>();
    const { rerender } = render(
      <ReadMissBand words={READ_MISSED} announce={announce} />,
    );
    rerender(<ReadMissBand words={READ_MISSED} announce={announce} />);

    expect(announce).toHaveBeenCalledTimes(1);
    expect(announce).toHaveBeenCalledWith(SAID);
  });

  it("says itself through a new region when it is handed one", () => {
    const first = vi.fn<(sentence: string) => void>();
    const second = vi.fn<(sentence: string) => void>();
    const { rerender } = render(
      <ReadMissBand words={READ_MISSED} announce={first} />,
    );

    rerender(<ReadMissBand words={READ_MISSED} announce={second} />);

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledWith(SAID);
  });
});

describe("noReadsLeft", () => {
  it("says when the runner's reads come back, in the band's slot", () => {
    const announce = vi.fn<(sentence: string) => void>();
    const { container } = render(
      <ReadMissBand
        words={noReadsLeft("8:00 PM tomorrow")}
        announce={announce}
      />,
    );

    expect(container).toHaveTextContent(
      "No reads leftYou can read this link at 8:00 PM tomorrow, or fill in the rest yourself.",
    );
    expect(announce).toHaveBeenCalledWith(
      "No reads left. You can read this link at 8:00 PM tomorrow, or fill in the rest yourself.",
    );
  });
});
