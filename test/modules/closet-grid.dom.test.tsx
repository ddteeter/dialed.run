import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { drawnText, saidText } from "./spoken-text";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactElement } from "react";
import { useState } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  ClosetGrid,
  closetHeading,
  closetScreen,
} from "../../src/modules/closet/components/ClosetGrid";
import { ClosetSortControl } from "../../src/modules/closet/components/ClosetSort";
import {
  closetSearch,
  type ClosetSearch,
} from "../../src/modules/closet/inputs";
import type { ClosetItemView } from "../../src/modules/closet/service";
import { BellProvider } from "../../src/ui/PhoneBell";
import { itemView, listing, wardrobeItem } from "./closet-fixtures";

/**
 * Screen C, driven — round 22, item 16: one flat grid, a heading row of
 * `47 pieces` and a `Show retired` switch, retired tiles last, and the
 * dashed Add tile.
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

const harrier = itemView({
  item: wardrobeItem({
    id: "01TOP",
    name: "Harrier",
    brand: "Tracksmith",
    estTempLowC: 4,
    estTempHighC: 12,
  }),
  isGeneric: false,
  uiGroup: "tops",
  tempRange: { lowC: 4, highC: 12 },
});

const genericTop = itemView({
  item: wardrobeItem({ id: "01GEN", name: "Long sleeve top" }),
});

const genericTights = itemView({
  item: wardrobeItem({ id: "01GTI", name: "Tights", category: "bottom" }),
  uiGroup: "bottoms",
});

const retiredTee = itemView({
  item: wardrobeItem({ id: "01RTD", name: "Old tee", retired: true }),
  isGeneric: false,
  uiGroup: "tops",
});

function gridElement(): HTMLElement {
  const grid = document.querySelector<HTMLElement>("[data-part='grid']");
  if (grid === null) throw new Error("no grid");
  return grid;
}

/**
The grid's cells, as the names they carry, in order.
*/
/**
 * The Retired switch's copy from 720 up. Both copies carry one name
 * (round 71 #423), and happy-dom draws no breakpoint, so a test takes the
 * heading row's.
 */
function retiredSwitch(name: string | RegExp): HTMLElement {
  const header = document.querySelector<HTMLElement>(
    "[data-part='grid-header']",
  );
  if (header === null) throw new Error("no heading row");
  return within(header).getByRole("switch", { name });
}

function cells(): string[] {
  return [...gridElement().children].map(
    (cell) =>
      cell.querySelector("[data-part='tile-name']")?.textContent ??
      cell.textContent,
  );
}

/**
A tile's tags on its photo, or nothing when it carries none.
*/
function tagsOf(link: HTMLElement): Element | null {
  return link.querySelector("[data-part='tile-tags']");
}

const tile = (): HTMLElement =>
  screen.getByRole("link", { name: "Add a piece" });

describe("ClosetGrid: the empty closet (ruling 16)", () => {
  it("says so in brackets, asks for three pieces, and offers the Add tile", async () => {
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([])} />,
    );

    // Drawn in brackets, said without them (D-150), and heard as the
    // Closet's (#1635 A39).
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Closet, Nothing in here yet",
    });
    expect(heading).toBeVisible();
    expect(drawnText(heading)).toBe("[Nothing in here yet]");
    expect(
      screen.getByText(
        "Add what you run in most. Three pieces is enough to start.",
      ),
    ).toBeVisible();
    // The dashed tile is the only thing in the grid, and the only link.
    expect(cells()).toStrictEqual(["Add a piece"]);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Add a piece" })).toHaveAttribute(
      "href",
      "/closet/new",
    );
  });

  it("ends an empty closet on one 56-tall Add row across the grid", async () => {
    // Round 55 · 187: when the count fills the last row, Add is one
    // dashed row across the grid, and no pieces fill no rows.
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([])} />,
    );
    expect(tile().closest("li")).toHaveClass("col-span-full");
    // No tile is leaving an empty closet, so its one cell is drawn (#1736).
    expect(tile().closest("li")).not.toHaveClass("invisible");
    expect(tile()).toHaveClass("h-full", "min-h-14", "font-bold", "text-ink");
  });

  it("puts Add beside the last tile when the phone's row has room", async () => {
    // One piece on two phone tracks leaves the second cell for Add, at the
    // row's height. happy-dom lays nothing out, so the grid reports no
    // tracks and keeps the phone's two; real widths are measured in
    // e2e/conformance/closet-empty.conformance.spec.ts.
    const { unmount } = await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    expect(tile().closest("li")).not.toHaveClass("col-span-full");
    expect(tile()).not.toHaveClass("min-h-14");
    unmount();

    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop])}
      />,
    );
    expect(tile().closest("li")).toHaveClass("col-span-full");
  });

  it("has no count and no switch about pieces there are none of", async () => {
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([])} />,
    );
    expect(
      screen.queryByRole("heading", { level: 1, name: /pieces?$/ }),
    ).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("counts the closet, not the visible rows", async () => {
    // `totalCount === 0`, not `items.length === 0`: a closet holding only
    // retired items is not empty, and offering "add your first piece" to
    // someone with a full closet reads as data loss.
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={{ items: [retiredTee], totalCount: 1 }}
      />,
    );

    expect(screen.queryByText(/Nothing in here yet/)).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "Closet, 0 pieces" }),
    ).toBeVisible();
  });
});

/**
The Add tile's grid cell.
*/
function addCell(): HTMLElement | null {
  return tile().closest("li");
}

/**
 * The closet on a router whose search is its filters, as the route wires
 * it, opened on `group` and returned with a way to switch to another.
 */
async function switchableGrid(group: ClosetSearch["group"]) {
  const rootRoute = createRootRoute({
    validateSearch: closetSearch,
    component: function Page() {
      return (
        <ClosetGrid
          tempUnit="c"
          distanceUnit="km"
          listing={listing([harrier, genericTop, genericTights])}
          search={rootRoute.useSearch()}
        />
      );
    },
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({
      initialEntries: [group === undefined ? "/" : `/?group=${group}`],
    }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  return {
    switchTo: (next: ClosetSearch) =>
      router.navigate({ to: "/", search: next }),
  };
}

describe("ClosetGrid: the Add cell during a group switch (#1736)", () => {
  it("is not drawn while every tile is leaving, then follows the new ones", async () => {
    // Tops (two tiles: a full row, so Add is a row of its own) to bottoms
    // (one tile: Add beside it). Every top leaves, so the collapse folds
    // the whole grid and Add, drawn, rode up into the first cell.
    const { switchTo } = await switchableGrid("tops");
    expect(addCell()).not.toHaveClass("invisible");

    await switchTo({ group: "bottoms" });

    // Mid-collapse: hidden, and still the shape it has beside the two
    // tiles on screen, not the one tile still to come.
    expect(addCell()).toHaveClass("invisible", "col-span-full");
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: /Harrier/u })).toBeNull();
    });
    expect(addCell()).not.toHaveClass("invisible");
    expect(addCell()).not.toHaveClass("col-span-full");

    // And back: the one bottom leaves, and Add, beside it, is hidden in
    // that shape.
    await switchTo({ group: "tops" });

    expect(addCell()).toHaveClass("invisible");
    expect(addCell()).not.toHaveClass("col-span-full");
  });

  it("stays drawn when some tiles stay, and keeps their shape until they go", async () => {
    // All (three: Add beside the last) to tops (two: a full row). The
    // tights leave, the tops stay, so the grid is never empty.
    const { switchTo } = await switchableGrid(undefined);
    expect(addCell()).not.toHaveClass("col-span-full");

    await switchTo({ group: "tops" });

    expect(addCell()).not.toHaveClass("invisible");
    expect(addCell()).not.toHaveClass("col-span-full");
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: /Tights/u })).toBeNull();
    });
    expect(addCell()).toHaveClass("col-span-full");
  });
});

