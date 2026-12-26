import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PhotoPager } from "../../src/modules/feed/entries/components/PhotoPager";
import { renderFeedScreen } from "./feed-fixtures";
import { drawnText, saidText } from "./spoken-text";

/**
 * D's pager (R55·207): each photo at 4:5 with its counter bottom right;
 * at desk capped at 560 and centred on --photo, with the shared arrows
 * inside the photo's edges and ← → wherever focus is inside it.
 */
const KEYS = ["user/01/a.jpg", "user/01/b.jpg", "user/01/c.jpg"];

function pager(): HTMLElement {
  return screen.getByRole("group", { name: "Photos" });
}

function row(): HTMLElement {
  const element = pager().querySelector<HTMLElement>('[data-part="photo"]');
  if (element === null) throw new Error("no row");
  return element;
}

/**
 * The photos in the row, the list the region scrolls (D-189).
 */
function items(): HTMLElement[] {
  return within(row()).getAllByRole("listitem");
}

function nextButton(): HTMLElement | null {
  return screen.queryByRole("button", { name: "Next photo" });
}

function previousButton(): HTMLElement | null {
  return screen.queryByRole("button", { name: "Previous photo" });
}

/**
 * Lays the row's items out as a browser would: one 620 column apart.
 */
const WIDTH = 620;

function layOut(): void {
  for (const [index, item] of items().entries()) {
    Object.defineProperty(item, "offsetLeft", {
      configurable: true,
      value: index * WIDTH,
    });
  }
}

/**
 * Which photo each `scrollIntoView` was asked of, by its place in the
 * row, and with what.
 */
