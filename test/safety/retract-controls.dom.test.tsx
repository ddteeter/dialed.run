import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  DeletePhoto,
  RetractEntry,
} from "../../src/modules/feed/entries/components/RetractEntry";
import { DeleteRun } from "../../src/modules/runs/components/DeleteRun";
import { ICON_BUTTON } from "../../src/ui/form";
import { ICONS } from "../../src/ui/icons";
import { expectTheColumn } from "../ui/the-column";

/**
 * SAF-3's controls: who sees them, what each sheet says, what each one
 * sends, and what a failure leaves on screen.
 */

async function renderWithRouter(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

const OWNER = "01OWNER";
const PHOTO_ID = "01JPHOTO0000000000000000AA";
const entry = { id: "01ENTRY", userId: OWNER };

function retractEntry(overrides: {
  viewerId?: string;
  retract?: () => Promise<unknown>;
  onRetracted?: () => Promise<void>;
}) {
  return (
    <RetractEntry
      entry={entry}
      viewerId={overrides.viewerId ?? OWNER}
      retract={overrides.retract ?? vi.fn(() => Promise.resolve())}
      onRetracted={overrides.onRetracted ?? vi.fn(() => Promise.resolve())}
    />
  );
}

describe("RetractEntry: D's foot (round 27 #26)", () => {
  it("offers nothing to anyone but the owner", async () => {
    await renderWithRouter(retractEntry({ viewerId: "01STRANGER" }));
    expect(screen.queryByRole("button", { name: /Delete/ })).toBeNull();
    expect(screen.queryByText("Yours")).toBeNull();
  });

  it("offers the owner the entry under a YOURS kicker, and no photo", async () => {
    await renderWithRouter(retractEntry({}));
    expectTheColumn();
    expect(
      screen
        .getAllByRole("button", { name: /^Delete/ })
        .map((b) => b.textContent),
    ).toStrictEqual(["Delete this entry"]);
    const kicker = screen.getByText("Yours");
    expect(kicker).toHaveClass("text-mono-xs");
    // Drawn, not heard: the button says "this entry" (#1633 A16).
    expect(kicker).toHaveAttribute("aria-hidden", "true");
    expect(kicker.nextElementSibling).toBe(
      screen.getByRole("button", { name: "Delete this entry" }),
    );
  });

  it("draws the owner's delete at TYPE.body 600 in --cold-text, underlined (R55·213)", async () => {
    await renderWithRouter(retractEntry({}));
    const link = screen.getByRole("button", { name: "Delete this entry" });
    expect(link).toHaveClass(
      "target",
      "self-start",
      "py-3",
      "text-body",
      "font-semibold",
      "text-cold-text",
      "underline",
      "underline-offset-4",
    );
    expect(link).not.toHaveClass("text-small", "text-label");
  });

  it("deletes the entry once confirmed, in the board's words, then leaves the page", async () => {
    const retract = vi.fn(() => Promise.resolve());
    const onRetracted = vi.fn(() => Promise.resolve());
    await renderWithRouter(retractEntry({ retract, onRetracted }));

    fireEvent.click(screen.getByRole("button", { name: "Delete this entry" }));
    expect(
      screen.getByRole("heading", { name: "Delete this entry?" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Your verdict, kit and note for this run go, and it leaves the feed and your Call's record. The run stays. This can't be undone.",
      ),
    ).toBeTruthy();
    expect(retract).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Delete entry" }));
    await waitFor(() => {
      expect(onRetracted).toHaveBeenCalledTimes(1);
    });
    expect(retract).toHaveBeenCalledWith({ data: { entryId: "01ENTRY" } });
    // Done, the sheet closes: nothing is left to ask.
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "Delete this entry?" }),
      ).toBeNull();
    });
  });

  it("keeps the sheet open with the failure when the delete fails", async () => {
    const retract = vi.fn(() => Promise.reject(new Error("offline")));
    const onRetracted = vi.fn(() => Promise.resolve());
    await renderWithRouter(retractEntry({ retract, onRetracted }));

    fireEvent.click(screen.getByRole("button", { name: "Delete this entry" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete entry" }));

    await waitFor(() => {
      expect(screen.getAllByText(/Not deleted/).length).toBeGreaterThan(0);
    });
    expect(onRetracted).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Delete this entry?" }),
    ).toBeTruthy();
  });

  it("closes on Keep it without deleting anything", async () => {
    const retract = vi.fn(() => Promise.resolve());
    await renderWithRouter(retractEntry({ retract }));
    fireEvent.click(screen.getByRole("button", { name: "Delete this entry" }));
    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(
      screen.queryByRole("heading", { name: "Delete this entry?" }),
    ).toBeNull();
    expect(retract).not.toHaveBeenCalled();
  });

  it("puts focus on Keep it when a sheet opens", async () => {
    await renderWithRouter(retractEntry({}));
    fireEvent.click(screen.getByRole("button", { name: "Delete this entry" }));
    await waitFor(() => {
      expect(globalThis.document.activeElement?.textContent).toBe("Keep it");
    });
  });
});

function deletePhotoButton(
  deletePhoto: () => Promise<unknown>,
  onDeleted: () => void = vi.fn(),
) {
  return (
    <DeletePhoto
      photoKey={`entries/${OWNER}/01ENTRY/${PHOTO_ID}`}
      index={1}
      deletePhoto={deletePhoto}
      onDeleted={onDeleted}
    />
  );
}