describe("ClosetGrid: the heading row", () => {
  it("seats the phone's bell for its 16 gutter, so the target ends 12 from the edge (Design 169.1)", async () => {
    await renderWithRouter(
      <BellProvider value={<button type="button">Notifications</button>}>
        <ClosetGrid
          tempUnit="c"
          distanceUnit="km"
          listing={listing([harrier])}
        />
      </BellProvider>,
    );
    const seat = document.querySelector("[data-slot='notification-bell']");
    expect(seat).toHaveClass("-mr-1");
    expect(seat).not.toHaveClass("-mr-3");
  });

  it("counts the pieces the grid is showing", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop, retiredTee])}
      />,
    );
    // Heard as the Closet's, drawn as the count alone (#1635 A39).
    const heading = screen.getByRole("heading", {
      level: 1,
      name: "Closet, 2 pieces",
    });
    expect(heading).toBeVisible();
    expect(drawnText(heading)).toBe("2 pieces");
  });

  it("says one piece, not one pieces", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Closet, 1 piece" }),
    ).toBeVisible();
  });

  it("puts the switch opposite the count, and the count follows it", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, retiredTee])}
      />,
    );

    const header = document.querySelector<HTMLElement>(
      "[data-part='grid-header']",
    );
    if (header === null) throw new Error("no heading row");
    const toggle = within(header).getByRole("switch", {
      name: "Show retired (1)",
    });
    expect(toggle).not.toBeChecked();
    // R54·166.3: the shared set's switch, at its label's right.
    expect(toggle).toHaveClass("control-switch");
    expect(toggle.previousSibling?.textContent).toBe("Show retired (1)");

    await user.click(toggle);

    expect(toggle).toBeChecked();
    expect(within(header).getByRole("heading")).toHaveTextContent("2 pieces");
  });

  it("ends the chip row below 720 as Retired (N), named Show retired (N), in step with the heading's (R58·272; round 71 #423)", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, retiredTee])}
      />,
    );

    const row = document.querySelector<HTMLElement>("[data-part='chip-row']");
    if (row === null) throw new Error("no chip row");
    const phone = within(row).getByRole("switch", {
      name: "Show retired (1)",
    });
    const label = phone.closest("label");
    expect(label).toHaveTextContent(/^Retired \(1\)$/u);
    // Below 720 only, at the row's end, the chips scrolling beside it.
    expect(label).toHaveClass("flex", "shrink-0", "wide:hidden");
    expect(row.lastElementChild).toBe(label);
    // `relative`: the chips' sr-only words are absolute, so without a
    // containing block they escape the scroll and widen the page at 320.
    expect(row.firstElementChild).toHaveClass(
      "relative",
      "min-w-0",
      "flex-1",
      "overflow-x-auto",
      "wide:flex-wrap",
    );
    // The heading row's copy is the one from 720 up.
    const header = document.querySelector<HTMLElement>(
      "[data-part='grid-header']",
    );
    if (header === null) throw new Error("no heading row");
    const wide = within(header).getByRole("switch", {
      name: "Show retired (1)",
    });
    expect(wide.closest("label")).toHaveClass("hidden", "wide:flex");

    await user.click(phone);

    expect(phone).toBeChecked();
    expect(wide).toBeChecked();
    expect(within(header).getByRole("heading")).toHaveTextContent("2 pieces");
  });

  it("offers no switch when nothing is retired — it would change nothing", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    expect(screen.queryByRole("switch")).toBeNull();
  });

  it("has no Add in the heading: adding is the grid's tile", async () => {
    // §6c.10: "Adding a garment is the grid's dashed tile and the Y route;
    // never a bar action."
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    expect(screen.queryByRole("link", { name: /^Add$/ })).toBeNull();
    expect(cells().at(-1)).toBe("Add a piece");
  });
});

describe("ClosetGrid: one flat grid (§6c.10)", () => {
  // The rail's own group labels are R-94's; the grid is still flat.
  it("puts no group headings and no nested list in the grid", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop, retiredTee])}
      />,
    );
    const grid = within(gridElement());
    expect(grid.queryByRole("heading")).toBeNull();
    expect(grid.queryByRole("list")).toBeNull();
  });

  it("keeps like by like, in screen C's group order, whatever order they arrive in", async () => {
    const groups = [
      ["socks_extras", "Wool socks"],
      ["shoes", "Pegasus"],
      ["hands_head", "Liners"],
      ["outer", "Houdini"],
      ["bottoms", "Half tights"],
      ["tops", "Merino"],
    ] as const;
    const views = groups.map(([group, name], index) =>
      itemView({
        item: wardrobeItem({ id: `01ITEM${String(index)}`, name }),
        uiGroup: group,
        isGeneric: false,
      }),
    );

    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing(views)} />,
    );

    expect(cells()).toStrictEqual([
      "Merino",
      "Half tights",
      "Houdini",
      "Liners",
      "Pegasus",
      "Wool socks",
      "Add a piece",
    ]);
  });

  it("sorts retired tiles last, from either side", async () => {
    // Ruling 16: "sorted last". Fed both ways round, so the comparison is
    // checked in both directions.
    const shoe = itemView({
      item: wardrobeItem({ id: "01SHOE", name: "Pegasus" }),
      uiGroup: "shoes",
      isGeneric: false,
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([retiredTee, shoe, harrier])}
        initialShowRetired
      />,
    );
    expect(cells()).toStrictEqual([
      "Tracksmith Harrier",
      "Pegasus",
      "Old tee",
      "Add a piece",
    ]);
  });

  it("keeps a retired piece last when it is fed after the active ones", async () => {
    const shoe = itemView({
      item: wardrobeItem({ id: "01SHOE", name: "Pegasus", retired: true }),
      uiGroup: "shoes",
      isGeneric: false,
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([shoe, harrier])}
        initialShowRetired
      />,
    );
    expect(cells()).toStrictEqual([
      "Tracksmith Harrier",
      "Pegasus",
      "Add a piece",
    ]);
  });

  it("lays two tracks on the phone, then lets the grid fill", async () => {
    // DS3's reflow rule for a grid of garments: "from 2 tracks to
    // auto-fill, minmax(180px, 1fr)". Round 55 · 188: two on the phone.
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );

    expect(gridElement()).toHaveClass(
      "grid-cols-2",
      "wide:grid-cols-[repeat(auto-fill,minmax(180px,1fr))]",
    );
  });

  it("is its own stacking context, so a reflowing tile goes under the new ones and no further", async () => {
    // `useListMotion` sends a travelling tile to z-index -1 (#1754).
    // Inside the grid that is under the tiles that arrived; without it,
    // it would be under the page.
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );

    expect(gridElement()).toHaveClass("isolate");
  });
});

