import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

import type { CityLookup } from "../../src/lib/contracts/city-lookup";
import { ConditionsTab } from "../../src/modules/feed/consensus/components/ConditionsTab";
import type { ConsensusResult } from "../../src/modules/feed/consensus/consensus";
import type { ConditionsHome } from "../../src/modules/feed/consensus/home";
import type { Place } from "../../src/lib/contracts/city-lookup";
import { CITY_HINT, FormStatus } from "../../src/ui";
import { MILES, renderFeedScreen } from "./feed-fixtures";

/**
 * Your conditions (E2-lite), in round 22's four drawn states — waiting,
 * location denied, no matches, widened — plus the unwidened block and the
 * two it does not draw (no weather, a failed read).
 */
interface Coords {
  lat: number;
  lng: number;
}

const PORTLAND = { lat: 45.52, lng: -122.68 };
// What Find answers: the place, under the provider's name for it.
const FOUND: CityLookup = {
  kind: "found",
  places: [
    {
      address: "Portland, OR, United States",
      ...PORTLAND,
      parts: { city: "Portland", region: "Oregon", country: "United States" },
      stamp: "a-stamp",
    },
  ],
  hasMore: false,
};
// What Use this saves: the found place, with the stamp Find gave it.
const SAVED: Place = {
  ...PORTLAND,
  cityLabel: "Portland, OR, United States",
  stamp: "a-stamp",
};
const NOWHERE: ConditionsHome = { coords: undefined, cityLabel: undefined };
// 6.7 °C feels like 44 °F, the frames' own example.
const band = { feelsC: 6.7, minC: 5, maxC: 8, precip: "damp" as const };

interface Overrides {
  home?: ConditionsHome;
  locate?: () => Promise<Coords | undefined>;
  conditionsFor?: (input: {
    data: Coords;
  }) => Promise<ConsensusResult | undefined>;
  lookUpCity?: (input: { data: { label: string } }) => Promise<CityLookup>;
  saveCity?: (input: { data: Place }) => Promise<Place>;
}

function tab(overrides: Overrides = {}) {
  return <TabWithRegion {...overrides} />;
}

/**
The tab under the status region Feed gives it.
*/
function TabWithRegion(overrides: Readonly<Overrides>) {
  const [status, setStatus] = useState("");
  return (
    <>
      <FormStatus>{status}</FormStatus>
      <ConditionsTab
        home={overrides.home ?? NOWHERE}
        locate={overrides.locate ?? (() => Promise.resolve({ lat: 1, lng: 2 }))}
        conditionsFor={
          overrides.conditionsFor ?? (() => Promise.resolve(undefined))
        }
        lookUpCity={overrides.lookUpCity ?? (() => Promise.resolve(FOUND))}
        saveCity={overrides.saveCity ?? (() => Promise.resolve(SAVED))}
        units={MILES}
        announce={setStatus}
        saying={status}
      />
    </>
  );
}

/**
Types a city, presses Find, and presses Use this on what came back.
*/
async function findAndUse(
  user: ReturnType<typeof userEvent.setup>,
  typed: string,
): Promise<void> {
  await user.type(await screen.findByLabelText("Your city"), typed);
  await user.click(screen.getByRole("button", { name: "Find" }));
  await user.click(await screen.findByRole("button", { name: "Use this" }));
}

const attribution = () =>
  screen.queryByRole("link", {
    name: "Weather data provided by Visual Crossing",
  });

function block(): HTMLElement {
  const element = document.querySelector<HTMLElement>(
    '[data-part="match-block"]',
  );
  if (element === null) throw new Error("no match block");
  return element;
}

