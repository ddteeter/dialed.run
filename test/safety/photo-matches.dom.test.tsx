import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { changedSinceLoaded } from "../../src/lib/seen-revision";
import { describe, expect, it, vi } from "vitest";

import {
  PhotoMatches,
  RemovedMatchLine,
  type DecideMatch,
} from "../../src/modules/safety/review/components/PhotoMatches";
import { RemovalRequests } from "../../src/modules/safety/takedowns/components/RemovalRequests";
import { ReviewQueue } from "../../src/modules/safety/review/components/ReviewQueue";
import type { PhotoMatch } from "../../src/modules/safety/review/photo-matches";
import type { RemovedImage } from "../../src/modules/safety/review/removed-fingerprints";
import type { QueueRow } from "../../src/modules/safety/review/review";
import type { PendingTakedownRequest } from "../../src/modules/safety/takedowns/takedown-requests";
import { renderWithRouter } from "../modules/run-fixtures";
import { drawnText, saidText } from "../modules/spoken-text";
import { sourceTag } from "../ui/bracketed";

/**
 * D-142 (design 146): a Review row about an intimate image lists the
 * photos that match it by fingerprint, from any runner, each named so the
 * operator can act on it.
 */
const KIT = "01JKIT00000000000000000001";
const PHOTO = "01JPHOTO000000000000000001";
const HIDDEN = "01JPHOTO000000000000000002";
// A ULID in Crockford's alphabet, which a garment takedown's input parses.
const GARMENT = "01JGARMENT0000000000000001";

const REMOVED: RemovedImage = {
  keptId: "k-1",
  id: "ph_2m8q",
  kind: "kit",
  handle: "j_runs",
  distance: 3,
  removedAt: Date.UTC(2025, 9, 3, 12) / 1000,
};

const MATCHES: readonly PhotoMatch[] = [
  {
    kind: "kit",
    id: PHOTO,
    entryId: KIT,
    photoKey: "entries/u/k/1",
    isPrivate: false,
    distance: 0,
    ownerId: "u-maya",
    handle: "maya_runs",
  },
  {
    kind: "kit",
    id: HIDDEN,
    entryId: KIT,
    photoKey: "entries/u/k/2",
    isPrivate: true,
    distance: 2,
    ownerId: "u-kim",
    handle: "k_lopes",
  },
  {
    kind: "garment",
    id: GARMENT,
    photoKey: "items/u/i/v1/card.webp",
    itemPhotoKey: "items/u/i/v1",
    distance: 5,
    ownerId: "u-kim",
    handle: undefined,
    isPrivate: false,
  },
];

const part = (name: string) =>
  document.querySelector<HTMLElement>(`[data-part='${CSS.escape(name)}']`);

const tiles = () => [...(part("photo-matches")?.querySelectorAll("li") ?? [])];
const decideOf = (tile: Element | undefined) =>
  within((tile ?? document.body) as HTMLElement).getByRole("button", {
    name: "Decide",
  });