describe("ClosetGrid: a photo being checked (R-69, round 27 #21)", () => {
  it("tags the tile CHECKING, alone on the photo, and says who can't see it (round 38 #64)", async () => {
    const checking = itemView({
      item: wardrobeItem({
        id: "01CHK",
        name: "New jacket",
        brand: "Janji",
        photoKey: "items/u/01CHK/v1",
        visibility: "pending",
      }),
      isGeneric: false,
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([checking])}
      />,
    );

    const link = screen.getByRole("link", { name: /New jacket/ });
    const kicker = tagsOf(link);
    const tag = kicker?.querySelector("[data-part='checking-tag']");
    expect(tag).toHaveClass("text-muted");
    expect(tag?.querySelector("[aria-hidden='true']")).toHaveTextContent(
      /^\[Checking\]$/u,
    );
    expect(tag?.querySelector(".sr-only")).toHaveTextContent(
      /^Being checked, other runners can't see this photo$/u,
    );
    expect(kicker?.children).toHaveLength(1);
    expect(link).toHaveAccessibleName(
      /Being checked, other runners can't see this photo/u,
    );
    expect(link).not.toHaveAccessibleName(/Checking\]/u);
  });

  it("says nothing once the photo is cleared, or when there is no photo", async () => {
    const cleared = itemView({
      item: wardrobeItem({
        id: "01CLR",
        name: "Old jacket",
        brand: "Janji",
        photoKey: "items/u/01CLR/v1",
        visibility: "pass",
      }),
      isGeneric: false,
    });
    const bare = itemView({
      item: wardrobeItem({
        id: "01BAR",
        name: "Bare jacket",
        brand: "Janji",
        visibility: "pending",
      }),
      isGeneric: false,
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([cleared, bare])}
      />,
    );

    for (const name of [/Old jacket/, /Bare jacket/]) {
      const link = screen.getByRole("link", { name });
      expect(tagsOf(link)).toBeNull();
    }
  });
});

/**
A record as the runner's history leaves it on a piece.
*/
function performance(
  summary: Partial<NonNullable<ClosetItemView["performance"]>["summary"]> = {},
): NonNullable<ClosetItemView["performance"]> {
  return {
    summary: {
      runCount: 9,
      verdictCount: 9,
      dialedCount: 8,
      warmCount: 0,
      coldCount: 0,
      lastWornAt: 1,
      mileageM: 228_526,
      ...summary,
    },
    buckets: [],
    pairsWith: [],
  };
}

function tileOf(name: RegExp): HTMLElement {
  return screen.getByRole("link", { name });
}

function partOf(link: HTMLElement, name: string): Element | null {
  return link.querySelector(`[data-part='${CSS.escape(name)}']`);
}

describe("ClosetGrid: the tile's photo and record (board C, round 27 #31b)", () => {
  it("shows the piece's photo in a square well, under the name in the markup", async () => {
    const pictured = itemView({
      item: wardrobeItem({
        id: "01PIC",
        name: "Shell",
        photoKey: "items/u/01PIC/v7",
        visibility: "pass",
      }),
      isGeneric: false,
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([pictured])}
      />,
    );

    const tile = tileOf(/^Shell/);
    const photo = partOf(tile, "tile-photo");
    expect(photo).toHaveAttribute("data-state", "photo");
    expect(photo).toHaveClass(
      "order-first",
      "aspect-square",
      "w-full",
      "bg-photo",
    );
    expect(photo).not.toHaveClass("photo-hatch");
    expect(photo?.querySelector("img")).toHaveAttribute(
      "src",
      "/closet/photo/01PIC/card?v=v7",
    );
    // Decorative: the link already names the piece.
    expect(photo?.querySelector("img")).toHaveAttribute("alt", "");
    expect(tile.lastElementChild).toBe(photo);
    // The word is the hatch's; a photo needs none.
    expect(partOf(tile, "tile-word")).toBeNull();
  });

  it("hatches the photo's place when there is no photo", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    const photo = partOf(tileOf(/^Tracksmith Harrier/), "tile-photo");
    expect(photo).toHaveAttribute("data-state", "no-photo");
    expect(photo).toHaveClass("photo-hatch");
    expect(photo).not.toHaveClass("bg-photo");
    expect(photo?.querySelector("img")).toBeNull();
    // Round 55 · 188: the category's word in the hatch, at TYPE.heading in
    // --muted, unheard, since the link already names the piece.
    const word = partOf(tileOf(/^Tracksmith Harrier/), "tile-word");
    expect(word).toHaveTextContent(/^Top$/);
    expect(word).toHaveClass(
      "font-display",
      "text-heading",
      "text-muted",
      "uppercase",
    );
    expect(word).toHaveAttribute("aria-hidden", "true");
  });

  it("draws 8/9 DIALED with the mileage, then the range", async () => {
    const worn = itemView({ ...harrier, performance: performance() });
    await renderWithRouter(
      <ClosetGrid tempUnit="f" distanceUnit="mi" listing={listing([worn])} />,
    );

    const tile = tileOf(/^Tracksmith Harrier/);
    const record = partOf(tile, "tile-record");
    expect(record?.querySelector("[aria-hidden='true']")).toHaveTextContent(
      /^8\/9 dialed$/,
    );
    expect(record?.querySelector(".sr-only")).toHaveTextContent(
      /^8 of 9 runs dialed$/,
    );
    // Round 55 · 189: mileage joins the record line.
    expect(drawnText(record)).toMatch(/^8\/9 dialed · 142 mi$/);
    expect(drawnText(partOf(tile, "tile-range"))).toMatch(/^\[39–54°\]$/);
    // Round 53 · 162.3: a range always takes the spoken form.
    expect(saidText(partOf(tile, "tile-range"))).toBe("39 to 54 degrees");
  });

  it("measures the mileage in the runner's unit, to the whole unit", async () => {
    const worn = itemView({ ...harrier, performance: performance() });
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([worn])} />,
    );
    const record = partOf(tileOf(/^Tracksmith Harrier/), "tile-record");
    expect(drawnText(record)).toMatch(/^8\/9 dialed · 229 km$/);
  });

  it("says one run, not one runs", async () => {
    const once = itemView({
      ...harrier,
      performance: performance({
        runCount: 1,
        verdictCount: 1,
        dialedCount: 0,
      }),
    });
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([once])} />,
    );
    expect(
      partOf(tileOf(/^Tracksmith Harrier/), "tile-record")?.querySelector(
        ".sr-only",
      ),
    ).toHaveTextContent(/^0 of 1 run dialed$/);
  });

  it("says No runs yet for a piece never worn, and gives no mileage", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    const tile = tileOf(/^Tracksmith Harrier/);
    expect(partOf(tile, "tile-record")).toHaveTextContent(/^No runs yet$/);
    expect(drawnText(partOf(tile, "tile-range"))).toMatch(/^\[4–12°\]$/);
  });

  it("says No verdict yet for a piece worn but never judged", async () => {
    const unjudged = itemView({
      ...harrier,
      performance: performance({ verdictCount: 0, dialedCount: 0 }),
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([unjudged])}
      />,
    );
    const record = partOf(tileOf(/^Tracksmith Harrier/), "tile-record");
    expect(drawnText(record)).toBe("No verdict yet · 229 km");
    // "km" is read letter by letter (#1581).
    // The dot said as a comma (#1639's glyph check).
    expect(saidText(record)).toBe("No verdict yet, 229 kilometres");
  });

  it.each([
    ["no distance", 0],
    ["less than half a unit, which would print 0 (#2245)", 499],
  ])("leaves the mileage off at %s", async (_, mileageM) => {
    const indoorsOnly = itemView({
      ...harrier,
      performance: performance({ mileageM }),
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([indoorsOnly])}
      />,
    );
    const record = partOf(tileOf(/^Tracksmith Harrier/), "tile-record");
    expect(drawnText(record)).toMatch(/^8\/9 dialed$/);
  });

  it("names the piece first, then its record, in the link's name", async () => {
    const worn = itemView({ ...harrier, performance: performance() });
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([worn])} />,
    );
    expect(tileOf(/^Tracksmith Harrier/)).toHaveAccessibleName(
      /^Tracksmith Harrier 8 of 9 runs dialed/,
    );
  });
});