function scrolled(): { pages: number[]; options: unknown[] } {
  const pages: number[] = [];
  const options: unknown[] = [];
  vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(
    function (this: HTMLElement, arg?: unknown) {
      pages.push(items().indexOf(this));
      options.push(arg);
    },
  );
  return { pages, options };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("PhotoPager", () => {
  it("draws nothing with no photos", () => {
    const { container } = render(
      <PhotoPager photoKeys={[]} deletePhoto={undefined} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it("is one 4:5 slot per photo, served from D's route, each with its own counter", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    const slots = pager().querySelectorAll('[data-part="photo-slot"]');
    expect(slots).toHaveLength(3);
    for (const [index, slot] of [...slots].entries()) {
      expect(slot).toHaveClass(
        "aspect-4/5",
        "w-full",
        "desk:h-full",
        "desk:w-auto",
      );
      expect(slot.querySelector("img")).toHaveAttribute(
        "src",
        `/feed/photo/${KEYS[index] ?? ""}`,
      );
      expect(
        within(slot as HTMLElement).getByText(`${String(index + 1)} / 3`),
      ).toBeVisible();
    }
  });

  it("serves from the caller's place when told to", () => {
    render(
      <PhotoPager
        photoKeys={["k/1.jpg"]}
        deletePhoto={undefined}
        srcOf={(key) => `https://photos.example/${key}`}
      />,
    );
    expect(pager().querySelector("img")).toHaveAttribute(
      "src",
      "https://photos.example/k/1.jpg",
    );
  });

  it("swipes as a snapping row, and at desk frames each photo 560 tall on --photo", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    expect(row()).toHaveClass("snap-x", "snap-mandatory", "overflow-x-auto");
    expect(within(row()).getByRole("list")).toHaveClass("flex", "gap-2");
    const [item] = items();
    expect(item).toHaveClass(
      "w-full",
      "shrink-0",
      "snap-start",
      "desk:flex",
      "desk:h-140",
      "desk:justify-center",
      "desk:rounded-card",
      "desk:bg-photo",
    );
  });

  it("is a region a keyboard reaches, for a viewer with nothing to press in it (D-189), named once, by its group", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    const region = screen.getByRole("region");
    expect(region).toBe(row());
    expect(region).toHaveAttribute("tabindex", "0");
    expect(items()).toHaveLength(3);
    // "Photos" was heard twice, the group and then the region inside it:
    // only the group is named (#1633 A23).
    expect(pager()).toContainElement(region);
    expect(region).not.toHaveAttribute("aria-label");
    expect(region).toHaveAccessibleName("");
  });

  it("says each photo's place, where its list item was empty (#1633 A23)", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    expect(
      within(row())
        .getAllByRole("img")
        .map((image) => image.getAttribute("alt")),
    ).toStrictEqual(["Photo 1 of 3", "Photo 2 of 3", "Photo 3 of 3"]);
  });

  it("says a photo that failed with its place, drawn as before (#1633 A23)", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    const second = items()[1];
    const image = second?.querySelector("img");
    if (image === null || image === undefined) throw new Error("no img");
    fireEvent.error(image);

    expect(saidText(second)).toBe("Photo 2 of 3 didn't load");
    expect(drawnText(second)).toBe("Photo didn't load");
  });

  it("sets the arrows over the shown photo's box, taking only their own presses", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    const box = nextButton()?.parentElement;
    expect(box).toHaveClass(
      "pointer-events-none",
      "absolute",
      "inset-y-0",
      "left-1/2",
      "aspect-4/5",
      "-translate-x-1/2",
      "*:pointer-events-auto",
    );
    expect(nextButton()).toHaveClass("max-desk:hidden");
  });

  it("has no arrows for a lone photo, nor a counter", () => {
    render(<PhotoPager photoKeys={["k/1.jpg"]} deletePhoto={undefined} />);
    expect(nextButton()).toBeNull();
    expect(previousButton()).toBeNull();
    expect(within(pager()).queryByText(/\d \/ \d/u)).toBeNull();
  });

  it("moves nothing on mount: only a turn the runner asks for scrolls", () => {
    const { pages } = scrolled();
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    expect(pages).toStrictEqual([]);
  });

  it("brings the next photo into view, instantly, once per turn", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    const { pages, options } = scrolled();

    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(pages).toStrictEqual([1]);
    expect(options).toStrictEqual([{ block: "nearest", inline: "start" }]);
    expect(previousButton()).not.toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(nextButton()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Previous photo" }));
    expect(pages).toStrictEqual([1, 2, 1]);
  });

  it("turns on ← and → from anywhere inside it", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    const { pages } = scrolled();

    fireEvent.keyDown(screen.getByRole("button", { name: "Next photo" }), {
      key: "ArrowRight",
    });
    fireEvent.keyDown(row(), { key: "ArrowLeft" });
    expect(pages).toStrictEqual([1, 0]);
    expect(previousButton()).toBeNull();
  });

  it("leaves a swiped row where the swipe put it", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    layOut();
    const { pages } = scrolled();
    fireEvent.click(screen.getByRole("button", { name: "Next photo" }));
    expect(pages).toStrictEqual([1]);

    // A swipe re-renders at a new page; nothing scrolls on its behalf.
    row().scrollLeft = 1200;
    fireEvent.scroll(row());
    expect(nextButton()).toBeNull();
    expect(pages).toStrictEqual([1]);
  });

  it("stops listening for keys once it is gone", () => {
    const { unmount } = render(
      <PhotoPager photoKeys={KEYS} deletePhoto={undefined} />,
    );
    const group = pager();
    const remove = vi.spyOn(group, "removeEventListener");
    unmount();
    expect(remove).toHaveBeenCalledWith("keydown", expect.any(Function));
  });

  it("follows a swipe: the page nearest the row's scroll is the one shown", () => {
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    layOut();
    row().scrollLeft = 1200;
    fireEvent.scroll(row());
    expect(nextButton()).toBeNull();
    expect(previousButton()).not.toBeNull();

    row().scrollLeft = 700;
    fireEvent.scroll(row());
    expect(nextButton()).not.toBeNull();
    expect(previousButton()).not.toBeNull();

    row().scrollLeft = 200;
    fireEvent.scroll(row());
    expect(previousButton()).toBeNull();
  });

  it("puts the owner's delete on each photo, and none for anyone else", () => {
    const deletePhoto = vi.fn();
    const { unmount } = render(
      <PhotoPager photoKeys={KEYS} deletePhoto={deletePhoto} />,
    );
    const slots = pager().querySelectorAll('[data-part="photo-slot"]');
    for (const slot of slots) {
      expect(
        within(slot as HTMLElement).getByRole("button", { name: /Delete/u }),
      ).toBeVisible();
    }
    unmount();
    render(<PhotoPager photoKeys={KEYS} deletePhoto={undefined} />);
    expect(screen.queryByRole("button", { name: /Delete/u })).toBeNull();
  });

  it("puts the arrows before the photos in Tab order, so Next is reached before a Delete turns the page", () => {
    // Tab onto the last photo's Delete scrolls the row to it, and Next
    // leaves at the last page: after the row, Tab would never reach it.
    render(<PhotoPager photoKeys={KEYS} deletePhoto={vi.fn()} />);
    const buttons = within(pager())
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label"));
    expect(buttons).toStrictEqual([
      "Next photo",
      "Delete photo 1",
      "Delete photo 2",
      "Delete photo 3",
    ]);
  });
});