describe("ConditionsTab: waiting", () => {
  it("is one state for asking and fetching: the headline breathes, nothing else", async () => {
    const pending = Promise.withResolvers<Coords | undefined>();
    await renderFeedScreen(tab({ locate: () => pending.promise }));

    expect(block()).toHaveAttribute("data-state", "waiting");
    expect(block()).toHaveAttribute("aria-busy", "true");
    // One status region, and nothing said in it yet.
    expect(screen.getByRole("status")).toHaveTextContent(/^$/u);
    expect(screen.getByText("Your conditions")).toHaveClass("font-mono");
    // The tab above already said it: drawn, not said twice.
    expect(screen.getByText("Your conditions").parentElement).toHaveAttribute(
      "aria-hidden",
      "true",
    );
    expect(screen.getByText("Finding weather")).toBeVisible();
    const brackets = block().querySelectorAll(".breathe");
    expect(brackets).toHaveLength(2);
    pending.resolve(undefined);
  });

  it("asks where the runner is, and asks the consensus about exactly there", async () => {
    const conditionsFor = vi.fn(() => Promise.resolve(undefined));
    await renderFeedScreen(
      tab({
        locate: () => Promise.resolve({ lat: 44.98, lng: -93.27 }),
        conditionsFor,
      }),
    );

    await waitFor(() => {
      expect(conditionsFor).toHaveBeenCalledWith({
        data: { lat: 44.98, lng: -93.27 },
      });
    });
  });

  it("skips the prompt entirely for a runner with a saved location", async () => {
    const locate = vi.fn(() => Promise.resolve({ lat: 9, lng: 9 }));
    const conditionsFor = vi.fn(() => Promise.resolve(undefined));
    await renderFeedScreen(
      tab({
        home: { coords: { lat: 45, lng: -122 }, cityLabel: "Portland" },
        locate,
        conditionsFor,
      }),
    );

    await waitFor(() => {
      expect(conditionsFor).toHaveBeenCalledWith({
        data: { lat: 45, lng: -122 },
      });
    });
    expect(locate).not.toHaveBeenCalled();
  });
});

describe("ConditionsTab: when what it was given changes", () => {
  it("looks again, with what it was given now, when the place or the reader changes", async () => {
    const user = userEvent.setup();
    const before = vi.fn(() => Promise.resolve(undefined));
    const after = vi.fn(() => Promise.resolve(undefined));

    function Changing() {
      const [moved, setMoved] = useState(false);
      return (
        <>
          <button
            type="button"
            onClick={() => {
              setMoved(true);
            }}
          >
            Move
          </button>
          {tab({
            home: {
              coords: moved ? PORTLAND : { lat: 1, lng: 1 },
              cityLabel: undefined,
            },
            conditionsFor: moved ? after : before,
          })}
        </>
      );
    }

    await renderFeedScreen(<Changing />);
    await waitFor(() => {
      expect(before).toHaveBeenCalledTimes(1);
    });

    await user.click(screen.getByRole("button", { name: "Move" }));

    await waitFor(() => {
      expect(after).toHaveBeenCalledWith({ data: PORTLAND });
    });
    expect(before).toHaveBeenCalledTimes(1);
  });
});