describe("ClosetGrid: what a tile says", () => {
  it("names a branded piece and links to it, with no tags", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );

    const branded = screen.getByRole("link", { name: /Harrier/ });
    expect(branded).toHaveAttribute("href", "/closet/01TOP");
    expect(branded).toHaveAccessibleName(/^Tracksmith Harrier/);
    expect(branded).not.toHaveTextContent("Generic");
    expect(branded).not.toHaveTextContent("Retired");
    // No tags at all, rather than an empty pill row on the photo.
    expect(tagsOf(branded)).toBeNull();
  });

  it("tags a generic piece on the photo, above the name but after it in the name", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([genericTop])}
      />,
    );

    const generic = screen.getByRole("link", { name: /^Long sleeve top/ });
    const photo = generic.querySelector("[data-part='tile-photo']");
    expect(photo).toHaveClass("order-first");
    expect(tagsOf(generic)).toHaveTextContent(/^\[Generic\]$/);
  });

  it("tags a retired piece [RETIRED] on the photo, and does not dim it", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([retiredTee])}
        initialShowRetired
      />,
    );

    const tile = screen.getByRole("link", { name: /^Old tee/ });
    expect(tile.querySelector("[data-part='tile-tags']")).toHaveTextContent(
      /^\[Retired\]$/,
    );
    expect(tile.className).not.toMatch(/opacity/);
  });

  it("carries both tags when a piece is generic and retired", async () => {
    const both = itemView({
      item: wardrobeItem({ id: "01BOTH", name: "Tee", retired: true }),
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([both])}
        initialShowRetired
      />,
    );
    expect(
      screen
        .getByRole("link", { name: /^Tee/ })
        .querySelector("[data-part='tile-tags']"),
    ).toHaveTextContent(/^\[Generic\]\[Retired\]$/);
    // CLOSET-04 (#1136): the pills wrap inside the well's inset on both
    // sides (R55·187/188), never running to the tile's right edge.
    expect(
      screen
        .getByRole("link", { name: /^Tee/ })
        .querySelector("[data-part='tile-tags']"),
    ).toHaveClass("absolute", "top-2", "left-2", "right-2", "flex-wrap");
  });

  it("tags a piece whose link is still being read [READING], on its own (Design 390.2)", async () => {
    const reading = itemView({ ...harrier, reading: true });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([reading])}
      />,
    );

    const tags = tagsOf(screen.getByRole("link", { name: /Harrier/ }));
    expect(tags).toHaveTextContent(/^\[Reading\]$/);
    expect(tags?.querySelector("[data-part='reading-tag']")).toHaveTextContent(
      /^\[Reading\]$/,
    );
  });

  it("carries [READING] beside [RETIRED] when a read piece is retired", async () => {
    const both = itemView({
      ...harrier,
      item: { ...harrier.item, retired: true },
      reading: true,
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([both])}
        initialShowRetired
      />,
    );
    expect(
      tagsOf(screen.getByRole("link", { name: /Harrier/ })),
    ).toHaveTextContent(/^\[Retired\]\[Reading\]$/);
  });

  // R-94: the range used to print the stored Celsius to everyone.
  it("prints the range in the runner's unit", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="f"
        distanceUnit="mi"
        listing={listing([harrier])}
      />,
    );

    expect(drawnText(screen.getByRole("link", { name: /Harrier/ }))).toContain(
      "[39–54°]",
    );
  });

  it("shows the tested range, and leaves the slot out when there is none", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop])}
      />,
    );

    const harrierTile = screen.getByRole("link", { name: /Harrier/ });
    expect(drawnText(harrierTile)).toContain("[4–12°]");
    expect(harrierTile).toHaveAccessibleName(/4 to 12 degrees/);
    // Round 55 · 189: "Untested" is the rail's word, not the tile's.
    const untested = screen.getByRole("link", { name: /Long sleeve top/ });
    expect(untested).not.toHaveTextContent("Untested");
    // R58·273: the slot stays, empty, for the row's one height.
    const slot = untested.querySelector("[data-part='tile-range']");
    expect(slot).toHaveAttribute("data-state", "empty");
    expect(slot).toHaveAttribute("aria-hidden", "true");
    expect(slot).toHaveClass("invisible");
    expect(slot?.textContent).toBe("\u{A0}");
    expect(slot?.firstElementChild).toHaveClass("text-mono-xs");
    expect(untested).toHaveAccessibleName(/^Long sleeve top/u);
    expect(untested).not.toHaveAccessibleName(/degrees/u);
  });

  it("wears no hue on the range — teal means dialed", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );

    const label = screen
      .getByRole("link", { name: /Harrier/ })
      .querySelector("[data-part='tile-range']");
    expect(label).toHaveClass("text-muted");
    expect(label).not.toHaveClass("text-dialed-text");
  });

  it("prints no range with no ends, not an empty bracket", async () => {
    const halfKnown = itemView({
      item: wardrobeItem({ id: "01VOID", name: "Mystery tee" }),
      tempRange: {},
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([halfKnown])}
      />,
    );

    const tile = screen.getByRole("link", { name: /Mystery tee/ });
    expect(tile.querySelector("[data-part='tile-range']")).toHaveAttribute(
      "data-state",
      "empty",
    );
    expect(tile).not.toHaveTextContent("[]");
  });

  it("presses a tile to ink rather than scaling it", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );

    const row = screen.getByRole("link", { name: /Harrier/ });
    expect(row).toHaveClass("row-press");
    expect(row.firstElementChild).not.toHaveClass("text-ink");
  });

  it("rounds a tile, and the Add tile beside it, by RADIUS.tile", async () => {
    // tokens.js gained `tile` in round 28: the closet tile is not a field,
    // and borrowing `rounded-field` tied its corners to the inputs'. The
    // two are both 10 today and stay two names because they are two jobs.
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );

    for (const cell of [
      screen.getByRole("link", { name: /Harrier/ }),
      tile(),
    ]) {
      expect(cell).toHaveClass("rounded-tile");
      expect(cell).not.toHaveClass("rounded-field");
    }
  });
});

