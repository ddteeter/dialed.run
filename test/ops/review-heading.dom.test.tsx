import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ReviewHeading } from "../../src/modules/ops/desk/components/ReviewHeading";
import { drawnText, saidText } from "../modules/spoken-text";

/**
 * Review's header on the Desk (round 44 #106): the rail's word, and D1's
 * bracketed counts beside it, never hidden.
 */
describe("ReviewHeading", () => {
  it("names the page as the rail does, with what waits and what was decided", () => {
    render(<ReviewHeading counts={{ waiting: 4, decidedToday: 2 }} />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent(/^Review$/u);
    expect(heading).toHaveClass(
      "m-0",
      "font-display",
      "text-title",
      "uppercase",
    );
    const drawn = screen.getByText("4 waiting · 2 decided today");
    const counts = drawn.parentElement;
    expect(drawnText(counts)).toBe("[4 waiting · 2 decided today]");
    // The dot is drawn, the comma said (#1639 A10).
    expect(drawn).toHaveAttribute("aria-hidden", "true");
    expect(saidText(counts)).toBe("4 waiting, 2 decided today");
    expect(counts).toHaveClass("text-muted", "uppercase");
    expect(heading.parentElement).toHaveClass(
      "flex",
      "flex-wrap",
      "items-baseline",
      "gap-3",
    );
  });

  it("still shows the counts when nothing is waiting", () => {
    render(<ReviewHeading counts={{ waiting: 0, decidedToday: 0 }} />);
    expect(screen.getByText("0 waiting · 0 decided today")).toBeInTheDocument();
  });

  it("takes focus from script only, never from Tab (round 45 #103)", () => {
    render(<ReviewHeading counts={{ waiting: 0, decidedToday: 0 }} />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute(
      "tabindex",
      "-1",
    );
  });
});
