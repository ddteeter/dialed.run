import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { drawnText, saidText } from "./spoken-text";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState, type ReactElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { UiGroup, VerdictCoverage } from "../../src/lib/contracts";
import { unitToC } from "../../src/lib/contracts/temperature";
import {
  ClosetFilters,
  chipValues,
  type ClosetFiltersProps,
} from "../../src/modules/closet/components/ClosetFilters";
import {
  barRange,
  thumbShifts,
  thumbSpread,
  trackPercent,
} from "../../src/modules/closet/components/WorksAt";
import type { RailCounts } from "../../src/modules/closet/filters";
import type { ClosetSearch } from "../../src/modules/closet/inputs";

/**
 * Closet C's rail (R-94, design 174; round 46 #109b, f, h): every control
 * as it works before hydration — links and a GET form — and as it works
 * once a script is driving it.
 */
function routed(element: ReactElement) {
  const rootRoute = createRootRoute({ component: () => element });
  return createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
}

async function renderWithRouter(element: ReactElement) {
  const router = routed(element);
  await router.load();
  return render(<RouterProvider router={router} />);
}

const COUNTS: RailCounts = {
  all: 47,
  groups: new Map<UiGroup, number>([
    ["tops", 14],
    ["bottoms", 9],
    ["outer", 5],
    ["hands_head", 8],
    ["shoes", 6],
  ]),
  coverage: new Map<VerdictCoverage, number>([
    ["covered", 21],
    ["partial", 9],
    ["unknown", 17],
  ]),
};

function filters(props: Partial<ClosetFiltersProps> = {}): ReactElement {
  return (
    <ClosetFilters
      variant="rail"
      search={{}}
      counts={COUNTS}
      span={{ lowC: 1.1, highC: 14.4 }}
      tempUnit="f"
      {...props}
    />
  );
}

const rail = (props: Partial<ClosetFiltersProps> = {}) =>
  renderWithRouter(filters(props));

const chips = (props: Partial<ClosetFiltersProps> = {}) =>
  rail({ variant: "chips", ...props });

const link = (name: RegExp): HTMLElement => screen.getByRole("link", { name });
const href = (name: RegExp): string | null => link(name).getAttribute("href");
const button = (name: RegExp): HTMLElement =>
  screen.getByRole("button", { name });

/**
A rail whose search is its own state, as the route's is: what it asks for, it gets.
*/
function Driven() {
  const [search, setSearch] = useState<ClosetSearch>({ from: 4.4 });
  return filters({ search, onSearch: setSearch });
}

/**
The same, with a way to change the search that is not Clear.
*/
function DrivenWithSpan() {
  const [search, setSearch] = useState<ClosetSearch>({});
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setSearch({ from: (search.from ?? 4) + 1 });
        }}
      >
        Set a span
      </button>
      {filters({ search, onSearch: setSearch })}
    </>
  );
}

/**
 * A rail whose search the route changes from outside the bar, as another
 * control or a navigation would: one press sets `next`.
 */
function Steered({
  start,
  next,
}: Readonly<{ start: ClosetSearch; next: ClosetSearch }>) {
  const [search, setSearch] = useState<ClosetSearch>(start);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setSearch(next);
        }}
      >
        Steer
      </button>
      {filters({ search, onSearch: setSearch })}
    </>
  );
}

function hiddenFields(container: HTMLElement): string[] {
  return [...container.querySelectorAll("input[type='hidden']")].map(
    (input) =>
      `${input.getAttribute("name") ?? ""}=${input.getAttribute("value") ?? ""}`,
  );
}

function spanFill(): HTMLElement {
  const bar = document.querySelector<HTMLElement>("[data-part='span']");
  if (bar === null) throw new Error("no span");
  return bar;
}