describe("ClosetGrid: the enrichment nudge", () => {
  it("counts the generic pieces against the pieces shown, in board C's words", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop])}
      />,
    );
    const nudge = screen.getByText(/still generic/);
    expect(nudge).toHaveTextContent(
      /^1 of 2 pieces is still generic\. Name it if you reach for it\.$/,
    );
    expect(nudge.querySelector(".font-mono")).toHaveTextContent(/^1 of 2$/);
  });

  it("keeps board C's plural for more than one generic piece", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop, genericTights])}
      />,
    );
    expect(screen.getByText(/still generic/)).toHaveTextContent(
      /^2 of 3 pieces are still generic\. Name the ones you reach for\.$/,
    );
  });

  it("counts what the heading counts: no hidden retired pieces", async () => {
    // N1-05: the heading said 36 and the nudge 40, because the nudge counted
    // retired pieces the grid was not showing.
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop, retiredTee])}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Closet, 2 pieces" }),
    ).toBeVisible();
    expect(screen.getByText(/still generic/)).toHaveTextContent(/^1 of 2 /);
  });

  it("counts within a filter, as the heading does", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, genericTop, genericTights])}
        search={{ group: "bottoms" }}
      />,
    );
    expect(screen.getByText(/still generic/)).toHaveTextContent(/^1 of 1 /);
  });

  it("says nothing when every piece shown is named", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    expect(screen.queryByText(/still generic/)).toBeNull();
  });
});

describe("ClosetGrid: the page (Round 54 · 168.2)", () => {
  it("centres the closet on MEASURE.page, with the rail's track beside a rail", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    const page = gridElement().closest(".max-w-page");
    expect(page).toHaveClass("mx-auto", "w-full", "px-4", "desk:grid");
    expect(page).toHaveClass("desk:grid-cols-[max-content_minmax(0,1fr)]");
  });

  it("reads the h1 before the filter rail's headings, drawn where it was (#1127)", async () => {
    // The owner's call (2026-12-03): moving by heading reaches "# pieces"
    // first, then the rail's h2s, then the tiles. The layout still draws
    // the rail at the left, beside the heading and the grid under it.
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    const headings = screen.getAllByRole("heading");
    expect(headings[0]).toHaveProperty("tagName", "H1");
    const page = gridElement().closest(".max-w-page");
    expect(page).toHaveClass("gap-6", "desk:grid-rows-[auto_1fr]");
    const [head, rail, body] = page?.children ?? [];
    expect(head).toContainElement(screen.getByRole("heading", { level: 1 }));
    expect(head).toHaveClass("desk:col-start-2", "desk:row-start-1");
    expect(rail).toHaveClass(
      "hidden",
      "desk:block",
      "desk:col-start-1",
      "desk:row-span-2",
      "desk:row-start-1",
    );
    expect(body).toContainElement(gridElement());
    expect(body).toHaveClass("desk:col-start-2", "desk:row-start-2");
  });

  it("gives an empty closet no rail track, so it starts at the content edge", async () => {
    // C-10: the empty first column still cost its gap.
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([])} />,
    );
    const page = gridElement().closest(".max-w-page");
    expect(page).toHaveClass("mx-auto", "px-4");
    expect(page).not.toHaveClass("desk:grid");
    expect(page?.className).not.toMatch(/grid-cols/);
  });

  it("clamps a tile's name to two lines and always reserves both", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    expect(partOf(tileOf(/^Tracksmith Harrier/), "tile-name")).toHaveClass(
      "line-clamp-2",
      "[min-block-size:2lh]",
    );
  });
});

describe("ClosetGrid: retired pieces behind the switch", () => {
  it("hides them, and shows them on demand", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, retiredTee])}
      />,
    );

    expect(screen.queryByRole("link", { name: /Old tee/ })).toBeNull();
    await user.click(retiredSwitch("Show retired (1)"));
    expect(screen.getByRole("link", { name: /Old tee/ })).toBeVisible();

    // And back. Awaited, because the tile collapses before it goes.
    await user.click(retiredSwitch("Show retired (1)"));
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: /Old tee/ })).toBeNull();
    });
  });

  it("marks the tile that is leaving, and only that one", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, retiredTee])}
        initialShowRetired
      />,
    );

    await user.click(retiredSwitch("Show retired (1)"));

    const leaving = screen.getByRole("link", { name: /Old tee/ }).closest("li");
    expect(leaving).toHaveClass("collapsing-row");
    expect(leaving).toHaveAttribute("data-leaving", "true");
    const staying = screen.getByRole("link", { name: /Harrier/ }).closest("li");
    expect(staying).not.toHaveAttribute("data-leaving");
    // A tile on its way out is no longer a target: it folds below 44px,
    // so it can be neither focused nor tapped while it does.
    expect(leaving).toHaveAttribute("inert");
    expect(staying).not.toHaveAttribute("inert");
  });

  it("opens already showing them when the caller asks", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, retiredTee])}
        initialShowRetired
      />,
    );

    expect(screen.getByRole("link", { name: /Old tee/ })).toBeVisible();
    expect(retiredSwitch("Show retired (1)")).toBeChecked();
  });
});

/**
 * A closet that learns of two deletes in turn, without remounting: the
 * only way to see that the grid follows a changed `deleted`.
 */
function TwoDeletes() {
  const [deleted, setDeleted] = useState("Pegasus 40");
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setDeleted("Vaporfly");
        }}
      >
        Next delete
      </button>
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
        deleted={deleted}
      />
    </>
  );
}

describe("ClosetGrid: round 26's confirms", () => {
  it("counts the retired pieces on the switch", async () => {
    const otherRetired = itemView({
      item: wardrobeItem({ id: "01RT2", name: "Old shorts", retired: true }),
      isGeneric: false,
      uiGroup: "bottoms",
    });
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier, retiredTee, otherRetired])}
      />,
    );
    expect(retiredSwitch("Show retired (2)")).toBeVisible();
  });

  it("says which piece a delete took, in the status line", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
        deleted="Pegasus 40"
      />,
    );
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Pegasus 40 deleted.",
      );
    });
  });

  it("says nothing when nothing was deleted", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([harrier])}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("announces a second delete without a remount, not just the first", async () => {
    // `deleted` is a prop, not internal state, so the only way to observe
    // the effect's dependency array is to change it on an already-mounted
    // ClosetGrid — a harness that holds it in state and hands down a new
    // value does that; recreating the whole tree would run the effect on
    // mount either way and prove nothing about its deps.
    const user = userEvent.setup();
    await renderWithRouter(<TwoDeletes />);
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Pegasus 40 deleted.",
      );
    });

    await user.click(screen.getByRole("button", { name: "Next delete" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent("Vaporfly deleted.");
    });
  });
});

const performed = (verdictCount: number) => ({
  summary: {
    runCount: verdictCount,
    verdictCount,
    dialedCount: 0,
    warmCount: 0,
    coldCount: 0,
    lastWornAt: undefined,
    mileageM: 0,
  },
  buckets: [],
  pairsWith: [],
});

