import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import { EntryDetail } from "../../src/modules/feed/entries/components/EntryDetail";
import { INK_HOVER_CLASS, QUIET_PILL } from "../../src/ui";
import {
  COPY_HOLD_MS,
  LINK_COPIED,
  LINK_NOT_COPIED,
  PUBLIC_KIT_LINE,
  publicKitUrl,
} from "../../src/modules/feed/entries/components/OwnerAudience";
import { NoticeBand } from "../../src/modules/safety/notices/components/NoticeBand";
import type { SetUsefulFn } from "../../src/modules/feed/entries/components/useful-reaction";
import type { entryDetailForViewer } from "../../src/modules/feed/entries/entries";
import { pointConditions } from "../feed/conditions-fixture";
import {
  expectBellEnding,
  MILES,
  renderFeedScreen,
  unconfirmed,
  withBell,
} from "./feed-fixtures";
import { useUnconfirmedRefusal } from "../../src/ui/unconfirmed-refusal";
import { bracketed } from "../ui/bracketed";
import { expectTheColumn } from "../ui/the-column";
import { drawnText, saidText } from "./spoken-text";

type Entry = NonNullable<Awaited<ReturnType<typeof entryDetailForViewer>>>;
type Item = Entry["items"][number];

/**
 * Screen D, as round 22 draws it "when it isn't full": the run strip is
 * the one part every entry has, and everything else is present or absent,
 * never a placeholder.
 */
const OWNER = "01USER";

// The day after the fixture's run.
const IN_2025 = Date.UTC(2025, 7, 13) / 1000;

function entry(overrides: Partial<Entry> = {}): Entry {
  return {
    id: "01ENTRY",
    userId: OWNER,
    authorUsername: "mark_t",
    runnerZone: undefined,
    runId: "01RUN",
    distanceM: 5 * 1609.34,
    durationS: 2600,
    // Tue Aug 12 2025, 06:30 UTC.
    startedAt: Date.UTC(2025, 7, 12, 6, 30) / 1000,
    indoor: false,
    deviceName: undefined,
    verdict: undefined,
    audience: "runners",
    createdAt: 1_755_000_000,
    items: [],
    photoKeys: [],
    tags: [],
    usefulCount: 0,
    conditions: undefined,
    underReview: false,
    effort: undefined,
    revision: undefined,
    viewerHasReacted: false,
    ...overrides,
  };
}

function item(overrides: Partial<Item> = {}): Item {
  return {
    itemId: "01ITEM",
    name: "Houdini",
    brand: "Patagonia",
    category: "top",
    layer: "outer",
    flag: undefined,
    url: undefined,
    ...overrides,
  };
}

const nothing = () => Promise.resolve();
const marked: SetUsefulFn = () =>
  Promise.resolve({ status: "set", useful: true, count: 1 });

/**
 * A stand-in for safety's control, refused as the server refuses an
 * unconfirmed reporter: it reaches the root's answer, as the real one's
 * form does (D-113).
 */
function RefusedReport() {
  const ask = useUnconfirmedRefusal();
  return (
    <button
      type="button"
      onClick={() => {
        ask?.("report");
      }}
    >
      Report this kit
    </button>
  );
}

function detail({
  overrides = {},
  options = {},
}: {
  overrides?: Partial<Entry>;
  options?: {
    viewerId?: string | undefined;
    shouldPrompt?: boolean;
    recordPrompted?: () => Promise<unknown>;
    setUseful?: SetUsefulFn;
    report?: boolean;
    piecesSaved?: boolean;
    now?: number;
  };
} = {}) {
  return (
    <EntryDetail
      noticeBand={NoticeBand}
      deletePhoto={() => Promise.resolve()}
      units={MILES}
      now={options.now ?? IN_2025}
      entry={entry(overrides)}
      viewerId={"viewerId" in options ? options.viewerId : "01STRANGER"}
      shouldPromptVerdict={options.shouldPrompt ?? false}
      piecesSaved={options.piecesSaved}
      recordPrompted={options.recordPrompted ?? nothing}
      setUseful={options.setUseful ?? marked}
      reportAffordance={
        options.report === false ? undefined : <RefusedReport />
      }
    />
  );
}

function part(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(
    `[data-part="${CSS.escape(name)}"]`,
  );
}

function partsInOrder(): string[] {
  return [
    ...document.querySelectorAll<HTMLElement>(
      '[data-part]:not([data-part="failure-band"])',
    ),
  ]
    .map((element) => element.dataset.part ?? "")
    .filter((name) => name !== "verdict-badge");
}

/**
The kit list, whose rules R58·284 is about.
*/
function kitRule(): HTMLUListElement | null | undefined {
  return part("kit")?.querySelector("ul");
}

/**
 * D's route, its search changing under a mounted screen: back from a
 * save to the entry already on the page.
 */
function ArrivedSaved() {
  const [isSaved, setSaved] = useState(false);
  return (
    <>
      {detail({
        overrides: { items: [item()] },
        options: { viewerId: OWNER, piecesSaved: isSaved },
      })}
      <button
        type="button"
        onClick={() => {
          setSaved(true);
        }}
      >
        Arrive saved
      </button>
    </>
  );
}

describe("EntryDetail: Garmin's credit (G1)", () => {
  it("is the first line under the title on a Garmin run", async () => {
    await renderFeedScreen(detail({ overrides: { deviceName: "Garmin" } }));
    expectTheColumn();
    const credit = part("garmin-attribution");
    expect(credit).toHaveTextContent(/^Garmin$/u);
    expect(credit?.previousElementSibling).toContainElement(
      document.querySelector("h1"),
    );
  });

  it("is not there for any other run", async () => {
    await renderFeedScreen(detail({ overrides: {} }));
    expect(part("garmin-attribution")).toBeNull();
  });
});

