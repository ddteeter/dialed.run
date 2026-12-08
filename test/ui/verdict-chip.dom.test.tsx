import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { verdictScale } from "../../src/lib/contracts";
import { VerdictChip } from "../../src/ui";
import { verdictHue } from "../../src/ui/verdict-hue";

/**
 * A run's verdict in a row or a card: the T2 chip on E1, D, `/@handle`
 * and `/kit` (Round 62 · 361.5, which retired E1 and D's outlined pill).
 */
describe("VerdictChip", () => {
  it("fills each step with its T2 hue and says its word in mono", () => {
    for (const step of verdictScale) {
      const { unmount } = render(<VerdictChip verdict={step.value} />);
      const chip = screen.getByText(step.label).parentElement;
      expect(chip).toHaveAttribute("data-part", "verdict-chip");
      expect(chip).toHaveClass(
        "shrink-0",
        "rounded-pill",
        "border",
        "px-2",
        "py-1",
        ...verdictHue(step.value).split(" "),
      );
      expect(screen.getByText(step.label)).toHaveClass("text-mono-xs");
      // Heard as a verdict, not the weather: "Verdict: A bit warm", with
      // the lead said and never drawn (#1639 A1).
      expect(chip?.textContent).toBe(`Verdict: ${step.label}`);
      expect(screen.getByText("Verdict:")).toHaveClass("sr-only");
      expect(chip?.firstElementChild).toBe(screen.getByText("Verdict:"));
      unmount();
    }
  });

  it("names its place where a screen calls it something else", () => {
    render(<VerdictChip verdict={0} part="verdict-badge" />);
    expect(screen.getByText("Dialed").parentElement).toHaveAttribute(
      "data-part",
      "verdict-badge",
    );
  });

  it("is absent with no verdict, or one off the scale", () => {
    for (const verdict of [undefined, 3]) {
      const { container, unmount } = render(<VerdictChip verdict={verdict} />);
      expect(container).toBeEmptyDOMElement();
      unmount();
    }
  });
});
