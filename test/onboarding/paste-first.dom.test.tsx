import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PasteFirst } from "../../src/modules/onboarding/components/PasteFirst";
import type { NameableItem } from "../../src/modules/onboarding/naming";

const tights: NameableItem = {
  itemId: "running-tights",
  label: "Running tights",
  subtitle: "Bottom · Generic",
};

function renderStep(items: readonly NameableItem[]) {
  const onDone = vi.fn();
  render(
    <PasteFirst
      bulk={<p>The paste box</p>}
      naming={{
        offer: { items, totalCount: items.length },
        nameGarment: vi.fn(),
        brandOptions: [],
        modelOptions: [],
        onBrandInput: vi.fn(),
      }}
      onDone={onDone}
    />,
  );
  return onDone;
}

describe("PasteFirst (P2.5, Design 390.5)", () => {
  it("leads with the paste, then Add by hand, then Next and Skip", () => {
    renderStep([tights]);
    const paste = screen.getByText("The paste box");
    const byHand = screen.getByRole("button", { name: "Add by hand" });
    const next = screen.getByRole("button", { name: "Next" });
    expect(
      paste.compareDocumentPosition(byHand) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      byHand.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(byHand).toHaveClass("target");
    expect(screen.queryByText("Running tights")).toBeNull();
  });

  it("opens the naming list in place, which brings its own Next and Skip", async () => {
    renderStep([tights]);
    await userEvent.click(screen.getByRole("button", { name: "Add by hand" }));
    expect(screen.getByText("Running tights")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add by hand" })).toBeNull();
    expect(screen.getAllByRole("button", { name: "Next" })).toHaveLength(1);
    expect(screen.getByText("The paste box")).toBeVisible();
  });

  it("offers no Add by hand with nothing to name, and can still be left", async () => {
    const onDone = renderStep([]);
    expect(screen.queryByRole("button", { name: "Add by hand" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone).toHaveBeenCalledTimes(2);
  });
});