describe("EntryDetail: the order, and what a sparse entry leaves out", () => {
  it("is photo pager, strip, kit, tags, Useful, Report on a full entry", async () => {
    // No note: the caption is cut for v1 (D-167).
    await renderFeedScreen(
      detail({
        overrides: {
          photoKeys: ["a.jpg"],
          items: [item()],
          tags: ["hands_cold"],
          verdict: 1,
        },
      }),
    );

    expect(partsInOrder()).toStrictEqual([
      "photo-pager",
      "photo",
      "photo-slot",
      "run-strip",
      "kit",
      "tags",
      "reactions",
      "report",
    ]);
  });

  it("is the strip and Useful alone with nothing else — no placeholders", async () => {
    await renderFeedScreen(
      detail({ overrides: {}, options: { report: false } }),
    );

    expect(partsInOrder()).toStrictEqual(["run-strip", "reactions"]);
    expect(document.querySelector("img")).toBeNull();
  });
});

describe("EntryDetail: the heading", () => {
  it("is Your run to its author", async () => {
    await renderFeedScreen(
      detail({ overrides: {}, options: { viewerId: OWNER } }),
    );
    expect(screen.getByRole("heading", { name: "Your run" })).toBeVisible();
  });

  it("is the author's name to anyone else, heard as their run", async () => {
    await renderFeedScreen(detail());
    // Drawn "@mark_t", heard "@mark_t’s run", so it is not their
    // profile's h1 again (#1633 A54).
    const heading = screen.getByRole("heading", { name: "@mark_t’s run" });
    expect(heading).toBeVisible();
    expect(drawnText(heading)).toBe("@mark_t");
  });

  it("falls back to A runner, and never calls a signed-out viewer the author", async () => {
    await renderFeedScreen(
      detail({
        overrides: { authorUsername: undefined },
        options: { viewerId: undefined },
      }),
    );
    const heading = screen.getByRole("heading", { name: "A runner’s run" });
    expect(drawnText(heading)).toBe("A runner");
  });

  it("goes back to the feed from the header's own slot", async () => {
    // Under /feed, where the router would call a prefix match current.
    await renderFeedScreen(detail(), "/feed/entry/01ENTRY");
    const back = screen.getByRole("link", { name: "Back to feed" });
    expect(back).toHaveAttribute("href", "/feed");
    expect(back).not.toHaveAttribute("aria-current");
  });
});

describe("EntryDetail: the run strip", () => {
  it("says when, how far and how fast, all measured", async () => {
    await renderFeedScreen(detail());

    const strip = part("run-strip");
    expect(drawnText(strip)).toBe("Tue Aug 12 · 6:30 AM5.0mi8:40 /mi");
    // The dot is drawn, the comma said (#1639 A10).
    expect(saidText(strip)).toBe(
      "Tue Aug 12, 6:30 AM5.0 miles8 minutes 40 seconds per mile",
    );
    expect(screen.getByText("Tue Aug 12 · 6:30 AM")).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    // The distance is drawn "5.0mi" and said "5.0 miles" (round 52 #158).
    const distance = screen.getByText("5.0mi");
    expect(distance.parentElement).toHaveClass("font-mono", "text-mono-lg");
    expect(distance).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("5.0 miles")).toHaveClass("sr-only");
    // The pace is drawn as the board draws it and said in words: "8:40
    // /mi" reads as "eight forty slash m i".
    const pace = screen.getByText("8:40 /mi");
    expect(pace).toHaveAttribute("aria-hidden", "true");
    expect(pace.parentElement).toHaveClass("font-mono", "text-quiet");
    expect(screen.getByText("8 minutes 40 seconds per mile")).toHaveClass(
      "sr-only",
    );
  });

  it("has the year of a run of another year, drawn and said (Round 74 #442)", async () => {
    await renderFeedScreen(
      detail({ options: { now: Date.UTC(2026, 0, 1) / 1000 } }),
    );

    const strip = part("run-strip");
    expect(drawnText(strip)).toBe("Tue Aug 12, 2025 · 6:30 AM5.0mi8:40 /mi");
    expect(saidText(strip)).toMatch(/^Tue Aug 12, 2025, 6:30 AM5\.0 miles/u);
  });

  it("reads a run with no zone of its own in its runner's (#925)", async () => {
    // 6:30 UTC on Tue Aug 12 is 1:30 AM there in Chicago.
    await renderFeedScreen(
      detail({
        overrides: {
          indoor: true,
          conditions: undefined,
          runnerZone: "America/Chicago",
        },
      }),
    );
    expect(part("run-strip")).toHaveTextContent(/^Tue Aug 12 · 1:30 AM/u);
  });

  it("reads it in its observed zone over its runner's", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          conditions: {
            ...pointConditions({ tempC: 8, feelsLikeC: 6, condition: "Wind" }),
            timeZone: "Asia/Tokyo",
          },
          runnerZone: "America/Chicago",
        },
      }),
    );
    expect(part("run-strip")).toHaveTextContent(/^Tue Aug 12 · 3:30 PM/u);
  });

  it("leaves pace out of a run with no distance — no empty cell for it", async () => {
    await renderFeedScreen(detail({ overrides: { distanceM: 0 } }));
    expect(part("run-strip")).not.toHaveTextContent("/mi");
    expect(
      screen.getByText("0.0mi").parentElement?.parentElement?.children,
    ).toHaveLength(1);
  });

  it("carries the badge when there is a verdict, and loses it when there is none", async () => {
    await renderFeedScreen(detail({ overrides: { verdict: -1 } }));
    const badge = part("run-strip")?.querySelector(
      '[data-part="verdict-badge"]',
    );
    expect(badge).toHaveTextContent("A bit cold");
    // The T2 chip, cold pink, as /kit draws it: no outlined pill
    // (Round 62 · 361.5).
    expect(badge).toHaveClass("bg-action", "text-accent-ink");
    expect(badge).not.toHaveClass("border-ink");
  });

  it("has no badge on an entry nobody judged", async () => {
    await renderFeedScreen(detail());
    expect(part("verdict-badge")).toBeNull();
  });

  it("gives the conditions in teal, in the run's own zone", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          conditions: {
            ...pointConditions({ tempC: 8, feelsLikeC: 6, condition: "Wind" }),
            timeZone: "America/Chicago",
          },
        },
      }),
    );

    const reading = screen.getByText("46° · Wind");
    expect(reading.parentElement).toHaveClass("text-dialed-text");
    expect(reading).toHaveAttribute("aria-hidden", "true");
    expect(reading.nextElementSibling).toHaveTextContent("46 degrees, Wind");
    expect(screen.getByText("Tue Aug 12 · 1:30 AM")).toBeVisible();
  });

  it("says Indoor when the run was, and nothing when it just has no weather", async () => {
    await renderFeedScreen(detail({ overrides: { indoor: true } }));
    expect(screen.getByText("Indoor")).toHaveClass("text-muted");
  });

  it("says nothing at all about conditions it does not have", async () => {
    await renderFeedScreen(detail());
    expect(part("run-strip")?.children).toHaveLength(2);
    expect(credit()).toBeNull();
  });

  it("credits Visual Crossing in the strip, under its reading (FEED-8)", async () => {
    await renderFeedScreen(
      detail({
        overrides: { conditions: pointConditions({ tempC: 8, feelsLikeC: 6 }) },
      }),
    );

    expect(part("run-strip")).toContainElement(credit());
    expect(credit()).toHaveAttribute("href", "https://www.visualcrossing.com/");
  });

  it("credits nobody for a band the runner set", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          conditions: {
            ...pointConditions({ tempC: 8, feelsLikeC: 6 }),
            source: "manual",
          },
        },
      }),
    );
    expect(screen.getByText("46° · clear")).toBeVisible();
    expect(credit()).toBeNull();
  });
});

