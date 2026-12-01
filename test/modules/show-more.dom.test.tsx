import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import {
  ShowMore,
  useFeedPages,
  type LoadFeedPage,
} from "../../src/modules/feed/following/components/ShowMore";
import type {
  FeedCursor,
  FeedItem,
} from "../../src/modules/feed/following/feed";
import { FormStatus } from "../../src/ui";
import { feedItem, NOW } from "./feed-fixtures";

/**
 * The Following feed past its first page (#1355; owner, 2026-11-30): Show
 * more after the last card asks for the page after it and appends it, and
 * fails as every control outside a form does (round 23 item 9).
 */

const FIRST_CURSOR: FeedCursor = { createdAt: NOW - 100, id: "01B" };
const SECOND_CURSOR: FeedCursor = { createdAt: NOW - 300, id: "01D" };

function cards(...ids: readonly string[]): FeedItem[] {
  return ids.map((entryId) => feedItem({ entryId }));
}

const FIRST = cards("01A", "01B");

function Probe({
  items = FIRST,
  nextCursor,
  loadPage,
}: Readonly<{
  items?: FeedItem[];
  nextCursor: FeedCursor | undefined;
  loadPage: LoadFeedPage;
}>) {
  const [status, setStatus] = useState("");
  const pages = useFeedPages({
    items,
    nextCursor,
    loadPage,
    onStatus: setStatus,
  });
  return (
    <>
      <FormStatus>{status}</FormStatus>
      <ol>
        {pages.items.map((item) => (
          <li key={item.entryId}>{item.entryId}</li>
        ))}
      </ol>
      <ShowMore pages={pages} />
    </>
  );
}

function shown(): string[] {
  return screen.getAllByRole("listitem").map((item) => item.textContent);
}

function showMore(): HTMLElement {
  return screen.getByRole("button", { name: "Show more" });
}

/**
A page whose answer the test hands over when it chooses.
*/
function heldPage() {
  const { promise, resolve } =
    Promise.withResolvers<Awaited<ReturnType<LoadFeedPage>>>();
  const loadPage = vi.fn<LoadFeedPage>(() => promise);
  return { loadPage, answer: resolve };
}

