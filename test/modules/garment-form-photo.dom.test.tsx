import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { GarmentForm } from "../../src/modules/closet/components/GarmentForm";
import type { GarmentFormProps } from "../../src/modules/closet/components/GarmentForm";
import { BAND_PILL, BAND_SECONDARY_PILL, DURATION } from "../../src/ui";
import { ulidSchema } from "../../src/lib/ids";
import { keepAsPicked } from "../photo-steps";
import { saidText } from "./spoken-text";

/**
 * F's photo well (round 22, items 8 and 17): the last thing before the
 * save, in add and in edit alike.
 *
 * The photo is part of the form, so nothing about it is written until the
 * save — and the save writes it after the row, because the add form has
 * no id to attach a photo to before then.
 */

type Photo = GarmentFormProps["photo"];
type Upload = Photo["upload"];
/**
The piece's stored photo, as the edit route hands it in.
*/
const STORED = {
  url: "/closet/photo/01ITEM/card",
  photoKey: "items/01RUNNER/01ITEM/01V1",
};
type RemovePhoto = Photo["remove"];

function renderForm({
  photo = {},
  overrides = {},
}: { photo?: Partial<Photo>; overrides?: Partial<GarmentFormProps> } = {}) {
  const calls: string[] = [];
  const save = vi.fn<GarmentFormProps["save"]>(() => {
    calls.push("save");
    return Promise.resolve({ id: "01SAVED" });
  });
  const uploadPhoto = vi.fn<Upload>(() => {
    calls.push("upload");
    return Promise.resolve({ ok: true });
  });
  const removePhoto = vi.fn<RemovePhoto>(() => {
    calls.push("remove");
    return Promise.resolve();
  });
  const onSaved = vi.fn<GarmentFormProps["onSaved"]>(() => Promise.resolve());
  const form = (shown: Partial<Photo>) => (
    <GarmentForm
      tempUnit="c"
      heading="Add a garment"
      save={save}
      onSaved={onSaved}
      submitLabel="Save"
      pendingLabel="Saving"
      successMessage="Saved."
      photo={{
        upload: uploadPhoto,
        remove: removePhoto,
        renderStep: keepAsPicked,
        ...shown,
      }}
      initial={{ name: "Harrier" }}
      {...overrides}
    />
  );
  const view = render(form(photo));
  /**
  The edit route's loader read again, handing in what the piece holds now.
  */
  const reloaded = (next: Partial<Photo>) => {
    view.rerender(form({ ...photo, ...next }));
  };
  return { calls, save, uploadPhoto, removePhoto, onSaved, reloaded };
}

function well(): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    "[data-part='photo-well']",
  );
  if (element === null) throw new Error("no photo well");
  return element;
}

function fileInput(): HTMLInputElement {
  const input = document.querySelector("input[type='file']");
  if (!(input instanceof HTMLInputElement))
    throw new TypeError("no file input");
  return input;
}

function png(name = "kit.png"): File {
  return new File(["x"], name, { type: "image/png" });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GarmentForm: the photo well at rest", () => {
  it("is round 22's well, with its words, and says Drop at desk", () => {
    renderForm();

    expect(well()).toHaveAttribute("data-state", "empty");
    expect(screen.getByText("Photo · optional")).toBeVisible();
    // The dot drawn, a comma said (#1639's glyph sweep).
    expect(fileInput()).toHaveAccessibleDescription(
      "Photo, optional Flat on the floor works best. JPG, PNG or WebP.",
    );
    expect(screen.getByText("Add a photo")).toHaveClass("wide:hidden");
    expect(screen.getByText("Drop a photo, or browse")).toHaveClass(
      "hidden",
      "wide:inline",
    );
    expect(
      screen.getByText("Flat on the floor works best. JPG, PNG or WebP."),
    ).toBeVisible();
    expect(fileInput()).toHaveAttribute(
      "accept",
      "image/jpeg,image/png,image/webp",
    );
  });

  it("previews a stored photo under the garment's name, with Replace and Remove", () => {
    renderForm({ photo: { stored: STORED } });

    expect(well()).toHaveAttribute("data-state", "filled");
    expect(screen.getByRole("img", { name: "Harrier" })).toHaveAttribute(
      "src",
      "/closet/photo/01ITEM/card",
    );
    expect(screen.getByRole("button", { name: "Remove" })).toBeVisible();
    // #1125: Replace and Remove say what they act on.
    expect(
      screen.getByRole("button", { name: "Remove" }),
    ).toHaveAccessibleDescription("Harrier");
  });

  it.each(["", " ".repeat(3)])(
    "calls the photo yours while no name is typed (%j), so Replace and Remove still say what they act on (#1125)",
    async (typed) => {
      const user = userEvent.setup();
      vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
      renderForm({ overrides: { initial: { name: typed } } });
      await user.upload(fileInput(), png());
      expect(screen.getByRole("img", { name: "Your photo" })).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Remove" }),
      ).toHaveAccessibleDescription("Your photo");
    },
  );
});