describe("ConditionsTab: location denied", () => {
  it("asks where they run, with the city field and Find — not a failure, so no band", async () => {
    await renderFeedScreen(tab({ locate: () => Promise.resolve(undefined) }));

    expect(await screen.findByText("Where do you run?")).toBeVisible();
    expect(block()).toHaveAttribute("data-state", "location-denied");
    expect(
      within(block()).getByText("Your conditions").parentElement,
    ).toHaveAttribute("aria-hidden", "true");
    expect(
      screen.getByText(
        "We couldn’t get your location. Type your city and we’ll match its weather instead.",
      ),
    ).toBeVisible();
    expect(screen.getByLabelText("Your city")).toBeVisible();
    expect(screen.getByText(CITY_HINT)).toBeVisible();
    expect(screen.getByRole("button", { name: "Find" })).toBeVisible();
    // R55·216: before Use this, a promise, not a status.
    expect(
      screen.getByText(
        "We’ll save it to your settings. Change it any time under You.",
      ),
    ).toHaveClass("text-small", "text-muted");
    expect(document.querySelector('[data-part="failure-band"]')).toBeNull();
    // No reading is shown, so there is nothing to attribute.
    expect(attribution()).toBeNull();
  });

  it("never asks again once a city is saved: no reading, no form", async () => {
    await renderFeedScreen(
      tab({
        home: { coords: undefined, cityLabel: "Portland, OR" },
        locate: () => Promise.resolve(undefined),
      }),
    );

    expect(
      await screen.findByRole("heading", { level: 2, name: "No weather yet" }),
    ).toBeVisible();
    // A label with no coordinates was never found, so it heads nothing.
    expect(document.querySelector('[data-part="resolved-place"]')).toBeNull();
    // Round 26 #9 names the place.
    expect(
      screen.getByText(
        "No weather for Portland, OR yet. It shows after the first reading.",
      ),
    ).toBeVisible();
    expect(screen.queryByLabelText("Your city")).toBeNull();
  });

  it("saves nothing on Find, then saves the found place on Use this and matches there", async () => {
    const user = userEvent.setup();
    const lookUpCity = vi.fn(() => Promise.resolve(FOUND));
    const saveCity = vi.fn(() => Promise.resolve(SAVED));
    const conditionsFor = vi.fn(() =>
      Promise.resolve({
        status: "too-few" as const,
        windowDays: 14 as const,
        band,
      }),
    );
    await renderFeedScreen(
      tab({
        locate: () => Promise.resolve(undefined),
        lookUpCity,
        saveCity,
        conditionsFor,
      }),
    );

    await user.type(await screen.findByLabelText("Your city"), " Portland ");
    await user.click(screen.getByRole("button", { name: "Find" }));
    await screen.findByRole("button", { name: "Use this" });
    // With the browser's zone, which CityFinder sends (Design 410).
    expect(lookUpCity).toHaveBeenCalledWith({
      data: {
        label: "Portland",
        timeZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    });
    expect(saveCity).not.toHaveBeenCalled();
    // The tab's one region says "Weather for …", so the drawn copy is
    // hidden from a reader while it does: heard once (#1123).
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Weather for Portland, OR, United States\.$/u,
    );
    expect(
      screen
        .getByText("Portland, OR, United States", { selector: "strong" })
        .closest("[aria-hidden]"),
    ).toHaveAttribute("aria-hidden", "true");

    // Found but not yet used: still a promise (R55·216).
    expect(document.querySelector('[data-part="city-note"]')).toHaveTextContent(
      "We’ll save it to your settings. Change it any time under You.",
    );

    await user.click(screen.getByRole("button", { name: "Use this" }));

    expect(saveCity).toHaveBeenCalledWith({ data: SAVED });
    await waitFor(
      () => {
        // R57·260: no "after" line; the hand-off is heard, politely.
        expect(screen.getByRole("status")).toHaveTextContent(
          /^Saved\. Weather for Portland, OR, United States\.$/u,
        );
      },
      { interval: 1 },
    );
    // A city nobody's matched yet goes straight to No matches (round 22).
    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "Not enough runs yet",
      }),
    ).toBeVisible();
    expect(conditionsFor).toHaveBeenCalledWith({ data: PORTLAND });
  });

  it("heads the tab WEATHER FOR the place it saved, in the provider's words", async () => {
    const user = userEvent.setup();
    const maine = { lat: 43.66, lng: -70.26 };
    await renderFeedScreen(
      tab({
        locate: () => Promise.resolve(undefined),
        lookUpCity: () =>
          Promise.resolve({
            kind: "found",
            places: [
              {
                address: "Portland, ME, United States",
                ...maine,
                parts: {
                  city: "Portland",
                  region: "Maine",
                  country: "United States",
                },
                stamp: "a-stamp",
              },
            ],
            hasMore: false,
          }),
        saveCity: ({ data }) => Promise.resolve(data),
      }),
    );

    await findAndUse(user, "Portland");

    // It stays through the answer, which is when "which Portland?" matters.
    expect(await screen.findByText("No weather yet")).toBeVisible();
    const header = document.querySelector('[data-part="resolved-place"]');
    expect(header).toHaveTextContent("Weather for Portland, ME, United States");
    // Mono, uppercased in CSS (round 26 #12: `WEATHER FOR {RESOLVED}`).
    expect(header?.querySelector(".uppercase")).not.toBeNull();
    expect(
      screen.getByText(
        "No weather for Portland, ME, United States yet. It shows after the first reading.",
      ),
    ).toBeVisible();
  });

  it("names the place as O1's chip does, and saves the provider's string (R58·294)", async () => {
    const user = userEvent.setup();
    const address = "Minneapolis, Hennepin County, Minnesota, United States";
    const saveCity = vi.fn(({ data }: { data: Place }) =>
      Promise.resolve(data),
    );
    await renderFeedScreen(
      tab({
        locate: () => Promise.resolve(undefined),
        lookUpCity: () =>
          Promise.resolve({
            kind: "found",
            places: [
              {
                address,
                lat: 44.98,
                lng: -93.27,
                parts: {
                  city: "Minneapolis",
                  region: "Minnesota",
                  country: "United States",
                },
                stamp: "minneapolis-stamp",
              },
            ],
            hasMore: false,
          }),
        saveCity,
      }),
    );

    await findAndUse(user, "Minneapolis");

    expect(await screen.findByText("No weather yet")).toBeVisible();
    expect(
      document.querySelector('[data-part="resolved-place"]'),
    ).toHaveTextContent(/^Weather for Minneapolis, MN, United States$/u);
    expect(
      screen.getByText(
        "No weather for Minneapolis, MN, United States yet. It shows after the first reading.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(
      /^Saved\. Weather for Minneapolis, MN, United States\.$/u,
    );
    expect(saveCity).toHaveBeenCalledWith({
      data: {
        cityLabel: address,
        lat: 44.98,
        lng: -93.27,
        stamp: "minneapolis-stamp",
      },
    });
  });

  it("heads the tab with a saved place from the start", async () => {
    await renderFeedScreen(
      tab({ home: { coords: PORTLAND, cityLabel: SAVED.cityLabel } }),
    );

    expect(await screen.findByText("No weather yet")).toBeVisible();
    expect(
      document.querySelector('[data-part="resolved-place"]'),
    ).toHaveTextContent("Weather for Portland, OR, United States");
  });

  it("names no place for a runner it located, since nothing was typed", async () => {
    await renderFeedScreen(tab());

    expect(await screen.findByText("No weather yet")).toBeVisible();
    expect(document.querySelector('[data-part="resolved-place"]')).toBeNull();
    expect(screen.queryByText(/Weather for/u)).toBeNull();
    expect(
      screen.getByText(
        "No weather for where you are yet. It shows after the first reading.",
      ),
    ).toBeVisible();
  });

  it("says why on the field when the city cannot be found, and saves nothing", async () => {
    const user = userEvent.setup();
    const saveCity = vi.fn(() => Promise.resolve(SAVED));
    await renderFeedScreen(
      tab({
        locate: () => Promise.resolve(undefined),
        lookUpCity: () => Promise.resolve({ kind: "not-found" }),
        saveCity,
      }),
    );

    await user.type(await screen.findByLabelText("Your city"), "Atlantis");
    await user.click(screen.getByRole("button", { name: "Find" }));

    const sentence = `We couldn't find "Atlantis". Check the spelling, or try a nearby city.`;
    // On the field, and said in the screen's one status region.
    await waitFor(() => {
      expect(screen.getByLabelText("Your city")).toHaveAccessibleDescription(
        sentence,
      );
    });
    expect(screen.getByRole("status")).toHaveTextContent(sentence);
    expect(saveCity).not.toHaveBeenCalled();
    // No promise about a place nobody found (R55·216).
    expect(document.querySelector('[data-part="city-note"]')).toBeNull();
  });

  it("says no promise under the NOT FOUND YET band when the lookup failed (R58·287)", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      tab({
        locate: () => Promise.resolve(undefined),
        lookUpCity: () => Promise.resolve({ kind: "unavailable" }),
        saveCity: vi.fn(() => Promise.resolve(SAVED)),
      }),
    );

    await user.type(await screen.findByLabelText("Your city"), "Boston");
    expect(document.querySelector('[data-part="city-note"]')).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Find" }));

    expect(await screen.findByText("Couldn't look that up.")).toBeVisible();
    expect(document.querySelector('[data-part="city-note"]')).toBeNull();
  });

  it("waits on the weather where the saved city is, breathing, before it answers", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<undefined>();
    await renderFeedScreen(
      tab({
        locate: () => Promise.resolve(undefined),
        conditionsFor: () => pending.promise,
      }),
    );

    await findAndUse(user, "Portland");

    expect(await screen.findByText("Finding weather")).toBeVisible();
    pending.resolve(undefined);
    expect(await screen.findByText("No weather yet")).toBeVisible();
  });

  it("says Not saved when Use this fails, keeps the place, and tries the save again", async () => {
    const user = userEvent.setup();
    const saveCity = vi
      .fn<(input: { data: Place }) => Promise<Place>>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(SAVED);
    await renderFeedScreen(
      tab({ locate: () => Promise.resolve(undefined), saveCity }),
    );

    await findAndUse(user, "Portland");

    const band = await screen.findByText("Not saved");
    expect(band.closest('[data-part="failure-band"]')).toHaveTextContent(
      "Your connection dropped.",
    );
    expect(screen.getByLabelText("Your city")).toHaveValue("Portland");
    expect(screen.getByText("Portland, OR, United States")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(saveCity.mock.calls).toStrictEqual([
      [{ data: SAVED }],
      [{ data: SAVED }],
    ]);
    expect(await screen.findByText("No weather yet")).toBeVisible();
  });
});