const rail = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>("nav[data-part='rail']");
  if (found === null) throw new Error("no rail");
  return found;
};

describe("ClosetGrid: the rail (R-94)", () => {
  const tights = itemView({
    item: wardrobeItem({ id: "01BTM", name: "Tights", category: "bottom" }),
    isGeneric: false,
    uiGroup: "bottoms",
    tempRange: { lowC: -10, highC: 4 },
    performance: performed(1),
  });
  const knownHarrier = { ...harrier, performance: performed(9) };
  const closet = listing([knownHarrier, tights, genericTop, retiredTee]);

  function grid(search: ClosetSearch = {}) {
    return renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={closet}
        search={search}
      />,
    );
  }

  it("draws the rail at desk and the chips below it, both whole", async () => {
    await grid();
    expect(rail().parentElement).toHaveClass("hidden", "desk:block");
    const chips = document.querySelector<HTMLElement>("nav[data-part='chips']");
    if (chips === null) throw new Error("no chips");
    expect(chips.parentElement).toHaveClass("desk:hidden");
    // Present in both, whole — the phone's behind its chips (#109b).
    for (const nav of [rail(), chips]) {
      const groups = within(nav);
      for (const name of [/^Group$/u, /^Works at/u, /^Coverage$/u]) {
        expect(
          groups.getByRole("heading", { name, hidden: true }),
        ).toBeInTheDocument();
      }
    }
    expect(
      within(chips)
        .getAllByRole("button", { expanded: false })
        .map((chip) => drawnText(chip)),
    ).toStrictEqual(["Group · All", "Works at · Any", "Coverage · All"]);
  });

  it("puts focus on the heading's count once Clear filters has cleared", async () => {
    const user = userEvent.setup();
    const rootRoute = createRootRoute({
      validateSearch: closetSearch,
      component: function Page() {
        return (
          <ClosetGrid
            tempUnit="c"
            distanceUnit="km"
            listing={closet}
            search={rootRoute.useSearch()}
          />
        );
      },
    });
    const closetRoute = createRoute({
      getParentRoute: () => rootRoute,
      path: "/closet",
    });
    const router = createRouter({
      routeTree: rootRoute.addChildren([closetRoute]),
      history: createMemoryHistory({ initialEntries: ["/closet?group=shoes"] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);

    const heading = await screen.findByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent("0 · Shoes");
    expect(heading).not.toHaveFocus();
    // A link to the bare closet is a part of this search, not this page.
    expect(
      screen.getByRole("link", { name: "Clear filters" }),
    ).not.toHaveAttribute("aria-current");
    await user.click(screen.getByRole("link", { name: "Clear filters" }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "3 pieces",
      );
    });
    expect(screen.getByRole("heading", { level: 1 })).toHaveFocus();
    // Focusable by the clear alone, never a stop in the tab order.
    expect(screen.getByRole("heading", { level: 1 })).toHaveAttribute(
      "tabindex",
      "-1",
    );

    // Spent by that one clear: the next filter leaves focus alone.
    await user.click(within(rail()).getByRole("link", { name: /^Tops/ }));
    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
        "2 · Tops",
      );
    });
    expect(screen.getByRole("heading", { level: 1 })).not.toHaveFocus();
  });

  it("narrows the grid by group and heads it N · Group", async () => {
    await grid({ group: "bottoms" });
    const heading = screen.getByRole("heading", { level: 1 });
    // Drawn with its dot, said with a comma (#1639's glyph check).
    expect(drawnText(heading)).toBe("1 · Bottoms");
    expect(heading).toHaveAccessibleName("Closet, 1, Bottoms");
    expect(cells()).toStrictEqual(["Tights", "Add a piece"]);
  });

  it("counts what the retired switch admits, not narrowed by the set group", async () => {
    await grid({ group: "bottoms" });
    const counts = within(rail());
    expect(counts.getByRole("link", { name: /^All/ })).toHaveTextContent(
      "All 3",
    );
    expect(counts.getByRole("link", { name: /^Tops/ })).toHaveTextContent(
      "Tops 2",
    );
    expect(counts.getByRole("link", { name: /^Untested/ })).toHaveTextContent(
      "Untested 1",
    );
  });

  it("counts the retired pieces once the switch admits them", async () => {
    const user = userEvent.setup();
    await grid();
    await user.click(retiredSwitch(/^Show retired \(/u));
    expect(
      within(rail()).getByRole("link", { name: /^All/ }),
    ).toHaveTextContent("All 4");
  });

  it("narrows by WORKS AT and COVERAGE, and says so on the FILTERED line", async () => {
    await grid({ from: 5, to: 10, coverage: "covered" });
    expect(cells()).toStrictEqual(["Tracksmith Harrier", "Add a piece"]);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "1 piece",
    );
    const filtered = document.querySelector("[data-part='filtered']");
    expect(drawnText(filtered)).toBe("Filtered: [5–10°] · Covered");
    expect(saidText(filtered)).toBe("Filtered: 5 to 10 degrees, Covered");
    // Filtered, and something matches: no "nothing matches".
    expect(document.querySelector("[data-part='no-matches']")).toBeNull();
  });

  it("names only what is set on the FILTERED line", async () => {
    await grid({ coverage: "partial" });
    expect(document.querySelector("[data-part='filtered']")).toHaveTextContent(
      /^Filtered: Partial$/,
    );
  });

  it("names an open span by its one end", async () => {
    await grid({ from: 5 });
    const line = document.querySelector("[data-part='filtered']");
    expect(drawnText(line)).toMatch(/^Filtered: \[5°\+\]$/);
    expect(saidText(line)).toBe("Filtered: 5 degrees and up");
    // Nothing drawn for the coverage that is not set, not even empty.
    expect(
      [...(line?.children ?? [])].map((part) => drawnText(part)),
    ).toStrictEqual(["Filtered: ", "[5°+]"]);
  });

  it("has no FILTERED line for a group alone, which the heading says", async () => {
    await grid({ group: "tops" });
    expect(document.querySelector("[data-part='filtered']")).toBeNull();
  });

  it("says nothing matches, with the way back, and keeps the Add tile", async () => {
    await grid({ group: "shoes" });
    const none = document.querySelector("[data-part='no-matches']");
    expect(none).toHaveTextContent(
      "Nothing in your closet matches these filters. Clear filters",
    );
    expect(screen.getByRole("link", { name: "Clear filters" })).toHaveAttribute(
      "href",
      "/closet",
    );
    expect(cells()).toStrictEqual(["Add a piece"]);
  });

  it("does not say nothing matches when nothing is filtered", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([retiredTee])}
      />,
    );
    expect(cells()).toStrictEqual(["Add a piece"]);
    expect(document.querySelector("[data-part='no-matches']")).toBeNull();
  });

  it("draws no filters on an empty closet", async () => {
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([])} />,
    );
    expect(screen.queryByRole("navigation")).toBeNull();
  });
});