describe("GarmentForm: a picked photo", () => {
  it("is held and previewed, and uploaded only after the save made the row", async () => {
    const user = userEvent.setup();
    const created = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const { calls, uploadPhoto, onSaved } = renderForm();

    await user.upload(fileInput(), png("kit.png"));

    expect(created).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("img", { name: "Harrier" })).toHaveAttribute(
      "src",
      "blob:1",
    );
    expect(uploadPhoto).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: "01SAVED" });
    });
    expect(calls).toStrictEqual(["save", "upload"]);
    const sent = uploadPhoto.mock.calls[0]?.[0].data;
    expect(sent?.get("itemId")).toBe("01SAVED");
    expect((sent?.get("photo") as File).name).toBe("kit.png");
  });

  it("writes nothing about a photo when none was picked", async () => {
    const user = userEvent.setup();
    const { calls, onSaved } = renderForm();

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: "01SAVED" });
    });
    expect(calls).toStrictEqual(["save"]);
  });

  it("does nothing when the picker is dismissed", () => {
    renderForm();

    fileInput().dispatchEvent(new Event("change", { bubbles: true }));

    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it("opens no step when the picker is dismissed", () => {
    const step = vi.fn<Photo["renderStep"]>();
    renderForm({ photo: { renderStep: step } });

    fileInput().dispatchEvent(new Event("change", { bubbles: true }));

    expect(step).not.toHaveBeenCalled();
    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it("does nothing, and throws nothing, for an input with no file list at all", () => {
    renderForm();
    const input = fileInput();
    // The literal is a lint error, so the null is parsed into being.
    Object.defineProperty(input, "files", {
      value: z.null().parse(JSON.parse("null")),
    });
    const thrown: unknown[] = [];
    const record = (event: ErrorEvent) => {
      thrown.push(event.error);
      event.preventDefault();
    };
    globalThis.addEventListener("error", record);

    try {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    } finally {
      globalThis.removeEventListener("error", record);
    }

    expect(thrown).toStrictEqual([]);
    expect(well()).toHaveAttribute("data-state", "empty");
  });

  it("says to let go while a file is over it", () => {
    renderForm();

    const transfer = new DataTransfer();
    transfer.items.add(png());
    fireEvent.dragOver(well(), { dataTransfer: transfer });

    expect(well()).toHaveAttribute("data-state", "drag-over");
    expect(within(well()).getByText("Let go to add it")).toBeVisible();
  });

  it("goes through W3's step first, and keeps the bytes the step hands back", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:blurred");
    let hand: ((ready: File) => void) | undefined;
    const { uploadPhoto, onSaved } = renderForm({
      photo: {
        renderStep: (file, onReady, announce) => {
          hand = onReady;
          return (
            <button
              type="button"
              onClick={() => {
                announce("Blurred 1 face.");
              }}
            >
              Step for {file.name}
            </button>
          );
        },
      },
    });

    await user.upload(fileInput(), png("face.png"));
    // Busy while the step decides, and says so.
    expect(well()).toHaveAttribute("data-state", "uploading");
    expect(within(well()).getByText("Adding")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Step for face.png" }));
    expect(screen.getByRole("status")).toHaveTextContent("Blurred 1 face.");

    const blurred = new File(["blurred"], "face.png", { type: "image/png" });
    act(() => {
      hand?.(blurred);
    });
    expect(screen.queryByRole("button", { name: /Step for/ })).toBeNull();
    expect(screen.getByRole("img", { name: "Harrier" })).toHaveAttribute(
      "src",
      "blob:blurred",
    );
    // Focus was on the step; Use this photo hands it back to the well —
    // the filled well's Replace, a different input from the one that
    // opened the step.
    expect(fileInput()).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(uploadPhoto.mock.calls[0]?.[0].data.get("photo")).toBe(blurred);
  });

  it("closes W3 on its Cancel and keeps nothing (round 28 #5)", async () => {
    const user = userEvent.setup();
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:blurred");
    let cancel: (() => void) | undefined;
    const { uploadPhoto, onSaved } = renderForm({
      photo: {
        renderStep: (file, _onReady, _announce, onCancel) => {
          cancel = onCancel;
          return <p>Step for {file.name}</p>;
        },
      },
    });

    await user.upload(fileInput(), png("face.png"));
    expect(screen.getByText("Step for face.png")).toBeVisible();
    // W3 takes focus to its heading when it opens.
    act(() => {
      fileInput().blur();
    });
    act(() => {
      cancel?.();
    });

    // The sheet shuts at once and travels out with its step still in it,
    // then lets go of the file when the exit is over.
    expect(document.querySelector("dialog")).not.toHaveAttribute("open");
    expect(screen.getByText("Step for face.png")).toBeInTheDocument();
    expect(well()).toHaveAttribute("data-state", "empty");
    await waitFor(() => {
      expect(screen.queryByText("Step for face.png")).toBeNull();
    });
    // Cancel (and Esc, which is Cancel) closes back onto the well.
    expect(fileInput()).toHaveFocus();
    expect(well()).toHaveAttribute("data-state", "empty");
    expect(createObjectURL).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(uploadPhoto).not.toHaveBeenCalled();
  });

  it("shows W3 as a sheet named for its head, and a close from the sheet keeps nothing (round 28 #5)", async () => {
    const user = userEvent.setup();
    const { uploadPhoto, onSaved } = renderForm({
      photo: {
        renderStep: (file) => <p>Step for {file.name}</p>,
      },
    });
    const closed = document.querySelector("dialog");
    expect(closed).not.toHaveAttribute("open");

    await user.upload(fileInput(), png("face.png"));
    const sheet = screen.getByRole("dialog", { name: "Check the blur" });
    expect(sheet).toHaveAttribute("open");
    expect(within(sheet).getByText("Step for face.png")).toBeVisible();
    act(() => {
      fileInput().blur();
    });
    // Esc shuts a modal dialog natively, and the dialog reports `close`.
    fireEvent(sheet, new Event("close"));

    expect(sheet).not.toHaveAttribute("open");
    expect(within(sheet).getByText("Step for face.png")).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.queryByText("Step for face.png")).toBeNull();
    });
    expect(fileInput()).toHaveFocus();
    expect(well()).toHaveAttribute("data-state", "empty");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(uploadPhoto).not.toHaveBeenCalled();
  });

  it("keeps W3's step while it is open, and a new pick's through the last one's exit", () => {
    vi.useFakeTimers();
    try {
      let cancel: (() => void) | undefined;
      renderForm({
        photo: {
          renderStep: (file, _onReady, _announce, onCancel) => {
            cancel = onCancel;
            return <p>Step for {file.name}</p>;
          },
        },
      });
      // `fireEvent` rather than `userEvent`: the latter moves the clock,
      // and this test is about what one millisecond either side does.
      const pickFile = (name: string) => {
        fireEvent.change(fileInput(), { target: { files: [png(name)] } });
      };

      pickFile("first.png");
      act(() => {
        vi.advanceTimersByTime(DURATION.move * 2);
      });
      // Open, it stays as long as the runner takes.
      expect(screen.getByText("Step for first.png")).toBeVisible();
      expect(well()).toHaveAttribute("data-state", "uploading");

      act(() => {
        cancel?.();
      });
      // Shut, the well is free at once though the step is still leaving.
      expect(well()).toHaveAttribute("data-state", "empty");
      act(() => {
        vi.advanceTimersByTime(DURATION.quick - 1);
      });
      expect(screen.getByText("Step for first.png")).toBeInTheDocument();
      pickFile("second.png");
      act(() => {
        vi.advanceTimersByTime(DURATION.quick * 2);
      });

      // The first exit's timer went with it: the new step stays.
      expect(screen.queryByText("Step for first.png")).toBeNull();
      expect(screen.getByText("Step for second.png")).toBeVisible();
      expect(document.querySelector("dialog")).toHaveAttribute("open");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows the upload in the well while the save carries it, and only then", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const pending = Promise.withResolvers<{ ok: true }>();
    renderForm({ photo: { upload: () => pending.promise } });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(well()).toHaveAttribute("data-state", "uploading");
    });
    await act(async () => {
      pending.resolve({ ok: true });
      await pending.promise;
    });
  });

  it("leaves the well at rest while a save with no photo is in flight", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{ id: string }>();
    renderForm({ photo: {}, overrides: { save: () => pending.promise } });

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(well()).toHaveAttribute("data-state", "empty");
    await act(async () => {
      pending.resolve({ id: "01SAVED" });
      await pending.promise;
    });
  });

  it("becomes the saved garment when the photo is refused: fields gone, the reason, Pick another only", async () => {
    // Round 26 #4. The save is not undone and not repeated.
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const { onSaved, save } = renderForm({
      photo: {
        upload: () =>
          Promise.resolve({
            ok: false,
            error: "IMG_2231.HEIC isn't a JPG, PNG or WebP.",
          }),
      },
      overrides: { initial: { name: "Rover Half-zip", brand: "Janji" } },
    });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));

    const band = await screen.findByText("Photo not added");
    const region = band.closest("[data-part='failure-band']");
    expect(region).toHaveTextContent(
      "Your piece is saved, but the photo didn't upload.",
    );
    expect(region).toHaveTextContent("IMG_2231.HEIC isn't a JPG, PNG or WebP.");
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Your piece is saved, but the photo didn't upload.",
      );
    });
    // The fields have gone, because the row exists.
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    expect(screen.queryByLabelText(/Model \/ name/)).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "Janji Rover Half-zip" }),
    ).toBeVisible();
    // Ink, not the dialed hue (round 28 #13): a save is not a verdict.
    const saved = screen.getByText("Saved to closet · Top").parentElement;
    expect(saved).toHaveClass("text-ink", "text-mono-xs");
    // The dot drawn, a comma said (#1639's glyph sweep).
    expect(saidText(saved)).toBe("Saved to closet, Top");
    // A refusal would refuse the same file again: another file is the fix.
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.getByLabelText("Pick another")).toHaveAttribute(
      "type",
      "file",
    );
    // Alone in the band it is the band's ink pill: a hairline pill is
    // never alone (R54·167.1).
    const alone = screen.getByText("Pick another");
    expect(alone).toHaveClass("target", ...BAND_PILL.split(" "));
    expect(alone).not.toHaveClass("rounded-field", "border-hairline");
    // The well is empty again, and marks nothing: the reason is the band's.
    expect(well()).toHaveAttribute("data-state", "empty");
    expect(onSaved).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("draws the band's sentence hidden while the status says it, and back once it does not (#1123)", async () => {
    // The owner's rule (2026-12-03): heard once, from the region; the
    // drawn copy returns to a reader the moment the region moves on.
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    renderForm({
      photo: {
        upload: () =>
          Promise.resolve({ ok: false, error: "Photo file is empty." }),
        renderStep: (file, onReady, _announce, onCancel) => (
          <>
            <button
              type="button"
              onClick={() => {
                onReady(file);
              }}
            >
              Use this photo
            </button>
            <button type="button" onClick={onCancel}>
              Cancel
            </button>
          </>
        ),
      },
    });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Use this photo" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Photo not added");
    const drawn = screen.getByText(
      "Your piece is saved, but the photo didn't upload.",
      {
        selector: "[data-part='failure-band'] span",
      },
    );
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Your piece is saved, but the photo didn't upload.",
      );
    });
    expect(drawn).toHaveAttribute("aria-hidden", "true");

    // Pick another, then Cancel W3: the step's close clears the region
    // (#1117), and the band's sentence is a reader's again.
    await user.upload(screen.getByLabelText("Pick another"), png("other.png"));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
    expect(drawn).not.toHaveAttribute("aria-hidden");
  });

  it("names a piece with no brand by its name alone", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    renderForm({
      photo: {
        upload: () =>
          Promise.resolve({ ok: false, error: "Photo file is empty." }),
      },
    });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Harrier",
    });
    expect(heading).toBeVisible();
    // Raw text, not the accessible name: the accessible-name algorithm
    // normalises whitespace, so a leading space from a wrongly-generic
    // label (`" Harrier"`, brand joined to an empty string) would still
    // read as "Harrier" to `getByRole` and hide the bug.
    expect(heading.textContent).toBe("Harrier");
    // The saved view's own heading state — never the form's.
    expect(heading).toHaveAttribute("data-state", "saved");
  });

  it("offers Try again for a dropped connection, and it re-sends the same file", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const upload = vi
      .fn<Upload>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: true });
    const { onSaved, save } = renderForm({ photo: { upload } });

    await user.upload(fileInput(), png("kit.png"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    const band = await screen.findByText("Photo not added");
    expect(band.closest("[data-part='failure-band']")).toHaveTextContent(
      "Your connection dropped.",
    );
    // The band's own pills (#621, D1-16): Try again the ink one, and
    // Pick another the hairline one beside it, with the label's focus ring.
    const again = screen.getByRole("button", { name: "Try again" });
    const another = screen.getByText("Pick another");
    expect(again).toHaveClass("target", ...BAND_PILL.split(" "));
    expect(again).not.toHaveClass("rounded-field");
    expect(another).toHaveClass(
      "target",
      "inline-flex",
      "has-[:focus-visible]:outline-ink",
      ...BAND_SECONDARY_PILL.split(" "),
    );
    expect(another).not.toHaveClass("rounded-field", "bg-ink");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: "01SAVED" });
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(upload).toHaveBeenCalledTimes(2);
    const retried = upload.mock.calls[1]?.[0].data;
    expect(retried?.get("itemId")).toBe("01SAVED");
    expect((retried?.get("photo") as File | null)?.name).toBe("kit.png");
    // The same press, so the same key (#1407): a first try that landed
    // with its answer lost stores nothing twice.
    const first = upload.mock.calls[0]?.[0].data.get("idempotencyKey");
    expect(ulidSchema.safeParse(first).success).toBe(true);
    expect(retried?.get("idempotencyKey")).toBe(first);
  });

  it("offers no Try again when our end failed rather than the connection", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    renderForm({
      photo: { upload: () => Promise.reject(new Error("R2 down")) },
    });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));

    const band = await screen.findByText("Photo not added");
    const refused = band.closest("[data-part='failure-band']");
    // The cause, and only the cause: "Nothing changed." under "Garment
    // saved, photo didn't." would contradict the garment that saved.
    expect(refused).toHaveTextContent(
      "Photo not addedYour piece is saved, but the photo didn't upload.We had a problem on our end.Pick another",
    );
    expect(refused).not.toHaveTextContent("Nothing changed");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    // The caught-error path announces the same sentence the band shows,
    // through the screen's one status region — not just the visible band.
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Your piece is saved, but the photo didn't upload.",
      );
    });
  });

  it("sends another photo straight to the saved garment, and moves on", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const upload = vi
      .fn<Upload>()
      .mockResolvedValueOnce({ ok: false, error: "Photo file is empty." })
      .mockResolvedValueOnce({ ok: true });
    const { onSaved, save } = renderForm({ photo: { upload } });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Photo not added");

    await user.upload(screen.getByLabelText("Pick another"), png("other.png"));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: "01SAVED" });
    });
    expect(save).toHaveBeenCalledTimes(1);
    const sent = upload.mock.calls[1]?.[0].data;
    expect(sent?.get("itemId")).toBe("01SAVED");
    expect((sent?.get("photo") as File | null)?.name).toBe("other.png");
    // Another photo is another press, with a key of its own (#1407).
    const key = sent?.get("idempotencyKey");
    expect(ulidSchema.safeParse(key).success).toBe(true);
    expect(key).not.toBe(upload.mock.calls[0]?.[0].data.get("idempotencyKey"));
  });

  it("takes a photo dropped on the saved garment's well the same way", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const upload = vi
      .fn<Upload>()
      .mockResolvedValueOnce({ ok: false, error: "Photo file is empty." })
      .mockResolvedValueOnce({ ok: true });
    const { onSaved } = renderForm({ photo: { upload } });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Photo not added");
    await user.upload(fileInput(), png("again.png"));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: "01SAVED" });
    });
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it("keeps the band when the next photo is refused too, with its reason", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const upload = vi
      .fn<Upload>()
      .mockResolvedValueOnce({ ok: false, error: "Photo file is empty." })
      .mockResolvedValueOnce({
        ok: false,
        error: "Photo must be 10 MB or smaller.",
      });
    const { onSaved } = renderForm({ photo: { upload } });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Photo not added");
    await user.upload(screen.getByLabelText("Pick another"), png("big.png"));

    expect(
      await screen.findByText("Photo must be 10 MB or smaller."),
    ).toBeVisible();
    expect(screen.queryByText("Photo file is empty.")).toBeNull();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("goes to the garment on Done, with its photo still owed", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const { onSaved } = renderForm({
      photo: {
        upload: () =>
          Promise.resolve({ ok: false, error: "Photo file is empty." }),
      },
    });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByText("Photo not added");
    const done = screen.getByRole("button", { name: "Done" });
    expect(done).toHaveClass("target", "rounded-pill", "bg-ink");
    await user.click(done);

    expect(onSaved).toHaveBeenCalledExactlyOnceWith({ id: "01SAVED" });
  });

  it("drops a held photo on Remove, and lets its preview go", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const revoked = vi.spyOn(URL, "revokeObjectURL");
    const { calls, onSaved } = renderForm();

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(well()).toHaveAttribute("data-state", "empty");
    expect(revoked).toHaveBeenCalledWith("blob:1");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    // An add form has no stored photo to remove.
    expect(calls).toStrictEqual(["save"]);
  });
});

