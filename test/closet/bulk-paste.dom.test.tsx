import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import {
  BulkPaste,
  type BulkPasteProps,
} from "../../src/modules/closet/drafts/components/BulkPaste";
import {
  PasteBox,
  readLabel,
} from "../../src/modules/closet/drafts/components/PasteBox";
import { ulidSchema } from "../../src/lib/ids";
import {
  PASTE_TEXT_MAX,
  type PastePress,
} from "../../src/modules/closet/drafts/inputs";
import type {
  DraftRow,
  PasteOutcome,
} from "../../src/modules/closet/drafts/service";
import { nowSeconds } from "../../src/lib/now";
import { INK_PILL } from "../../src/ui";
import { expectChip } from "../ui/hiviz-chip";
import { drawnText, saidText } from "../modules/spoken-text";

const CHICAGO = { homeZone: "America/Chicago" };

const NOTHING_LEFT: PasteOutcome = {
  drafted: 0,
  notLinks: [],
  noRoom: [],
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
    render(<PasteBox paste={vi.fn()} onPasted={vi.fn()} isFull={false} />);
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
      <PasteBox paste={vi.fn()} onPasted={vi.fn()} isFull={false}>
        <p>What do you run in?</p>
      </PasteBox>,
    );
    expect(screen.getByText("What do you run in?")).toBeVisible();
  });

  it("reads the paste and leaves what it could not take in the box, under why", async () => {
    const outcome: PasteOutcome = {
      drafted: 2,
      notLinks: ["Harrier half-zip"],
      noRoom: ["https://a.example/4"],
    };
    const paste = vi.fn(() => Promise.resolve(outcome));
    const onPasted = vi.fn();
    render(<PasteBox paste={paste} onPasted={onPasted} isFull={false} />);
    const text = "https://a.example/1\nHarrier half-zip";
    fireEvent.change(box(), { target: { value: text } });
    // A native submit would post the page away from its own answer.
    let isPrevented: boolean | undefined;
    document.addEventListener(
      "submit",
      (event) => {
        isPrevented = event.defaultPrevented;
      },
      { once: true },
    );
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    expect(isPrevented).toBe(true);

    await waitFor(() => {
      expect(onPasted).toHaveBeenCalledWith(outcome);
    });
    expect(paste).toHaveBeenCalledWith({
      text,
      idempotencyKey: expect.any(String) as unknown,
    });
    expect(box()).toHaveValue("Harrier half-zip\nhttps://a.example/4");
    expect(screen.getByRole("status")).toHaveTextContent("2 drafts added.");

    const notLinks = screen.getByText(
      "We couldn't use these lines. Each one needs a full link, starting with https://.",
    ).parentElement;
    expect(notLinks).toHaveAttribute("data-part", "not-links");
    expect(
      within(notLinks ?? document.body).getByRole("listitem"),
    ).toHaveTextContent("Harrier half-zip");
    const noRoom = screen.getByText("These didn't fit.").parentElement;
    expect(noRoom).toHaveAttribute("data-part", "no-room");
    expect(
      within(noRoom ?? document.body).getByText(
        "We read 50 links at a time and keep up to 100 drafts. If you have 100, add some to your closet or remove some first, then try these again.",
      ),
    ).toBeVisible();
    expect(
      within(noRoom ?? document.body).getByRole("listitem"),
    ).toHaveTextContent("https://a.example/4");
  });

  it("holds the button off at 100 drafts, saying why, and reads nothing", async () => {
    const paste = vi.fn();
    render(<PasteBox paste={paste} onPasted={vi.fn()} isFull />);
    fireEvent.change(box(), { target: { value: "https://a.example/1" } });
    const button = screen.getByRole("button", { name: "Read 1 link" });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).not.toHaveAttribute("aria-busy");
    expect(button).not.toHaveAttribute("disabled");
    expect(button).toHaveAccessibleDescription(
      "You have 100 drafts. Add or remove some first.",
    );
    await userEvent.click(button);
    expect(paste).not.toHaveBeenCalled();
    expect(box()).toHaveValue("https://a.example/1");
  });

  it("says nothing of 100 drafts below them", () => {
    render(<PasteBox paste={vi.fn()} onPasted={vi.fn()} isFull={false} />);
    const button = screen.getByRole("button", { name: "Read links" });
    expect(button).not.toHaveAttribute("aria-disabled");
    expect(button).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByText(/You have 100 drafts/u)).toBeNull();
  });

  it("says one draft in the singular, and shows no group that is empty", async () => {
    const paste = vi.fn(() => Promise.resolve({ ...NOTHING_LEFT, drafted: 1 }));
    render(<PasteBox paste={paste} onPasted={vi.fn()} isFull={false} />);
    fireEvent.change(box(), { target: { value: "https://a.example/1" } });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    await waitFor(() => {
      expect(box()).toHaveValue("");
    });
    expect(screen.getByRole("status")).toHaveTextContent("1 draft added.");
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says no new drafts were added when every link was one already", async () => {
    const paste = vi.fn(() => Promise.resolve(NOTHING_LEFT));
    render(<PasteBox paste={paste} onPasted={vi.fn()} isFull={false} />);
    fireEvent.change(box(), { target: { value: "https://a.example/1" } });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    await waitFor(() => {
      expect(box()).toHaveValue("");
    });
    expect(screen.getByRole("status")).toHaveTextContent(
      /^No new drafts added\.$/u,
    );
  });

  it("refuses a paste too long to read, on the box", async () => {
    const paste = vi.fn();
    render(<PasteBox paste={paste} onPasted={vi.fn()} isFull={false} />);
    fireEvent.change(box(), {
      target: { value: "x".repeat(PASTE_TEXT_MAX + 1) },
    });
    await userEvent.click(screen.getByRole("button", { name: "Read links" }));
    await waitFor(() => {
      expect(box()).toHaveAccessibleDescription(/Paste fewer links at once\./u);
    });
    expect(paste).not.toHaveBeenCalled();
  });

  it("sends one key a press: Try again resends it, and the next paste takes a new one (#1407)", async () => {
    const paste = vi.fn<(press: PastePress) => Promise<PasteOutcome>>();
    paste
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce({
        ...NOTHING_LEFT,
        drafted: 1,
        noRoom: ["https://b.example/2"],
      })
      .mockResolvedValueOnce({ ...NOTHING_LEFT, drafted: 1 });
    render(<PasteBox paste={paste} onPasted={vi.fn()} isFull={false} />);
    fireEvent.change(box(), {
      target: { value: "https://a.example/1\nhttps://b.example/2" },
    });
    await userEvent.click(screen.getByRole("button", { name: "Read 2 links" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Try again" }),
    );
    await waitFor(() => {
      expect(box()).toHaveValue("https://b.example/2");
    });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    await waitFor(() => {
      expect(paste).toHaveBeenCalledTimes(3);
    });

    const [first, retry, next] = paste.mock.calls.map(
      ([press]) => press.idempotencyKey,
    );
    expect(ulidSchema.safeParse(first).success).toBe(true);
    expect(retry).toBe(first);
    expect(ulidSchema.safeParse(next).success).toBe(true);
    expect(next).not.toBe(first);
  });

  it("says nothing was read when the paste fails", async () => {
    const paste = vi.fn(() => Promise.reject(new Error("boom")));
    render(<PasteBox paste={paste} onPasted={vi.fn()} isFull={false} />);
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

/**
The list as the page gets it, on Chicago's clock.
*/
function listOf(drafts: readonly DraftRow[]) {
  return { drafts, viewer: CHICAGO };
}

/**
 * BulkPaste in a router (its rows are links), with nothing pasted, added
 * or read unless a test says so, and its list answering `answers`.
 */
async function renderBulk(
  initial: readonly DraftRow[],
  overrides: Partial<BulkPasteProps> & { answers?: readonly DraftRow[] } = {},
) {
  const { answers = initial, ...props } = overrides;
  const list = vi.fn(() => Promise.resolve(listOf(answers)));
  const node = (
    <BulkPaste
      initial={listOf(initial)}
      paste={vi.fn()}
      list={list}
      addFilled={vi.fn()}
      readWaiting={vi.fn()}
      {...props}
    />
  );
  const rootRoute = createRootRoute({ component: () => node });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/closet/drafts"] }),
  });
  await router.load();
  const { unmount } = render(<RouterProvider router={router} />);
  return { list, unmount };
}

const FILLED = draft("d1", "filled", {
  name: "Merino half-zip",
  brand: "Harrier",
  category: "top",
  type: "halfZip",
});
const READING = draft("d2", "reading");
const NEEDS = draft("d3", "needs-you");
const DAY = 24 * 60 * 60;

/**
A draft out of reads, its reads back `inSeconds` from now.
*/
function waiting(id: string, inSeconds: number): DraftRow {
  return { ...draft(id, "needs-you"), readsBackAt: nowSeconds() + inSeconds };
}

/**
`count` drafts needing the runner.
*/
function many(count: number): DraftRow[] {
  return Array.from({ length: count }, (_, n) =>
    draft(`m${String(n)}`, "needs-you"),
  );
}

const KEEP_READING =
  "Drafts we’re still reading stay here, and we’ll keep going if you leave.";

describe("BulkPaste", () => {
  it("shows no list before there is a draft", async () => {
    await renderBulk([]);
    expect(await screen.findByRole("textbox")).toBeVisible();
    expect(screen.queryByRole("heading", { name: /draft/u })).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });

  // Its query's garbage-collection timer would outlive the file and fail it
  // after its last test, where Stryker cannot name the mutant (#1850).
  it("leaves no timer behind when it unmounts", async () => {
    const { unmount } = await renderBulk([FILLED]);
    expect(
      await screen.findByRole("heading", { level: 2, name: "1 draft" }),
    ).toBeVisible();
    vi.useFakeTimers();
    onTestFinished(() => {
      vi.useRealTimers();
    });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("lists each draft with its name, its sub-line and its state, opening it", async () => {
    await renderBulk([FILLED, NEEDS]);
    expect(
      await screen.findByRole("heading", { level: 2, name: "2 drafts" }),
    ).toBeVisible();
    // Drawn with its dot, said with a comma (#1639's glyph check).
    const counts = screen.getByText("1 filled · 1 needs you").parentElement;
    expect(counts).toBeVisible();
    expect(drawnText(counts)).toBe("1 filled · 1 needs you");
    expect(saidText(counts)).toBe("1 filled, 1 needs you");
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
    ).toHaveClass("text-cold-text");
    expect(screen.queryByText(KEEP_READING)).toBeNull();
  });

  it("says reading drafts keep reading, and asks again until they are done", async () => {
    const done = { ...READING, state: "needs-you" as const };
    const { list } = await renderBulk([READING], { answers: [done] });
    expect(await screen.findByText(KEEP_READING)).toBeVisible();
    expectChip(
      within(screen.getByRole("link")).getByText("[Reading]").parentElement,
      "[Reading]",
    );
    expect(screen.getByRole("link")).toHaveTextContent("Reading the page");
    await waitFor(
      () => {
        expect(screen.getByRole("link")).toHaveTextContent("Needs you");
      },
      { timeout: 5000 },
    );
    expect(list).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(KEEP_READING)).toBeNull();
  });

  it("adds every filled draft, then reads the list again", async () => {
    const addFilled = vi.fn(() =>
      Promise.resolve(
        addFilled.mock.calls.length === 1
          ? { added: 10, remaining: 1 }
          : { added: 1, remaining: 0 },
      ),
    );
    await renderBulk([FILLED, { ...FILLED, id: "d4" }, NEEDS], {
      answers: [NEEDS],
      addFilled,
    });
    const add = await screen.findByRole("button", {
      name: "Add 2 filled pieces",
    });
    expect(add).toHaveClass("target", ...INK_PILL.split(" "));
    await userEvent.click(add);
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
        "1 draft",
      );
    });
    expect(addFilled).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /filled/u })).toBeNull();
  });

  it("says not all were added when adding fails", async () => {
    await renderBulk([FILLED], {
      addFilled: vi.fn(() => Promise.reject(new Error("boom"))),
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Add 1 filled piece" }),
    );
    expect(await screen.findByText("Not all added")).toBeVisible();
  });

  it("reads the list again after a paste, and says how many drafts there are", async () => {
    const onDrafts = vi.fn();
    const { list } = await renderBulk([], {
      answers: [NEEDS],
      paste: vi.fn(() => Promise.resolve({ ...NOTHING_LEFT, drafted: 1 })),
      onDrafts,
      intro: <p>Paste the links to the pieces you wear most, one per line.</p>,
    });
    expect(
      await screen.findByText(
        "Paste the links to the pieces you wear most, one per line.",
      ),
    ).toBeVisible();
    expect(onDrafts).toHaveBeenLastCalledWith(0);
    fireEvent.change(box(), { target: { value: "https://shop.example/d3" } });
    await userEvent.click(screen.getByRole("button", { name: "Read 1 link" }));
    expect(
      await screen.findByRole("heading", { level: 2, name: "1 draft" }),
    ).toBeVisible();
    expect(list).toHaveBeenCalledTimes(1);
    expect(onDrafts).toHaveBeenLastCalledWith(1);
  });

  it("holds the paste off at 100 drafts, saying why", async () => {
    await renderBulk(many(100));
    expect(
      await screen.findByRole("button", { name: "Read links" }),
    ).toHaveAttribute("aria-disabled", "true");
    expect(
      screen.getByText("You have 100 drafts. Add or remove some first."),
    ).toBeVisible();
  });

  it("lets the paste read below 100 drafts", async () => {
    await renderBulk(many(99));
    expect(
      await screen.findByRole("button", { name: "Read links" }),
    ).not.toHaveAttribute("aria-disabled");
  });

  it("says reading drafts keep reading while any draft reads, beside ones that are done", async () => {
    await renderBulk([FILLED, READING]);
    expect(await screen.findByText(KEEP_READING)).toBeVisible();
  });

  it("draws the Draft removed. region empty, so its sentence arrives in it and is read out", () => {
    const html = renderToString(
      <BulkPaste
        initial={listOf([])}
        paste={vi.fn()}
        list={vi.fn()}
        addFilled={vi.fn()}
        readWaiting={vi.fn()}
        removed
      />,
    );
    const regions = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelectorAll("[role='status']");
    expect(regions).toHaveLength(2);
    for (const region of regions) expect(region).toHaveTextContent(/^$/u);
  });

  it("says Draft removed. after a remove, once, in the status region", async () => {
    await renderBulk([NEEDS], { removed: true });
    await waitFor(() => {
      expect(screen.getByText("Draft removed.")).toBeInTheDocument();
    });
    expect(screen.getByText("Draft removed.")).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("says nothing of a remove on an ordinary visit, and draws no region for it", async () => {
    await renderBulk([]);
    expect(await screen.findByRole("textbox")).toBeVisible();
    expect(screen.queryByText("Draft removed.")).toBeNull();
    // The paste box's own region is the screen's one.
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });
});

/**
The route's loader, as a test can drive it: its drafts, until `reloaded.to` hands it newer ones.
*/
const reloaded: { to?: (drafts: readonly DraftRow[]) => void } = {};

function Reloading() {
  const [loaded, setLoaded] = useState(() => listOf([FILLED, NEEDS]));
  reloaded.to = (drafts) => {
    setLoaded(listOf(drafts));
  };
  return (
    <BulkPaste
      initial={loaded}
      paste={vi.fn()}
      list={vi.fn()}
      addFilled={vi.fn()}
      readWaiting={vi.fn()}
    />
  );
}

describe("BulkPaste: a newer loader's drafts (back from a removed draft)", () => {
  it("shows the drafts the loader reloads, not the ones it held from before", async () => {
    const rootRoute = createRootRoute({ component: Reloading });
    const router = createRouter({
      routeTree: rootRoute,
      history: createMemoryHistory({ initialEntries: ["/closet/drafts"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    expect(
      await screen.findByRole("heading", { level: 2, name: "2 drafts" }),
    ).toBeVisible();

    act(() => {
      reloaded.to?.([NEEDS]);
    });

    expect(
      await screen.findByRole("heading", { level: 2, name: "1 draft" }),
    ).toBeVisible();
    expect(screen.queryByText("Merino half-zip")).toBeNull();
  });
});

describe("BulkPaste: drafts out of reads (395.7, Design 398)", () => {
  it("tags a draft out of reads NO READS LEFT, needing the runner, and says when they can read it", async () => {
    await renderBulk([waiting("w1", DAY), waiting("w2", DAY - 60), FILLED]);
    const [link] = await screen.findAllByRole("link");
    expectChip(
      within(link ?? document.body).getByText("Link limit reached")
        .parentElement,
      "Link limit reached",
    );
    expect(link).not.toHaveTextContent("Couldn't read the page");
    // No sub-line at all: the tag says why.
    expect(link?.querySelectorAll(".font-mono")).toHaveLength(1);
    expect(screen.getByText("1 filled · 2 needs you")).toBeVisible();
    expect(
      screen.getByText(
        /^You can try these at \d{1,2}:\d{2} [AP]M tomorrow, or add them by hand\.$/u,
      ),
    ).toHaveAttribute("data-part", "reads-back");
    expect(screen.queryByRole("button", { name: /^Read \d/u })).toBeNull();
  });

  it("offers to read them once their reads are back, and reads the list again", async () => {
    // The clock held still, so the draft whose reads come back this very
    // second is rendered in that same second: the offer starts at `until`
    // itself, not a second after it. On a running clock a render that lands
    // in the next second can't tell `<` from `<=` (#1666).
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    vi.setSystemTime(new Date("2026-12-07T12:00:00.500Z"));
    const readWaiting = vi.fn(() => Promise.resolve({ read: 2 }));
    const { list } = await renderBulk([waiting("w1", -1), waiting("w2", 0)], {
      answers: [READING],
      readWaiting,
    });
    expect(screen.queryByText(/You can try these at/u)).toBeNull();
    const read = await screen.findByRole("button", { name: "Read 2 links" });
    expect(read).toHaveClass("target", ...INK_PILL.split(" "));
    await userEvent.click(read);
    await waitFor(() => {
      expect(screen.getByRole("link")).toHaveTextContent("[Reading]");
    });
    expect(readWaiting).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalled();
  });

  it("says nothing was read when the read fails", async () => {
    await renderBulk([waiting("w1", -1)], {
      readWaiting: vi.fn(() => Promise.reject(new Error("boom"))),
    });
    await userEvent.click(
      await screen.findByRole("button", { name: "Read 1 link" }),
    );
    expect(await screen.findByText("Nothing read")).toBeVisible();
  });
});