describe("PhotoMatches", () => {
  it("lists each match as an operator's image, named, linking every kit to the Desk's view of it and no garment (#388)", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{ fingerprinted: true, isCutOff: false, matches: MATCHES }}
      />,
    );

    const block = part("photo-matches");
    expect(block).toHaveTextContent(/^Matching photos · any runner · 3/u);
    // Inside a row of Review's h2 list: a heading of its own, one down.
    // The dots are drawn, commas said (#1639 A9).
    const heading = screen.getByRole("heading", {
      level: 3,
      name: "Matching photos, any runner, 3",
    });
    expect(drawnText(heading)).toBe("Matching photos · any runner · 3");
    expect(
      within(heading).getByText("Matching photos · any runner · 3"),
    ).toHaveAttribute("aria-hidden", "true");
    const links = within(block ?? document.body)
      .getAllByRole("link")
      .filter((link) => link.dataset.part !== "match-owner");
    // A private kit too: the Desk's view opens whatever its audience.
    expect(links.map((link) => link.getAttribute("href"))).toStrictEqual([
      `/desk/kit/${KIT}`,
      `/desk/kit/${KIT}`,
    ]);
    expect(links[0]).toHaveClass("target");
    expect(
      screen.getByRole("link", {
        name: `${PHOTO}, 0 bits from the reported photo: open its kit`,
      }),
    ).toBeInTheDocument();
    expect(
      within(block ?? document.body)
        .getAllByRole("img")
        .map((image) => [image.getAttribute("src"), image.getAttribute("alt")]),
    ).toStrictEqual([
      [
        "/desk/review-photo/entries/u/k/1",
        `${PHOTO}, 0 bits from the reported photo: open its kit`,
      ],
      [
        "/desk/review-photo/entries/u/k/2",
        `${HIDDEN}, 2 bits from the reported photo: open its kit`,
      ],
      [
        "/desk/review-photo/items/u/i/v1/card.webp",
        `Garment ${GARMENT}, 5 bits from the reported photo`,
      ],
    ]);
    expect(screen.getByText(PHOTO)).toHaveClass("font-mono");
    expect(screen.getByText(`Garment ${GARMENT}`)).toHaveClass("font-mono");
    // Every tile's photo is the column's 128 square, cropped to fill it.
    for (const image of screen.getAllByRole("img")) {
      expect(image).toHaveClass("h-32", "w-32", "object-cover");
    }
  });

  it("says under each how near it is, whether it is private, and whose (round 39 #71)", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{ fingerprinted: true, isCutOff: false, matches: MATCHES }}
      />,
    );

    const distances = [
      ...document.querySelectorAll<HTMLElement>("[data-part='match-distance']"),
    ];
    expect(distances.map((line) => drawnText(line))).toStrictEqual([
      "same",
      "2 bits · [private]",
      "5 bits",
    ]);
    // The dot is drawn, a comma said (#1639).
    expect(saidText(distances[1])).toBe("2 bits, private");
    for (const line of distances) expect(line).toHaveClass("uppercase");
    const owners = [
      ...document.querySelectorAll<HTMLElement>("[data-part='match-owner']"),
    ];
    expect(owners.map((owner) => owner.textContent)).toStrictEqual([
      "@maya_runs",
      "@k_lopes",
    ]);
    expect(owners.map((owner) => owner.getAttribute("href"))).toStrictEqual([
      "/desk/runners?query=maya_runs&filter=all",
      "/desk/runners?query=k_lopes&filter=all",
    ]);
    // A 44 target that takes a line's height (R55·180), cut at the
    // tile's edge, so it no longer sets the grid's row gap (R2-DESK-11).
    expect(owners[0]).toHaveClass(
      "target",
      "-my-3",
      "py-3",
      "max-w-full",
      "truncate",
      "font-mono",
      "text-mono-xs",
      "underline",
    );
    // In the handle's own case: no uppercase step anywhere in it (G-19).
    expect(owners[0]).not.toHaveClass("uppercase");
    expect(owners[0]?.querySelector(".uppercase")).toBeNull();
    for (const line of distances) {
      expect(line).toHaveClass("text-mono-xs", "text-quiet");
      expect(line.previousElementSibling).toHaveClass(
        "text-mono-xs",
        "text-quiet",
      );
      // Cut at the tile's edge (R2-DESK-11); the photo's alt says it whole.
      expect(line).toHaveClass("min-w-0", "truncate");
      expect(line.previousElementSibling).toHaveClass("min-w-0", "truncate");
      expect(line.previousElementSibling).not.toHaveAttribute("title");
      expect(line.parentElement).toHaveClass("min-w-0", "flex-col");
    }
    // Fixed 128 columns, so a long caption cannot widen its tile.
    expect(distances[0]?.closest("ul")).toHaveClass(
      "grid",
      "grid-cols-[repeat(auto-fill,--spacing(32))]",
      "gap-3",
    );
    expect(distances[0]?.closest("ul")).not.toHaveClass("flex-wrap");
  });

  it("says a bit in the singular", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          isCutOff: false,
          matches: [
            {
              kind: "garment",
              id: GARMENT,
              photoKey: "items/u/i/v1/card.webp",
              itemPhotoKey: "items/u/i/v1",
              distance: 1,
              ownerId: "u-kim",
              handle: undefined,
              isPrivate: false,
            },
          ],
        }}
      />,
    );
    expect(part("match-distance")?.textContent).toBe("1 bit");
  });

  it("says when nothing matches", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{ fingerprinted: true, isCutOff: false, matches: [] }}
      />,
    );
    expect(drawnText(part("photo-matches"))).toBe(
      "Matching photos · any runnerNo matching photos from any runner.",
    );
    expect(
      screen.getByRole("heading", { name: "Matching photos, any runner" }),
    ).toBeInTheDocument();
  });

  it("says when there was nothing to match by, rather than that nothing matched", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{ fingerprinted: false, isCutOff: false, matches: [] }}
      />,
    );
    expect(drawnText(part("photo-matches"))).toBe(
      "Matching photos · any runnerNo fingerprint to match by: the photo is gone, or older than fingerprints.",
    );
  });

  it("renders nothing on a row that does not search", async () => {
    await renderWithRouter(<PhotoMatches found={undefined} />);
    expect(part("photo-matches")).toBeNull();
  });
});