describe("Show more", () => {
  it("is not drawn after the last page", () => {
    render(<Probe nextCursor={undefined} loadPage={vi.fn<LoadFeedPage>()} />);

    expect(screen.queryByRole("button")).toBeNull();
    expect(document.querySelector('[data-part="show-more"]')).toBeNull();
    // A one-page feed has no end mark either (R65·384).
    expect(document.querySelector('[data-part="feed-end"]')).toBeNull();
    expect(shown()).toStrictEqual(["01A", "01B"]);
  });

  it("sits after the last band, 24 above and 40 below, in the post gutters (R65·384)", () => {
    render(
      <Probe nextCursor={FIRST_CURSOR} loadPage={vi.fn<LoadFeedPage>()} />,
    );

    const foot = document.querySelector('[data-part="show-more"]');
    expect(foot).toHaveClass("pt-6", "pb-10", "px-5", "wide:px-0", "gap-3");
    expect(foot).not.toHaveClass("items-start");
    expect(showMore()).toHaveClass("w-full");
  });

  it("hugs its label at 720 and wider, centred, over a band at the column's width (R66·391)", () => {
    render(
      <Probe nextCursor={FIRST_CURSOR} loadPage={vi.fn<LoadFeedPage>()} />,
    );

    expect(showMore()).toHaveClass("target", "wide:w-fit", "wide:self-center");
    // The column stretches what it holds, so the band keeps its whole
    // width and its centre is the pill's (D-216).
    const foot = document.querySelector('[data-part="show-more"]');
    expect(foot).not.toHaveClass("wide:items-center");
  });

  it("asks for the page after the last card and appends it", async () => {
    const user = userEvent.setup();
    const loadPage = vi.fn<LoadFeedPage>(() =>
      Promise.resolve({
        items: cards("01C", "01D"),
        nextCursor: SECOND_CURSOR,
      }),
    );
    render(<Probe nextCursor={FIRST_CURSOR} loadPage={loadPage} />);

    await user.click(showMore());

    await waitFor(() => {
      expect(shown()).toStrictEqual(["01A", "01B", "01C", "01D"]);
    });
    expect(loadPage).toHaveBeenCalledExactlyOnceWith({
      data: { cursor: FIRST_CURSOR },
    });

    // The next press starts where the appended page ended.
    loadPage.mockResolvedValueOnce({
      items: cards("01E"),
      nextCursor: undefined,
    });
    await user.click(showMore());

    await waitFor(() => {
      expect(shown()).toStrictEqual(["01A", "01B", "01C", "01D", "01E"]);
    });
    expect(loadPage).toHaveBeenLastCalledWith({
      data: { cursor: SECOND_CURSOR },
    });
    // That was the last page: the feed's end holds the pill's place, and
    // the focus the pill had (R65·384).
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("");
    const end = screen.getByText("That's everyone you follow");
    expect(end).toHaveClass("font-mono", "text-mono-xs", "uppercase");
    expect(end).toHaveClass("text-quiet", "text-center");
    expect(end).toHaveFocus();
    // Focusable by the script only: a line of text is no Tab stop.
    expect(end).toHaveAttribute("tabindex", "-1");
    expect(end.parentElement).toHaveAttribute("data-part", "feed-end");
    expect(end.parentElement).toHaveClass("pt-6", "pb-10", "px-5", "wide:px-0");
  });

  it("leaves focus the runner moved while the last page loaded", async () => {
    const user = userEvent.setup();
    const held = heldPage();
    render(
      <>
        <input aria-label="Elsewhere" />
        <Probe nextCursor={FIRST_CURSOR} loadPage={held.loadPage} />
      </>,
    );
    await user.click(showMore());
    await user.click(screen.getByRole("textbox", { name: "Elsewhere" }));

    act(() => {
      held.answer({ items: cards("01C"), nextCursor: undefined });
    });

    const end = await screen.findByText("That's everyone you follow");
    expect(end).not.toHaveFocus();
    expect(screen.getByRole("textbox", { name: "Elsewhere" })).toHaveFocus();
  });

  it("lets the feed go with its end on screen", async () => {
    const user = userEvent.setup();
    const loadPage = vi.fn<LoadFeedPage>(() =>
      Promise.resolve({ items: cards("01C"), nextCursor: undefined }),
    );
    const { unmount } = render(
      <Probe nextCursor={FIRST_CURSOR} loadPage={loadPage} />,
    );
    await user.click(showMore());
    const end = await screen.findByText("That's everyone you follow");
    // The runner has left it, so nothing on the page holds focus as the
    // feed goes and React hands the line's ref `null`.
    act(() => {
      end.blur();
    });
    expect(document.activeElement).toBe(document.body);
    expect(() => {
      unmount();
    }).not.toThrow();
  });

  it("breathes as Showing more while the page loads, and takes one press", async () => {
    const user = userEvent.setup();
    const held = heldPage();
    render(<Probe nextCursor={FIRST_CURSOR} loadPage={held.loadPage} />);

    await user.click(showMore());

    const button = screen.getByRole("button", { name: "Showing more" });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toHaveAttribute("disabled");
    expect(button).toHaveClass("target", "rounded-pill");
    await user.click(button);
    expect(held.loadPage).toHaveBeenCalledOnce();

    act(() => {
      held.answer({ items: cards("01C"), nextCursor: SECOND_CURSOR });
    });

    await waitFor(() => {
      expect(showMore()).not.toHaveAttribute("aria-busy");
    });
    expect(shown()).toStrictEqual(["01A", "01B", "01C"]);
  });

  it("keeps its place on a failure, says so once, and tries the same page again", async () => {
    const user = userEvent.setup();
    const loadPage = vi.fn<LoadFeedPage>(() =>
      Promise.reject(new TypeError("offline")),
    );
    render(<Probe nextCursor={FIRST_CURSOR} loadPage={loadPage} />);

    await user.click(showMore());

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Couldn't load more. Your connection dropped.",
      );
    });
    const band = document.querySelector('[data-part="failure-band"]');
    expect(band).toHaveTextContent("Couldn't load more");
    expect(shown()).toStrictEqual(["01A", "01B"]);
    expect(showMore()).toBeInTheDocument();

    loadPage.mockResolvedValueOnce({
      items: cards("01C"),
      nextCursor: undefined,
    });
    await user.click(screen.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(shown()).toStrictEqual(["01A", "01B", "01C"]);
    });
    expect(loadPage).toHaveBeenLastCalledWith({
      data: { cursor: FIRST_CURSOR },
    });
    expect(document.querySelector('[data-part="failure-band"]')).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("starts again from a refreshed first page, dropping what it appended", async () => {
    const user = userEvent.setup();
    const loadPage = vi.fn<LoadFeedPage>(() =>
      Promise.resolve({ items: cards("01C"), nextCursor: SECOND_CURSOR }),
    );
    const { rerender } = render(
      <Probe nextCursor={FIRST_CURSOR} loadPage={loadPage} />,
    );
    await user.click(showMore());
    await waitFor(() => {
      expect(shown()).toStrictEqual(["01A", "01B", "01C"]);
    });

    // The loader refreshed: a new kit leads, and its page ends on 01A.
    const refreshed: FeedCursor = { createdAt: NOW, id: "01A" };
    rerender(
      <Probe
        items={cards("01N", "01A")}
        nextCursor={refreshed}
        loadPage={loadPage}
      />,
    );

    expect(shown()).toStrictEqual(["01N", "01A"]);
    await user.click(showMore());
    expect(loadPage).toHaveBeenLastCalledWith({ data: { cursor: refreshed } });
    // The page it answers lands after the refreshed one.
    await waitFor(() => {
      expect(shown()).toStrictEqual(["01N", "01A", "01C"]);
    });
  });

  it("keeps the first page when the loader hands back the same one", async () => {
    const user = userEvent.setup();
    const loadPage = vi.fn<LoadFeedPage>(() =>
      Promise.resolve({ items: cards("01C"), nextCursor: undefined }),
    );
    const { rerender } = render(
      <Probe nextCursor={FIRST_CURSOR} loadPage={loadPage} />,
    );
    await user.click(showMore());
    await waitFor(() => {
      expect(shown()).toStrictEqual(["01A", "01B", "01C"]);
    });

    rerender(<Probe nextCursor={FIRST_CURSOR} loadPage={loadPage} />);

    expect(shown()).toStrictEqual(["01A", "01B", "01C"]);
  });

  it("drops a page that lands after the first page was refreshed", async () => {
    const user = userEvent.setup();
    const held = heldPage();
    const { rerender } = render(
      <Probe nextCursor={FIRST_CURSOR} loadPage={held.loadPage} />,
    );
    await user.click(showMore());

    rerender(
      <Probe
        items={cards("01N", "01A")}
        nextCursor={{ createdAt: NOW, id: "01A" }}
        loadPage={held.loadPage}
      />,
    );
    act(() => {
      held.answer({ items: cards("01C"), nextCursor: SECOND_CURSOR });
    });

    await waitFor(() => {
      expect(showMore()).not.toHaveAttribute("aria-busy");
    });
    expect(shown()).toStrictEqual(["01N", "01A"]);
  });
});