describe("closetHeading", () => {
  it("counts pieces with no group, and names the group once one is set", () => {
    expect(closetHeading(1, undefined)).toStrictEqual(["1 piece"]);
    expect(closetHeading(8, "hands_head")).toStrictEqual(["8", "Hands / head"]);
    expect(closetHeading(47, undefined)).toStrictEqual(["47 pieces"]);
  });
});

describe("closetScreen", () => {
  it("calls the screen filtered by any one of the rail's filters", () => {
    const one = listing([harrier]);
    expect(closetScreen(one, false, {}).isFiltered).toBe(false);
    expect(closetScreen(one, false, { group: "tops" }).isFiltered).toBe(true);
    expect(closetScreen(one, false, { coverage: "unknown" }).isFiltered).toBe(
      true,
    );
    expect(closetScreen(one, false, { from: 0 }).isFiltered).toBe(true);
    expect(closetScreen(one, false, { to: 0 }).isFiltered).toBe(true);
    expect(closetScreen(one, false, { type: "tee" }).isFiltered).toBe(true);
  });

  it("spans WORKS AT over what the switch admits", () => {
    const hot = itemView({
      item: wardrobeItem({ id: "01HOT", retired: true }),
      tempRange: { lowC: 30, highC: 40 },
    });
    expect(closetScreen(listing([harrier, hot]), false, {}).span).toStrictEqual(
      { lowC: 4, highC: 12 },
    );
    expect(closetScreen(listing([harrier, hot]), true, {}).span).toStrictEqual({
      lowC: 4,
      highC: 40,
    });
  });
});

/**
 * The app's shape: a root with no search of its own and the closet
 * route parsing below it, which is where the router merges the raw
 * query back under the parsed fields.
 */
