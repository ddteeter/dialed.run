import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef, useState } from "react";
import type { Ref } from "react";
import { describe, expect, it, vi } from "vitest";

import { PhotoRow } from "../../src/ui/PhotoRow";
import { drawnText, saidText } from "../modules/spoken-text";

/**
 * A2's photos as thumbnails with the add box last (Round 56 · 249.2–.4):
 * the sizes, the cap, a pick and a drop, and where focus goes when the
 * viewer closes or a photo is removed.
 */
const all = [
  { src: "/a.jpg", alt: "First kit" },
  { src: "/b.jpg", alt: "Second kit" },
  { src: "/c.jpg", alt: "Third kit" },
];

function Host({
  start = all,
  max = 4,
  error,
  isErrorHeard,
  pending = false,
  onFiles = vi.fn(),
  inputRef,
}: Readonly<{
  start?: typeof all;
  max?: number;
  error?: string;
  isErrorHeard?: boolean;
  pending?: boolean;
  onFiles?: (files: FileList | null) => void;
  inputRef?: Ref<HTMLInputElement>;
}>) {
  const [photos, setPhotos] = useState(start);
  return (
    <PhotoRow
      kicker="Photos"
      photos={photos}
      add={{
        max,
        hint: "Flat on the floor works best.",
        accept: "image/png",
        pending,
        error,
        isErrorHeard,
        onFiles,
        inputRef,
      }}
      onRemove={(index) => {
        setPhotos((held) => held.filter((_, at) => at !== index));
      }}
    />
  );
}

/**
A row whose every pick adds a photo, up to a cap of four.
*/
function Filling({ start }: Readonly<{ start: typeof all }>) {
  const [photos, setPhotos] = useState(start);
  return (
    <PhotoRow
      kicker="Photos"
      photos={photos}
      add={{
        max: 4,
        hint: "Flat on the floor works best.",
        accept: "image/png",
        pending: false,
        error: undefined,
        onFiles: () => {
          setPhotos((held) => [...held, { src: "/d.jpg", alt: "" }]);
        },
      }}
      onRemove={vi.fn()}
    />
  );
}

/**
A row whose photos the test hands in, as a parent that removes one on its
own would.
*/
function Held({ photos }: Readonly<{ photos: typeof all }>) {
  return (
    <PhotoRow
      kicker="Photos"
      photos={photos}
      add={{
        max: 4,
        hint: "Flat on the floor works best.",
        accept: "image/png",
        pending: false,
        error: undefined,
        onFiles: vi.fn(),
      }}
      onRemove={vi.fn()}
    />
  );
}

const thumb = (n: number, of: number) =>
  screen.getByRole("button", { name: `Photo ${String(n)} of ${String(of)}` });

/**
 * The add box's input. Its label's text also holds the "+" and the hidden
 * pending words, so it is found by type and its name asserted as computed.
 */
function addInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>("input[type=file]");
  if (input === null) throw new Error("no add box");
  return input;
}

const message = () => screen.getByText("Photos must be JPEG or PNG.");

async function removeFrom(n: number, of: number) {
  const user = userEvent.setup();
  await user.click(thumb(n, of));
  await user.click(screen.getByRole("button", { name: "Remove photo" }));
}