describe("on Review's rows", () => {
  const found = {
    fingerprinted: true,
    isCutOff: false,
    matches: MATCHES.slice(0, 1),
  };

  it("sits on a queue row an intimate report started", async () => {
    const row: QueueRow = {
      id: "01HZZZZZZZZZZZZZZZZZZZZZZZ",
      subjectType: "entry",
      subjectId: KIT,
      source: "reports",
      createdAt: 1_755_000_000,
      openedAt: 1_755_000_000,
      readAt: 1_755_000_000,
      reporterCount: 1,
      reasons: ["intimate"],
      due: "Due in 31h",
      otherPhotos: { photos: [], total: 0, handle: undefined },
      photoMatches: found,
      subject: { photoKeys: [] },
    };
    await renderWithRouter(
      <ReviewQueue
        asOf={0}
        onDecided={vi.fn()}
        queue={[row]}
        resolve={vi.fn()}
        reviewHandle={vi.fn()}
      />,
    );
    expect(part("photo-matches")).toHaveTextContent(
      /^Matching photos · any runner · 1/u,
    );
    // Round 51 · 153: opened from the report, so the kit can go back to it.
    expect(
      screen.getByRole("link", { name: /open its kit$/u }),
    ).toHaveAttribute(
      "href",
      `/desk/kit/${KIT}?from=report&row=01HZZZZZZZZZZZZZZZZZZZZZZZ`,
    );
  });

  it("sits on a removal request whose link is ours", async () => {
    const request: PendingTakedownRequest = {
      id: "01JREQUEST0000000000000001",
      requesterEmail: "sam@example.com",
      signature: "Sam Runner",
      location: `https://dialed.run/feed/entry/${KIT}`,
      description: undefined,
      posterUsername: undefined,
      owner: undefined,
      subject: { subjectType: "entry", subjectId: KIT, entryId: KIT },
      createdAt: 1,
      dueAt: 2,
      due: "Due in 31h",
      holdState: "held",
      requesterOpen: { count: 1, newestAt: 1, readAt: 10 },
      isConfirmed: false,
      hasNetworkKey: true,
      otherPhotos: { photos: [], total: 0, handle: undefined },
      subjectPhotoKey: undefined,
      photoMatches: found,
    };
    await renderWithRouter(
      <RemovalRequests
        onChanged={vi.fn()}
        asOf={0}
        requests={[request]}
        decide={vi.fn()}
        block={vi.fn()}
      />,
    );
    expect(part("photo-matches")).toHaveTextContent(
      /^Matching photos · any runner · 1/u,
    );
    expect(
      within(part("photo-matches") ?? document.body).getByRole("link", {
        name: /open its kit$/u,
      }),
    ).toHaveAttribute(
      "href",
      `/desk/kit/${KIT}?from=request&row=01JREQUEST0000000000000001`,
    );
  });
});

/**
 * D-147 (design 152): a row a fingerprint match started says what the
 * photo is a copy of — the day the image was removed and how near it is.
 */
