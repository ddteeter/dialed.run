import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import {
  FromLink,
  noReadsLeft,
  READ_MISSED,
  ReadingMark,
  ReadMissBand,
} from "../../src/modules/closet/components/FromLink";
import { expectChip } from "../ui/hiviz-chip";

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
      "Link limit reachedYou can try this link at 8:00 PM tomorrow, or fill in the rest yourself.",
    );
    expect(announce).toHaveBeenCalledWith(
      "Link limit reached. You can try this link at 8:00 PM tomorrow, or fill in the rest yourself.",
    );
  });
});

describe("the hi-viz chip (Design 395.3)", () => {
  it("puts [READING] on an ink chip", () => {
    const { container } = render(<ReadingMark />);

    const mark = container.querySelector("[data-part='reading']");

    expectChip(
      mark?.querySelector(":scope > [data-part='hiviz-chip']"),
      "[Reading]",
    );
  });

  // Each row's words are made when its test runs, not while the file is
  // collected (#1844).
  it.each([
    ["the miss band's", () => READ_MISSED, "Couldn't read the page"],
    ["no reads left's", () => noReadsLeft("8:00 PM"), "Link limit reached"],
  ])(
    "puts %s kicker on an ink chip, and the sentence on the page",
    (_, wordsOf, kicker) => {
      const words = wordsOf();
      const { container } = render(
        <ReadMissBand words={words} announce={vi.fn()} />,
      );
      const band = container.querySelector("[data-part='read-missed']");
      const chips =
        band?.querySelectorAll(":scope > [data-part='hiviz-chip']") ?? [];

      expect(chips).toHaveLength(1);
      expectChip(chips[0], kicker);
      expect(chips[0]).not.toHaveTextContent(words.sentence);
    },
  );
});

describe("395.3's other half: text-safe teal, and a band with no fill", () => {
  it("draws FROM LINK and the filled edge in the teal that is text's", () => {
    const { container } = render(
      <FromLink isActive isTagged>
        <input aria-label="Brand" />
      </FromLink>,
    );
    const field = container.querySelector("[data-part='link-field']");
    const tag = field?.querySelector(":scope > span");

    expect(tag).toHaveTextContent("From link");
    expect(tag).toHaveClass("text-dialed-text");
    expect(tag?.className).not.toMatch(/\b(?:text-teal|text-hi-?viz)/u);
    expect(field?.className).toContain(
      "[&_.field-box:not([data-invalid])]:border-dialed-text",
    );
    expect(field?.className).not.toMatch(/border-(?:teal|hi-viz)\b/u);
  });

  it("draws the miss band with an ink border and no fill", () => {
    const { container } = render(
      <ReadMissBand words={READ_MISSED} announce={vi.fn()} />,
    );
    const band = container.querySelector("[data-part='read-missed']");

    expect(band).toHaveClass("border", "border-ink");
    expect(band?.className).not.toMatch(/(?:^|\s)bg-/u);
  });
});