describe("PhotoRow", () => {
  it("draws each photo as a 76 × 95 thumbnail, then the add box", () => {
    render(<Host />);
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(4);
    expect(items[3]).toContainElement(addInput());
    expect(addInput()).toHaveAccessibleName("Add photo");
    expect(thumb(1, 3)).toHaveClass(
      "target",
      "w-19",
      "aspect-4/5",
      "rounded-field",
      "overflow-hidden",
    );
    expect(thumb(1, 3).querySelector("img")).toHaveAttribute("src", "/a.jpg");
    expect(screen.getByRole("list")).toHaveClass("gap-2", "flex-wrap");
  });

  it("draws the add box at the thumbnail's size on the panel", () => {
    render(<Host />);
    const box = addInput().closest("label");
    expect(box).toHaveAttribute("data-part", "add-photo");
    expect(box).toHaveClass(
      "target",
      "w-19",
      "aspect-4/5",
      "rounded-field",
      "bg-panel",
      "border",
      "border-hairline",
      "has-[:focus-visible]:outline-ink",
    );
    expect(box).toHaveTextContent("+Add photo");
  });

  it("says what a photo does under the row, while there is one", () => {
    // 249.2's line under the row, in TYPE.small --quiet (253).
    render(<Host />);
    const line = screen.getByText(
      "Press a photo to see it whole or remove it.",
    );
    expect(line).toHaveClass("m-0", "text-small", "text-quiet");
    expect(line.previousElementSibling).toBe(screen.getByRole("list"));
    expect(screen.queryByText("Flat on the floor works best.")).toBeNull();
  });

  it("gives the host's hint as the row's line until a photo is held (Round 57 · 253)", () => {
    render(<Host start={[]} />);
    const line = screen.getByText("Flat on the floor works best.");
    expect(line).toHaveClass("m-0", "text-small", "text-quiet");
    expect(line.previousElementSibling).toBe(screen.getByRole("list"));
    expect(screen.queryByText(/^Press a photo/u)).toBeNull();
  });

  it("describes the add box by the row's line, whichever it is (253)", () => {
    const { unmount } = render(<Host start={[]} />);
    expect(addInput()).toHaveAccessibleDescription(
      "Flat on the floor works best.",
    );
    unmount();
    render(<Host />);
    expect(addInput()).toHaveAccessibleDescription(
      "Press a photo to see it whole or remove it.",
    );
  });

  it("is a group named by its kicker, which counts against the cap (Round 57 · 252)", () => {
    render(<Host />);
    // Drawn with its dot, said with a comma (#1639 A9).
    const group = screen.getByRole("group", { name: "Photos, 3 of 4" });
    expect(group).toContainElement(screen.getByRole("list"));
    const kicker = screen.getByText("Photos · 3 of 4");
    expect(kicker).toHaveAttribute("aria-hidden", "true");
    expect(kicker.parentElement).toHaveClass("text-mono-xs", "text-muted");
    expect(drawnText(kicker.parentElement)).toBe("Photos · 3 of 4");
    expect(saidText(kicker.parentElement)).toBe("Photos, 3 of 4");
  });

  it("counts none as 0 of the cap", () => {
    render(<Host start={[]} max={4} />);
    expect(
      screen.getByRole("group", { name: "Photos, 0 of 4" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Photos · 0 of 4")).toBeInTheDocument();
  });

  it("drops the add box at the cap", () => {
    render(<Host max={3} />);
    expect(document.querySelector("input[type=file]")).toBeNull();
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
  });

  it("hands a chosen file and a dropped file to one path", () => {
    const onFiles = vi.fn();
    render(<Host start={[]} onFiles={onFiles} />);
    const input = addInput();
    const file = new File([new Uint8Array([1])], "k.png", {
      type: "image/png",
    });
    fireEvent.change(input, { target: { files: [file] } });
    expect(onFiles).toHaveBeenCalledOnce();
    expect(input).toHaveAttribute("accept", "image/png");
    expect(input).toHaveClass("sr-only");

    const box = input.closest("label");
    if (box === null) throw new Error("no add box");
    const transfer = new DataTransfer();
    transfer.items.add(file);
    fireEvent.dragEnter(box, { dataTransfer: transfer });
    fireEvent.dragOver(box, { dataTransfer: transfer });
    expect(box).toHaveAttribute("data-state", "drag-over");
    fireEvent.drop(box, { dataTransfer: transfer });
    expect(onFiles).toHaveBeenCalledTimes(2);
    expect(box).not.toHaveAttribute("data-state");
  });

  it("clears the input once its file is handed on", async () => {
    // Else the box is heard with the last file's path, and picking the
    // same file again fires no change.
    const user = userEvent.setup();
    const onFiles = vi.fn<(files: FileList | null) => void>();
    render(<Host start={[]} onFiles={onFiles} />);
    const input = addInput();
    await user.upload(
      input,
      new File([new Uint8Array([1])], "k.png", { type: "image/png" }),
    );
    expect(onFiles.mock.calls[0]?.[0]?.[0]?.name).toBe("k.png");
    expect(input.value).toBe("");
  });

  it("says Adding while the photo is on its way", () => {
    render(<Host pending />);
    const input = addInput();
    expect(input).toHaveAttribute("aria-busy", "true");
    expect(input).toHaveAttribute("aria-disabled", "true");
    expect(input.closest("label")).toHaveTextContent("Adding");
  });

  it("puts a wrong file's message under the row, tied to the input", () => {
    render(<Host error="Photos must be JPEG or PNG." />);
    const input = addInput();
    expect(input).toHaveAttribute("aria-invalid", "true");
    // The message first, then the row's line.
    expect(input).toHaveAccessibleDescription(
      "Photos must be JPEG or PNG. Press a photo to see it whole or remove it.",
    );
    // The row's own name, not just any id the message happens to share.
    expect(input.getAttribute("aria-describedby")).toMatch(
      /^photo-row-message /u,
    );
  });

  it("keeps a message the status region is saying out of a reader's way, still the input's description (#1787)", () => {
    const { rerender } = render(
      <Host error="Photos must be JPEG or PNG." isErrorHeard />,
    );
    expect(message().closest("[aria-hidden='true']")).not.toBeNull();
    expect(addInput()).toHaveAccessibleDescription(
      "Photos must be JPEG or PNG. Press a photo to see it whole or remove it.",
    );

    rerender(<Host error="Photos must be JPEG or PNG." />);
    expect(message().closest("[aria-hidden]")).toBeNull();
  });

  it("leaves a good input unmarked, described by the row's line alone", () => {
    render(<Host />);
    const input = addInput();
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input.getAttribute("aria-describedby")).not.toMatch(/message/u);
  });

  it("hands the add box's input to the host's ref, object or callback", () => {
    const objectRef = createRef<HTMLInputElement>();
    const { unmount } = render(<Host inputRef={objectRef} />);
    expect(objectRef.current).toBe(addInput());
    unmount();
    const callback = vi.fn();
    render(<Host inputRef={callback} />);
    expect(callback).toHaveBeenCalledWith(addInput());
  });

  it("opens the full photo on the thumbnail pressed", async () => {
    const user = userEvent.setup();
    render(<Host />);
    expect(screen.queryByRole("dialog")).toBeNull();
    await user.click(thumb(2, 3));
    expect(screen.getByRole("dialog")).toHaveAccessibleName("Photo 2 of 3");
  });

  it("puts focus back on the thumbnail that opened it", async () => {
    const user = userEvent.setup();
    render(<Host />);
    await user.click(thumb(3, 3));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // Unmounted, not merely closed (a closed dialog is also out of the tree).
    expect(document.querySelector("[data-slot=photo-viewer]")).toBeNull();
    expect(thumb(3, 3)).toHaveFocus();
  });

  it("closes without a fault when its thumbnail is already gone", async () => {
    // A parent that drops photos while the viewer is open leaves no
    // thumbnail at the opened position: nothing to focus, and no throw.
    const errors: unknown[] = [];
    const record = (event: ErrorEvent) => {
      event.preventDefault();
      errors.push(event.error);
    };
    globalThis.addEventListener("error", record);
    const user = userEvent.setup();
    const { rerender } = render(<Held photos={all} />);
    await user.click(thumb(3, 3));
    rerender(<Held photos={all.slice(0, 2)} />);
    await user.click(screen.getByRole("button", { name: "Close" }));
    globalThis.removeEventListener("error", record);
    expect(errors).toEqual([]);
    expect(document.querySelector("[data-slot=photo-viewer]")).toBeNull();
    expect(screen.getByRole("group")).toBeInTheDocument();
  });

  it("after Remove, focuses the photo that slid into its place", async () => {
    render(<Host />);
    await removeFrom(1, 3);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(thumb(1, 2).querySelector("img")).toHaveAttribute("src", "/b.jpg");
    expect(thumb(1, 2)).toHaveFocus();
  });

  it("after removing the last photo, focuses the add box after it", async () => {
    // 249.3: the next thumbnail, or the add box if none is left.
    render(<Host />);
    await removeFrom(3, 3);
    expect(addInput()).toHaveFocus();
    expect(thumb(2, 2)).not.toHaveFocus();
  });

  it("after removing the only photo, focuses the add box", async () => {
    render(<Host start={all.slice(0, 1)} />);
    await removeFrom(1, 1);
    expect(screen.queryAllByRole("button", { name: /^Photo/ })).toHaveLength(0);
    expect(addInput()).toHaveFocus();
  });

  it("brings the add box back when a photo at the cap is removed", async () => {
    render(<Host max={3} />);
    await removeFrom(2, 3);
    expect(addInput()).toBeInTheDocument();
    expect(thumb(2, 2)).toHaveFocus();
  });

  it("moves focus for each removal, even from the same place twice", async () => {
    // The place a removal names is spent once it is used: a second removal
    // of the first photo has to land again.
    render(<Host />);
    await removeFrom(1, 3);
    await removeFrom(1, 2);
    expect(thumb(1, 1).querySelector("img")).toHaveAttribute("src", "/c.jpg");
    expect(thumb(1, 1)).toHaveFocus();
  });

  it("has nowhere to send focus when the cap holds and no photo is left at the place", async () => {
    // More photos than the cap: removing the last leaves no add box and no
    // thumbnail at its place. The row stays, and focus stays off it.
    render(<Host max={1} />);
    await removeFrom(3, 3);
    expect(screen.getByRole("group")).toBeInTheDocument();
    expect(thumb(1, 2)).not.toHaveFocus();
    expect(thumb(2, 2)).not.toHaveFocus();
  });

  it("moves focus only once per removal", async () => {
    render(<Host />);
    await removeFrom(1, 3);
    act(() => {
      thumb(2, 2).focus();
    });
    expect(thumb(2, 2)).toHaveFocus();
  });

  it("at the cap, hands the add box's focus to the photo just added", () => {
    render(<Filling start={all} />);
    act(() => {
      addInput().focus();
    });
    fireEvent.change(addInput(), { target: { files: [] } });
    expect(document.querySelector("input[type=file]")).toBeNull();
    expect(thumb(4, 4)).toHaveFocus();
  });

  it("does not move focus when the add box leaves unfocused", () => {
    render(<Filling start={all} />);
    fireEvent.change(addInput(), { target: { files: [] } });
    expect(document.querySelector("input[type=file]")).toBeNull();
    expect(document.body).toHaveFocus();
  });

  it("leaves focus alone when it mounts already at the cap", () => {
    render(<Host max={3} />);
    expect(document.body).toHaveFocus();
  });

  it("hands focus over once, not on every render at the cap", () => {
    const { rerender } = render(<Filling start={all} />);
    act(() => {
      addInput().focus();
    });
    fireEvent.change(addInput(), { target: { files: [] } });
    expect(thumb(4, 4)).toHaveFocus();
    act(() => {
      thumb(1, 4).focus();
    });
    rerender(<Filling start={all} />);
    expect(thumb(1, 4)).toHaveFocus();
  });

  it("has no thumbnail to take the add box's focus when the row is empty", () => {
    // The cap falls to nothing under a focused add box: no photo to hand
    // focus to, and no fault.
    const { rerender } = render(<Host start={[]} max={1} />);
    act(() => {
      addInput().focus();
    });
    rerender(<Host start={[]} max={0} />);
    expect(document.querySelector("input[type=file]")).toBeNull();
    expect(screen.getByRole("group")).toBeInTheDocument();
  });

  it("keeps focus on the add box while it stays", () => {
    render(<Filling start={all.slice(0, 1)} />);
    act(() => {
      addInput().focus();
    });
    fireEvent.change(addInput(), { target: { files: [] } });
    expect(thumb(2, 2)).toBeInTheDocument();
    expect(addInput()).toHaveFocus();
  });
});