describe("GarmentForm: editing a garment that has a photo", () => {
  it("keeps the emptied well at rest while the stored photo is being removed", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<undefined>();
    const remove = vi.fn<RemovePhoto>(() => pending.promise);
    renderForm({ photo: { stored: STORED, remove } });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(remove).toHaveBeenCalled();
    });
    expect(well()).toHaveAttribute("data-state", "empty");
    await act(async () => {
      pending.resolve(undefined);
      await pending.promise;
    });
  });

  it("removes the stored photo on Save, after the row is written", async () => {
    const user = userEvent.setup();
    const { calls, removePhoto, onSaved } = renderForm({
      photo: {
        stored: STORED,
      },
    });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(well()).toHaveAttribute("data-state", "empty");

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(calls).toStrictEqual(["save", "remove"]);
    expect(removePhoto).toHaveBeenCalledWith({
      data: { itemId: "01SAVED", photoKey: STORED.photoKey },
    });
  });

  it("removes the photo that was shown when Remove was pressed, though the page read another since", async () => {
    // Another tab replaced it, and the edit route's loader ran again: the
    // removal is still held to the photo the runner chose to remove, so
    // the server refuses it rather than taking off one never seen.
    const user = userEvent.setup();
    const { removePhoto, onSaved, reloaded } = renderForm({
      photo: { stored: STORED },
    });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    reloaded({
      stored: { url: STORED.url, photoKey: "items/01RUNNER/01ITEM/01V2" },
    });
    expect(well()).toHaveAttribute("data-state", "empty");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(removePhoto).toHaveBeenCalledWith({
      data: { itemId: "01SAVED", photoKey: STORED.photoKey },
    });
  });

  it("removes nothing when Remove only let go of a held photo", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const { calls, onSaved, reloaded } = renderForm();

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Remove" }));
    reloaded({ stored: STORED });

    // The photo read since is shown, as the save keeps it.
    expect(well()).toHaveAttribute("data-state", "filled");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(calls).toStrictEqual(["save"]);
  });

  it("says the photo was kept, under the well, when removing it fails", async () => {
    const user = userEvent.setup();
    const remove = vi
      .fn<RemovePhoto>()
      .mockRejectedValueOnce(new Error("R2 down"))
      .mockResolvedValueOnce(undefined);
    const { onSaved, save } = renderForm({
      photo: {
        stored: STORED,
        remove,
      },
    });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Save" }));

    // Not round 26 #4's state: there is no photo to add and nothing to
    // pick, so the fields stay and the control's band says what is true.
    const band = await screen.findByText("Photo not removed");
    expect(band.closest("[data-part='failure-band']")).toHaveTextContent(
      "Photo not removedWe had a problem on our end.",
    );
    expect(screen.queryByText("Photo not added")).toBeNull();
    expect(screen.queryByText("Pick another")).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Photo not removed. We had a problem on our end.",
    );
    expect(onSaved).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: "01SAVED" });
    });
    expect(remove).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenLastCalledWith({
      data: { itemId: "01SAVED", photoKey: STORED.photoKey },
    });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("keeps the stored photo when nothing was changed", async () => {
    const user = userEvent.setup();
    const { calls, onSaved } = renderForm({
      photo: {
        stored: STORED,
      },
    });

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(calls).toStrictEqual(["save"]);
  });

  it("uploads a replacement rather than removing anything", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:new");
    const revoked = vi.spyOn(URL, "revokeObjectURL");
    const { calls, onSaved } = renderForm({
      photo: {
        stored: STORED,
      },
    });

    await user.upload(screen.getByLabelText("Replace"), png("new.png"));
    expect(screen.getByRole("img", { name: "Harrier" })).toHaveAttribute(
      "src",
      "blob:new",
    );
    expect(revoked).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(calls).toStrictEqual(["save", "upload"]);
  });
});