/**
 * An owner's pager whose page drops a photo once its delete has gone
 * through, as D's loader does after `router.invalidate`: a turn later,
 * so after the delete has said so.
 */
function OwnedPager({
  initial,
  onPhotoDeleted,
  onNoneLeft,
}: Readonly<{
  initial: readonly string[];
  onPhotoDeleted?: () => void;
  onNoneLeft?: () => void;
}>) {
  const [keys, setKeys] = useState(initial);
  return (
    <>
      <PhotoPager
        photoKeys={keys}
        deletePhoto={({ data }) => {
          setTimeout(() => {
            setKeys((now) => now.filter((key) => !key.endsWith(data.photoId)));
          });
          return Promise.resolve();
        }}
        onPhotoDeleted={onPhotoDeleted}
        onNoneLeft={onNoneLeft}
      />
      {/* The page loading again with the same photos. */}
      <button
        type="button"
        onClick={() => {
          setKeys((now) => [...now]);
        }}
      >
        Reload
      </button>
    </>
  );
}

async function deletePhoto(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(screen.getByRole("button", { name }));
  await user.click(screen.getByRole("button", { name: "Delete photo" }));
}

describe("PhotoPager: after an owner's delete (#1633 A3)", () => {
  it("tells its host, and lands on the photo left in its place", async () => {
    const onPhotoDeleted = vi.fn();
    await renderFeedScreen(
      <OwnedPager
        initial={["e/01/a", "e/01/b", "e/01/c"]}
        onPhotoDeleted={onPhotoDeleted}
      />,
    );
    await deletePhoto("Delete photo 2");

    await waitFor(() => {
      expect(items()).toHaveLength(2);
    });
    expect(onPhotoDeleted).toHaveBeenCalledOnce();
    // c moved up into b's place, so its delete is photo 2's now.
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Delete photo 2" }),
      ).toHaveFocus();
    });
    expect(items()[1]?.querySelector("img")).toHaveAttribute(
      "src",
      "/feed/photo/e/01/c",
    );
  });

  it("lands on the one before when the last went", async () => {
    await renderFeedScreen(
      <OwnedPager initial={["e/01/a", "e/01/b", "e/01/c"]} />,
    );
    await deletePhoto("Delete photo 3");

    await waitFor(() => {
      expect(items()).toHaveLength(2);
    });
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Delete photo 2" }),
      ).toHaveFocus();
    });
  });

  it("asks its host where focus goes when no photo is left", async () => {
    const onNoneLeft = vi.fn();
    await renderFeedScreen(
      <OwnedPager initial={["e/01/a", "e/01/b"]} onNoneLeft={onNoneLeft} />,
    );
    await deletePhoto("Delete photo 2");
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Delete photo 1" }),
      ).toHaveFocus();
    });
    // A photo is left to land on: the host is not asked.
    expect(onNoneLeft).not.toHaveBeenCalled();

    await deletePhoto("Delete photo 1");
    await waitFor(() => {
      expect(onNoneLeft).toHaveBeenCalledOnce();
    });
    expect(screen.queryByRole("group", { name: "Photos" })).toBeNull();
  });

  it("has nowhere to land when no photo is left, and goes quiet", async () => {
    const onPhotoDeleted = vi.fn();
    await renderFeedScreen(
      <>
        <OwnedPager initial={["e/01/a"]} onPhotoDeleted={onPhotoDeleted} />
        <p>The run strip</p>
      </>,
    );
    await deletePhoto("Delete photo 1");

    await waitFor(() => {
      expect(screen.queryByRole("group", { name: "Photos" })).toBeNull();
    });
    expect(onPhotoDeleted).toHaveBeenCalledOnce();
    expect(screen.queryByText(/Photo not removed/u)).toBeNull();
    // The page is still there: looking for a photo that is not, nothing
    // threw and took it down.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(screen.getByText("The run strip")).toBeVisible();
  });

  it("moves nothing until a photo goes, and only once for it", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(<OwnedPager initial={["e/01/a", "e/01/b"]} />);
    const reload = screen.getByRole("button", { name: "Reload" });
    await user.click(reload);
    expect(reload).toHaveFocus();

    await deletePhoto("Delete photo 1");
    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Delete photo 1" }),
      ).toHaveFocus();
    });
    // A later load is not a delete: focus stays where the runner put it.
    await user.click(reload);
    expect(reload).toHaveFocus();
  });
});