const credit = () =>
  screen.queryByRole("link", {
    name: "Weather data provided by Visual Crossing",
  });

describe("EntryDetail: the owner's verdict prompt", () => {
  it("takes the badge's place, directly under the strip, and opens A3", async () => {
    await renderFeedScreen(
      detail({
        options: { viewerId: OWNER, shouldPrompt: true },
      }),
    );

    const prompt = screen.getByRole("link", { name: /didn’t log a verdict/u });
    expect(prompt).toHaveAttribute("href", "/feed/verdict/01ENTRY");
    expect(prompt).toHaveAttribute("data-part", "verdict-prompt");
    expect(prompt).toHaveTextContent(
      "You didn’t log a verdict for this run. Add one?Did it work?",
    );
    expect(prompt).toHaveClass(
      "group",
      "bg-dialed-tint",
      "border-teal",
      "rounded-none",
    );
    // Its pill is the link's button, and tints when the link is hovered or
    // pressed (#450).
    expect(within(prompt).getByText("Did it work?")).toHaveClass(
      "bg-ink",
      "group-hover:bg-ink-hover",
      "group-active:bg-ink-hover",
    );
    expect(part("run-strip")?.nextElementSibling).toBe(prompt);
    // In the badge's place: not both.
    expect(part("verdict-badge")).toBeNull();
  });

  it("is absent when the entry is not owed one", async () => {
    await renderFeedScreen(detail());
    expect(part("verdict-prompt")).toBeNull();
  });

  it("keeps asking on this visit once it has asked, until there is a verdict (#2276)", async () => {
    // Showing it spends it, so the page read again says it is not owed.
    const user = userEvent.setup();
    const reads = [
      { shouldPrompt: true, overrides: {} },
      { shouldPrompt: false, overrides: {} },
      { shouldPrompt: false, overrides: { id: "01OTHER" } },
      { shouldPrompt: true, overrides: { id: "01OTHER" } },
      { shouldPrompt: false, overrides: { id: "01OTHER", verdict: 0 } },
    ];
    function Visit() {
      const [read, setRead] = useState(0);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setRead(read + 1);
            }}
          >
            Read again
          </button>
          {detail({
            overrides: reads[read]?.overrides ?? {},
            options: {
              viewerId: OWNER,
              shouldPrompt: reads[read]?.shouldPrompt ?? false,
            },
          })}
        </>
      );
    }
    await renderFeedScreen(<Visit />);
    const readAgain = screen.getByRole("button", { name: "Read again" });
    expect(part("verdict-prompt")).not.toBeNull();

    await user.click(readAgain);
    expect(part("verdict-prompt")).not.toBeNull();
    expect(part("verdict-badge")).toBeNull();

    // Another entry on the same page is asked about only if it is owed.
    await user.click(readAgain);
    expect(part("verdict-prompt")).toBeNull();
    await user.click(readAgain);
    expect(part("verdict-prompt")).toHaveAttribute(
      "href",
      "/feed/verdict/01OTHER",
    );

    // Judged: there is nothing left to ask.
    await user.click(readAgain);
    expect(part("verdict-prompt")).toBeNull();
    expect(part("verdict-badge")).not.toBeNull();
  });

  it("spends the once-only budget by showing, once, and only when shown", async () => {
    const user = userEvent.setup();
    const recordPrompted = vi.fn(() => Promise.resolve());

    function LatePrompt() {
      const [prompt, setPrompt] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setPrompt(true);
            }}
          >
            The prompt arrives
          </button>
          {detail({
            overrides: {},
            options: { shouldPrompt: prompt, recordPrompted },
          })}
        </>
      );
    }

    await renderFeedScreen(<LatePrompt />);
    expect(recordPrompted).not.toHaveBeenCalled();

    await user.click(
      screen.getByRole("button", { name: "The prompt arrives" }),
    );
    await waitFor(() => {
      expect(recordPrompted).toHaveBeenCalledWith({
        data: { entryId: "01ENTRY" },
      });
    });
    // A re-render with nothing relevant changed spends nothing more.
    await user.click(screen.getByRole("button", { name: /Useful/u }));
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Useful/u })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
    expect(recordPrompted).toHaveBeenCalledTimes(1);
  });
});

