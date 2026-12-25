import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { drawnText, saidText } from "./spoken-text";
import type { ComponentProps } from "react";
import { describe, expect, it } from "vitest";

import {
  uiGroupLabels,
  uiGroups,
  type TempUnit,
} from "../../src/lib/contracts";
import { AlreadyInCloset } from "../../src/modules/closet/components/AlreadyInCloset";
import type {
  ClosetItemView,
  ItemPerformance,
} from "../../src/modules/closet/service";
import { itemView, wardrobeItem } from "./closet-fixtures";

/**
 * F at the desk's one rail card (round 26 #10): what is already in the
 * closet in the group the piece being added would be filed in (Round 56
 * · 248), read-only.
 */

function record(summary: Partial<ItemPerformance["summary"]>): ItemPerformance {
  return {
    summary: {
      runCount: 0,
      verdictCount: 0,
      dialedCount: 0,
      warmCount: 0,
      coldCount: 0,
      lastWornAt: undefined,
      mileageM: 0,
      ...summary,
    },
    buckets: [],
    pairsWith: [],
  };
}

const harrier = itemView({
  item: wardrobeItem({ id: "01HAR", name: "Harrier", brand: "Tracksmith" }),
  isGeneric: false,
  tempRange: { lowC: 3, highC: 8 },
  performance: record({ runCount: 41, verdictCount: 9, dialedCount: 8 }),
});

const rover = itemView({
  item: wardrobeItem({
    id: "01ROV",
    name: "Rover Half-zip",
    brand: "Janji",
    retired: true,
    retiredAt: 1_741_000_000,
    photoKey: "items/01USER/01ROV/01V1",
  }),
  isGeneric: false,
  performance: record({ runCount: 12, verdictCount: 4, dialedCount: 2 }),
});

const quarterZip = itemView({
  item: wardrobeItem({ id: "01QZ", name: "Uniqlo quarter-zip" }),
  performance: record({ runCount: 3 }),
});

const NOTHING_TYPED = { brand: "", name: "" };

function typedPiece(id: string, type: string): ClosetItemView {
  return itemView({ item: wardrobeItem({ id, name: id, type }) });
}

function card(
  pieces: readonly ClosetItemView[],
  typed: { brand: string; name: string } = NOTHING_TYPED,
  tempUnit: TempUnit = "c",
) {
  return render(
    <AlreadyInCloset
      category="top"
      group="tops"
      // The service lists a group only when it has pieces.
      pieces={pieces.length === 0 ? undefined : pieces}
      typed={typed}
      tempUnit={tempUnit}
    />,
  );
}

/**
`count` copies of each view, each with an id of its own.
*/
function copies(
  views: readonly ClosetItemView[],
  count: number,
): ClosetItemView[] {
  return views.flatMap((view) =>
    Array.from({ length: count }, (_, copy) =>
      itemView({
        ...view,
        item: { ...view.item, id: `${view.item.id}${String(copy)}` },
      }),
    ),
  );
}