describe("DeletePhoto: on the photo (round 27 #26, round 28 #13–14)", () => {
  it("is the pack's remove glyph, named for its photo, with no words on it", async () => {
    await renderWithRouter(deletePhotoButton(vi.fn(() => Promise.resolve())));
    const button = screen.getByRole("button", { name: "Delete photo 2" });
    expect(button.textContent).toBe("");
    expect(button.querySelector("path")?.getAttribute("d")).toBe(
      ICONS.remove.d,
    );
    // The round icon button, at the photo's top right (R61·334.4).
    expect(button).toHaveClass(
      "target",
      "absolute",
      "top-2",
      "right-2",
      ...ICON_BUTTON.split(" "),
    );
    expect(button.querySelector("svg")).toHaveAttribute("width", "20");
  });

  it("deletes the photo it was opened for, by the id its key ends in, in the board's words", async () => {
    const deletePhoto = vi.fn(() => Promise.resolve());
    const onDeleted = vi.fn();
    await renderWithRouter(deletePhotoButton(deletePhoto, onDeleted));

    fireEvent.click(screen.getByRole("button", { name: "Delete photo 2" }));
    expect(
      screen.getByRole("heading", { name: "Delete photo 2?" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "It comes off this entry for everyone. The entry and its other photos stay. This can't be undone.",
      ),
    ).toBeTruthy();
    expect(deletePhoto).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Delete photo" }));

    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: "Delete photo 2?" }),
      ).toBeNull();
    });
    expect(deletePhoto).toHaveBeenCalledWith({ data: { photoId: PHOTO_ID } });
    // The host says it, in its own region: this sheet's leaves with the
    // photo, and says nothing on the way out (#1633 A3).
    expect(onDeleted).toHaveBeenCalledOnce();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("says PHOTO STILL ON and stays open when the delete fails, and the next ask starts clean", async () => {
    const deletePhoto = vi.fn(() => Promise.reject(new Error("offline")));
    const onDeleted = vi.fn();
    await renderWithRouter(deletePhotoButton(deletePhoto, onDeleted));
    fireEvent.click(screen.getByRole("button", { name: "Delete photo 2" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete photo" }));
    await waitFor(() => {
      expect(screen.getAllByText(/Photo still on/).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/Photo kept/)).toBeNull();
    expect(onDeleted).not.toHaveBeenCalled();
    expect(
      screen.getByRole("heading", { name: "Delete photo 2?" }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Keep it" }));
    expect(
      screen.queryByRole("heading", { name: "Delete photo 2?" }),
    ).toBeNull();
    expect(screen.queryByText(/Photo still on/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Delete photo 2" }));
    expect(
      screen.getByRole("heading", { name: "Delete photo 2?" }),
    ).toBeTruthy();
    expect(screen.queryByText(/Photo still on/)).toBeNull();
  });
});

describe("DeleteRun", () => {
  it("deletes the run once confirmed, saying what goes with it", async () => {
    const deleteRun = vi.fn(() => Promise.resolve());
    const onDeleted = vi.fn(() => Promise.resolve());
    await renderWithRouter(
      <DeleteRun runId="01RUN" deleteRun={deleteRun} onDeleted={onDeleted} />,
    );

    // The run's undrawn delete keeps the foot's quiet link.
    const link = screen.getByRole("button", { name: "Delete this run" });
    expect(link).toHaveClass(
      "target",
      "self-start",
      "py-3",
      "text-small",
      "text-label",
      "underline",
      "underline-offset-4",
    );
    expect(link).not.toHaveClass("font-semibold", "text-cold-text");
    fireEvent.click(link);
    expect(
      screen.getByRole("heading", { name: "Delete this run?" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Its entry, verdict and photos go with it, and so does any file you uploaded for it. This can't be undone.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(onDeleted).toHaveBeenCalledTimes(1);
    });
    expect(deleteRun).toHaveBeenCalledWith({ data: { runId: "01RUN" } });
  });

  it("says Not deleted and stays when it fails", async () => {
    const deleteRun = vi.fn(() => Promise.reject(new Error("offline")));
    const onDeleted = vi.fn(() => Promise.resolve());
    await renderWithRouter(
      <DeleteRun runId="01RUN" deleteRun={deleteRun} onDeleted={onDeleted} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete this run" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(screen.getAllByText(/Not deleted/).length).toBeGreaterThan(0);
    });
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("says why when a copyright hold refuses it (SA-L09)", async () => {
    const sentence =
      "This run is held while a copyright claim is settled, so it can't be deleted yet.";
    const refused = Object.assign(new Error(sentence), {
      code: "CONTROL_REFUSAL",
    });
    const deleteRun = vi.fn(() => Promise.reject(refused));
    const onDeleted = vi.fn(() => Promise.resolve());
    await renderWithRouter(
      <DeleteRun runId="01RUN" deleteRun={deleteRun} onDeleted={onDeleted} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete this run" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => {
      expect(
        screen.getAllByText(/held while a copyright claim/u).length,
      ).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/We had a problem on our end/)).toBeNull();
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
