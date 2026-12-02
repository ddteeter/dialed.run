import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { HiVizChip } from "../../src/ui";
import { expectChip } from "./hiviz-chip";

describe("HiVizChip (Design 395.3)", () => {
  it("puts its words on an ink chip, in MONO.xs", () => {
    const { container } = render(<HiVizChip>No reads left</HiVizChip>);
    const chip = container.firstElementChild;

    expectChip(chip, "No reads left");
    expect(chip?.firstElementChild).toHaveClass(
      "font-mono",
      "text-mono-xs",
      "uppercase",
    );
  });
});