/**
 * D after the delete: the loader's page drops the photo a turn later,
 * as `router.invalidate` brings it.
 */
function AfterDelete({
  initial = ["e/01/a", "e/01/b"],
}: Readonly<{ initial?: string[] }>) {
  const [photoKeys, setPhotoKeys] = useState(initial);
  return (
    <EntryDetail
      noticeBand={NoticeBand}
      deletePhoto={({ data }) => {
        setTimeout(() => {
          setPhotoKeys((keys) =>
            keys.filter((key) => !key.endsWith(data.photoId)),
          );
        });
        return Promise.resolve();
      }}
      units={MILES}
      now={IN_2025}
      entry={entry({ photoKeys })}
      viewerId={OWNER}
      shouldPromptVerdict={false}
      recordPrompted={nothing}
      setUseful={marked}
    />
  );
}

describe("EntryDetail: the photos", () => {
  it("pages them one at a time, each with its own counter", async () => {
    await renderFeedScreen(
      detail({ overrides: { photoKeys: ["a.jpg", "b.jpg"] } }),
    );

    const pager = part("photo");
    expect(pager).toHaveClass("snap-x", "snap-mandatory", "overflow-x-auto");
    const images = [...document.querySelectorAll("img")];
    expect(images.map((image) => image.getAttribute("src"))).toStrictEqual([
      "/feed/photo/a.jpg",
      "/feed/photo/b.jpg",
    ]);
    expect(screen.getByText("1 / 2")).toHaveClass("font-mono");
    expect(screen.getByText("2 / 2")).toBeVisible();
    // Each photo is a list item, so a reader already hears "1 of 2": the
    // counter is drawn only (#1124).
    const counters = document.querySelectorAll('[data-part="photo-counter"]');
    expect(counters).toHaveLength(2);
    for (const counter of counters) {
      expect(counter).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("gives a lone photo no counter (round 35 #53c)", async () => {
    await renderFeedScreen(detail({ overrides: { photoKeys: ["a.jpg"] } }));

    expect(document.querySelectorAll("img")).toHaveLength(1);
    expect(screen.queryByText(/\d \/ \d/u)).toBeNull();
  });

  it("puts each photo's delete on that photo, top right, for the owner only (round 27 #26)", async () => {
    await renderFeedScreen(
      detail({
        overrides: { photoKeys: ["a.jpg", "b.jpg"] },
        options: { viewerId: OWNER },
      }),
    );

    const photos = [...document.querySelectorAll("li")];
    expect(
      photos.map((photo) =>
        within(photo).getByRole("button").getAttribute("aria-label"),
      ),
    ).toStrictEqual(["Delete photo 1", "Delete photo 2"]);
    expect(within(photos[0] ?? document.body).getByRole("button")).toHaveClass(
      "absolute",
      "top-2",
      "right-2",
      "size-11",
    );
  });

  it("says a photo's delete in its own region, and lands on the photo left (#1633 A3)", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(<AfterDelete />);

    await user.click(screen.getByRole("button", { name: "Delete photo 1" }));
    await user.click(screen.getByRole("button", { name: "Delete photo" }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Delete photo 1" }),
      ).toHaveFocus();
    });
    expect(document.querySelectorAll("img")).toHaveLength(1);
    // One region, the screen's, after the kit (#1639 A11): the sheet's
    // left with its photo.
    const [region, ...others] = screen.getAllByRole("status");
    expect(others).toHaveLength(0);
    expect(region).toHaveTextContent(/^Photo deleted\.$/u);
    // Heard, not drawn.
    expect(screen.getByText("Photo deleted.")).toHaveClass("sr-only");
  });

  it("lands on the h1 once the last photo is deleted, and says so (#1633 A3)", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(<AfterDelete initial={["e/01/a"]} />);

    await user.click(screen.getByRole("button", { name: "Delete photo 1" }));
    await user.click(screen.getByRole("button", { name: "Delete photo" }));

    const heading = screen.getByRole("heading", { level: 1 });
    await waitFor(() => {
      expect(document.activeElement).toBe(heading);
    });
    expect(document.querySelectorAll("img")).toHaveLength(0);
    expect(screen.getByRole("status")).toHaveTextContent(/^Photo deleted\.$/u);
    // Focusable from script only: Tab does not stop on it.
    expect(heading).toHaveAttribute("tabindex", "-1");
    expect(heading).toHaveTextContent(/^Your run$/u);
  });

  it("offers a stranger no photo delete", async () => {
    await renderFeedScreen(
      detail({ overrides: { photoKeys: ["a.jpg", "b.jpg"] } }),
    );
    expect(screen.queryByRole("button", { name: /Delete photo/u })).toBeNull();
  });
});

