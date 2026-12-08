import { screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { TabItem } from "../../src/ui/TabItem";
import { renderWithRouter } from "../modules/run-fixtures";

/**
 * A lit tab is the current item in the set, except while its screen is
 * still loading: then the old screen is up and the router calls its tab
 * the page, so this one claiming "current" too left a listener two answers
 * (#1639 A61). Rendered away from `/closet`, so the router's own
 * `aria-current="page"` does not cover what the tab says.
 */
function tab(props: { active: boolean; isSlow?: boolean }) {
  return renderWithRouter(
    <ul>
      <TabItem
        to="/closet"
        itemClass="flex"
        activeClass="lit"
        restingClass="resting"
        {...props}
      >
        Closet
      </TabItem>
    </ul>,
  );
}

describe("TabItem's aria-current", () => {
  it("is the current item while lit", async () => {
    await tab({ active: true });
    const link = screen.getByRole("link", { name: "Closet" });
    expect(link).toHaveAttribute("aria-current", "true");
    expect(link).toHaveClass("lit");
  });

  it("is not current while its screen is still loading, though still lit", async () => {
    await tab({ active: true, isSlow: true });
    const link = screen.getByRole("link", { name: "Closet" });
    expect(link).not.toHaveAttribute("aria-current");
    expect(link).toHaveClass("lit");
  });

  it("is nothing at rest, slow route or not", async () => {
    await tab({ active: false, isSlow: true });
    const link = screen.getByRole("link", { name: "Closet" });
    expect(link).not.toHaveAttribute("aria-current");
    expect(link).toHaveClass("resting");
  });
});