describe("RemovedMatchLine", () => {
  // Midday UTC, so the day is the same in every zone a test runs in.
  const REMOVED_AT = Date.UTC(2025, 9, 9, 12) / 1000;

  it("says when the image it matches was removed, and how many bits apart", async () => {
    await renderWithRouter(
      <RemovedMatchLine match={{ distance: 3, removedAt: REMOVED_AT }} />,
    );
    const line = part("removed-match");
    expect(line).toHaveTextContent(
      /^A close match to an image removed as intimate on Oct 9, 3 bits apart\.$/u,
    );
    expect(screen.getByText("Oct 9")).toHaveClass("font-mono");
    expect(screen.getByText("3 bits")).toHaveClass("font-mono");
  });

  it("says one bit in the singular", async () => {
    await renderWithRouter(
      <RemovedMatchLine match={{ distance: 1, removedAt: REMOVED_AT }} />,
    );
    expect(part("removed-match")).toHaveTextContent(/, 1 bit apart\.$/u);
  });

  it("calls it the same image at 0 bits, with no distance", async () => {
    await renderWithRouter(
      <RemovedMatchLine match={{ distance: 0, removedAt: REMOVED_AT }} />,
    );
    expect(part("removed-match")).toHaveTextContent(
      /^The same image as one removed as intimate on Oct 9\.$/u,
    );
    expect(screen.getByText("Oct 9")).toHaveClass("font-mono");
  });

  it("renders nothing on any other row", async () => {
    await renderWithRouter(<RemovedMatchLine match={undefined} />);
    expect(part("removed-match")).toBeNull();
  });

  it("sits on a fingerprint row on Review, beside the search for copies", async () => {
    const row: QueueRow = {
      id: "01HZZZZZZZZZZZZZZZZZZZZZZY",
      subjectType: "photo",
      subjectId: PHOTO,
      source: "fingerprint",
      createdAt: 1_755_000_000,
      openedAt: 1_755_000_000,
      readAt: 1_755_000_000,
      reporterCount: 0,
      reasons: [],
      otherPhotos: { photos: [], total: 0, handle: undefined },
      photoMatches: { fingerprinted: true, isCutOff: false, matches: [] },
      removedMatches: [
        { ...REMOVED, distance: 0 },
        { ...REMOVED, keptId: "k-2", id: "ph_far", distance: 6 },
      ],
      subject: { photoKeys: [] },
    };
    await renderWithRouter(
      <ReviewQueue
        asOf={0}
        onDecided={vi.fn()}
        queue={[row]}
        resolve={vi.fn()}
        reviewHandle={vi.fn()}
      />,
    );
    expect(part("removed-match")).toHaveTextContent("The same image");
    expect(part("photo-matches")).not.toBeNull();
    expect(screen.getByText(sourceTag("held on upload"))).toBeVisible();
    // The line names the nearest; the grid has a tile for each.
    expect(
      document.querySelectorAll('[data-part="removed-tile"]'),
    ).toHaveLength(2);
  });
});

/**
 * Round 41 #84 and round 42: in MATCHING PHOTOS, each image removed as
 * intimate within range is an empty frame reading REMOVED, never the image.
 */
