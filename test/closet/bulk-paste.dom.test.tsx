import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

import { BulkPaste } from "../../src/modules/closet/drafts/components/BulkPaste";
import {
  PasteBox,
  readLabel,
} from "../../src/modules/closet/drafts/components/PasteBox";
import { PASTE_TEXT_MAX } from "../../src/modules/closet/drafts/inputs";
import type {
  DraftRow,
  PasteAnswer,
} from "../../src/modules/closet/drafts/service";
import { nowSeconds } from "../../src/lib/now";

const CHICAGO = { homeZone: "America/Chicago" };

const NOTHING_LEFT: PasteAnswer = {
  drafted: 0,
  notLinks: [],
  noRoom: [],
  viewer: CHICAGO,
};

function box() {
  return screen.getByRole("textbox", { name: /Product links/u });
}

describe("readLabel", () => {
  it("reads links over an empty box, and counts them once there are some", () => {
    expect(readLabel("")).toBe("Read links");
    expect(readLabel("not a link\n\n")).toBe("Read links");
    expect(readLabel("https://a.example/1")).toBe("Read 1 link");
    expect(
      readLabel(
        "https://a.example/1\nhttps://a.example/1\nhttps://a.example/2",
      ),
    ).toBe("Read 2 links");
  });
});

describe("PasteBox", () => {
  it("counts the links on its button as they are typed", async () => {
    render(<PasteBox paste={vi.fn()} onPasted={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Read links" })).toBeVisible();
    await userEvent.type(
      box(),
      "https://a.example/1{enter}https://a.example/2",
    );
    expect(screen.getByRole("button", { name: "Read 2 links" })).toBeVisible();
    expect(screen.getByText("One link per line, up to 50.")).toBeVisible();
  });

  it("puts what sits above the box above it", () => {
    render(
      <PasteBox paste={vi.fn()} onPasted={vi.fn()}>
        <p>What do you run in?</p>
      </PasteBox>,
    );
    expect(screen.getByText("What do you run in?")).toBeVisible();
  });

  it("reads the paste and leaves what it could not take in the box, under why", async () => {
    // A full day on, so the window ends tomorrow on any clock; the
    // label's own cases are `viewerClockDayLabel`'s, in test/lib.
    const outcome: PasteAnswer = {
      drafted: 2,
      notLinks: ["Harrier half-zip"],
      noReadsLeft: {
        lines: ["https://a.example/3"],
        until: nowSeconds() + 24 * 60 * 60,
      },
      noRoom: ["https://a.example/4"],
      viewer: CHICAGO,
    };
    const paste = vi.fn(() => Promise.resolve(outcome));
    const onPasted = vi.fn();
    render(<PasteBox paste={paste} onPasted={onPasted} />);
    const text = "https://a.example/1\nHarrier half-zip";
    fireEvent.change(box(), { target: { value: text } });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));

    await waitFor(() => {
      expect(onPasted).toHaveBeenCalledWith(outcome);
    });
    expect(paste).toHaveBeenCalledWith(text);
    expect(box()).toHaveValue(
      "Harrier half-zip\nhttps://a.example/3\nhttps://a.example/4",
    );
    expect(screen.getByRole("status")).toHaveTextContent("2 drafts added.");

    const notLinks = screen.getByText(
      "These lines aren't links.",
    ).parentElement;
    expect(notLinks).toHaveAttribute("data-part", "not-links");
    expect(
      within(notLinks ?? document.body).getByRole("listitem"),
    ).toHaveTextContent("Harrier half-zip");
    const noReads = screen.getByText("No reads left").parentElement;
    expect(noReads).toHaveAttribute("data-part", "no-reads");
    expect(
      within(noReads ?? document.body).getByText(
        /^You can read these at \d{1,2}:\d{2} [AP]M tomorrow, or add them by hand\.$/u,
      ),
    ).toBeVisible();
    expect(
      within(noReads ?? document.body).getByRole("listitem"),
    ).toHaveTextContent("https://a.example/3");
    const noRoom = screen.getByText("These didn't fit.").parentElement;
    expect(noRoom).toHaveAttribute("data-part", "no-room");
    expect(
      within(noRoom ?? document.body).getByText(
        "Up to 50 a paste, and 100 drafts at once. Add or clear some, then read these.",
      ),
    ).toBeVisible();
    expect(
      within(noRoom ?? document.body).getByRole("listitem"),
    ).toHaveTextContent("https://a.example/4");
  });

  it("says one draft in the singular, and shows no group that is empty", async () => {
    const paste = vi.fn(() => Promise.resolve({ ...NOTHING_LEFT, drafted: 1 }));
    render(<PasteBox paste={paste} onPasted={vi.fn()} />);
    fireEvent.change(box(), { target: { value: "https://a.example/1" } });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    await waitFor(() => {
      expect(box()).toHaveValue("");
    });
    expect(screen.getByRole("status")).toHaveTextContent("1 draft added.");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("refuses a paste too long to read, on the box", async () => {
    const paste = vi.fn();
    render(<PasteBox paste={paste} onPasted={vi.fn()} />);
    fireEvent.change(box(), {
      target: { value: "x".repeat(PASTE_TEXT_MAX + 1) },
    });
    await userEvent.click(screen.getByRole("button", { name: "Read links" }));
    await waitFor(() => {
      expect(box()).toHaveAccessibleDescription(/Paste fewer links at once\./u);
    });
    expect(paste).not.toHaveBeenCalled();
  });

  it("says nothing was read when the paste fails", async () => {
    const paste = vi.fn(() => Promise.reject(new Error("boom")));
    render(<PasteBox paste={paste} onPasted={vi.fn()} />);
    fireEvent.change(box(), { target: { value: "https://a.example/1" } });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    expect(await screen.findByText("Nothing read")).toBeVisible();
    expect(box()).toHaveValue("https://a.example/1");
  });
});

function draft(
  id: string,
  state: DraftRow["state"],
  values: DraftRow["values"] = {},
): DraftRow {
  return { id, url: `https://shop.example/${id}`, state, values };
}

async function renderInRouter(node: ReactNode) {
  const rootRoute = createRootRoute({ component: () => node });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/closet/drafts"] }),
  });
  await router.load();
  return render(<RouterProvider router={router} />);
}