describe("ConditionsTab: no matches", () => {
  it("says there are not enough runs yet, why, and offers the Call as the way on", async () => {
    await renderFeedScreen(
      tab({
        conditionsFor: () =>
          Promise.resolve({ status: "too-few", windowDays: 14, band }),
      }),
    );

    expect(await screen.findByText("Not enough runs yet")).toBeVisible();
    expect(block()).toHaveAttribute("data-state", "no-matches");
    expect(block()).toHaveTextContent(
      "Same conditions · Feels [41–46°] · damp",
    );
    // Round 53 #162.3: the range is said in words, and the drawn line is
    // not read.
    const said = screen.getByText(
      "Same conditions, feels like 41 to 46 degrees, damp",
    );
    expect(said).toHaveClass("sr-only", "normal-case");
    expect(said.previousElementSibling).toHaveAttribute("aria-hidden", "true");
    // Round 25 draws the empty eyebrow without a window.
    expect(block()).not.toHaveTextContent(/days/u);
    expect(
      screen.getByText(
        "Fewer than five runners logged 44° and damp in two weeks, which is too few to show without showing who.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Your own record in these temps is on the Call."),
    ).toBeVisible();
    const call = screen.getByRole("link", { name: "Open the Call" });
    expect(call).toHaveAttribute("href", "/call");
    expect(call).toHaveClass(
      "target",
      "rounded-pill",
      "border-hairline",
      "no-underline",
    );
    // Teal means matched, so an empty answer never wears it.
    expect(block()).not.toHaveClass("bg-teal");
    // The band in the eyebrow is a reading, so it is credited.
    expect(attribution()).not.toBeNull();
  });
});