describe("a removed image's tile", () => {
  const REMOVED_AT = Date.UTC(2025, 9, 3, 12) / 1000;
  const NONE = { fingerprinted: true, isCutOff: false, matches: [] } as const;

  it("is an empty frame with the photo's id, its distance and day, and its owner", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={NONE}
        removed={[{ ...REMOVED, removedAt: REMOVED_AT }]}
      />,
    );
    const tile = part("removed-tile");
    expect(tile).not.toBeNull();
    // A grid cell its caption cannot widen (R2-DESK-11).
    expect(tile).toHaveClass("min-w-0", "flex-col");
    const inTile = within(tile ?? document.body);
    expect(inTile.getByText("Removed")).toHaveClass("font-mono");
    expect(inTile.getByText("ph_2m8q")).toBeVisible();
    const removedLine = inTile.getByText("3 bits · removed Oct 3");
    expect(removedLine.closest(".font-mono")).not.toBeNull();
    // The dot is drawn, a comma said (#1639).
    expect(drawnText(removedLine.parentElement)).toBe("3 bits · removed Oct 3");
    expect(saidText(removedLine.parentElement)).toBe("3 bits, removed Oct 3");
    expect(inTile.getByRole("link", { name: "@j_runs" })).toHaveAttribute(
      "href",
      expect.stringContaining("/desk/runners"),
    );
    // Never the image, and nothing else opens from it.
    expect(tile?.querySelector("img")).toBeNull();
    expect(inTile.getAllByRole("link")).toHaveLength(1);
    expect(inTile.queryByRole("button")).toBeNull();
  });

  it("names a garment as one, and offers no owner without a handle", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={NONE}
        removed={[
          {
            ...REMOVED,
            kind: "garment",
            id: "g-1",
            handle: undefined,
            distance: 1,
          },
        ]}
      />,
    );
    const inTile = within(part("removed-tile") ?? document.body);
    expect(inTile.getByText("Garment g-1")).toBeVisible();
    expect(inTile.getByText(/^1 bit · removed/u)).toBeVisible();
    expect(inTile.queryByRole("link")).toBeNull();
  });

  it("comes before the matches, counted with them", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{ fingerprinted: true, isCutOff: false, matches: MATCHES }}
        removed={[REMOVED, { ...REMOVED, keptId: "k-2" }]}
      />,
    );
    expect(
      screen.getByText(
        `Matching photos · any runner · ${String(MATCHES.length + 2)}`,
      ),
    ).toBeVisible();
    const tiles = part("photo-matches")?.querySelectorAll("li") ?? [];
    expect(tiles[0]).toHaveAttribute("data-part", "removed-tile");
    expect(tiles[1]).toHaveAttribute("data-part", "removed-tile");
    expect(tiles[2]).not.toHaveAttribute("data-part", "removed-tile");
  });

  it("lists one removed image beside one match, not the empty state", async () => {
    const [first] = MATCHES;
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          isCutOff: false,
          matches: first ? [first] : [],
        }}
        removed={[REMOVED]}
      />,
    );
    expect(
      screen.queryByText("No matching photos from any runner."),
    ).toBeNull();
    expect(part("photo-matches")?.querySelectorAll("li")).toHaveLength(2);
    expect(screen.getByText("Matching photos · any runner · 2")).toBeVisible();
  });

  it("stands in for the empty state when it is all there is", async () => {
    await renderWithRouter(<PhotoMatches found={NONE} removed={[REMOVED]} />);
    expect(
      screen.queryByText("No matching photos from any runner."),
    ).toBeNull();
    expect(screen.getByText("Matching photos · any runner · 1")).toBeVisible();
  });
});

async function chooseReason(user: ReturnType<typeof userEvent.setup>) {
  await user.selectOptions(
    screen.getByRole("combobox", { name: /Why it comes down/u }),
    "it's sexual or explicit",
  );
}

/**
 * R-167 (design 159), as round 42 #89 draws it: a garment found by copy
 * search is taken down from a bar under the grid, opened by its tile's
 * Decide, with a garment row's own bar and no Approve.
 */