describe("EntryDetail: the note, the kit and the tags", () => {
  it("lists the kit, brand first where there is one", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          items: [
            item(),
            item({ itemId: "01B", brand: undefined, name: "L/S crew" }),
          ],
        },
      }),
    );

    const rows = part("kit")?.querySelectorAll("li") ?? [];
    expect([...rows].map((row) => row.textContent)).toStrictEqual([
      "Patagonia Houdini",
      "L/S crew[Generic]",
    ]);
    // A heading, drawn as the mono label it was, so moving by heading
    // reaches the kit: D had only its h1 (#1127).
    const kit = screen.getByRole("heading", { level: 2, name: "Kit" });
    expect(kit).toHaveClass("m-0", "text-muted");
    expect(kit.firstElementChild).toHaveClass("font-mono", "text-mono-xs");
    expect(kit.parentElement).toBe(part("kit"));
  });

  it("links a piece to its shop with the site beside it, as /kit does (round 43 #96)", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          items: [
            item({ url: "https://www.patagonia.com/houdini" }),
            item({
              itemId: "01B",
              brand: undefined,
              name: "L/S crew",
              url: "https://janji.com/crew",
            }),
            item({ itemId: "01C", name: "Capilene" }),
          ],
        },
      }),
    );

    const link = screen.getByRole("link", { name: "Patagonia Houdini" });
    // Through /out, which opens the piece's stored link (#1680).
    expect(link).toHaveAttribute("href", "/out/g_01ITEM?d=patagonia.com");
    expect(link).toHaveAttribute("rel", "ugc nofollow");
    expect(screen.getByText("patagonia.com")).toBeInTheDocument();
    // A generic piece keeps its mark beside its link.
    expect(screen.getByRole("link", { name: "L/S crew" })).toBeInTheDocument();
    expect(screen.getByText(bracketed("Generic"))).toBeInTheDocument();
    // No link, no anchor.
    expect(
      screen.queryByRole("link", { name: "Patagonia Capilene" }),
    ).toBeNull();
  });

  it("marks a generic piece [GENERIC], and only that one", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          items: [
            item({ itemId: "01A", brand: undefined, name: "Tights" }),
            item({ itemId: "01B" }),
          ],
        },
      }),
    );

    expect(screen.getAllByText(bracketed("Generic"))).toHaveLength(1);
    expect(screen.getByText(bracketed("Generic"))).toHaveClass(
      "font-mono",
      "text-label",
    );
    // The brackets are drawn, not said (D-150).
    expect(drawnOnly(bracketed("Generic"))).toStrictEqual(["[", "]"]);
  });

  it("puts a flag at the row's end, in words, and Fine shows nothing", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          items: [
            item({ itemId: "01A", flag: "too_much" }),
            item({ itemId: "01B", name: "Gloves", flag: "not_enough" }),
            item({ itemId: "01C", name: "Tights" }),
          ],
        },
      }),
    );

    expect(screen.getByText(bracketed("Too much"))).toHaveClass(
      "font-mono",
      "font-semibold",
    );
    expect(screen.getByText(bracketed("Not enough"))).toBeVisible();
    expect(drawnOnly(bracketed("Too much"))).toStrictEqual(["[", "]"]);
    expect(drawnOnly(bracketed("Not enough"))).toStrictEqual(["[", "]"]);
    const rows = part("kit")?.querySelectorAll("li") ?? [];
    expect(rows[2]).toHaveTextContent(/^Patagonia Tights$/u);
    // Fine: the row's end holds nothing.
    expect(rows[2]?.children[1]).toBeEmptyDOMElement();
  });

  it("drops the kit list's closing rule when YOURS follows, and only then (R58·284)", async () => {
    const items = [item({ itemId: "01A" })];
    const own = await renderFeedScreen(
      detail({ overrides: { items }, options: { viewerId: OWNER } }),
    );
    // Your own entry, no tags: YOURS is next, and its rule is the one.
    expect(kitRule()).toHaveClass("border-t", "border-hairline");
    expect(kitRule()).not.toHaveClass("border-y");
    own.unmount();

    // Tags between them: the list closes as usual.
    const tagged = await renderFeedScreen(
      detail({
        overrides: { items, tags: ["hands_cold"] },
        options: { viewerId: OWNER },
      }),
    );
    expect(kitRule()).toHaveClass("border-y");
    tagged.unmount();

    // Someone else's entry: Useful and Report follow, not YOURS.
    await renderFeedScreen(detail({ overrides: { items } }));
    expect(kitRule()).toHaveClass("border-y");
  });

  it("rules the kit as the public kit does, the type word at the right (R55·212)", async () => {
    await renderFeedScreen(
      detail({
        overrides: {
          items: [
            item({ itemId: "01A", kind: "Jacket", flag: "too_much" }),
            item({ itemId: "01B", name: "Gloves", kind: "Gloves" }),
            item({ itemId: "01C", name: "Gone" }),
          ],
        },
      }),
    );
    const list = part("kit")?.querySelector("ul");
    expect(list).toHaveClass(
      "flex",
      "flex-col",
      "divide-y",
      "divide-hairline",
      "border-y",
      "border-hairline",
    );
    expect(list).not.toHaveClass("gap-2");
    const rows = [...(list?.querySelectorAll("li") ?? [])];
    for (const row of rows) {
      expect(row).toHaveClass(
        "flex",
        "items-baseline",
        "justify-between",
        "gap-3",
        "py-2",
        "text-body",
      );
      expect(row.firstElementChild).toHaveClass("min-w-0");
      expect(row.lastElementChild).toHaveClass("flex", "shrink-0", "gap-2");
    }
    const word = within(rows[0] as HTMLElement).getByText("Jacket");
    expect(word).toHaveClass("text-mono-xs", "text-muted");
    // The flag comes first, then the type word, at the row's end.
    expect(rows[0]?.children[1]?.textContent).toMatch(/Too much.*Jacket$/u);
    expect(rows[1]?.children[1]).toHaveTextContent(/^Gloves$/u);
    // A removed piece has no type word.
    expect(rows[2]?.children[1]).toBeEmptyDOMElement();
  });

  it("draws L/S crew as it is and says long-sleeve crew (#1124)", async () => {
    await renderFeedScreen(
      detail({
        overrides: { items: [item({ itemId: "01A", kind: "L/S crew" })] },
      }),
    );
    const word = within(part("kit") ?? document.body).getByText("L/S crew");
    expect(word).toHaveAttribute("aria-hidden", "true");
    expect(word.parentElement).toHaveClass("text-mono-xs", "text-muted");
    expect(word.nextElementSibling).toHaveClass("sr-only");
    expect(word.nextElementSibling).toHaveTextContent(/^long-sleeve crew$/u);
  });

  it("reads the tags in A3's words on the track fill, and drops a stored word that is not one", async () => {
    await renderFeedScreen(
      detail({ overrides: { tags: ["hands_cold", "not_a_tag", "chafed"] } }),
    );

    const chips = part("tags")?.querySelectorAll("li") ?? [];
    expect([...chips].map((chip) => chip.textContent)).toStrictEqual([
      "hands cold",
      "chafed",
    ]);
    expect(chips[0]).toHaveClass("bg-tint");
    // Named, so the list after Kit says what it is.
    expect(screen.getByRole("list", { name: "Tags" })).toBe(part("tags"));
  });

  it("draws no tag row when no stored word is a tag", async () => {
    await renderFeedScreen(detail({ overrides: { tags: ["not_a_tag"] } }));
    expect(part("tags")).toBeNull();
  });
});