describe("ConditionsTab: matched", () => {
  const matched = {
    status: "matched",
    runners: 6,
    groups: [
      { group: "tops", runners: 5 },
      { group: "bottoms", runners: 3 },
      { group: "shoes", runners: 2 },
    ],
    dialed: {
      runners: 4,
      types: [
        { type: "longSleeve", runners: 3, group: "tops", lastDialedAt: 0 },
        { type: "shorts", runners: 2, group: "bottoms", lastDialedAt: 0 },
      ],
    },
    windowDays: 3,
    band,
  } as const;

  it("says what the dialed runners wore, by type, under the bars (round 47 #114, R49·137)", async () => {
    await renderFeedScreen(
      tab({ conditionsFor: () => Promise.resolve(matched) }),
    );

    const summary = await screen.findByText(
      "Of the 4 who got it right, most wore long sleeve. Some added shorts.",
    );
    expect(summary).toHaveAttribute("data-part", "summary");
    // After the last bar, before the credit.
    expect(
      summary.compareDocumentPosition(screen.getByText("Shoes")) &
        Node.DOCUMENT_POSITION_PRECEDING,
    ).toBeTruthy();
  });

  it("has no sentence when none of them called it dialed, and still shows the block", async () => {
    await renderFeedScreen(
      tab({
        conditionsFor: () =>
          Promise.resolve({ ...matched, dialed: { runners: 0, types: [] } }),
      }),
    );

    await screen.findByText("6 runners logged this");
    expect(document.querySelector("[data-part='summary']")).toBeNull();
  });

  it("fills the block teal and counts the runners, in the last three days", async () => {
    await renderFeedScreen(
      tab({ conditionsFor: () => Promise.resolve(matched) }),
    );

    expect(
      await screen.findByRole("heading", {
        level: 2,
        name: "6 runners logged this",
      }),
    ).toBeVisible();
    expect(block()).toHaveAttribute("data-state", "matched");
    expect(block()).toHaveClass("bg-teal");
    // RADIUS.card at every width: Round 54 · 170's board draws the band as
    // a card inset in the gutters at 390 too (N2-11).
    expect(block()).toHaveClass("rounded-card");
    expect(block()).toHaveTextContent(
      "Same conditions · Feels [41–46°] · damp · 3 days",
    );
    // FEED-02: each "·" is bound to the words after it and "3 days" is
    // one phrase, so a phone never breaks "3" from "days" (R55·204).
    expect(block().querySelector(":scope [aria-hidden]")?.textContent).toBe(
      "Same conditions\u{A0}· Feels [41–46°]\u{A0}· damp\u{A0}· 3\u{A0}days",
    );
    expect(
      screen.getByText(
        "Same conditions, feels like 41 to 46 degrees, damp, 3 days",
      ),
    ).toHaveClass("sr-only");
    expect(
      screen.getByText(
        "In 44° and damp, in the last three days, wherever they were.",
      ),
    ).toBeVisible();
  });

  it("says so when it had to look back two weeks", async () => {
    await renderFeedScreen(
      tab({
        conditionsFor: () => Promise.resolve({ ...matched, windowDays: 14 }),
      }),
    );

    expect(
      await screen.findByText(
        "In 44° and damp, wherever they were. Too few in three days, so this looks back two weeks.",
      ),
    ).toBeVisible();
    expect(block()).toHaveAttribute("data-state", "widened");
    expect(block()).toHaveTextContent(
      "Same conditions · Feels [41–46°] · damp · 14 days",
    );
  });

  it("lists what they wore, each against the runners, the majority in pink", async () => {
    await renderFeedScreen(
      tab({ conditionsFor: () => Promise.resolve(matched) }),
    );

    const rows = await screen.findAllByRole("listitem");
    // Colour is never alone (round 26 #9, rule 10): each bar says it too.
    expect(rows.map((row) => row.textContent)).toStrictEqual([
      "TopsMost5/65 of 6 runners",
      "BottomsSome3/63 of 6 runners",
      "ShoesSome2/62 of 6 runners",
    ]);
    expect(rows.map((row) => row.dataset.share)).toStrictEqual([
      "most",
      "some",
      "some",
    ]);
    const fills = rows.map(
      (row) => row.querySelector<HTMLElement>(":scope > span > span") ?? row,
    );
    expect(fills.map((fill) => fill.style.width)).toStrictEqual([
      "83%",
      "50%",
      "33%",
    ]);
    // More than half is pink; half or fewer is the quiet grey.
    expect(fills[0]).toHaveClass("bg-action");
    expect(fills[1]).toHaveClass("bg-hairline-2");
    expect(fills[2]).toHaveClass("bg-hairline-2");
    // The fraction is drawn; a reader hears it in words.
    expect(screen.getByText("5/6")).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("5/6").parentElement).toHaveClass("font-mono");
    expect(screen.getByText("5 of 6 runners")).toHaveClass("sr-only");
    expect(screen.getByText("Most")).toHaveClass("font-mono");
    // A heading under "N runners logged this", drawn as the mono eyebrow it
    // was, so moving by heading reaches the kit rows (#1127).
    const wore = screen.getByRole("heading", {
      level: 3,
      name: "What they wore",
    });
    expect(wore).toBeVisible();
    expect(wore).toHaveClass("m-0", "text-muted");
    expect(wore.firstElementChild).toHaveClass("font-mono", "text-mono-xs");
  });

  it("reads each bar as a share of the runners: All beside others, a tie as two Mosts, a lone minority as Some (round 35 #54)", async () => {
    const shares = {
      ...matched,
      groups: [
        { group: "tops", runners: 6 },
        { group: "bottoms", runners: 4 },
        { group: "shoes", runners: 4 },
      ],
    } as const;
    const { unmount } = await renderFeedScreen(
      tab({ conditionsFor: () => Promise.resolve(shares) }),
    );
    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.textContent)).toStrictEqual([
      "TopsAll6/66 of 6 runners",
      "BottomsMost4/64 of 6 runners",
      "ShoesMost4/64 of 6 runners",
    ]);
    // R55·208: a fixed 96 track, the name and its count beside it.
    for (const row of rows) {
      const track = row.firstElementChild;
      expect(track).toHaveClass(
        "h-6",
        "w-24",
        "shrink-0",
        "rounded-tight",
        "bg-tint",
      );
      expect(track).not.toHaveClass("flex-1");
      expect(row.lastElementChild).toHaveClass("flex", "min-w-0", "gap-x-2");
      expect(row.lastElementChild).not.toHaveClass("w-44", "justify-between");
    }
    const fills = rows.map((row) => row.querySelector(":scope > span > span"));
    expect(fills[0]).toHaveClass("bg-action");
    expect(fills[1]).toHaveClass("bg-action");
    expect(fills[2]).toHaveClass("bg-action");
    expect(screen.queryByText("Split")).toBeNull();
    unmount();

    await renderFeedScreen(
      tab({
        conditionsFor: () =>
          Promise.resolve({
            ...matched,
            groups: [{ group: "tops", runners: 2 }] as const,
          }),
      }),
    );
    const [alone] = await screen.findAllByRole("listitem");
    expect(alone).toHaveTextContent("TopsSome2/62 of 6 runners");
    expect(alone?.querySelector(":scope > span > span")).toHaveClass(
      "bg-hairline-2",
    );
  });

  it("credits Visual Crossing beside the conditions it shows (FEED-8)", async () => {
    await renderFeedScreen(
      tab({ conditionsFor: () => Promise.resolve(matched) }),
    );

    expect(await screen.findByText("6 runners logged this")).toBeVisible();
    expect(attribution()).toHaveAttribute(
      "href",
      "https://www.visualcrossing.com/",
    );
  });

  it("drops the list when no group reached two runners", async () => {
    await renderFeedScreen(
      tab({
        conditionsFor: () => Promise.resolve({ ...matched, groups: [] }),
      }),
    );

    expect(await screen.findByText("6 runners logged this")).toBeVisible();
    expect(screen.queryByText("What they wore")).toBeNull();
    // The conditions are still shown, so the credit stays.
    expect(attribution()).not.toBeNull();
  });
});

