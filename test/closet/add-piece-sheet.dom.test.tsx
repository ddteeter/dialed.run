import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AddPieceInSheet } from "../../src/modules/closet/components/AddPieceSheet";
import type { AddPieceProps } from "../../src/modules/closet/components/AddPiece";
import { withBell } from "../modules/feed-fixtures";
import { keepAsPicked } from "../photo-steps";

/**
 * F in a sheet over A2 with an empty closet (#1106): the closet's add in
 * the closet's words, with no heading of its own (the sheet's title is
 * it), and the saved piece handed back.
 */
function renderInSheet(isOpen = true) {
  const save = vi.fn<AddPieceProps["form"]["save"]>(() =>
    Promise.resolve({ id: "01ITEM" }),
  );
  const onAdded = vi.fn<(itemId: string) => void>();
  const onClose = vi.fn<() => void>();
  const searchBrands = vi.fn<
    NonNullable<AddPieceProps["form"]["searchBrands"]>
  >(() => Promise.resolve([]));
  render(
    withBell(
      <AddPieceInSheet
        zone={{ homeZone: "America/Chicago" }}
        tempUnit="f"
        sheet={{ open: isOpen, onClose, onAdded }}
        actions={{
          read: vi.fn<AddPieceProps["read"]>(),
          poll: vi.fn<AddPieceProps["poll"]>(),
          save,
          change: vi.fn<AddPieceProps["form"]["change"]>(),
          searchBrands,
          photo: {
            upload: () => Promise.resolve({ ok: true }),
            remove: () => Promise.resolve(),
            renderStep: keepAsPicked,
          },
        }}
      />,
    ),
  );
  return { save, onAdded, onClose, searchBrands };
}

/**
 * A save still on its way.
 */
function neverSettles(): Promise<{ id: string }> {
  return new Promise(() => {
    // Never settles.
  });
}

describe("AddPieceInSheet", () => {
  it("opens at the paste, titled with F's heading and drawing none of its own", () => {
    renderInSheet();

    const sheet = screen.getByRole("dialog", { name: "Add a piece" });
    expect(within(sheet).getByLabelText("Paste a product link")).toBeVisible();
    // The sheet's title is the one heading; F adds no h1, back or bell.
    expect(
      within(sheet)
        .getAllByRole("heading")
        .map((heading) => heading.textContent),
    ).toStrictEqual(["Add a piece"]);
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button", { name: "Notifications" })).toBeNull();
    expect(document.querySelector("[data-part='primary']")).not.toHaveClass(
      "mx-auto",
    );
  });

  it("saves in the closet's words, and hands back the piece it made", async () => {
    const { save, onAdded, searchBrands } = renderInSheet();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add by hand" }));
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    await user.type(screen.getByLabelText(/^Brand/u), "P");
    await user.type(await screen.findByLabelText("Model / name"), "Plain tee");
    await user.click(screen.getByRole("radio", { name: "Half-zip" }));

    await user.click(screen.getByRole("button", { name: "Add to closet" }));

    await waitFor(() => {
      expect(onAdded).toHaveBeenCalledWith("01ITEM");
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(searchBrands).toHaveBeenCalledWith({ data: { prefix: "P" } });
    expect(
      await screen.findByText("Added to your closet."),
    ).toBeInTheDocument();
  });

  it("mounts F only while open", () => {
    renderInSheet(false);
    expect(screen.queryByLabelText("Paste a product link")).toBeNull();
  });

  it("asks to close on the ✕", async () => {
    const { onClose } = renderInSheet();
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Close" }));

    expect(onClose).toHaveBeenCalled();
  });

  it("shows Adding while the save is on its way", async () => {
    const { save } = renderInSheet();
    save.mockReturnValue(neverSettles());
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Add by hand" }));
    await user.type(await screen.findByLabelText("Model / name"), "Plain tee");
    await user.click(screen.getByRole("radio", { name: "Half-zip" }));

    await user.click(screen.getByRole("button", { name: "Add to closet" }));

    expect(
      await screen.findByRole("button", { name: /Adding/u }),
    ).toBeVisible();
  });
});