describe("ClosetFilters: GROUP", () => {
  it("lists All and the groups with their counts, and leaves out a group holding nothing (round 47 #112b)", async () => {
    await rail();
    expect(link(/^All/)).toHaveTextContent("All 47");
    expect(link(/^Tops/)).toHaveTextContent("Tops 14");
    expect(link(/^Hands \/ head/)).toHaveTextContent("Hands / head 8");
    expect(screen.queryByRole("link", { name: /^Socks \/ extras/ })).toBeNull();
  });

  it("marks All current with no group set, and only it", async () => {
    await rail();
    expect(link(/^All/)).toHaveAttribute("aria-current", "true");
    expect(link(/^Tops/)).not.toHaveAttribute("aria-current");
  });

  it("marks the set group, and links each to the closet with that group", async () => {
    await rail({ search: { group: "tops", coverage: "partial" } });
    expect(link(/^Tops/)).toHaveAttribute("aria-current", "true");
    expect(link(/^All/)).not.toHaveAttribute("aria-current");
    expect(href(/^Shoes/)).toBe("/closet?group=shoes&coverage=partial");
    expect(href(/^All/)).toBe("/closet?coverage=partial");
  });

  it("is current on the page it links to, and only there, by the router's word", async () => {
    const router = createRouter({
      routeTree: createRootRoute({
        component: () =>
          filters({ search: { group: "tops", coverage: "partial" } }),
      }),
      history: createMemoryHistory({
        initialEntries: ["/closet?group=tops&coverage=partial"],
      }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    expect(link(/^Tops/)).toHaveAttribute("aria-current", "page");
    // All's search is a part of this one's; it is still not this page.
    expect(link(/^All/)).not.toHaveAttribute("aria-current");
    expect(link(/^Shoes/)).not.toHaveAttribute("aria-current");
    // The chosen level leads away, to clear it, so it is ours: "true".
    expect(link(/^Partial/)).toHaveAttribute("aria-current", "true");
    expect(link(/^Covered/)).not.toHaveAttribute("aria-current");
  });

  it("never calls Clear current, though its search is a part of this one's", async () => {
    const router = createRouter({
      routeTree: createRootRoute({
        component: () => filters({ search: { from: 1.1, group: "tops" } }),
      }),
      history: createMemoryHistory({
        initialEntries: ["/closet?from=1.1&group=tops"],
      }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    expect(screen.getByRole("link", { name: "Clear" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  it("stays links once a script drives the rail", async () => {
    await rail({ onSearch: vi.fn() });
    expect(link(/^Tops/)).toHaveAttribute("href", "/closet?group=tops");
  });
});

function typeGroup(): HTMLElement {
  const heading = screen.getByRole("heading", { name: "Type" });
  const section = heading.closest("section");
  if (section === null) throw new Error("no TYPE group");
  return section;
}

describe("ClosetFilters: TYPE under a group (R-33)", () => {
  const TOP_TYPES = new Map([
    ["tee", 3],
    ["halfZip", 2],
  ] as const);

  it("lists All and each type the group's pieces have, with counts, under GROUP", async () => {
    // All counts the whole group, typed or not: it is what All shows.
    await rail({ search: { group: "tops" }, types: TOP_TYPES });
    const group = within(typeGroup());
    const choices = group.getAllByRole("link");
    expect(choices).toHaveLength(3);
    expect(choices[0]).toHaveTextContent(/^All\s*All 14$/u);
    expect(choices[1]).toHaveTextContent(/^Tee\s*Tee 3$/u);
    expect(choices[2]).toHaveTextContent(/^Half-zip\s*Half-zip 2$/u);
    expect(group.getByRole("link", { name: /^All/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // Under GROUP, before WORKS AT.
    const headings = screen
      .getAllByRole("heading")
      .map((heading) => drawnText(heading));
    expect(headings.slice(0, 3)).toStrictEqual([
      "Group",
      "Type",
      "Works at · °F",
    ]);
  });

  it("links each type to the closet with it, and All without it", async () => {
    await rail({
      search: { group: "tops", type: "tee", coverage: "partial" },
      types: TOP_TYPES,
    });
    const group = within(typeGroup());
    expect(group.getByRole("link", { name: /^Tee/ })).toHaveAttribute(
      "aria-current",
      "true",
    );
    // Only the chosen one is current.
    expect(
      group
        .getAllByRole("link")
        .filter((choice) => choice.hasAttribute("aria-current")),
    ).toHaveLength(1);
    expect(group.getByRole("link", { name: /^Half-zip/ })).toHaveAttribute(
      "href",
      "/closet?group=tops&type=halfZip&coverage=partial",
    );
    expect(group.getByRole("link", { name: /^All/ })).toHaveAttribute(
      "href",
      "/closet?group=tops&coverage=partial",
    );
  });

  it("lets a type go with its group: another group, or All, starts with every type", async () => {
    await rail({ search: { group: "tops", type: "tee" }, types: TOP_TYPES });
    expect(href(/^Shoes/)).toBe("/closet?group=shoes");
    const groups = within(
      screen.getByRole("heading", { name: "Group" }).closest("section") ??
        document.body,
    );
    expect(groups.getByRole("link", { name: /^All/ })).toHaveAttribute(
      "href",
      "/closet",
    );
  });

  it("is not there with no group, or a group none of whose pieces has a type", async () => {
    await rail({ search: { group: "tops" }, types: new Map() });
    expect(screen.queryByRole("heading", { name: "Type" })).toBeNull();
  });

  it("is not there before a group is chosen", async () => {
    await rail();
    expect(screen.queryByRole("heading", { name: "Type" })).toBeNull();
  });

  it("is not there when handed types without a group to read them under", async () => {
    await rail({ types: TOP_TYPES });
    expect(screen.queryByRole("heading", { name: "Type" })).toBeNull();
  });

  it("names the type in GROUP's chip", async () => {
    await chips({
      search: { group: "tops", type: "halfZip" },
      types: TOP_TYPES,
    });
    expect(drawnText(screen.getByRole("button", { name: /^Group/ }))).toBe(
      "Group · Tops · Half-zip",
    );
    // Each dot drawn, a comma said (#1639's glyph sweep).
    expect(screen.getByRole("button", { name: /^Group/ })).toHaveAccessibleName(
      "Group, Tops, Half-zip",
    );
  });
});

describe("ClosetFilters: COVERAGE before a script", () => {
  it("names each level with its count and an ink swatch", async () => {
    await rail();
    const covered = link(/^Covered/);
    expect(covered).toHaveTextContent("Covered 21");
    expect(link(/^Partial/)).toHaveTextContent("Partial 9");
    expect(link(/^Untested/)).toHaveTextContent("Untested 17");
    expect(covered.querySelector("[data-coverage]")).toHaveAttribute(
      "data-coverage",
      "covered",
    );
    expect(link(/^Untested/).querySelector("[data-coverage]")).toHaveAttribute(
      "data-coverage",
      "unknown",
    );
  });

  it("links to a level, and from the set level to none", async () => {
    await rail({ search: { coverage: "partial", group: "tops" } });
    expect(link(/^Partial/)).toHaveAttribute("aria-current", "true");
    expect(link(/^Covered/)).not.toHaveAttribute("aria-current");
    expect(href(/^Partial/)).toBe("/closet?group=tops");
    expect(href(/^Untested/)).toBe("/closet?coverage=unknown&group=tops");
  });

  it("counts a level the closet holds none of as 0", async () => {
    await rail({ counts: { ...COUNTS, coverage: new Map() } });
    expect(link(/^Covered/)).toHaveTextContent("Covered 0");
  });
});

describe("ClosetFilters: COVERAGE with a script (#109f)", () => {
  it("is toggle buttons, the set level pressed and only it", async () => {
    await rail({ search: { coverage: "partial" }, onSearch: vi.fn() });
    expect(button(/^Partial/)).toHaveAttribute("aria-pressed", "true");
    expect(button(/^Covered/)).toHaveAttribute("aria-pressed", "false");
    expect(button(/^Partial/)).toHaveAttribute("type", "button");
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.queryByRole("link", { name: /^Partial/ })).toBeNull();
  });

  it("sets a level, keeping the other filters", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    await rail({ search: { group: "tops" }, onSearch });
    await user.click(button(/^Covered/));
    expect(onSearch).toHaveBeenCalledExactlyOnceWith({
      group: "tops",
      coverage: "covered",
    });
  });

  it("lets the pressed level go when it is pressed again", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    await rail({ search: { coverage: "partial", group: "tops" }, onSearch });
    await user.click(button(/^Partial/));
    expect(onSearch).toHaveBeenCalledExactlyOnceWith({
      coverage: undefined,
      group: "tops",
    });
  });
});

describe("ClosetFilters: WORKS AT before a script (#109h)", () => {
  it("is a plain GET form to this page in the runner's unit", async () => {
    await rail();
    const lowest = screen.getByLabelText("Lowest");
    const highest = screen.getByLabelText("Highest");
    const form = lowest.closest("form");
    expect(form).toHaveAttribute("method", "get");
    expect(form).not.toHaveAttribute("action");
    expect(lowest).toHaveAttribute("placeholder", "34");
    expect(highest).toHaveAttribute("placeholder", "58");
    for (const field of [lowest, highest]) {
      expect(field).toHaveClass(
        "target",
        "w-16",
        "rounded-field",
        "font-mono",
        "text-mono-sm",
      );
      expect(field).not.toHaveClass("uppercase");
    }
    expect(lowest).toHaveDisplayValue("");
    // Its own names, which closetSearch reads in `unit` and never writes.
    expect(lowest).toHaveAttribute("name", "lowest");
    expect(highest).toHaveAttribute("name", "highest");
    expect(form).toHaveTextContent(/^Lowest\s*to\s*Highest\s*Apply$/u);
    // Drawn with its dot and mark, said with a comma and the unit's
    // word (#1639's glyph check).
    const heading = screen.getByRole("heading", {
      name: "Works at, Fahrenheit",
    });
    expect(heading).toBeVisible();
    expect(drawnText(heading)).toBe("Works at · °F");
    expect(saidText(heading)).toBe("Works at, Fahrenheit");
  });

  it("hides the two labels, and makes Apply a plain text button", async () => {
    await rail();
    expect(document.querySelector("label[for$='-lowest']")).toHaveClass(
      "sr-only",
    );
    expect(document.querySelector("label[for$='-highest']")).toHaveClass(
      "sr-only",
    );
    const apply = screen.getByRole("button", { name: "Apply" });
    expect(apply).toHaveAttribute("type", "submit");
    expect(apply).toHaveClass("underline");
    expect(apply).not.toHaveClass("rounded-pill");
  });

  it("opens with the asked ends in whole degrees of the runner's unit", async () => {
    await rail({ search: { from: 1.1, to: 14.4 } });
    expect(screen.getByLabelText("Lowest")).toHaveValue(34);
    expect(screen.getByLabelText("Highest")).toHaveValue(58);
  });

  it("leaves an end nobody asked for empty, with not so much as a NaN", async () => {
    await rail({ search: { from: 1.1 } });
    expect(screen.getByLabelText("Lowest")).toHaveValue(34);
    expect(screen.getByLabelText("Highest")).not.toHaveAttribute("value");
  });

  it("names the unit its fields take", async () => {
    await rail({ tempUnit: "c", span: { lowC: 1, highC: 14 } });
    const heading = screen.getByRole("heading", { name: "Works at, Celsius" });
    expect(heading).toBeVisible();
    expect(drawnText(heading)).toBe("Works at · °C");
    expect(screen.getByLabelText("Lowest")).toHaveAttribute("placeholder", "1");
  });

  it("carries only its unit when nothing else is set", async () => {
    const { container } = await rail();
    expect(hiddenFields(container)).toStrictEqual(["unit=f"]);
  });

  it("carries group, coverage and retired through a submit", async () => {
    const { container } = await rail({
      search: { group: "outer", coverage: "covered", retired: true },
      tempUnit: "c",
    });
    expect(hiddenFields(container)).toStrictEqual([
      "unit=c",
      "group=outer",
      "coverage=covered",
      "retired=true",
    ]);
  });

  it("carries the sort and the type through a submit, and never its own span", async () => {
    const { container } = await rail({
      search: { group: "tops", type: "tee", sort: "dialed", from: 1.1, to: 4 },
      tempUnit: "c",
    });
    expect(hiddenFields(container)).toStrictEqual([
      "unit=c",
      "group=tops",
      "type=tee",
      "sort=dialed",
    ]);
  });

  it("submits as the browser does, uncaught", async () => {
    await rail();
    expect(fireEvent.submit(button(/^Apply$/))).toBe(true);
  });

  it("offers no Clear while no span is set", async () => {
    await rail();
    expect(screen.queryByRole("link", { name: "Clear" })).toBeNull();
  });

  it("links Clear to the closet without the span, keeping the rest", async () => {
    await rail({ search: { from: 1.1, group: "tops" } });
    const clear = screen.getByRole("link", { name: "Clear" });
    expect(clear).toHaveAttribute("href", "/closet?group=tops");
    // Round 55 · 192: underlined and bold, so it reads as a control.
    expect(clear).toHaveClass(
      "target",
      "inline-flex",
      "items-center",
      "text-small",
      "font-bold",
      "text-ink",
      "underline",
      // CLOSET-05 (#1136): its word ends at the rail's right edge, where
      // the track and ANY end (Round 55 · 192), not 44 in from its left.
      "justify-end",
    );
  });

  it("puts the value and Clear in the header row, with the unit (192)", async () => {
    await rail({ search: { from: 1.1 } });
    const header = screen
      .getByRole("heading", { name: /^Works at/ })
      .closest("[data-part='works-at-header']");
    expect(header).toHaveClass("min-h-11", "items-center", "justify-between");
    // One end open reads as the FILTERED line words it, with the unit's
    // letter, never the closet's bound as if it were set (C-14).
    const value = header?.querySelector("[data-part='works-at-value']");
    expect(drawnText(value)).toBe("34°F+");
    expect(saidText(value)).toBe("34 degrees Fahrenheit and up");
    expect(
      within(header as HTMLElement).getByRole("link", { name: "Clear" }),
    ).toBeVisible();
  });

  it("reads an upper end alone as under it (C-14)", async () => {
    await rail({ search: { to: 7.8 } });
    expect(
      drawnText(document.querySelector("[data-part='works-at-value']")),
    ).toBe("under 46°F");
  });

  it("reads an upper end alone as under it once a script drives the bar", async () => {
    await rail({ search: { to: 7.8 }, onSearch: vi.fn() });
    expect(
      drawnText(document.querySelector("[data-part='works-at-value']")),
    ).toBe("under 46°F");
  });

  it("reads a lower end alone as its value and up once a script drives the bar", async () => {
    await rail({ search: { from: 5 }, onSearch: vi.fn() });
    expect(
      drawnText(document.querySelector("[data-part='works-at-value']")),
    ).toBe("41°F+");
  });

  it("reads both ends as the span, with the unit's letter", async () => {
    await rail({ search: { from: 5, to: 7.8 }, onSearch: vi.fn() });
    expect(
      drawnText(document.querySelector("[data-part='works-at-value']")),
    ).toBe("41–46°F");
  });

  it("holds the widest value and Clear unseen, so setting a span never widens the rail (R2-CLOSET-01)", async () => {
    for (const onSearch of [undefined, vi.fn()]) {
      const { unmount } = await rail({ onSearch });
      const room = document.querySelector("[data-part='works-at-room']");
      expect(room).toHaveClass("grid");
      const held = [...document.querySelectorAll("[data-part='value-room']")];
      expect(held.map((copy) => copy.textContent)).toEqual([
        "34–58°FClear",
        "34°F+Clear",
        "under 58°FClear",
      ]);
      for (const copy of held) {
        expect(copy).toHaveAttribute("aria-hidden", "true");
        expect(copy).toHaveClass("invisible", "col-start-1", "row-start-1");
      }
      // What is shown sits in the same cell, at its right edge.
      expect(room?.firstElementChild).toHaveClass(
        "col-start-1",
        "row-start-1",
        "justify-end",
      );
      expect(room?.firstElementChild).not.toHaveClass("invisible");
      unmount();
    }
  });

  it("holds no room, and shows no value, while the closet has no span to show", async () => {
    await rail({ span: undefined });
    expect(document.querySelector("[data-part='value-room']")).toBeNull();
    // Nothing to read beside the label: Untested says it under it.
    expect(document.querySelector("[data-part='works-at-value']")).toBeNull();
  });

  it("reads Any in the header while no span is set", async () => {
    await rail();
    expect(
      document.querySelector("[data-part='works-at-value']"),
    ).toHaveTextContent(/^Any$/);
  });

  it("offers Clear for an upper end alone, too", async () => {
    await rail({ search: { to: 7.8 } });
    expect(screen.getByRole("link", { name: "Clear" })).toHaveAttribute(
      "href",
      "/closet",
    );
  });

  it("names no unit over Untested before a script, either", async () => {
    await rail({ span: undefined });
    expect(screen.getByRole("heading", { name: "Works at" })).toBeVisible();
  });

  it("says Untested and draws no control when no piece states a range", async () => {
    await rail({ span: undefined, onSearch: vi.fn() });
    expect(screen.queryByLabelText("Lowest")).toBeNull();
    const worksAt = screen
      .getByRole("heading", { name: /^Works at/ })
      .closest("section");
    expect(worksAt?.querySelector("p")).toHaveTextContent("[No temps yet]");
    // R50·143.5: `--muted` is for this word only, never the mark. The role
    // is ground-relative, so on a dark page it reads T1's dark `--muted`
    // (#8B8B93), which `test/ui/contrast.dom.test.tsx` pins.
    expect(worksAt?.querySelector("p")).toHaveClass("text-muted");
    // No numbers, so no unit for them to be in.
    expect(screen.getByRole("heading", { name: "Works at" })).toBeVisible();
  });
});

describe("ClosetFilters: WORKS AT with a script (#109h)", () => {
  it("says each thumb in degrees, the two in one group named Works at (#1124)", async () => {
    // Heard as "Works at, group … slider, Lowest, 40 degrees", not a bare
    // number with its max and min (owner, 2026-12-03).
    await rail({ search: { from: 4.4 }, onSearch: vi.fn() });
    const group = screen.getByRole("group", { name: "Works at" });
    const lowest = within(group).getByRole("slider", { name: "Lowest" });
    const highest = within(group).getByRole("slider", { name: "Highest" });
    expect(lowest).toHaveAttribute("aria-valuetext", "40 degrees");
    expect(highest).toHaveAttribute("aria-valuetext", "58 degrees");
    fireEvent.change(lowest, { target: { value: "41" } });
    expect(lowest).toHaveAttribute("aria-valuetext", "41 degrees");
  });

  it("is the bar: two thumbs over the closet's span, and no Apply", async () => {
    await rail({ search: { from: 4.4 }, onSearch: vi.fn() });
    const lowest = screen.getByRole("slider", { name: "Lowest" });
    const highest = screen.getByRole("slider", { name: "Highest" });
    expect(lowest).toHaveAttribute("min", "34");
    expect(lowest).toHaveAttribute("max", "58");
    expect(lowest).toHaveValue("40");
    expect(highest).toHaveValue("58");
    expect(highest).toHaveAttribute("step", "1");
    expect(screen.queryByRole("button", { name: "Apply" })).toBeNull();
    expect(screen.queryByRole("spinbutton")).toBeNull();
    expect(screen.getByRole("heading", { name: "Works at" })).toBeVisible();
    // C-14: one end open reads as FILTERED words it, its unit in full when
    // said (round 53 · 162.3).
    expect(screen.getByText("40°F+")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("40 degrees Fahrenheit and up")).toHaveClass(
      "sr-only",
    );
  });

  it("asks for the span when a thumb is let go, in Celsius, the rest kept", async () => {
    const onSearch = vi.fn();
    await rail({ search: { group: "tops" }, onSearch });
    const lowest = screen.getByRole("slider", { name: "Lowest" });
    fireEvent.change(lowest, { target: { value: "40" } });
    expect(onSearch).not.toHaveBeenCalled();
    expect(screen.getByText("40°F+")).toBeVisible();
    fireEvent.pointerUp(lowest);
    expect(onSearch).toHaveBeenCalledExactlyOnceWith({
      group: "tops",
      from: 4.4,
      to: undefined,
    });
  });

  it("asks from the keyboard too, when the key is let go", async () => {
    const onSearch = vi.fn();
    await rail({ onSearch });
    const highest = screen.getByRole("slider", { name: "Highest" });
    fireEvent.change(highest, { target: { value: "50" } });
    fireEvent.keyUp(highest, { key: "ArrowLeft" });
    expect(onSearch).toHaveBeenCalledExactlyOnceWith({
      from: undefined,
      to: 10,
    });
  });

  it("never lets the thumbs cross", async () => {
    await rail({ search: { from: 4.4, to: 7.8 }, onSearch: vi.fn() });
    const lowest = screen.getByRole("slider", { name: "Lowest" });
    const highest = screen.getByRole("slider", { name: "Highest" });
    fireEvent.change(lowest, { target: { value: "55" } });
    expect(lowest).toHaveValue("46");
    fireEvent.change(highest, { target: { value: "35" } });
    expect(highest).toHaveValue("46");
  });

  it("takes the pointer on its thumbs alone, so the lower one can be reached", async () => {
    await rail({ onSearch: vi.fn() });
    expect(screen.getByRole("slider", { name: "Lowest" })).toHaveClass(
      "pointer-events-none",
      "[&::-webkit-slider-thumb]:pointer-events-auto",
      "[&::-moz-range-thumb]:pointer-events-auto",
      "[&::-webkit-slider-thumb]:bg-ink",
    );
  });

  it("offers Clear as a button that lets go of both ends", async () => {
    const user = userEvent.setup();
    const onSearch = vi.fn();
    await rail({ search: { from: 4.4, to: 7.8, group: "tops" }, onSearch });
    expect(screen.queryByRole("link", { name: "Clear" })).toBeNull();
    const clear = screen.getByRole("button", { name: "Clear" });
    expect(clear).toHaveClass("target", "font-bold", "underline");
    await user.click(clear);
    expect(onSearch).toHaveBeenCalledExactlyOnceWith({
      group: "tops",
      from: undefined,
      to: undefined,
    });
  });

  it("focuses the label once Clear's new search draws, and not before", async () => {
    // Clear goes with the ends it let go of, so focus goes to the label,
    // the same one: the bar keeps its elements through a search (#109f,
    // #1309).
    const user = userEvent.setup();
    await renderWithRouter(<Driven />);
    const before = screen.getByRole("heading", { name: "Works at" });
    expect(before).not.toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    const label = screen.getByRole("heading", { name: "Works at" });
    expect(label).toBe(before);
    expect(label).toHaveFocus();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    // Focusable by Clear alone, never a stop in the tab order.
    expect(label).toHaveAttribute("tabindex", "-1");
  });

  it("leaves focus alone when the search changes without Clear, before it and after", async () => {
    const user = userEvent.setup();
    await renderWithRouter(<DrivenWithSpan />);
    const label = () => screen.getByRole("heading", { name: "Works at" });
    await user.click(screen.getByRole("button", { name: "Set a span" }));
    expect(label()).not.toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(label()).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Set a span" }));
    expect(label()).not.toHaveFocus();
  });

  it("starts the thumbs again from a search that changed under them", async () => {
    const user = userEvent.setup();
    await renderWithRouter(<Driven />);
    expect(screen.getByRole("slider", { name: "Lowest" })).toHaveValue("40");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("slider", { name: "Lowest" })).toHaveValue("34");
    expect(screen.getByText("Any")).toBeVisible();
  });

  it("offers no Clear button while no span is set", async () => {
    await rail({ onSearch: vi.fn() });
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  it("keeps the thumb and its focus through each key's search, so a keyboard moves it on (#1309)", async () => {
    await renderWithRouter(<DrivenWithSpan />);
    const lowest = screen.getByRole("slider", { name: "Lowest" });
    lowest.focus();
    for (const value of ["35", "36", "37"]) {
      fireEvent.change(lowest, { target: { value } });
      fireEvent.keyUp(lowest, { key: "ArrowRight" });
      expect(screen.getByRole("slider", { name: "Lowest" })).toBe(lowest);
      expect(lowest).toHaveFocus();
      expect(lowest).toHaveValue(value);
    }
    expect(screen.getByText(/^37°F\+$/u)).toBeVisible();
  });

  it("lets a new search's lower end replace a thumb being moved", async () => {
    const user = userEvent.setup();
    await renderWithRouter(<Steered start={{}} next={{ from: 5 }} />);
    const lowest = screen.getByRole("slider", { name: "Lowest" });
    fireEvent.change(lowest, { target: { value: "40" } });
    await user.click(screen.getByRole("button", { name: "Steer" }));
    expect(lowest).toHaveValue("41");
  });

  it("lets a new search's upper end replace a thumb being moved", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <Steered start={{ from: 5 }} next={{ from: 5, to: 7.8 }} />,
    );
    const highest = screen.getByRole("slider", { name: "Highest" });
    fireEvent.change(highest, { target: { value: "50" } });
    await user.click(screen.getByRole("button", { name: "Steer" }));
    expect(highest).toHaveValue("46");
  });

  it("holds a thumb being moved against a search that has not caught up", async () => {
    // The route's search changes only once the navigation lands, so a
    // second key can come before the first one's search.
    const onSearch = vi.fn();
    await rail({ onSearch });
    const lowest = screen.getByRole("slider", { name: "Lowest" });
    fireEvent.change(lowest, { target: { value: "36" } });
    fireEvent.keyUp(lowest, { key: "ArrowRight" });
    fireEvent.change(lowest, { target: { value: "37" } });
    expect(lowest).toHaveValue("37");
    fireEvent.keyUp(lowest, { key: "ArrowRight" });
    expect(onSearch).toHaveBeenLastCalledWith({
      from: unitToC(37, "f"),
      to: undefined,
    });
  });
});

/**
 * A rail whose closet's span changes under the mounted bar, as it does
 * when a piece's range is added or edited (#1255): each press moves the
 * span to the next one in the list, and the search stays as it was.
 */
function SpanMoves({
  search,
  spans,
}: Readonly<{
  search: ClosetSearch;
  spans: readonly { lowC: number; highC: number }[];
}>) {
  const [at, setAt] = useState(0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setAt(at + 1);
        }}
      >
        Move the span
      </button>
      {filters({ search, span: spans[at], tempUnit: "c", onSearch: vi.fn() })}
    </>
  );
}

const slider = (name: "Lowest" | "Highest"): HTMLElement =>
  screen.getByRole("slider", { name });

/**
A thumb as it reads: its value, and the track it runs on.
*/
function thumbOf(name: "Lowest" | "Highest"): string[] {
  const thumb = slider(name);
  return ["value", "min", "max"].map((attribute) =>
    attribute === "value"
      ? (thumb as HTMLInputElement).value
      : (thumb.getAttribute(attribute) ?? ""),
  );
}

const headerValue = (): string =>
  document.querySelector("[data-part='works-at-value']")?.textContent ?? "";

const moveSpan = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Move the span" }));

describe("ClosetFilters: the span bar when the closet's span changes (#1255)", () => {
  it("moves an open end with the span, wider and then narrower, and reads Any", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SpanMoves
        search={{}}
        spans={[
          { lowC: 2, highC: 14 },
          { lowC: 0, highC: 20 },
          { lowC: 5, highC: 10 },
        ]}
      />,
    );
    expect(thumbOf("Lowest")).toEqual(["2", "2", "14"]);
    expect(thumbOf("Highest")).toEqual(["14", "2", "14"]);
    await moveSpan(user);
    expect(thumbOf("Lowest")).toEqual(["0", "0", "20"]);
    expect(thumbOf("Highest")).toEqual(["20", "0", "20"]);
    expect(headerValue()).toContain("Any");
    await moveSpan(user);
    expect(thumbOf("Lowest")).toEqual(["5", "5", "10"]);
    expect(thumbOf("Highest")).toEqual(["10", "5", "10"]);
    expect(headerValue()).toContain("Any");
    // The whole track filled, from both ends, as with nothing asked.
    expect(spanFill().style.left).toMatch(/^calc\(0% /u);
    expect(spanFill().style.right).toMatch(/^calc\(0% /u);
  });

  it("keeps an asked end where it was asked while the open one moves", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SpanMoves
        search={{ from: 6 }}
        spans={[
          { lowC: 2, highC: 14 },
          { lowC: 0, highC: 20 },
        ]}
      />,
    );
    expect(headerValue()).toContain("6°C+");
    await moveSpan(user);
    expect(thumbOf("Lowest")).toEqual(["6", "0", "20"]);
    expect(thumbOf("Highest")).toEqual(["20", "0", "20"]);
    expect(headerValue()).toContain("6°C+");
    expect(headerValue()).not.toContain("under");
  });

  it("keeps a dragged end through a change of span, and lets go of one dragged to its bound", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SpanMoves
        search={{}}
        spans={[
          { lowC: 2, highC: 14 },
          { lowC: 0, highC: 20 },
        ]}
      />,
    );
    fireEvent.change(slider("Highest"), { target: { value: "10" } });
    fireEvent.change(slider("Lowest"), { target: { value: "4" } });
    fireEvent.change(slider("Lowest"), { target: { value: "2" } });
    await moveSpan(user);
    expect(thumbOf("Lowest")).toEqual(["0", "0", "20"]);
    expect(thumbOf("Highest")).toEqual(["10", "0", "20"]);
    expect(headerValue()).toContain("under 10°C");
  });

  it("lets go of an upper end dragged back to its bound, too", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <SpanMoves
        search={{}}
        spans={[
          { lowC: 2, highC: 14 },
          { lowC: 0, highC: 20 },
        ]}
      />,
    );
    fireEvent.change(slider("Lowest"), { target: { value: "4" } });
    fireEvent.change(slider("Highest"), { target: { value: "10" } });
    fireEvent.change(slider("Highest"), { target: { value: "14" } });
    await moveSpan(user);
    expect(thumbOf("Lowest")).toEqual(["4", "0", "20"]);
    expect(thumbOf("Highest")).toEqual(["20", "0", "20"]);
    expect(headerValue()).toContain("4°C+");
  });
});

describe("ClosetFilters: the span bar", () => {
  it("fills the whole track while nothing is asked", async () => {
    await rail({ span: { lowC: 0, highC: 20 }, onSearch: vi.fn() });
    // At both bounds neither thumb has room outward.
    expect(spanFill().style.left).toBe(
      "calc(0% - min(0%, max(0px, 24px - 100%) / 2 + max(0px, max(0px, 24px - 100%) / 2 - 0%)))",
    );
  });

  it("fills the asked part, from each end", async () => {
    await rail({
      tempUnit: "c",
      span: { lowC: 0, highC: 20 },
      search: { from: 5, to: 15 },
      onSearch: vi.fn(),
    });
    expect(spanFill().style.left).toBe(
      "calc(25% - min(25%, max(0px, 24px - 50%) / 2 + max(0px, max(0px, 24px - 50%) / 2 - 25%)))",
    );
    expect(spanFill().style.right).toBe(
      "calc(25% - min(25%, max(0px, 24px - 50%) / 2 + max(0px, max(0px, 24px - 50%) / 2 - 25%)))",
    );
  });

  it("spreads the thumbs half the shortfall each way, so they sit 24 apart", async () => {
    // Round 55 · 192: a narrow range draws its span at 24, centred.
    await rail({
      tempUnit: "c",
      span: { lowC: 0, highC: 20 },
      search: { from: 8, to: 12 },
      onSearch: vi.fn(),
    });
    const { lower, upper } = thumbShifts(40, 40);
    expect(screen.getByRole("slider", { name: "Lowest" }).style.transform).toBe(
      `translateX(calc(${lower} * -1))`,
    );
    expect(
      screen.getByRole("slider", { name: "Highest" }).style.transform,
    ).toBe(`translateX(calc(${upper}))`);
  });
});

describe("thumbSpread", () => {
  it("is the shortfall from 24, halved, and never negative", () => {
    expect(thumbSpread(7)).toBe("max(0px, 24px - 7%) / 2");
  });
});

describe("thumbShifts", () => {
  it("steps each thumb out half the shortfall, never past its end of the track", () => {
    const half = "max(0px, 24px - 20%) / 2";
    expect(thumbShifts(40, 40)).toStrictEqual({
      lower: `min(40%, ${half} + max(0px, ${half} - 40%))`,
      upper: `min(40%, ${half} + max(0px, ${half} - 40%))`,
    });
  });

  it("gives a thumb at a bound none, and its half to the other (C-14)", () => {
    // A 7% span against the low end: the lower thumb has 0% outward.
    const half = "max(0px, 24px - 7%) / 2";
    expect(thumbShifts(0, 93)).toStrictEqual({
      lower: `min(0%, ${half} + max(0px, ${half} - 93%))`,
      upper: `min(93%, ${half} + max(0px, ${half} - 0%))`,
    });
  });
});

describe("trackPercent and barRange", () => {
  it("places a value along the track, and a one-degree closet at 0", () => {
    expect(trackPercent(5, 0, 20)).toBe(25);
    expect(trackPercent(20, 0, 20)).toBe(100);
    expect(trackPercent(5, 5, 5)).toBe(0);
  });

  it("reads an end at its bound as open, and converts the rest", () => {
    const bounds = { low: 34, high: 58 };
    expect(barRange({ low: 34, high: 58 }, bounds, "f")).toStrictEqual({});
    expect(barRange({ low: 40, high: 50 }, bounds, "f")).toStrictEqual({
      from: 4.4,
      to: 10,
    });
    expect(barRange({ low: 35, high: 57 }, bounds, "f")).toStrictEqual({
      from: 1.7,
      to: 13.9,
    });
  });
});

describe("ClosetFilters: the phone's chip row (#109b)", () => {
  it("draws one chip per group in the rail's order, unset reading ALL and ANY", async () => {
    await chips();
    const [row] = within(screen.getByRole("navigation")).getAllByRole("list");
    if (row === undefined) throw new Error("no chip row");
    expect(
      within(row)
        .getAllByRole("button")
        .map((each) => drawnText(each)),
    ).toStrictEqual(["Group · All", "Works at · Any", "Coverage · All"]);
    // Each dot drawn, a comma said (#1639's glyph sweep).
    expect(
      within(row)
        .getAllByRole("button")
        .map((each) => saidText(each)),
    ).toStrictEqual(["Group, All", "Works at, Any", "Coverage, All"]);
  });

  it("says a set span as a range in the chip's name (round 53 · 162.3)", async () => {
    await chips({ search: { from: 1.1, to: 14.4 } });
    expect(button(/^Works at/)).toHaveAccessibleName(
      "Works at, 34 to 58 degrees",
    );
    expect(drawnText(button(/^Works at/))).toBe("Works at · 34–58°");
  });

  it("reads each set value", () => {
    expect(
      chipValues(
        { group: "tops", from: 1.1, to: 14.4, coverage: "unknown" },
        "f",
      ),
    ).toStrictEqual({
      group: { shown: "Tops", said: "Tops" },
      worksAt: { shown: "34–58°", said: "34 to 58 degrees" },
      coverage: { shown: "Untested", said: "Untested" },
    });
  });

  it("opens nothing until a chip is tapped, then one at a time", async () => {
    const user = userEvent.setup();
    await chips();
    expect(button(/^Group/)).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("link", { name: /^Tops/ })).toBeNull();

    await user.click(button(/^Group/));
    expect(button(/^Group/)).toHaveAttribute("aria-expanded", "true");
    expect(link(/^Tops/)).toBeVisible();
    // An open chip and a chosen choice are ink, and take --ink-hover only
    // in that state (#450).
    expect(button(/^Group/)).toHaveClass(
      "aria-expanded:bg-ink",
      "aria-expanded:hover:bg-ink-hover",
      "aria-expanded:active:bg-ink-hover",
    );
    expect(link(/^Tops/)).toHaveClass(
      "[&[aria-current]]:bg-ink",
      "[&[aria-current]]:hover:bg-ink-hover",
      "[&[aria-current]]:active:bg-ink-hover",
      "aria-pressed:hover:bg-ink-hover",
      "aria-pressed:active:bg-ink-hover",
    );

    await user.click(button(/^Coverage/));
    expect(button(/^Group/)).toHaveAttribute("aria-expanded", "false");
    expect(button(/^Coverage/)).toHaveAttribute("aria-expanded", "true");
    expect(screen.queryByRole("link", { name: /^Tops/ })).toBeNull();

    await user.click(button(/^Coverage/));
    expect(button(/^Coverage/)).toHaveAttribute("aria-expanded", "false");
  });

  it("points each chip at the control it opens", async () => {
    const user = userEvent.setup();
    await chips({ onSearch: vi.fn() });
    await user.click(button(/^Works at/));
    const panel = document.querySelector<HTMLElement>(
      `#${CSS.escape(button(/^Works at/).getAttribute("aria-controls") ?? "")}`,
    );
    if (panel === null) throw new Error("no panel");
    expect(panel).toBeVisible();
    expect(within(panel).getByRole("slider", { name: "Lowest" })).toBeVisible();
  });

  it("draws the open chip in ink and the rest outlined", async () => {
    await chips();
    expect(button(/^Group/)).toHaveClass(
      "rounded-pill",
      "border-hairline",
      "aria-expanded:bg-ink",
      "aria-expanded:text-ground",
    );
  });

  it("draws a panel's choices as ink-when-chosen pills that wrap", async () => {
    const user = userEvent.setup();
    await chips({ onSearch: vi.fn() });
    await user.click(button(/^Coverage/));
    expect(button(/^Covered/)).toHaveClass(
      "rounded-pill",
      "aria-pressed:bg-ink",
      "[&[aria-current]]:bg-ink",
    );
    expect(button(/^Covered/).closest("ul")).toHaveClass("flex-wrap");
  });

  it("shows every control open before hydration, where a chip cannot open one", async () => {
    const router = routed(filters({ variant: "chips" }));
    await router.load();
    const html = renderToString(<RouterProvider router={router} />);
    expect(html).not.toMatch(/\shidden(=""|\s|>)/u);
    expect(html.match(/aria-expanded="true"/gu)).toHaveLength(3);
    expect(html).toContain('method="get"');
  });
});

describe("ClosetFilters: the rail's look", () => {
  it("draws the rail as text rows, bold when chosen", async () => {
    await rail();
    expect(screen.getByRole("navigation")).toHaveAttribute("data-part", "rail");
    expect(link(/^All/)).toHaveClass(
      "[&[aria-current]]:font-bold",
      "aria-pressed:font-bold",
    );
    expect(link(/^All/)).not.toHaveClass("rounded-pill");
    expect(link(/^All/).closest("ul")).toHaveClass("flex-col");
  });

  it("gives every choice, link or toggle, the 44px target and ink text", async () => {
    await rail({ onSearch: vi.fn() });
    for (const choice of [link(/^All/), button(/^Covered/)]) {
      expect(choice).toHaveClass(
        "target",
        "flex",
        "items-center",
        "gap-2",
        "text-ink",
        "no-underline",
      );
    }
  });

  it("puts each count at the right of its row (Round 55 · 191b)", async () => {
    await rail({ onSearch: vi.fn() });
    for (const choice of [link(/^All/), button(/^Covered/)]) {
      expect(choice).toHaveClass("w-full", "justify-between");
    }
  });

  it("holds each label at its bold width, so choosing one never moves the grid", async () => {
    // C-11: Untested went bold, the rail widened, and the grid moved 5px.
    await rail();
    const label = link(/^All/).querySelector("[data-part='option-label']");
    expect(label).toHaveClass("inline-grid");
    const [shown, reserve] = [...(label?.children ?? [])];
    expect(shown).toHaveClass("col-start-1", "row-start-1");
    expect(shown).not.toHaveClass("invisible");
    expect(reserve).toHaveClass(
      "invisible",
      "col-start-1",
      "row-start-1",
      "font-bold",
    );
    expect(reserve).toHaveAttribute("aria-hidden", "true");
    expect(reserve?.textContent).toBe(shown?.textContent);
    // Heard once.
    expect(link(/^All/)).toHaveAccessibleName(/^All \d+$/);
  });

  it("gaps the swatch from its word, and starts each label at the left (R2-CLOSET-04)", async () => {
    await rail({ onSearch: vi.fn() });
    const label = button(/^Covered/).querySelector(
      "[data-part='option-label']",
    );
    // A button centres its text: the lighter label sat 2px right of the
    // GROUP rows in its bold-width cell, and jumped left when pressed.
    expect(label).toHaveClass(
      "inline-grid",
      "justify-items-start",
      "text-left",
    );
    const copies = [...(label?.children ?? [])];
    expect(copies).toHaveLength(2);
    for (const copy of copies) {
      expect(copy).toHaveClass("inline-flex", "items-center", "gap-2");
    }
  });

  it("gives a chosen chip's count the chip's own text colour (R2-CLOSET-08)", async () => {
    await chips();
    fireEvent.click(button(/^Group/));
    const chosen = screen.getByRole("link", { name: /^All/ });
    expect(chosen).toHaveClass("group");
    expect(chosen.lastElementChild).toHaveClass(
      "text-label",
      "group-aria-pressed:text-ground",
      "group-[[aria-current]]:text-ground",
    );
  });

  it("keeps a chosen rail row's count --label: the row only goes bold", async () => {
    await rail();
    const count = link(/^All/).lastElementChild;
    expect(count).toHaveClass("text-label");
    expect(count).not.toHaveClass("group-aria-pressed:text-ground");
  });

  it("keeps the chips' labels plain: a chip's width is its own", async () => {
    await chips();
    fireEvent.click(button(/^Group/));
    expect(
      screen
        .getByRole("link", { name: /^All/ })
        .querySelector("[data-part='option-label']"),
    ).toBeNull();
  });
});
