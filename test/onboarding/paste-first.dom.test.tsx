import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PasteFirst } from "../../src/modules/onboarding/components/PasteFirst";
import type { NameableItem } from "../../src/modules/onboarding/naming";
import { SECONDARY_PILL } from "../../src/ui";

const tights: NameableItem = {
  itemId: "running-tights",
  label: "Running tights",
  subtitle: ["Bottom", "Generic"],
  shown: { brand: "Plain", name: "Running tights" },
};

const shell: NameableItem = {
  itemId: "rain-shell",
  label: "Rain shell",
  subtitle: ["Top", "Generic"],
  shown: { brand: "Plain", name: "Rain shell" },
};

/**
 * P2.5 with a stand-in paste whose "Draft one" button reports one more
 * draft, as BulkPaste's `onDrafts` does after a paste.
 */
function renderStep(items: readonly NameableItem[], initialDrafts = 0) {
  const onDone = vi.fn();
  let drafts = initialDrafts;
  render(
    <PasteFirst
      bulk={(onDrafts) => (
        <button
          type="button"
          onClick={() => {
            drafts += 1;
            onDrafts(drafts);
          }}
        >
          Draft one
        </button>
      )}
      initialDrafts={initialDrafts}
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

describe("PasteFirst (P2.5, Design 390.5, Round 67)", () => {
  it("leads with the paste, then Add by hand, then Skip in the secondary slot", () => {
    renderStep([tights]);
    const paste = screen.getByRole("button", { name: "Draft one" });
    const byHand = screen.getByRole("button", { name: "Add by hand" });
    const skip = screen.getByRole("button", { name: "Skip for now" });
    expect(
      paste.compareDocumentPosition(byHand) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      byHand.compareDocumentPosition(skip) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(byHand).toHaveClass("target", ...SECONDARY_PILL.split(" "));
    expect(skip).toHaveClass("target", ...SECONDARY_PILL.split(" "));
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
    expect(screen.queryByText("Running tights")).toBeNull();
  });

  it("opens the naming list in place under OR NAME THEM, focused on its first piece (393)", async () => {
    renderStep([tights, shell]);
    await userEvent.click(screen.getByRole("button", { name: "Add by hand" }));
    expect(screen.getByText("Running tights")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add by hand" })).toBeNull();
    // A heading, so moving by heading reaches the second way in (#1638 A58).
    const kicker = screen.getByRole("heading", {
      level: 2,
      name: "Or name them",
    });
    // The first piece's, not the last's.
    const nameIt = within(
      screen.getByText("Running tights").closest("li") ?? document.body,
    ).getByRole("button", { name: "Name it" });
    expect(
      kicker.compareDocumentPosition(nameIt) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(nameIt).toHaveFocus();
    expect(
      screen.getAllByRole("button", { name: "Skip for now" }),
    ).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Draft one" })).toBeVisible();
  });

  it("reads Next once a draft exists, and leaves the step either way (394)", async () => {
    const onDone = renderStep([]);
    await userEvent.click(screen.getByRole("button", { name: "Skip for now" }));
    await userEvent.click(screen.getByRole("button", { name: "Draft one" }));
    expect(screen.queryByRole("button", { name: "Skip for now" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(onDone).toHaveBeenCalledTimes(2);
  });

  it("reads Next from the start when the page loads with drafts", () => {
    renderStep([], 2);
    expect(screen.getByRole("button", { name: "Next" })).toBeVisible();
  });

  it("offers no Add by hand with nothing to name, and nothing in its place", () => {
    renderStep([]);
    expect(screen.queryByRole("button", { name: "Add by hand" })).toBeNull();
    expect(screen.queryByText("Or name them")).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(2);
  });
});