/**
The edit route's band, reduced to what the form decides: where it goes and what it is handed.
*/
const refusedBand: NonNullable<Photo["refusedBand"]> = (refusal) => (
  <div data-part="kept-band">{`Photo not changed: ${refusal.reason}`}</div>
);

function keptBand(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-part='kept-band']");
}

describe("GarmentForm: Edit's refused replacement (round 28 #13)", () => {
  it("keeps the fields, and the band under the well says why, when a replacement is refused", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const { onSaved, save } = renderForm({
      photo: {
        stored: STORED,
        refusedBand,
        upload: () =>
          Promise.resolve({ ok: false, error: "Photo file is empty." }),
      },
    });

    await user.upload(fileInput(), png());
    expect(well()).toHaveAttribute("data-state", "filled");
    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(keptBand()).toHaveTextContent(
        "Photo not changed: Photo file is empty.",
      );
    });
    // Not round 26 #4's saved page: that is Add's.
    expect(screen.queryByText("Photo not added")).toBeNull();
    expect(screen.getByRole("button", { name: "Save" })).toBeVisible();
    expect(screen.getByLabelText(/Model \/ name/)).toHaveValue("Harrier");
    // The band follows the well, before the submit.
    expect(
      well().compareDocumentPosition(keptBand() as Node) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Your piece is saved, but the photo didn't upload.",
      );
    });
    // The refused file is let go: the well shows the stored photo again.
    // The reset can land a render after the status, so it is waited for too.
    await waitFor(() => {
      expect(well().querySelector("img")).toHaveAttribute("src", STORED.url);
    });
    expect(onSaved).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("keeps the stored photo when Remove was pressed before the refused pick (#2280)", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const { onSaved, save, removePhoto } = renderForm({
      photo: {
        stored: STORED,
        refusedBand,
        upload: () =>
          Promise.resolve({ ok: false, error: "Photo file is empty." }),
      },
    });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(keptBand()).toHaveTextContent(
        "Photo not changed: Photo file is empty.",
      );
    });

    // The band says the old photo stays, and the well shows it.
    await waitFor(() => {
      expect(well().querySelector("img")).toHaveAttribute("src", STORED.url);
    });
    // The next Save leaves it on the piece.
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(save).toHaveBeenCalledTimes(2);
    expect(removePhoto).not.toHaveBeenCalled();
  });

  it("keeps a Remove pressed before a pick the connection lost, so the retry replaces the photo", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const upload = vi
      .fn<Upload>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    renderForm({ photo: { stored: STORED, refusedBand, upload } });

    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.upload(fileInput(), png("kit.png"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(keptBand()).toHaveTextContent("Your connection dropped.");
    });

    // The picked file is still held, not the stored photo.
    expect(well().querySelector("img")).toHaveAttribute("src", "blob:1");
  });

  it("keeps a file the connection lost, and Save sends it again and moves on", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    const upload = vi
      .fn<Upload>()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: true });
    const { onSaved } = renderForm({
      photo: { stored: STORED, refusedBand, upload },
    });

    await user.upload(fileInput(), png("kit.png"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(keptBand()).toHaveTextContent("Your connection dropped.");
    });
    expect(well().querySelector("img")).toHaveAttribute("src", "blob:1");

    await user.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(onSaved).toHaveBeenCalledWith({ id: "01SAVED" });
    });
    expect(keptBand()).toBeNull();
    expect(upload).toHaveBeenCalledTimes(2);
    const retried = upload.mock.calls[1]?.[0].data;
    expect((retried?.get("photo") as File | null)?.name).toBe("kit.png");
  });

  it("takes the band away once another photo is picked", async () => {
    const user = userEvent.setup();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:1");
    renderForm({
      photo: {
        stored: STORED,
        refusedBand,
        upload: () =>
          Promise.resolve({ ok: false, error: "Photo file is empty." }),
      },
    });

    await user.upload(fileInput(), png());
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(keptBand()).not.toBeNull();
    });

    await user.upload(fileInput(), png("other.png"));

    expect(keptBand()).toBeNull();
  });
});