describe("ConditionsTab: what round 22 does not draw", () => {
  it("says there is no weather yet when the place has no reading — never that nobody ran", async () => {
    await renderFeedScreen(tab());

    expect(await screen.findByText("No weather yet")).toBeVisible();
    expect(block()).toHaveAttribute("data-state", "no-weather");
    expect(
      within(block()).getByText("Your conditions").parentElement,
    ).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByRole("link", { name: "Open the Call" })).toBeVisible();
    expect(attribution()).toBeNull();
  });

  it("says Didn't load when the read fails, and tries again", async () => {
    const user = userEvent.setup();
    const conditionsFor = vi
      .fn<() => Promise<ConsensusResult | undefined>>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce({ status: "too-few", windowDays: 14, band });
    await renderFeedScreen(tab({ conditionsFor }));

    expect(await screen.findByText("Didn't load")).toBeVisible();
    expect(screen.getByText("Your connection dropped.")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Not enough runs yet")).toBeVisible();
    expect(conditionsFor).toHaveBeenCalledTimes(2);
  });

  it("asks the runner to try again when the read fails on our end", async () => {
    await renderFeedScreen(
      tab({ conditionsFor: () => Promise.reject(new Error("D1 went away")) }),
    );

    expect(await screen.findByText("Didn't load")).toBeVisible();
    expect(
      screen.getByText("We had a problem on our end. Try again."),
    ).toBeVisible();
  });

  it("tries again where the saved city is, without asking where the runner is", async () => {
    // PR #102 review: the loader's `home` predates the save, so a retry
    // that went back through it prompted for the location again and put
    // the city form back — the tab promises never to ask again.
    const user = userEvent.setup();
    const locate = vi.fn(() => Promise.resolve(undefined));
    const conditionsFor = vi
      .fn<(input: { data: Coords }) => Promise<ConsensusResult | undefined>>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce({ status: "too-few", windowDays: 14, band });
    await renderFeedScreen(tab({ locate, conditionsFor }));

    await findAndUse(user, "Portland, OR");
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Not enough runs yet")).toBeVisible();
    expect(conditionsFor.mock.calls).toStrictEqual([
      [{ data: PORTLAND }],
      [{ data: PORTLAND }],
    ]);
    expect(locate).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("Your city")).toBeNull();
  });
});