describe("a garment match's takedown", () => {
  const GARMENT_MATCH: PhotoMatch = {
    kind: "garment",
    id: GARMENT,
    photoKey: "items/u/i/v1/card.webp",
    itemPhotoKey: "items/u/i/v1",
    distance: 5,
    ownerId: "u-kim",
    handle: "k_lopes",
    isPrivate: false,
  };
  const OTHER_GARMENT = "01JGARMENT0000000000000002";
  const SECOND_MATCH: PhotoMatch = {
    ...GARMENT_MATCH,
    id: OTHER_GARMENT,
    photoKey: "items/u/j/v1/card.webp",
    itemPhotoKey: "items/u/j/v1",
    handle: undefined,
  };
  const found = {
    fingerprinted: true,
    isCutOff: false,
    matches: [...MATCHES.slice(0, 1), GARMENT_MATCH],
  };
  it("offers Decide on a garment tile only, and no bar until it is pressed", async () => {
    await renderWithRouter(<PhotoMatches found={found} decide={vi.fn()} />);

    const [kit, garment] = tiles();
    expect(within(kit ?? document.body).queryByRole("button")).toBeNull();
    const decide = decideOf(garment);
    expect(decide).toHaveClass("target", "underline", "text-ink");
    expect(decide).toHaveAttribute("aria-expanded", "false");
    expect(decide).not.toHaveAttribute("aria-controls");
    expect(part("decide-bar")).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove" })).toBeNull();
  });

  it("opens the bar under the grid, full width, the tile ringed and its link reading Close", async () => {
    const user = userEvent.setup();
    await renderWithRouter(<PhotoMatches found={found} decide={vi.fn()} />);

    const [kit, garment] = tiles();
    await user.click(decideOf(garment));

    const bar = part("decide-bar");
    const close = within(garment ?? document.body).getByRole("button", {
      name: "Close",
    });
    expect(close).toHaveAttribute("aria-expanded", "true");
    expect(close).toHaveAttribute("aria-controls", bar?.id);
    expect(bar?.id).toBe(`decide-${GARMENT}`);
    // Under the grid, not on the tile.
    expect(bar?.previousElementSibling?.tagName).toBe("UL");
    expect(bar).toHaveClass("w-full", "border-t", "border-hairline");
    expect(
      within(bar ?? document.body).getByText(
        `Decide · garment photo · ${GARMENT} · @k_lopes`,
      ),
    ).toHaveClass("font-mono", "text-mono-xs", "uppercase");
    expect(garment).toHaveClass(
      "outline",
      "outline-2",
      "outline-offset-2",
      "outline-ink",
      "min-w-0",
    );
    expect(kit).not.toHaveClass("outline");
    expect(kit).toHaveClass("flex", "min-w-0", "flex-col", "gap-1");
    const actions = within(bar ?? document.body);
    expect(actions.getByRole("button", { name: "Remove" })).toBeVisible();
    expect(
      actions.getByRole("button", { name: "Remove as suspected CSAM" }),
    ).toBeVisible();
    expect(actions.queryByRole("button", { name: "Approve" })).toBeNull();
    // Nor any other reasonless decision: those two are the whole bar.
    expect(actions.getAllByRole("button")).toHaveLength(2);

    await user.click(close);
    expect(part("decide-bar")).toBeNull();
    expect(garment).not.toHaveClass("outline");
    expect(garment).toHaveClass("flex", "flex-col", "gap-1");
    expect(decideOf(garment)).toHaveAttribute("aria-expanded", "false");
  });

  it("keeps one bar open at a time, and leaves the owner out of a kicker with none", async () => {
    const user = userEvent.setup();
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          matches: [GARMENT_MATCH, SECOND_MATCH],
          isCutOff: false,
        }}
        decide={vi.fn()}
      />,
    );

    const [first, second] = tiles();
    await user.click(decideOf(first));
    await user.click(decideOf(second));

    expect(document.querySelectorAll("[data-part='decide-bar']")).toHaveLength(
      1,
    );
    expect(
      screen.getByText(`Decide · garment photo · ${OTHER_GARMENT}`),
    ).toBeVisible();
    expect(first).not.toHaveClass("outline");
    expect(second).toHaveClass("outline");
    expect(decideOf(first)).toBeVisible();
  });

  it("offers nothing where no takedown was handed down", async () => {
    await renderWithRouter(<PhotoMatches found={found} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("removes the garment's photo with the reason; tile and bar leave, the count drops, focus to the next Decide", async () => {
    const user = userEvent.setup();
    const decide = vi
      .fn<DecideMatch>()
      .mockResolvedValue({ outcome: "removed" });
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          matches: [...MATCHES.slice(0, 1), GARMENT_MATCH, SECOND_MATCH],
          isCutOff: false,
        }}
        decide={decide}
      />,
    );
    expect(part("photo-matches")).toHaveTextContent(
      /^Matching photos · any runner · 3/u,
    );

    await user.click(decideOf(tiles()[1]));
    await chooseReason(user);
    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(decide).toHaveBeenCalledExactlyOnceWith({
      data: {
        itemId: GARMENT,
        action: "remove",
        reason: "explicit",
        photoKey: GARMENT_MATCH.itemPhotoKey,
      },
    });
    await waitFor(() => {
      expect(screen.queryByText(`Garment ${GARMENT}`)).toBeNull();
    });
    expect(part("decide-bar")).toBeNull();
    expect(part("photo-matches")).toHaveTextContent(
      /^Matching photos · any runner · 2/u,
    );
    expect(screen.getByText(PHOTO)).toBeVisible();
    expect(decideOf(tiles()[1])).toHaveFocus();
  });

  it("says the photo changed since the page loaded, and keeps the tile, when its owner replaced it (#1406)", async () => {
    const user = userEvent.setup();
    const decide = vi.fn<DecideMatch>().mockRejectedValue(changedSinceLoaded());
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          matches: [GARMENT_MATCH],
          isCutOff: false,
        }}
        decide={decide}
      />,
    );

    await user.click(decideOf(tiles()[0]));
    await chooseReason(user);
    await user.click(screen.getByRole("button", { name: "Remove" }));

    expect(
      await screen.findAllByText("This changed since the page loaded."),
    ).not.toHaveLength(0);
    expect(part("decide-bar")).not.toBeNull();
    expect(tiles()).toHaveLength(1);
  });

  it("hands focus back to the garment before when the last one is decided", async () => {
    const user = userEvent.setup();
    const decide = vi
      .fn<DecideMatch>()
      .mockResolvedValue({ outcome: "removed" });
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          matches: [GARMENT_MATCH, SECOND_MATCH],
          isCutOff: false,
        }}
        decide={decide}
      />,
    );

    await user.click(decideOf(tiles()[1]));
    await chooseReason(user);
    await user.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(tiles()).toHaveLength(1);
    });
    expect(decideOf(tiles()[0])).toHaveFocus();
  });

  it("puts focus on the MATCHING PHOTOS kicker once no garment tile is left", async () => {
    const user = userEvent.setup();
    const decide = vi
      .fn<DecideMatch>()
      .mockResolvedValue({ outcome: "removed" });
    await renderWithRouter(<PhotoMatches found={found} decide={decide} />);
    const kicker = screen.getByRole("heading", {
      name: "Matching photos, any runner, 2",
    });
    expect(kicker).toHaveAttribute("tabindex", "-1");
    expect(kicker).not.toHaveFocus();

    await user.click(decideOf(tiles()[1]));
    await chooseReason(user);
    await user.click(screen.getByRole("button", { name: "Remove" }));

    await waitFor(() => {
      expect(kicker).toHaveFocus();
    });
    expect(kicker).toHaveAccessibleName("Matching photos, any runner, 1");
    expect(tiles()).toHaveLength(1);
  });

  it("asks again before a quarantine, naming the garment photo and its owner", async () => {
    const user = userEvent.setup();
    const decide = vi
      .fn<DecideMatch>()
      .mockResolvedValue({ outcome: "removed" });
    await renderWithRouter(<PhotoMatches found={found} decide={decide} />);

    await user.click(decideOf(tiles()[1]));
    await chooseReason(user);
    await user.click(
      screen.getByRole("button", { name: "Remove as suspected CSAM" }),
    );

    expect(decide).not.toHaveBeenCalled();
    expect(
      screen.getByText(
        "Remove this garment photo everywhere and keep the evidence for the report?",
      ),
    ).toBeVisible();
    expect(screen.getByText(/@k_lopes's account stays open\./u)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove and report" }));

    expect(decide).toHaveBeenCalledExactlyOnceWith({
      data: {
        itemId: GARMENT,
        action: "quarantine",
        reason: "explicit",
        photoKey: GARMENT_MATCH.itemPhotoKey,
      },
    });
  });

  it("is handed down to Review's rows and removal requests", async () => {
    const decide = vi.fn<DecideMatch>();
    const matches = {
      fingerprinted: true,
      isCutOff: false,
      matches: [GARMENT_MATCH],
    };
    const row: QueueRow = {
      id: "01HZZZZZZZZZZZZZZZZZZZZZZX",
      subjectType: "entry",
      subjectId: KIT,
      source: "reports",
      createdAt: 1_755_000_000,
      openedAt: 1_755_000_000,
      readAt: 1_755_000_000,
      reporterCount: 1,
      reasons: ["intimate"],
      otherPhotos: { photos: [], total: 0, handle: undefined },
      photoMatches: matches,
      subject: { photoKeys: [] },
    };
    const request: PendingTakedownRequest = {
      id: "01JREQUEST0000000000000002",
      requesterEmail: "sam@example.com",
      signature: "Sam Runner",
      location: `https://dialed.run/feed/entry/${KIT}`,
      description: undefined,
      posterUsername: undefined,
      owner: undefined,
      subject: { subjectType: "entry", subjectId: KIT, entryId: KIT },
      createdAt: 1,
      dueAt: 2,
      due: "Due in 31h",
      holdState: "held",
      requesterOpen: { count: 1, newestAt: 1, readAt: 10 },
      isConfirmed: false,
      hasNetworkKey: true,
      otherPhotos: { photos: [], total: 0, handle: undefined },
      subjectPhotoKey: undefined,
      photoMatches: matches,
    };
    await renderWithRouter(
      <>
        <RemovalRequests
          onChanged={vi.fn()}
          asOf={0}
          requests={[request]}
          decide={vi.fn()}
          block={vi.fn()}
          decideMatch={decide}
        />
        <ReviewQueue
          asOf={0}
          onDecided={vi.fn()}
          queue={[row]}
          resolve={vi.fn()}
          reviewHandle={vi.fn()}
          decideMatch={decide}
        />
      </>,
    );

    const blocks = [
      ...document.querySelectorAll<HTMLElement>("[data-part='photo-matches']"),
    ];
    expect(blocks).toHaveLength(2);
    for (const block of blocks) {
      expect(
        within(block).getByRole("button", { name: "Decide" }),
      ).toBeVisible();
    }
  });
});

