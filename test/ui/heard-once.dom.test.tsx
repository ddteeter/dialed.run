import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Drawn } from "../../src/ui";

describe("Drawn (#1123: heard once)", () => {
  it("hides its copy from a reader while the region says it", () => {
    const { container } = render(
      <Drawn isHeard>Nothing saved. The connection dropped.</Drawn>,
    );
    const copy = container.firstElementChild;

    expect(copy).toHaveAttribute("aria-hidden", "true");
    expect(copy).toHaveTextContent("Nothing saved. The connection dropped.");
  });

  it("gives the copy back once the region says something else", () => {
    const { container, rerender } = render(
      <Drawn isHeard>No runner found for @ravi.</Drawn>,
    );
    rerender(<Drawn isHeard={false}>No runner found for @ravi.</Drawn>);

    expect(container.firstElementChild).not.toHaveAttribute("aria-hidden");
    expect(screen.getByText("No runner found for @ravi.")).toBeVisible();
  });

  it("is a span that wears the caller's class", () => {
    const { container } = render(
      <Drawn isHeard={false} className="text-body">
        Case over. The photo is back.
      </Drawn>,
    );
    const copy = container.firstElementChild;

    expect(copy?.tagName).toBe("SPAN");
    expect(copy).toHaveClass("text-body");
  });
});