async function routedAt(url: string) {
  const rootRoute = createRootRoute();
  const closetRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/closet",
    validateSearch: closetSearch,
    component: function Page() {
      return (
        <ClosetGrid
          tempUnit="f"
          distanceUnit="mi"
          listing={listing([harrier])}
          search={closetRoute.useSearch()}
        />
      );
    },
  });
  const router = createRouter({
    routeTree: rootRoute.addChildren([closetRoute]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
}

describe("ClosetGrid: the search the router hands it (design 174)", () => {
  it("keeps what WORKS AT's form made and none of the form's own fields", async () => {
    await routedAt("/closet?lowest=40&highest=50&unit=f&group=tops");
    const rail = document.querySelector<HTMLElement>("nav[data-part='rail']");
    if (rail === null) throw new Error("no rail");
    expect(drawnText(document.querySelector("[data-part='filtered']"))).toBe(
      "Filtered: [40–50°]",
    );
    // Any drops the span for good, rather than landing on a URL that
    // brings it back from `lowest`.
    expect(within(rail).getByRole("link", { name: "Clear" })).toHaveAttribute(
      "href",
      "/closet?group=tops",
    );
    expect(within(rail).getByRole("link", { name: /^All/ })).toHaveAttribute(
      "href",
      "/closet?from=4.4&to=10",
    );
  });
});

/**
A record for board C's badges: judged `total` times, dialed `dialed` of them, the rest warm.
*/
function judgedRecord(dialed: number, total: number) {
  return {
    summary: {
      runCount: total,
      verdictCount: total,
      dialedCount: dialed,
      warmCount: total - dialed,
      coldCount: 0,
      lastWornAt: 1,
      mileageM: 0,
    },
    buckets: [],
    pairsWith: [],
  };
}

function badgeOf(name: string): Element | null {
  return screen
    .getByRole("link", { name: new RegExp(`^${name}`, "u") })
    .querySelector("[data-part='tile-badge']");
}

describe("ClosetGrid: board C's badges and SORT: MOST DIALED (R-185)", () => {
  const best = itemView({
    item: wardrobeItem({ id: "01BEST", name: "Best tee" }),
    isGeneric: false,
    uiGroup: "tops",
    performance: judgedRecord(9, 10),
  });
  const shoe = itemView({
    item: wardrobeItem({ id: "01SHOE", name: "Race flats", category: "shoes" }),
    isGeneric: false,
    uiGroup: "shoes",
    performance: judgedRecord(6, 10),
  });
  const shell = itemView({
    item: wardrobeItem({ id: "01SHEL", name: "Rain shell", category: "top" }),
    isGeneric: false,
    uiGroup: "outer",
    performance: judgedRecord(1, 5),
  });
  const closet = listing([shoe, shell, best]);

  function grid(
    search: ClosetSearch = {},
    onSearch?: (s: ClosetSearch) => void,
  ) {
    return renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={closet}
        search={search}
        onSearch={onSearch}
      />,
    );
  }

  it("pins MOST DIALED on hi-viz and RETIRE? on pink, first among the tags", async () => {
    await grid();
    const most = badgeOf("Best tee");
    expect(most).toHaveTextContent("Most dialed");
    expect(most).toHaveClass("rounded-pill", "bg-hi-viz", "text-accent-ink");
    expect(most?.parentElement?.firstElementChild).toBe(most);
    const retire = badgeOf("Rain shell");
    expect(retire).toHaveTextContent("Retire?");
    expect(retire).toHaveClass("rounded-pill", "bg-action", "text-accent-ink");
    expect(badgeOf("Race flats")).toBeNull();
    // A badge is part of what the tile's link says.
    expect(
      screen.getByRole("link", { name: /^Best tee.*Most dialed/u }),
    ).toBeInTheDocument();
  });

  it("gives MOST DIALED to the best of what the filters leave", async () => {
    await grid({ group: "shoes" });
    expect(badgeOf("Race flats")).toHaveTextContent("Most dialed");
  });

  it("keeps group order until SORT asks for MOST DIALED", async () => {
    await grid();
    expect(cells()).toStrictEqual([
      "Best tee",
      "Rain shell",
      "Race flats",
      "Add a piece",
    ]);
  });

  it("orders by dialed share under SORT: MOST DIALED", async () => {
    await grid({ sort: "dialed" });
    expect(cells()).toStrictEqual([
      "Best tee",
      "Race flats",
      "Rain shell",
      "Add a piece",
    ]);
    expect(screen.getByLabelText("Sort:")).toHaveValue("dialed");
  });

  // A closet rendered on the client reads "Group, not selected" in the
  // transcripts: Guidepup reads the `selected` attribute, which React
  // writes only into server HTML (#1464). The option itself is selected.
  it("has Group selected when no sort is set", async () => {
    await grid({});
    const group = screen.getByRole("option", { name: "Group" });
    expect(group).toHaveProperty("selected", true);
    expect(screen.getByRole("option", { name: "Most dialed" })).toHaveProperty(
      "selected",
      false,
    );
    expect(screen.getByLabelText("Sort:")).toHaveValue("");
  });

  it("orders the retired pieces by dialed share among themselves", () => {
    const screenOf = closetScreen(
      listing([
        retired("01RLOW", "Old low", 1),
        retired("01RHIG", "Old high", 4),
        shell,
      ]),
      true,
      { sort: "dialed" },
    );
    expect(screenOf.visible.map((view) => view.item.name)).toStrictEqual([
      "Rain shell",
      "Old high",
      "Old low",
    ]);
  });

  it("puts a piece never worn after one judged, either way round", () => {
    const first = unworn("01UNW1", "Unworn one");
    const second = unworn("01UNW2", "Unworn two");
    expect(order([first, second, shoe])).toStrictEqual([
      "Race flats",
      "Unworn one",
      "Unworn two",
    ]);
    expect(order([shoe, second, first])).toStrictEqual([
      "Race flats",
      "Unworn two",
      "Unworn one",
    ]);
  });

  it("still puts every retired piece after the active ones", () => {
    const retiredBest = itemView({
      item: wardrobeItem({ id: "01RBST", name: "Old best", retired: true }),
      uiGroup: "tops",
      performance: judgedRecord(10, 10),
    });
    const screenOf = closetScreen(listing([retiredBest, shell, shoe]), true, {
      sort: "dialed",
    });
    expect(screenOf.visible.map((view) => view.item.name)).toStrictEqual([
      "Race flats",
      "Rain shell",
      "Old best",
    ]);
  });

  it("asks for the new order the moment a script drives it, with the rest of the search", async () => {
    const user = userEvent.setup();
    const asked: ClosetSearch[] = [];
    await grid({ group: "tops" }, (next) => {
      asked.push(next);
    });
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();

    await user.selectOptions(screen.getByLabelText("Sort:"), "Most dialed");
    await user.selectOptions(screen.getByLabelText("Sort:"), "Group");

    expect(asked).toStrictEqual([
      { group: "tops", sort: "dialed" },
      { group: "tops", sort: undefined },
    ]);
  });

  it("is a GET form with Apply before a script, carrying the rest of the search", async () => {
    await grid({ group: "tops", coverage: "covered" });
    const form = screen.getByLabelText("Sort:").closest("form");
    expect(form).toHaveAttribute("method", "get");
    expect(form).toHaveAttribute("data-part", "sort");
    expect(
      within(form ?? document.body).getByRole("button", { name: "Apply" }),
    ).toHaveAttribute("type", "submit");
    expect(
      [...(form?.querySelectorAll("input[type='hidden']") ?? [])].map(
        (input) =>
          `${input.getAttribute("name") ?? ""}=${input.getAttribute("value") ?? ""}`,
      ),
    ).toStrictEqual(["group=tops", "coverage=covered"]);
    expect(
      [...(form?.querySelectorAll("option") ?? [])].map((option) => [
        option.value,
        option.textContent,
      ]),
    ).toStrictEqual([
      ["", "Group"],
      ["dialed", "Most dialed"],
    ]);
  });

  it("lets a choice stand without navigation, for Apply to send", async () => {
    const user = userEvent.setup();
    await grid({ group: "tops" });
    const select = screen.getByLabelText("Sort:");
    await user.selectOptions(select, "Most dialed");
    expect(select).toHaveValue("dialed");
    const form = select.closest("form");
    if (form === null) throw new Error("no sort form");
    expect(new FormData(form).getAll("sort")).toStrictEqual(["dialed"]);
  });

  it("sends the sort once, from its select, and nothing for an unset filter", async () => {
    await grid({ group: "tops", sort: "dialed", type: undefined });
    const form = screen.getByLabelText("Sort:").closest("form");
    if (form === null) throw new Error("no sort form");
    expect([...new FormData(form)]).toStrictEqual([
      ["sort", "dialed"],
      ["group", "tops"],
    ]);
  });

  it("marks Group selected in the server's HTML when no sort is set", () => {
    // What a page shows before hydration, and what the transcripts read.
    const html = renderToString(
      <ClosetSortControl search={{}} onSearch={undefined} />,
    );
    expect(html).toMatch(/<option value="" selected="">Group<\/option>/u);
    expect(html).toMatch(/<option value="dialed">Most dialed<\/option>/u);
  });

  it("sends nothing for a filter the search holds as unset", () => {
    render(
      <ClosetSortControl
        search={{ group: "tops", type: undefined, sort: "dialed" }}
        onSearch={undefined}
      />,
    );
    const form = screen.getByLabelText("Sort:").closest("form");
    if (form === null) throw new Error("no sort form");
    expect([...new FormData(form)]).toStrictEqual([
      ["sort", "dialed"],
      ["group", "tops"],
    ]);
  });

  it("has no sort in an empty closet", async () => {
    await renderWithRouter(
      <ClosetGrid tempUnit="c" distanceUnit="km" listing={listing([])} />,
    );
    expect(screen.queryByLabelText("Sort:")).toBeNull();
  });
});

function retired(id: string, name: string, dialed: number) {
  return itemView({
    item: wardrobeItem({ id, name, retired: true }),
    uiGroup: "tops",
    performance: judgedRecord(dialed, 5),
  });
}

function unworn(id: string, name: string) {
  return itemView({ item: wardrobeItem({ id, name }), uiGroup: "tops" });
}

function order(views: ClosetItemView[]): string[] {
  return closetScreen(listing(views), true, { sort: "dialed" }).visible.map(
    (view) => view.item.name,
  );
}

function wordOf(name: string): string | null | undefined {
  return screen
    .getByRole("link", { name: new RegExp(`^${name}`, "u") })
    .querySelector("[data-part='tile-word']")?.textContent;
}

describe("ClosetGrid: a piece's type (R-33)", () => {
  const halfZip = itemView({
    item: wardrobeItem({ id: "01HZIP", name: "Rover", type: "halfZip" }),
    isGeneric: false,
    uiGroup: "tops",
  });
  const tee = itemView({
    item: wardrobeItem({ id: "01TEE", name: "Plain", type: "tee" }),
    isGeneric: false,
    uiGroup: "tops",
  });
  const untyped = itemView({
    item: wardrobeItem({ id: "01NOT", name: "Mystery", type: "tunic" }),
    isGeneric: false,
    uiGroup: "tops",
  });

  it("names a photo-less tile by its type, and by its category until it has one", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([halfZip, untyped])}
      />,
    );
    expect(wordOf("Rover")).toBe("Half-zip");
    expect(wordOf("Mystery")).toBe("Top");
  });

  it("narrows to the type, offers the group's types, and says the type in the heading", async () => {
    await renderWithRouter(
      <ClosetGrid
        tempUnit="c"
        distanceUnit="km"
        listing={listing([halfZip, tee, untyped])}
        search={{ group: "tops", type: "halfZip" }}
      />,
    );
    expect(drawnText(screen.getByRole("heading", { level: 1 }))).toBe(
      "1 · Half-zip",
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveAccessibleName(
      "Closet, 1, Half-zip",
    );
    expect(cells()).toStrictEqual(["Rover", "Add a piece"]);
    expect(
      within(rail()).getByRole("heading", { name: "Type" }),
    ).toBeInTheDocument();
  });

  it("calls the screen filtered by a type", () => {
    expect(
      closetScreen(listing([tee]), false, { group: "tops", type: "tee" })
        .isFiltered,
    ).toBe(true);
    expect(closetScreen(listing([tee]), false, {}).types).toBeUndefined();
  });
});

describe("closetHeading with a type", () => {
  it("names the type in place of the group", () => {
    expect(closetHeading(3, "tops", "halfZip")).toStrictEqual([
      "3",
      "Half-zip",
    ]);
  });
});