/**
The card for Outer, under a router so its link can render.
*/
async function linkedCard({
  pieces,
  edited,
}: Readonly<{
  pieces: readonly ClosetItemView[];
  edited?: ComponentProps<typeof AlreadyInCloset>["edited"];
}>) {
  const rootRoute = createRootRoute({
    component: () => (
      <AlreadyInCloset
        tempUnit="c"
        category="top"
        type="halfZip"
        group="outer"
        pieces={pieces}
        edited={edited}
        typed={NOTHING_TYPED}
      />
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/closet/new"] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
}

function rows(): HTMLElement[] {
  return screen.getAllByRole("listitem");
}

function photoOf(row: HTMLElement | undefined): Element | null | undefined {
  return row?.querySelector("[data-part='thumb']");
}

describe("AlreadyInCloset", () => {
  it("is titled for the group, and says so when it holds nothing yet", () => {
    card([]);

    const heading = screen.getByRole("heading", {
      name: "Already in your closet, Tops",
    });
    expect(heading).toBeVisible();
    // The dot drawn, a comma said (#1639's glyph sweep).
    expect(drawnText(heading)).toBe("Already in your closet · Tops");
    // Round 40 C4: sentence case, as the heading it is — not mono caps.
    expect(heading).toHaveClass("font-display", "text-heading");
    expect(screen.getByText("No tops yet.")).toBeVisible();
    expect(screen.getByText("No tops yet.")).toHaveClass(
      "text-body",
      "text-quiet",
    );
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("names every category in the plural it reads in", () => {
    const { rerender } = card([]);
    const plurals = {
      bottom: "No bottoms yet.",
      headwear: "No headwear yet.",
      neckwear: "No neckwear yet.",
      gloves: "No gloves yet.",
      socks: "No socks yet.",
      shoes: "No shoes yet.",
      accessory: "No accessories yet.",
    } as const;
    for (const [category, empty] of Object.entries(plurals)) {
      rerender(
        <AlreadyInCloset
          tempUnit="c"
          category={category as keyof typeof plurals}
          group="tops"
          pieces={undefined}
          typed={{ brand: "", name: "" }}
        />,
      );
      expect(screen.getByText(empty)).toBeVisible();
    }
  });

  // R-94: the range used to print the stored Celsius to everyone.
  it("gives the record's range in the runner's unit", () => {
    card([harrier], NOTHING_TYPED, "f");
    expect(saidText(rows()[0])).toContain(
      "41 runs, 8 of 9 runs dialed 37 to 46 degrees",
    );
  });

  it("lists each piece with its record, in the order given", () => {
    card([harrier, quarterZip, rover]);

    const [first, unjudged, retired] = rows();
    expect(first).toHaveTextContent("Tracksmith Harrier");
    // The drawn line, then what a screen reader gets in its place: the
    // ratio as words, and the range said as one.
    expect(drawnText(first)).toContain("41 runs · 8/9 dialed 3–8°");
    // Round 53 · 162.3: the range is said as one, "3 to 8 degrees".
    // The dot is drawn, the comma said (#1639 A10).
    expect(saidText(first)).toContain(
      "41 runs, 8 of 9 runs dialed 3 to 8 degrees",
    );
    expect(
      within(first ?? document.body).getByText("8/9 dialed"),
    ).toHaveAttribute("aria-hidden", "true");
    expect(
      within(first ?? document.body).getByText("8 of 9 runs dialed"),
    ).toHaveClass("sr-only");
    // R59·323: hidden text voices what is drawn and adds nothing but the
    // comma its dot is said as (#1639 A10).
    expect(
      [...(first?.querySelectorAll(".sr-only") ?? [])].map(
        (said) => said.textContent,
      ),
    ).toStrictEqual([", ", "8 of 9 runs dialed", "3 to 8 degrees"]);
    expect(retired).toHaveTextContent("Janji Rover Half-zip");
    // Round 55 · 193: RETIRED once, as the tag; the line is any piece's.
    expect(drawnText(retired)).toMatch(
      /^Janji Rover Half-zip12 runs · 2\/4 dialedRetired$/,
    );
    expect(saidText(retired)).toMatch(
      /^Janji Rover Half-zip12 runs, 2 of 4 runs dialedRetired$/,
    );
    expect(unjudged).toHaveTextContent("Uniqlo quarter-zip");
    expect(drawnText(unjudged)).toContain("3 runs · No verdict yet");
    expect(saidText(unjudged)).toContain("3 runs, No verdict yet");
  });

  it("says dialed without a range when the piece has none", () => {
    card([
      itemView({
        item: wardrobeItem({ name: "Mystery" }),
        performance: record({ runCount: 1, verdictCount: 1, dialedCount: 1 }),
      }),
    ]);

    const [only] = rows();
    expect(drawnText(only)).toBe("Mystery1 run · 1/1 dialed");
    expect(saidText(only)).toBe("Mystery1 run, 1 of 1 run dialed");
  });

  it("counts a piece never worn as none", () => {
    card([itemView({ item: wardrobeItem({ name: "New tee" }) })]);

    expect(rows()[0]).toHaveTextContent("New tee0 runs · No verdict yet");
  });

  it("marks a retired piece RETIRED, and a piece matching what is typed SAME NAME", () => {
    card([harrier, rover], { brand: "janji", name: "  rover half-zip " });

    const [first, second] = rows();
    const flag = screen.getByText("Same name · Retired").parentElement;
    expect(second).toContainElement(flag);
    // The dot drawn, a comma said (#1639's glyph sweep).
    expect(drawnText(flag)).toBe("Same name · Retired");
    expect(saidText(flag)).toBe("Same name, Retired");
    // Ink, not the cold hue (round 28 #13): a match is not a verdict.
    expect(flag).toHaveClass("text-ink", "text-mono-xs");
    expect(first).not.toHaveTextContent("Same name");
  });

  it("keeps the name and the meta to one line each beside the tag (R2-CLOSET-02)", () => {
    card([rover], { brand: "janji", name: "rover half-zip" });

    const [row] = rows();
    const column = row?.querySelector("[data-part='name']")?.parentElement;
    expect(column).toHaveClass("min-w-0", "flex-1");
    expect(row?.querySelector("[data-part='name']")).toHaveClass("truncate");
    expect(screen.getByText("2/4 dialed").closest(".text-mono-sm")).toHaveClass(
      "truncate",
    );
  });

  it("does not match on the name alone when the brand differs", () => {
    card([harrier], { brand: "Janji", name: "Harrier" });

    expect(screen.queryByText("Same name")).toBeNull();
  });

  it("does not match on the brand alone when the name differs", () => {
    // Pairs with the brand-differs case above: brand matches (both
    // empty), but the typed name is a real, non-empty string that does
    // not match the piece's own name. A guard that stopped comparing
    // names once something was typed would call this a match.
    card([quarterZip], { brand: "", name: "something else entirely" });

    expect(screen.queryByText("Same name")).toBeNull();
  });

  it("matches a piece with no brand when none is typed", () => {
    card([quarterZip], { brand: "", name: "uniqlo quarter zip" });

    expect(screen.getByText("Same name")).toBeVisible();
  });

  it("matches nothing before a name is typed", () => {
    card([quarterZip], { brand: "", name: " ".repeat(3) });

    expect(screen.queryByText("Same name")).toBeNull();
  });

  it("matches nothing when the piece itself has no name to compare", () => {
    // Both the typed name and the piece's own name normalise to "" here.
    // The "nothing typed" guard must still block a match on its own,
    // rather than leaning on the name comparison to do it (which this
    // input defeats: "" === "").
    card([itemView({ item: wardrobeItem({ name: "" }) })], NOTHING_TYPED);

    expect(screen.queryByText("Same name")).toBeNull();
  });

  it("shows the photo where there is one, and the hatch where not (round 28 #13)", () => {
    card([harrier, rover]);

    const [first, second] = rows();
    const plain = first?.querySelector("[data-part='thumb']");
    expect(plain?.tagName).toBe("SPAN");
    expect(plain).toHaveAttribute("aria-hidden", "true");
    // The hatch means "no photo"; the plain photo ground means loading.
    expect(plain).toHaveAttribute("data-state", "no-photo");
    expect(plain).toHaveClass("photo-hatch");
    expect(photoOf(second)).not.toHaveAttribute("data-state");
    const photo = second?.querySelector("[data-part='thumb']");
    expect(photo).toHaveAttribute("src", "/closet/photo/01ROV/card?v=01V1");
    expect(photo).toHaveAttribute("alt", "");
  });

  it("renders no flag mono at all when a piece has neither flag", () => {
    // Not just "no flag text" — no element for it. A ternary that always
    // took the flagged branch would render an empty, classed span that no
    // text assertion alone would ever notice.
    card([quarterZip]);

    const [row] = rows();
    expect(row?.querySelector(".text-mono-xs")).toBeNull();
  });

  it("tags a retirement RETIRED, once and undated, as 248 draws it (R2-CLOSET-02)", () => {
    card([rover]);

    const tag = screen.getByText("Retired");
    expect(tag).toHaveClass("text-mono-xs", "text-ink");
    expect(screen.getByText("2/4 dialed").closest(".text-mono-sm")).toHaveClass(
      "text-label",
    );
    expect(screen.getAllByText(/Retired/)).toHaveLength(1);
  });

  it("is titled for each group by C's own heading (248)", () => {
    const { rerender } = card([]);
    for (const group of uiGroups) {
      rerender(
        <AlreadyInCloset
          tempUnit="c"
          category="top"
          group={group}
          pieces={undefined}
          typed={NOTHING_TYPED}
        />,
      );
      expect(
        screen.getByRole("heading", {
          name: `Already in your closet, ${uiGroupLabels()[group]}`,
        }),
      ).toBeVisible();
    }
  });

  it("lists a picked type's pieces first, and keeps the rest (248)", () => {
    render(
      <AlreadyInCloset
        tempUnit="c"
        category="top"
        type="halfZip"
        group="tops"
        pieces={[
          typedPiece("Tee one", "tee"),
          typedPiece("Zip one", "halfZip"),
          typedPiece("Tee two", "tee"),
          typedPiece("Zip two", "halfZip"),
        ]}
        typed={NOTHING_TYPED}
      />,
    );

    // Stable: each part keeps the order given; the type never filters.
    expect(
      rows().map((row) => within(row).getByText(/one|two/).textContent),
    ).toStrictEqual(["Zip one", "Zip two", "Tee one", "Tee two"]);
  });

  it("lists a retired piece last wherever it was given (#2245)", () => {
    const retired = itemView({
      item: wardrobeItem({
        id: "Zip one",
        name: "Zip one",
        type: "halfZip",
        retired: true,
      }),
    });
    render(
      <AlreadyInCloset
        tempUnit="c"
        category="top"
        type="halfZip"
        group="tops"
        pieces={[
          retired,
          typedPiece("Tee one", "tee"),
          typedPiece("Zip two", "halfZip"),
        ]}
        typed={NOTHING_TYPED}
      />,
    );
    expect(
      rows().map((row) => within(row).getByText(/^(Tee|Zip) /).textContent),
    ).toStrictEqual(["Zip two", "Tee one", "Zip one"]);
  });

  it("lists every piece in use before a retired one of the picked type (#2245)", () => {
    const retiredZip = itemView({
      item: wardrobeItem({
        id: "Zip one",
        name: "Zip one",
        type: "halfZip",
        retired: true,
      }),
    });
    const tees = ["one", "two", "three", "four"].map((n) =>
      typedPiece(`Tee ${n}`, "tee"),
    );
    render(
      <AlreadyInCloset
        tempUnit="c"
        category="top"
        type="halfZip"
        group="tops"
        pieces={[...tees, typedPiece("Zip two", "halfZip"), retiredZip]}
        typed={NOTHING_TYPED}
      />,
    );
    // Five in use and no link, so all five are on the card (248).
    expect(
      rows().map((row) => within(row).getByText(/^(Tee|Zip) /).textContent),
    ).toStrictEqual(["Zip two", "Tee one", "Tee two", "Tee three", "Tee four"]);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("shows five, and closes on See all, to C on the group (248)", async () => {
    // Three copies of each: six in use, and three retired Rovers.
    await linkedCard({ pieces: copies([harrier, rover, quarterZip], 3) });

    // The group's count as C shows it, retired off (CLOSET-01), not the
    // rest past five and not the retired pieces C hides.
    const more = await screen.findByRole("link", {
      name: "See all 6 in Outer",
    });
    expect(more).toHaveAttribute("href", "/closet?group=outer");
    // 248: the closing line spans the card under a full-width hairline,
    // in the pink link colour at 700 (R2-CLOSET-03).
    expect(more).toHaveClass(
      "target",
      "flex",
      "w-full",
      "items-center",
      "border-t",
      "border-hairline",
      "font-bold",
      "text-action",
    );
    expect(more).not.toHaveClass("self-start", "text-ink");
    expect(more.previousElementSibling?.tagName).toBe("UL");
    expect(rows()).toHaveLength(5);
  });

  it("counts no retired piece, which C opens without (CLOSET-01)", async () => {
    // Seven pieces, two retired: C on Outer shows five, all in the card.
    await linkedCard({
      pieces: [...copies([harrier, quarterZip], 2), harrier, rover, rover],
    });
    await screen.findByRole("heading", {
      name: "Already in your closet, Outer",
    });
    expect(rows()).toHaveLength(5);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("counts the piece being edited where C files it, while it is in use (CLOSET-01)", async () => {
    // The card leaves the piece being edited out (168.2), but C shows it.
    const five = copies([harrier, quarterZip], 3).slice(0, 5);
    const outer = { category: "top", layer: "outer" } as const;
    await linkedCard({ pieces: five, edited: { ...outer, retired: false } });
    expect(
      await screen.findByRole("link", { name: "See all 6 in Outer" }),
    ).toBeVisible();
  });

  it.each([
    ["retired", { category: "top", layer: "outer", retired: true }],
    [
      "filed in another group",
      { category: "top", layer: "base", retired: false },
    ],
  ] as const)(
    "does not count the piece being edited when it is %s (CLOSET-01)",
    async (_, edited) => {
      const five = copies([harrier, quarterZip], 3).slice(0, 5);
      await linkedCard({ pieces: five, edited });
      await screen.findByRole("heading", {
        name: "Already in your closet, Outer",
      });
      expect(screen.queryByRole("link")).toBeNull();
    },
  );

  it("offers no link under six pieces, where the card shows every one", () => {
    card(
      [harrier, rover, quarterZip, harrier, rover].map((view, index) =>
        itemView({ ...view, item: { ...view.item, id: String(index) } }),
      ),
    );
    expect(rows()).toHaveLength(5);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("says a picked type's plural when the group holds nothing", () => {
    render(
      <AlreadyInCloset
        tempUnit="c"
        category="top"
        type="halfZip"
        group="tops"
        pieces={undefined}
        typed={NOTHING_TYPED}
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Already in your closet, Tops" }),
    ).toBeVisible();
    expect(screen.getByText("No half-zips yet.")).toBeVisible();
  });

  it("links nowhere: a link would lead away from a half-filled form", () => {
    card([harrier, rover, quarterZip]);

    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