describe("ConditionsTab: round 25's same-conditions copy", () => {
  const matched = {
    status: "matched",
    runners: 6,
    groups: [{ group: "tops", runners: 5 }],
    dialed: { runners: 0, types: [] },
    windowDays: 3,
    band,
  } as const;

  it("says rain for the heaviest precip, in the eyebrow and the line", async () => {
    const wet = {
      ...band,
      feelsC: 1,
      minC: -2,
      maxC: 4,
      precip: "wet",
    } as const;
    await renderFeedScreen(
      tab({ conditionsFor: () => Promise.resolve({ ...matched, band: wet }) }),
    );

    expect(
      await screen.findByText(
        "In 34° and rain, in the last three days, wherever they were.",
      ),
    ).toBeVisible();
    expect(block()).toHaveTextContent(
      "Same conditions · Feels [28–39°] · rain · 3 days",
    );
  });

  it("says dry as dry", async () => {
    await renderFeedScreen(
      tab({
        conditionsFor: () =>
          Promise.resolve({
            status: "too-few",
            windowDays: 14,
            band: { ...band, precip: "dry" },
          }),
      }),
    );

    expect(
      await screen.findByText(
        "Fewer than five runners logged 44° and dry in two weeks, which is too few to show without showing who.",
      ),
    ).toBeVisible();
  });

  // Owner, 2026-09-24: the match is the same conditions wherever they
  // were, so no state may place the runners near the viewer.
  it.each([
    { status: "too-few", windowDays: 14, band },
    matched,
    { ...matched, windowDays: 14 },
  ] as const)(
    "never says near you ($status, $windowDays days)",
    async (answer) => {
      const { container } = await renderFeedScreen(
        tab({ conditionsFor: () => Promise.resolve(answer) }),
      );

      await screen.findByText(/wherever they were|too few to show/u);
      expect(container.textContent).not.toMatch(/near you/iu);
    },
  );
});