/**
`count` kit matches, each a different runner's, or all one runner's.
*/
function matchesFrom(count: number, runners: number): PhotoMatch[] {
  return Array.from({ length: count }, (_, index) => ({
    kind: "kit" as const,
    id: `ph-${String(index)}`,
    entryId: KIT,
    photoKey: `entries/u/k/${String(index)}`,
    isPrivate: false,
    distance: 1,
    ownerId: `u-${String(index % runners)}`,
    handle: undefined,
  }));
}

describe("a list cut off, and a picture many runners share (design 164)", () => {
  it("counts a list cut off at the limit as a floor", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          isCutOff: true,
          matches: matchesFrom(12, 1),
        }}
      />,
    );
    expect(part("photo-matches")).toHaveTextContent(
      "Matching photos · any runner · 12+",
    );
  });

  it("says nothing of runners up to three", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          isCutOff: false,
          matches: matchesFrom(6, 3),
        }}
      />,
    );
    expect(part("photo-matches")).toHaveTextContent(
      "Matching photos · any runner · 6",
    );
    expect(part("many-runners")).toBeNull();
  });

  it("warns above the matches when more than three runners' photos match", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          isCutOff: false,
          matches: matchesFrom(4, 4),
        }}
      />,
    );
    const warning = part("many-runners");
    expect(warning?.textContent).toBe(
      "Photos from 4 runners matchA picture this common may not be one person's. Removed as intimate, it would hold every later upload that looks like it.",
    );
    expect(screen.getByText("Photos from 4 runners match")).toHaveClass(
      "text-hiviz-text",
    );
    expect(warning?.nextElementSibling?.tagName).toBe("UL");
  });

  it("counts runners as a floor when the search stopped short (round 45 #102)", async () => {
    await renderWithRouter(
      <PhotoMatches
        found={{
          fingerprinted: true,
          isCutOff: true,
          matches: matchesFrom(5, 5),
        }}
      />,
    );
    expect(
      screen.getByText("Photos from 5+ runners match"),
    ).toBeInTheDocument();
  });
});