/**
 * What a bracketed mark hides from a reader: its `aria-hidden` children's
 * text.
 */
function drawnOnly(mark: ReturnType<typeof bracketed>): string[] {
  const element = screen.getByText(mark);
  return [...element.querySelectorAll('[aria-hidden="true"]')].map(
    (hidden) => hidden.textContent,
  );
}

describe("EntryDetail: Change pieces (Round 65 · 380, #1258)", () => {
  it("offers the owner Change pieces at the foot of the kit, as a quiet pill to the picker", async () => {
    const { router } = await renderFeedScreen(
      detail({
        overrides: { items: [item()], tags: ["hands_cold"] },
        options: { viewerId: OWNER },
      }),
    );

    const change = screen.getByRole("link", { name: "Change pieces" });
    expect(change).toHaveAttribute("href", "/feed/pieces/01ENTRY");
    expect(change).toHaveClass("target", ...QUIET_PILL.split(" "));
    // At the foot of the kit's list, before its tags.
    expect(partsInOrder()).toStrictEqual([
      "owner-meta",
      "run-strip",
      "kit",
      "kit-foot",
      "tags",
    ]);
    expect(part("kit-foot")).toContainElement(change);
    expect(screen.queryByText("Pieces saved.")).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);

    await userEvent.setup().click(change);
    await waitFor(() => {
      expect(router.state.location.pathname).toBe("/feed/pieces/01ENTRY");
    });
  });

  it("offers it to nobody else", async () => {
    await renderFeedScreen(detail({ overrides: { items: [item()] } }));

    expect(screen.queryByRole("link", { name: "Change pieces" })).toBeNull();
    expect(part("kit-foot")).toBeNull();
  });

  it("says the pieces are saved, over the pill and in the status region, back from a save", async () => {
    await renderFeedScreen(
      detail({
        overrides: { items: [item()] },
        options: { viewerId: OWNER, piecesSaved: true },
      }),
    );

    const foot = part("kit-foot");
    expect(foot?.textContent).toBe("Pieces saved.Change pieces");
    const line = within(foot ?? document.body).getByText("Pieces saved.");
    expect(line).toHaveClass("text-small", "text-label");
    // Heard once, from the status region.
    expect(line).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("status")).toHaveTextContent(/^Pieces saved\.$/u);
    // Heard where it is drawn: the region sits after the kit it is about
    // and just before its foot, not above the h1 (#1639 A11).
    expect(screen.getByRole("status").nextElementSibling).toBe(foot);
    expect(
      screen
        .getByRole("heading", { level: 1 })
        .compareDocumentPosition(screen.getByRole("status")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("says it when the save arrives under a D already open", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(<ArrivedSaved />);
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);

    await user.click(screen.getByRole("button", { name: "Arrive saved" }));
    expect(screen.getByRole("status")).toHaveTextContent(/^Pieces saved\.$/u);
  });
});

describe("EntryDetail: Useful and Report", () => {
  it("leaves both off the runner's own entry — they are what others say", async () => {
    await renderFeedScreen(
      detail({ overrides: { usefulCount: 3 }, options: { viewerId: OWNER } }),
    );

    expect(screen.queryByRole("button", { name: /Useful/u })).toBeNull();
    expect(part("report")).toBeNull();
    // The owner meta is the runner's own, above the strip; the kit's foot
    // is theirs too, to change the pieces (Round 65 · 380).
    expect(partsInOrder()).toStrictEqual([
      "owner-meta",
      "run-strip",
      "kit-foot",
    ]);
  });

  it("is Useful on the control-failure pattern, announced in the screen's region", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      detail({
        overrides: { usefulCount: 11 },
        options: { setUseful: () => Promise.reject(new TypeError("offline")) },
      }),
    );

    await user.click(screen.getByRole("button", { name: /Useful/u }));

    expect(await screen.findByText("Not marked")).toBeVisible();
    // The status follows the band by one effect (#897's shape), so its
    // text is awaited in its own right, not read once the band is up.
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Not marked. Your connection dropped.",
      );
    });
  });

  it("is named as drawn on one entry, count first and no owner", async () => {
    await renderFeedScreen(detail({ overrides: { usefulCount: 11 } }));
    const useful = screen.getByRole("button", { name: "11 Useful" });
    expect(useful).not.toHaveAttribute("aria-describedby");
  });

  it("names no zero on one entry nobody has marked", async () => {
    await renderFeedScreen(detail({ overrides: { usefulCount: 0 } }));
    expect(screen.getByRole("button", { name: "Useful" })).toBeVisible();
  });

  it("says nothing in its status region until something happens", async () => {
    await renderFeedScreen(detail());
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("puts Report at the foot, in a quiet line", async () => {
    await renderFeedScreen(detail());
    const report = part("report");
    expect(report).toHaveTextContent("Report this kit");
    expect(report).toHaveClass("text-small", "text-label");
  });
});

function sheet() {
  return screen.queryByRole("dialog", { name: "Confirm your email first" });
}