const FILLED = draft("d1", "filled", {
  name: "Merino half-zip",
  brand: "Harrier",
  category: "top",
  type: "halfZip",
});
const READING = draft("d2", "reading");
const NEEDS = draft("d3", "needs-you");

describe("BulkPaste", () => {
  it("shows no list before there is a draft", async () => {
    await renderInRouter(
      <BulkPaste
        initial={[]}
        paste={vi.fn()}
        list={vi.fn(() => Promise.resolve([]))}
        addFilled={vi.fn()}
      />,
    );
    expect(await screen.findByRole("textbox")).toBeVisible();
    expect(screen.queryByRole("heading", { name: /draft/u })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("lists each draft with its name, its sub-line and its state, opening it", async () => {
    await renderInRouter(
      <BulkPaste
        initial={[FILLED, NEEDS]}
        paste={vi.fn()}
        list={vi.fn(() => Promise.resolve([FILLED, NEEDS]))}
        addFilled={vi.fn()}
      />,
    );
    expect(
      await screen.findByRole("heading", { level: 2, name: "2 drafts" }),
    ).toBeVisible();
    expect(screen.getByText("1 filled · 1 needs you")).toBeVisible();
    const [first, second] = screen.getAllByRole("link");
    expect(first).toHaveAttribute("href", "/closet/drafts/d1");
    expect(first).toHaveTextContent("Merino half-zip");
    expect(first).toHaveTextContent("Harrier · Half-zip");
    expect(
      within(first ?? document.body).getByText("Filled").parentElement,
    ).toHaveClass("text-dialed-text");
    expect(second).toHaveAttribute("href", "/closet/drafts/d3");
    expect(second).toHaveTextContent("https://shop.example/d3");
    expect(second).toHaveTextContent("Couldn't read the page");
    expect(
      within(second ?? document.body).getByText("Needs you").parentElement,
    ).toHaveClass("text-action");
    expect(
      screen.queryByText(
        "Drafts still reading stay here, and keep reading if you leave.",
      ),
    ).toBeNull();
  });

  it("says reading drafts keep reading, and asks again until they are done", async () => {
    const done = { ...READING, state: "needs-you" as const };
    const list = vi.fn(() => Promise.resolve([done]));
    await renderInRouter(
      <BulkPaste
        initial={[READING]}
        paste={vi.fn()}
        list={list}
        addFilled={vi.fn()}
      />,
    );
    expect(
      await screen.findByText(
        "Drafts still reading stay here, and keep reading if you leave.",
      ),
    ).toBeVisible();
    expect(
      within(screen.getByRole("link")).getByText("[Reading]").parentElement,
    ).toHaveClass("text-hiviz-text");
    expect(screen.getByRole("link")).toHaveTextContent("Reading the page");
    await waitFor(
      () => {
        expect(screen.getByRole("link")).toHaveTextContent("Needs you");
      },
      { timeout: 5000 },
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByText(
        "Drafts still reading stay here, and keep reading if you leave.",
      ),
    ).toBeNull();
  });

  it("adds every filled draft, then reads the list again", async () => {
    const addFilled = vi.fn(() =>
      Promise.resolve(
        addFilled.mock.calls.length === 1
          ? { added: 10, remaining: 1 }
          : { added: 1, remaining: 0 },
      ),
    );
    const list = vi.fn(() => Promise.resolve([NEEDS]));
    await renderInRouter(
      <BulkPaste
        initial={[FILLED, { ...FILLED, id: "d4" }, NEEDS]}
        paste={vi.fn()}
        list={list}
        addFilled={addFilled}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Add 2 filled pieces" }),
    );
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
        "1 draft",
      );
    });
    expect(addFilled).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /filled/u })).toBeNull();
  });

  it("says not all were added when adding fails", async () => {
    await renderInRouter(
      <BulkPaste
        initial={[FILLED]}
        paste={vi.fn()}
        list={vi.fn(() => Promise.resolve([FILLED]))}
        addFilled={vi.fn(() => Promise.reject(new Error("boom")))}
      />,
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Add 1 filled piece" }),
    );
    expect(await screen.findByText("Not all added")).toBeVisible();
  });

  it("reads the list again after a paste", async () => {
    const list = vi.fn(() => Promise.resolve([NEEDS]));
    await renderInRouter(
      <BulkPaste
        initial={[]}
        paste={vi.fn(() => Promise.resolve({ ...NOTHING_LEFT, drafted: 1 }))}
        list={list}
        addFilled={vi.fn()}
        intro={
          <p>Paste the links to the pieces you wear most, one per line.</p>
        }
      />,
    );
    expect(
      await screen.findByText(
        "Paste the links to the pieces you wear most, one per line.",
      ),
    ).toBeVisible();
    fireEvent.change(box(), { target: { value: "https://shop.example/d3" } });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "1 draft" }),
    ).toBeVisible();
    expect(list).toHaveBeenCalledTimes(1);
  });
});