describe("EntryDetail: Useful and report wait for a confirmed address (round 26 #11; seam 7)", () => {
  it("asks the server, and opens the confirm sheet on its refusal", async () => {
    const user = userEvent.setup();
    const setUseful = vi.fn<SetUsefulFn>(unconfirmed);
    await renderFeedScreen(detail({ overrides: {}, options: { setUseful } }));
    expect(sheet()).toBeNull();

    await user.click(screen.getByRole("button", { name: /Useful/u }));

    expect(setUseful).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(sheet()).toHaveTextContent("Opened from useful");
    });
    expect(screen.getByRole("button", { name: /Useful/u })).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(sheet()).toBeNull();
  });

  it("marks for a runner the server says yes to, and opens nothing", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(detail());

    await user.click(screen.getByRole("button", { name: /Useful/u }));

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Useful/u })).toHaveAttribute(
        "aria-pressed",
        "true",
      );
    });
    expect(sheet()).toBeNull();
  });

  it("has one sheet for the screen, which says whether Useful or report opened it", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      detail({ overrides: {}, options: { setUseful: unconfirmed } }),
    );

    await user.click(screen.getByRole("button", { name: "Report this kit" }));
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(sheet()).toHaveTextContent("Opened from report");
    await user.click(screen.getByRole("button", { name: "Not now" }));

    await user.click(screen.getByRole("button", { name: /Useful/u }));
    await waitFor(() => {
      expect(sheet()).toHaveTextContent("Opened from useful");
    });
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});

/**
The tag line's items a screen reader hears: the label and the current tag.
*/
function heardTags(): (string | null)[] {
  return [...(part("owner-meta")?.firstElementChild?.children ?? [])]
    .filter((item) => !item.hasAttribute("aria-hidden"))
    .map((item) => item.textContent);
}

describe("EntryDetail: the owner meta (round 41 #86a)", () => {
  it("says who the runner's own kit is for, bracketed in ink, and nothing more unless it is public", async () => {
    await renderFeedScreen(
      detail({ overrides: {}, options: { viewerId: OWNER } }),
    );
    const meta = part("owner-meta");
    // SEEN BY, then all three tags in the board's order, in every state
    // (R55·172, R59·323).
    expect(meta).toHaveTextContent(/^Seen by\[Public\]\[Shared\]\[Private\]$/u);
    // Drawn, not hidden: it says what the line does not, to eye and ear.
    const label = screen.getByText("Seen by");
    expect(label).toHaveClass("text-mono-xs", "text-muted");
    expect(label).not.toHaveClass("sr-only");
    expect(label).not.toHaveAttribute("aria-hidden");
    expect(meta?.querySelector(".sr-only")).toBeNull();
    expect(heardTags()).toStrictEqual(["Seen by", "[Shared]"]);
    const [, publicTag, current, privateTag] = [
      ...(meta?.firstElementChild?.children ?? []),
    ];
    expect(current?.lastElementChild).toHaveClass("text-ink", "text-mono-xs");
    expect(current).not.toHaveAttribute("aria-hidden");
    // The others are drawn in --muted and not read.
    for (const other of [publicTag, privateTag]) {
      expect(other).toHaveAttribute("aria-hidden", "true");
      expect(other?.lastElementChild).toHaveClass("text-muted", "text-mono-xs");
    }
    expect(screen.queryByText(PUBLIC_KIT_LINE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull();
  });

  it("reads PRIVATE for a private kit and for a groups one, which nothing writes yet", async () => {
    const { unmount } = await renderFeedScreen(
      detail({
        overrides: { audience: "private" },
        options: { viewerId: OWNER },
      }),
    );
    expect(heardTags()).toStrictEqual(["Seen by", "[Private]"]);
    unmount();
    await renderFeedScreen(
      detail({
        overrides: { audience: "groups" },
        options: { viewerId: OWNER },
      }),
    );
    expect(heardTags()).toStrictEqual(["Seen by", "[Private]"]);
  });

  it("is not on anyone else's view of the kit", async () => {
    await renderFeedScreen(detail({ overrides: { audience: "world" } }));
    expect(part("owner-meta")).toBeNull();
    expect(screen.queryByText(PUBLIC_KIT_LINE)).toBeNull();
  });

  it("gives a PUBLIC kit its line, Copy link and Change, which opens A3's picker", async () => {
    await renderFeedScreen(
      detail({
        overrides: { audience: "world" },
        options: { viewerId: OWNER },
      }),
    );
    const meta = part("owner-meta");
    expect(meta).toHaveTextContent(
      "Seen by[Public][Shared][Private]Public: anyone with the link can see it.Copy linkCopiedNot copiedChange",
    );
    expect(screen.getByRole("link", { name: "Change" })).toHaveAttribute(
      "href",
      "/feed/verdict/01ENTRY",
    );
  });

  it("describes Change by who sees the kit now (#1585)", async () => {
    await renderFeedScreen(
      detail({
        overrides: { audience: "world" },
        options: { viewerId: OWNER },
      }),
    );
    expect(
      screen.getByRole("link", { name: "Change" }),
    ).toHaveAccessibleDescription("Seen by Public");
  });

  it("copies the kit's absolute /k address on the runner's host, and says so", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      detail({
        overrides: { audience: "world" },
        options: { viewerId: OWNER },
      }),
    );

    await user.click(screen.getByRole("button", { name: "Copy link" }));

    expect(await navigator.clipboard.readText()).toBe(
      publicKitUrl("01ENTRY", globalThis.location.origin),
    );
    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(LINK_COPIED);
    });
  });

  it("says the link was not copied when the browser refuses the clipboard", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      detail({
        overrides: { audience: "world" },
        options: { viewerId: OWNER },
      }),
    );
    const refuse = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValue(new Error("denied"));
    try {
      await user.click(screen.getByRole("button", { name: "Copy link" }));
      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(LINK_NOT_COPIED);
      });
    } finally {
      refuse.mockRestore();
    }
  });

  it("says what happened in the board's plain words: an outlined pill and a Change link", async () => {
    expect(LINK_COPIED).toBe("Link copied.");
    expect(LINK_NOT_COPIED).toBe("Link not copied.");
    await renderFeedScreen(
      detail({
        overrides: { audience: "world" },
        options: { viewerId: OWNER },
      }),
    );
    const pill = screen.getByRole("button", { name: "Copy link" });
    expect(pill).toHaveAttribute("data-state", "rest");
    expect(pill).toHaveClass(
      "target",
      "rounded-pill",
      "border-hairline",
      "bg-transparent",
      "text-ink",
    );
    expect(shownWord(pill)).toBe("Copy link");
    expect(screen.getByRole("link", { name: "Change" })).toHaveClass(
      "target",
      "text-body",
      "font-semibold",
      "text-ink",
      "underline",
    );
    // The sentence in body ink (round 41).
    expect(screen.getByText(PUBLIC_KIT_LINE)).toHaveClass(
      "text-body",
      "text-ink",
    );
  });

  it("swaps the pill to Copied, filled ink, for the hold, keeping its name (AF1)", async () => {
    expect(COPY_HOLD_MS).toBe(2000);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await renderFeedScreen(
        detail({
          overrides: { audience: "world" },
          options: { viewerId: OWNER },
        }),
      );
      const pill = screen.getByRole("button", { name: "Copy link" });
      // Long after mount, so the hold is timed from the press, not the page.
      await vi.advanceTimersByTimeAsync(COPY_HOLD_MS * 2);
      await user.click(pill);
      await waitFor(() => {
        expect(pill).toHaveAttribute("data-state", "copied");
      });
      expect(shownWord(pill)).toBe("Copied");
      expect(pill).toHaveClass(
        "bg-ink",
        "text-ground",
        "border-ink",
        ...INK_HOVER_CLASS.split(" "),
      );
      expect(pill).toHaveAccessibleName("Copy link");
      vi.advanceTimersByTime(COPY_HOLD_MS - 50);
      expect(pill).toHaveAttribute("data-state", "copied");
      await vi.advanceTimersByTimeAsync(50);
      await waitFor(() => {
        expect(pill).toHaveAttribute("data-state", "rest");
      });
      expect(shownWord(pill)).toBe("Copy link");
      expect(pill).toHaveClass("bg-transparent", "text-ink");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says Not copied on the pill, unfilled, when the browser refuses (R55·171)", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      detail({
        overrides: { audience: "world" },
        options: { viewerId: OWNER },
      }),
    );
    const refuse = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockRejectedValue(new Error("denied"));
    try {
      const pill = screen.getByRole("button", { name: "Copy link" });
      await user.click(pill);
      await waitFor(() => {
        expect(pill).toHaveAttribute("data-state", "refused");
      });
      expect(shownWord(pill)).toBe("Not copied");
      // The rest look, only the word changed (R55·171).
      expect(pill).toHaveClass("bg-transparent", "text-ink", "border-hairline");
      expect(pill).not.toHaveClass("bg-ink");
    } finally {
      refuse.mockRestore();
    }
  });

  it("holds a refusal its full time when it follows a copy mid-hold", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const refuse = vi.spyOn(navigator.clipboard, "writeText");
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await renderFeedScreen(
        detail({
          overrides: { audience: "world" },
          options: { viewerId: OWNER },
        }),
      );
      const pill = screen.getByRole("button", { name: "Copy link" });
      refuse.mockResolvedValueOnce(undefined);
      await user.click(pill);
      await waitFor(() => {
        expect(pill).toHaveAttribute("data-state", "copied");
      });
      await vi.advanceTimersByTimeAsync(COPY_HOLD_MS / 2);
      refuse.mockRejectedValueOnce(new Error("denied"));
      await user.click(pill);
      await waitFor(() => {
        expect(pill).toHaveAttribute("data-state", "refused");
      });
      // The copy's own timer would have ended the hold here; it was cleared.
      await vi.advanceTimersByTimeAsync(COPY_HOLD_MS / 2 + 100);
      expect(pill).toHaveAttribute("data-state", "refused");
      expect(shownWord(pill)).toBe("Not copied");
      await vi.advanceTimersByTimeAsync(COPY_HOLD_MS);
      await waitFor(() => {
        expect(pill).toHaveAttribute("data-state", "rest");
      });
    } finally {
      refuse.mockRestore();
      vi.useRealTimers();
    }
  });

  it("builds the address from the origin it is given", () => {
    expect(publicKitUrl("01ENTRY", "https://app.dialed.run")).toBe(
      "https://app.dialed.run/kit/01ENTRY",
    );
    expect(publicKitUrl("01ENTRY", "http://localhost:5173")).toBe(
      "http://localhost:5173/kit/01ENTRY",
    );
  });
});

describe("EntryDetail: the phone's bell (Design 169.1)", () => {
  it("ends the back and title row", async () => {
    await renderFeedScreen(withBell(detail()));
    expectBellEnding(screen.getByRole("link", { name: "Back to feed" }));
  });
});

/**
 * The one word the pill shows: all three share its grid cell, each fades
 * through `label-swap` (AF1's 90ms cross-fade, #645), and only the current
 * one is `data-shown="true"`.
 */
function shownWord(pill: HTMLElement): string | undefined {
  const words = [...pill.querySelectorAll<HTMLElement>(":scope > span")];
  for (const word of words) {
    expect(word).toHaveClass("label-swap");
  }
  const shown = words.filter((word) => word.dataset.shown === "true");
  expect(shown).toHaveLength(1);
  expect(words.filter((word) => word.dataset.shown === "false")).toHaveLength(
    words.length - 1,
  );
  // In the shared cell, like the unseen ones, so the pill never resizes.
  expect(shown[0]).toHaveClass("col-start-1", "row-start-1", "text-center");
  return shown[0]?.textContent;
}
