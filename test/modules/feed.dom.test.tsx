import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ConfirmEmailBand } from "../../src/modules/account/verification/components/ConfirmEmailBand";
import type { CompactConditions as CompactConditionsResult } from "../../src/modules/feed/consensus/compact-conditions";
import {
  defaultFeedTab,
  Feed,
} from "../../src/modules/feed/following/components/Feed";
import type { FeedProps } from "../../src/modules/feed/following/components/Feed";
import { lineOrNothing } from "../../src/modules/feed/late-line";
import type { SetUsefulFn } from "../../src/modules/feed/entries/components/useful-reaction";
import type {
  FeedCursor,
  FeedItem,
} from "../../src/modules/feed/following/feed";
import type { LoadFeedPage } from "../../src/modules/feed/following/components/ShowMore";
import {
  feedItem,
  MILES,
  NOW,
  renderFeedScreen,
  unconfirmed,
  expectBellEnding,
  withBell,
} from "./feed-fixtures";
import { pointConditions } from "../feed/conditions-fixture";
import { WEATHER_CREDIT } from "../ui/weather-credit";
import { expectTheColumn } from "../ui/the-column";

/**
 * The feed's shell (E1 and E2-lite): which tab it opens on, the queue
 * link, and Following — its cards and its drawn empty state. The cards
 * and Your conditions have files of their own.
 */
const useful: SetUsefulFn = () =>
  Promise.resolve({ status: "set", useful: true, count: 1 });

/**
A feed with one page: nothing asks for a second.
*/
const noPage: LoadFeedPage = () =>
  Promise.reject(new Error("no page after the first"));

function feed(
  overrides: {
    items?: FeedItem[];
    followeeCount?: number;
    unjudgedCount?: number;
    conditionsFor?: () => Promise<undefined>;
    confirmBand?: FeedProps["confirmBand"];
    setUseful?: SetUsefulFn;
    compact?:
      CompactConditionsResult | Promise<CompactConditionsResult | undefined>;
    nextCursor?: FeedCursor;
    loadPage?: LoadFeedPage;
    entryDeleted?: boolean;
  } = {},
) {
  return (
    <Feed
      entryDeleted={overrides.entryDeleted}
      items={overrides.items ?? []}
      nextCursor={overrides.nextCursor}
      loadPage={overrides.loadPage ?? noPage}
      followeeCount={overrides.followeeCount ?? 1}
      now={NOW}
      units={MILES}
      unjudgedCount={overrides.unjudgedCount ?? 0}
      setUseful={overrides.setUseful ?? useful}
      confirmBand={overrides.confirmBand}
      compact={Promise.resolve(overrides.compact)}
      conditions={{
        home: { coords: undefined, cityLabel: undefined },
        locate: () => Promise.resolve(undefined),
        conditionsFor:
          overrides.conditionsFor ?? (() => Promise.resolve(undefined)),
        lookUpCity: () => Promise.resolve({ kind: "not-found" }),
        saveCity: () => Promise.resolve({ lat: 1, lng: 2, cityLabel: "Here" }),
      }}
    />
  );
}

/**
 * The screen, rendered inside an awaited `act`, so React can retry what
 * suspended on the compact line's promise once it settles. A render outside
 * one never sees the line arrive in this environment.
 */
async function renderWithLine(element: ReactElement): Promise<void> {
  await act(async () => {
    await renderFeedScreen(element);
  });
}

describe("defaultFeedTab", () => {
  it("lands a runner with no follows on Your conditions, and anyone else on Following", () => {
    expect(defaultFeedTab(0)).toBe("conditions");
    expect(defaultFeedTab(1)).toBe("following");
  });
});

describe("Feed: the tabs", () => {
  it("opens on Following once the runner follows anyone, marked in the action pink", async () => {
    await renderFeedScreen(feed({ followeeCount: 3 }));

    expectTheColumn();
    const following = screen.getByRole("button", { name: "Following" });
    // A view switch, not a page: pressed, never "current page".
    expect(following).toHaveAttribute("aria-pressed", "true");
    expect(following).not.toHaveAttribute("aria-current");
    expect(following).toHaveClass("border-action");
    expect(following).not.toHaveClass("border-teal");
    const conditions = screen.getByRole("button", { name: "Your conditions" });
    expect(conditions).toHaveAttribute("aria-pressed", "false");
    expect(conditions).toHaveClass("text-label");
    // Both tabs carry the 2px rule, the resting one transparent, so the
    // labels share one baseline and do not swap heights (E1-16a).
    expect(conditions).toHaveClass("border-b-2", "border-transparent");
    expect(following).toHaveClass("border-b-2");
    expect(following).not.toHaveClass("border-transparent");
  });

  it("opens on Your conditions with no follows, marked in teal", async () => {
    await renderFeedScreen(feed({ followeeCount: 0 }));

    const conditions = screen.getByRole("button", { name: "Your conditions" });
    expect(conditions).toHaveAttribute("aria-pressed", "true");
    expect(conditions).toHaveClass("border-teal");
    expect(await screen.findByText("Where do you run?")).toBeVisible();
  });

  it("switches between the two", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(feed({ followeeCount: 2 }));

    await user.click(screen.getByRole("button", { name: "Your conditions" }));
    expect(await screen.findByText("Where do you run?")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Following" }));
    expect(
      screen.getByText("The runners you follow haven’t shared a run yet."),
    ).toBeVisible();
  });

  it("offers a way to find runners from the heading", async () => {
    await renderFeedScreen(feed());

    const heading = screen.getByRole("heading", { name: "Feed" });
    expect(heading).toBeVisible();
    // The search screen's own name, as the desk bar's glyph says it
    // (owner, 2026-12-03, #1128).
    const row = heading.parentElement;
    if (row === null) throw new Error("no title row");
    expect(
      within(row).getByRole("link", { name: "Find a runner" }),
    ).toHaveAttribute("href", "/feed/search");
  });
});

/**
 * A loader can refresh under a mounted screen — a stale page, then the
 * fresh one — so the follow count can change without a remount.
 */
function Refreshing() {
  const [followeeCount, setFolloweeCount] = useState(0);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setFolloweeCount(1);
        }}
      >
        Refresh
      </button>
      {feed({ followeeCount })}
    </>
  );
}

describe("Feed: the default follows the data until the runner chooses", () => {
  it("moves to Following when a refresh says the runner follows someone", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(<Refreshing />);
    expect(
      screen.getByRole("button", { name: "Your conditions" }),
    ).toHaveAttribute("aria-pressed", "true");

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(screen.getByRole("button", { name: "Following" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("keeps a tab the runner chose, whatever the refresh says", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(<Refreshing />);
    await user.click(screen.getByRole("button", { name: "Your conditions" }));

    await user.click(screen.getByRole("button", { name: "Refresh" }));

    expect(
      screen.getByRole("button", { name: "Your conditions" }),
    ).toHaveAttribute("aria-pressed", "true");
  });
});

describe("Feed: the queue", () => {
  it("offers to clear the queue once there are two runs waiting", async () => {
    // DS2's entry point — "reached from 'Clear the queue ›' on X".
    await renderFeedScreen(feed({ unjudgedCount: 4 }));

    const link = screen.getByRole("link", { name: /Add verdicts/ });
    expect(link).toHaveAttribute("href", "/runs/backlog");
    expect(link.textContent).toContain("4");
    // The chevron is drawn, not said.
    expect(link).toHaveAccessibleName(
      "4 runs still need a verdict Add verdicts",
    );
  });

  it("says nothing when one run is waiting, because one is a sheet", async () => {
    await renderFeedScreen(feed({ unjudgedCount: 1 }));
    expect(screen.queryByRole("link", { name: /Add verdicts/ })).toBeNull();
  });
});

describe("Feed: Following", () => {
  it("renders one card per entry, in order, under one status region", async () => {
    await renderFeedScreen(
      feed({
        items: [
          feedItem({ entryId: "01A", authorUsername: "Dana" }),
          feedItem({ entryId: "01B", authorUsername: "Mark" }),
        ],
      }),
    );

    expect(screen.getByRole("status")).toHaveTextContent("");
    const posts = document.querySelectorAll('[data-part="post"]');
    expect(posts).toHaveLength(2);
    expect(posts[0]).toHaveTextContent("Dana");
    expect(posts[1]).toHaveTextContent("Mark");
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("divides posts by a hairline, each keeping SPACE[4] above and below (round 40 C5b)", async () => {
    await renderFeedScreen(
      feed({
        items: [
          feedItem({ entryId: "01A", authorUsername: "Dana" }),
          feedItem({ entryId: "01B", authorUsername: "Mark" }),
        ],
      }),
    );

    const posts = document.querySelectorAll('[data-part="post"]');
    const list = document.querySelector('[data-part="posts"]');
    // R55·205: the 8 --tint band is the list's, between posts. On a phone
    // it runs edge to edge: the list steps out of the column's gutter and
    // each post puts it back. From 720 it stops at the 620 (R59·319).
    expect(list).toHaveClass("divide-y-8", "divide-tint", "-mx-5", "wide:mx-0");
    expect(list).not.toHaveClass("wide:-mx-6");
    expect(list).not.toHaveClass("divide-hairline", "gap-5");
    for (const post of posts) {
      expect(post.parentElement).toBe(list);
      expect(post).toHaveClass("px-5", "py-4", "wide:px-0");
      expect(post).not.toHaveClass("border-b");
    }
  });

  it("appends the next page's cards to the posts after Show more (#1355)", async () => {
    const user = userEvent.setup();
    const loadPage = vi.fn<LoadFeedPage>(() =>
      Promise.resolve({
        items: [feedItem({ entryId: "01C", authorUsername: "Lee" })],
        nextCursor: undefined,
      }),
    );
    await renderFeedScreen(
      feed({
        items: [
          feedItem({ entryId: "01A", authorUsername: "Dana" }),
          feedItem({ entryId: "01B", authorUsername: "Mark" }),
        ],
        nextCursor: { createdAt: NOW, id: "01B" },
        loadPage,
      }),
    );

    await user.click(screen.getByRole("button", { name: "Show more" }));

    await waitFor(() => {
      expect(document.querySelectorAll('[data-part="post"]')).toHaveLength(3);
    });
    const list = document.querySelector('[data-part="posts"]');
    const posts = list?.querySelectorAll(':scope > [data-part="post"]');
    expect(posts?.[2]).toHaveTextContent("Lee");
    // The feed's end is the list's last row, under the last card's band
    // (R65·384).
    expect(list?.lastElementChild).toHaveAttribute("data-part", "feed-end");
    expect(list?.lastElementChild?.previousElementSibling).toBe(posts?.[2]);
    expect(loadPage).toHaveBeenCalledExactlyOnceWith({
      data: { cursor: { createdAt: NOW, id: "01B" } },
    });
    expect(screen.queryByRole("button", { name: "Show more" })).toBeNull();
  });

  it("announces a failed Show more in the screen's one region", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      feed({
        items: [feedItem()],
        nextCursor: { createdAt: NOW, id: "01ENTRY" },
        loadPage: () => Promise.reject(new TypeError("offline")),
      }),
    );

    await user.click(screen.getByRole("button", { name: "Show more" }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Couldn't load more. Your connection dropped.",
      );
    });
    expect(screen.getAllByRole("status")).toHaveLength(1);
  });

  it("announces a card's failed Useful in the screen's one region", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      <Feed
        items={[feedItem()]}
        nextCursor={undefined}
        loadPage={noPage}
        followeeCount={1}
        now={NOW}
        units={MILES}
        unjudgedCount={0}
        setUseful={() => Promise.reject(new TypeError("offline"))}
        confirmBand={undefined}
        compact={Promise.resolve(undefined)}
        conditions={{
          home: { coords: undefined, cityLabel: undefined },
          locate: () => Promise.resolve(undefined),
          conditionsFor: () => Promise.resolve(undefined),
          lookUpCity: () => Promise.resolve({ kind: "not-found" }),
          saveCity: () =>
            Promise.resolve({ lat: 1, lng: 2, cityLabel: "Here" }),
        }}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Useful/u }));

    await waitFor(() => {
      expect(screen.getByRole("status")).toHaveTextContent(
        "Not marked. Your connection dropped.",
      );
    });
  });
});

describe("Feed: back from an entry its owner deleted (#1633 A3)", () => {
  it.each([
    ["Following, with posts", { items: [feedItem()], followeeCount: 1 }],
    ["Following, empty", { followeeCount: 1 }],
    ["Your conditions", { followeeCount: 0 }],
  ])("says Kit deleted. in the one region of %s", async (_, shape) => {
    await renderFeedScreen(feed({ ...shape, entryDeleted: true }));
    const [region, ...others] = screen.getAllByRole("status");
    expect(others).toHaveLength(0);
    expect(region).toHaveTextContent(/^Kit deleted\.$/u);
    // Heard, not drawn.
    expect(region).toHaveClass("sr-only");
  });

  it("says it no more once the runner switches tabs", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(
      feed({ items: [feedItem()], followeeCount: 1, entryDeleted: true }),
    );
    await user.click(screen.getByRole("button", { name: "Your conditions" }));
    expect(screen.getByRole("status")).toHaveTextContent("");
    await user.click(screen.getByRole("button", { name: "Following" }));
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it.each([
    ["Following", 1],
    ["Your conditions", 0],
  ])(
    "lets it go on %s when the address no longer carries it",
    async (_, followeeCount) => {
      const user = userEvent.setup();
      /**
       * The feed's route, its search changing under a mounted screen.
       */
      function Arrived() {
        const [deleted, setDeleted] = useState(true);
        return (
          <>
            {feed({
              items: [feedItem()],
              followeeCount,
              entryDeleted: deleted,
            })}
            <button
              type="button"
              onClick={() => {
                setDeleted(false);
              }}
            >
              Arrive again
            </button>
          </>
        );
      }
      await renderFeedScreen(<Arrived />);
      expect(screen.getByRole("status")).toHaveTextContent("Kit deleted.");
      await user.click(screen.getByRole("button", { name: "Arrive again" }));
      expect(screen.getByRole("status")).toHaveTextContent("");
    },
  );

  it("says nothing on any other arrival", async () => {
    await renderFeedScreen(feed({ followeeCount: 1, entryDeleted: false }));
    expect(screen.getByRole("status")).toHaveTextContent("");
  });
});

describe("Feed: Visual Crossing's credit is heard once (R-179)", () => {
  // Every card with a provider's reading draws the credit, because the
  // licence is about display. Only the list's first such card keeps it in
  // the tree and the Tab order; every later one is drawn and unheard.
  it("is heard on the first credited card and drawn, unheard, on the rest", async () => {
    const reading = pointConditions({ tempC: 8, feelsLikeC: 6 });
    await renderFeedScreen(
      feed({
        items: [
          feedItem({ entryId: "01A" }),
          feedItem({ entryId: "01B", conditions: reading }),
          feedItem({ entryId: "01C", conditions: reading }),
        ],
      }),
    );

    const posts = [
      ...document.querySelectorAll<HTMLElement>('[data-part="post"]'),
    ];
    const credits = posts.map((post) =>
      post.querySelector<HTMLElement>(
        "a[href='https://www.visualcrossing.com/']",
      ),
    );
    // No reading on the first card, so no credit; the first that has one
    // is the second card, and it is the one heard.
    expect(credits[0]).toBeNull();
    expect(credits[1]).not.toHaveAttribute("aria-hidden");
    expect(credits[1]).not.toHaveAttribute("tabindex");
    expect(credits[2]).toBeVisible();
    expect(credits[2]).toHaveAttribute("aria-hidden", "true");
    expect(credits[2]).toHaveAttribute("tabindex", "-1");
    expect(screen.getAllByRole("link", { name: WEATHER_CREDIT })).toHaveLength(
      1,
    );
  });

  it("stays on the first credited card when the line arrives, and the line's is drawn, unheard", async () => {
    const reading = pointConditions({ tempC: 8, feelsLikeC: 6 });
    await renderWithLine(
      feed({
        items: [
          feedItem({ entryId: "01A", conditions: reading }),
          feedItem({ entryId: "01B", conditions: reading }),
        ],
        compact: matched(3),
      }),
    );

    const line = await waitFor(() => {
      const found = document.querySelector("[data-part='compact-conditions']");
      expect(found).not.toBeNull();
      return found;
    });
    const lineCredit = line?.parentElement?.querySelector<HTMLElement>(
      "a[href='https://www.visualcrossing.com/']",
    );
    expect(lineCredit).toBeVisible();
    expect(lineCredit).toHaveAttribute("aria-hidden", "true");
    expect(lineCredit).toHaveAttribute("tabindex", "-1");
    // getByRole throws on two: exactly one credit is heard, and it is the
    // first card's, which never waited on the line.
    const heard = screen.getByRole("link", { name: WEATHER_CREDIT });
    const [first] = document.querySelectorAll('[data-part="post"]');
    expect(first).toContainElement(heard);
  });

  it("is heard on the line when no card has a provider's reading", async () => {
    await renderWithLine(
      feed({ items: [feedItem({ entryId: "01A" })], compact: matched(3) }),
    );

    const heard = await screen.findByRole("link", { name: WEATHER_CREDIT });
    const line = document.querySelector("[data-part='compact-conditions']");
    expect(line?.parentElement).toContainElement(heard);
  });
});

describe("Feed: Following, empty", () => {
  it("is drawn: the bracketed headline, its line, and one primary to find a runner", async () => {
    await renderFeedScreen(feed({ followeeCount: 1 }));

    const empty = document.querySelector(
      '[data-part="feed"][data-state="empty"]',
    );
    expect(empty).not.toBeNull();
    expect(screen.getByText("Nobody yet")).toBeVisible();
    expect(
      screen.getByText("The runners you follow haven’t shared a run yet."),
    ).toBeVisible();
    // The title row's link has the same name and place (#1128): this is
    // the empty state's own.
    if (!(empty instanceof HTMLElement)) throw new TypeError("no empty state");
    const find = within(empty).getByRole("link", {
      name: "Find a runner",
    });
    expect(find).toHaveAttribute("href", "/feed/search");
    expect(find).toHaveAttribute("data-part", "primary-action");
    expect(find).toHaveClass(
      "target",
      "rounded-pill",
      "bg-ink",
      "no-underline",
    );
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("says the runners followed haven't shared yet, when there are some", async () => {
    await renderFeedScreen(feed({ followeeCount: 2 }));
    expect(
      screen.getByText("The runners you follow haven’t shared a run yet."),
    ).toBeVisible();
    expect(
      screen.queryByText("Know a runner’s username? Find them and follow."),
    ).toBeNull();
    expect(screen.queryByText("You don’t follow anyone yet.")).toBeNull();
  });

  it("points a runner who follows nobody at usernames they already know", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(feed({ followeeCount: 0 }));
    // No follows opens on Your conditions; Following is a tab away.
    await user.click(screen.getByRole("button", { name: "Following" }));

    expect(screen.getByText("You don’t follow anyone yet.")).toBeVisible();
    expect(
      screen.getByText("Know a runner’s username? Find them and follow."),
    ).toBeVisible();
  });

  it("reads the foot line as one sentence", async () => {
    await renderFeedScreen(feed({ followeeCount: 1 }));
    expect(screen.getByText(/^Meanwhile:/u)).toHaveTextContent(
      /^Meanwhile: what people wore in your conditions$/u,
    );
  });

  it("switches to Your conditions from the foot link, which is not a second primary", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(feed({ followeeCount: 1 }));

    await user.click(
      screen.getByRole("button", {
        name: "what people wore in your conditions",
      }),
    );

    expect(
      screen.getByRole("button", { name: "Your conditions" }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  it("puts the focus on the Your conditions toggle when the foot link goes with Following (#1784)", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(feed({ followeeCount: 1 }));

    await user.click(
      screen.getByRole("button", {
        name: "what people wore in your conditions",
      }),
    );

    expect(
      screen.getByRole("button", { name: "Your conditions" }),
    ).toHaveFocus();
    expect(screen.getByRole("button", { name: "Following" })).not.toHaveFocus();
  });

  it("moves no focus on arrival, and moves it again each time the foot link is pressed", async () => {
    const user = userEvent.setup();
    await renderFeedScreen(feed({ followeeCount: 1 }));
    expect(document.body).toHaveFocus();

    const footLink = { name: "what people wore in your conditions" };
    await user.click(screen.getByRole("button", footLink));
    await user.click(screen.getByRole("button", { name: "Following" }));
    expect(screen.getByRole("button", { name: "Following" })).toHaveFocus();

    await user.click(screen.getByRole("button", footLink));
    expect(
      screen.getByRole("button", { name: "Your conditions" }),
    ).toHaveFocus();
  });

  it("reaches the feed's empty state without a conditions call", async () => {
    const conditionsFor = vi.fn(() => Promise.resolve(undefined));
    await renderFeedScreen(feed({ followeeCount: 1, conditionsFor }));
    expect(conditionsFor).not.toHaveBeenCalled();
  });
});

const resend = () => Promise.resolve({ status: "sent" } as const);

/**
`account`'s own band, as the route composes it.
*/
function band(isVerified: boolean): FeedProps["confirmBand"] {
  return (announce) => (
    <ConfirmEmailBand
      announce={announce}
      account={{
        email: "maya@example.com",
        isVerified,
        viewer: { homeZone: undefined },
      }}
      resend={resend}
    />
  );
}

describe("Feed: an unconfirmed runner (round 26 #11; FEED-11)", () => {
  it("carries the nag at the top of the screen, above the heading", async () => {
    await renderFeedScreen(feed({ confirmBand: band(false) }));

    const nag = screen.getByRole("complementary", {
      name: "Confirm your email",
    });
    expect(nag).toHaveTextContent(
      /^Confirm your email to share runs with other runners\./u,
    );
    const heading = screen.getByRole("heading", { name: "Feed" });
    // R58·286: TYPE.title in the page's own case.
    expect(heading).toHaveClass("font-display", "text-title");
    expect(heading).not.toHaveClass("uppercase");
    // R57·263: from 720 the column is 620 of content, its gutter the
    // page's.
    const column = heading.parentElement?.parentElement;
    expect(column).toHaveClass("wide:max-w-column", "px-5", "wide:px-0");
    expect(column).not.toHaveClass("wide:px-6");
    // The band comes first in the column: nothing above it.
    expect(nag.compareDocumentPosition(heading)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(nag.parentElement?.firstElementChild).toBe(nag);
  });

  it.each([
    ["Following", { items: [feedItem()] }],
    ["Following, empty", {}],
    ["Your conditions", { followeeCount: 0 }],
  ])(
    "says Resend's answer in the one region of %s, and drops it on a tab switch (#2243)",
    async (_, overrides) => {
      const user = userEvent.setup();
      await renderFeedScreen(feed({ confirmBand: band(false), ...overrides }));
      expect(screen.getByRole("status").textContent).toBe("");

      await user.click(screen.getByRole("button", { name: "Resend link" }));
      await waitFor(() => {
        expect(screen.getByRole("status").textContent).toBe(
          "Sent. A new link is on its way. The old one no longer works.",
        );
      });

      await user.click(screen.getByRole("button", { name: "Following" }));
      expect(screen.getByRole("status").textContent).toBe("");
    },
  );

  it("carries none once the address is confirmed", async () => {
    await renderFeedScreen(feed({ confirmBand: band(true) }));
    expect(screen.queryByRole("complementary")).toBeNull();
  });

  it("asks the server from any card's Useful, and opens one confirm sheet on its refusal", async () => {
    const user = userEvent.setup();
    const setUseful = vi.fn<SetUsefulFn>(unconfirmed);
    await renderFeedScreen(
      feed({
        items: [
          feedItem({ entryId: "01A", authorUsername: "dana" }),
          feedItem({ entryId: "01B", authorUsername: "mark" }),
        ],
        confirmBand: band(false),
        setUseful,
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    const [, second] = screen.getAllByRole("button", { name: /Useful/u });
    if (second === undefined) throw new Error("two cards, two Usefuls");
    await user.click(second);

    expect(setUseful).toHaveBeenCalledWith({
      data: { entryId: "01B", useful: true },
    });
    await waitFor(() => {
      expect(
        screen.getAllByRole("dialog", { name: "Confirm your email first" }),
      ).toHaveLength(1);
    });
    expect(second).toHaveAttribute("aria-pressed", "false");

    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("marks for a runner who confirmed since the page loaded, whatever the band still says", async () => {
    // A stale page: its loader saw an unconfirmed address, and the runner
    // has since confirmed in another tab. The server decides, and says yes.
    const user = userEvent.setup();
    const setUseful = vi.fn(useful);
    await renderFeedScreen(
      feed({ items: [feedItem()], confirmBand: band(false), setUseful }),
    );
    expect(
      screen.getByRole("complementary", { name: "Confirm your email" }),
    ).toBeVisible();

    const button = screen.getByRole("button", { name: /Useful/u });
    await user.click(button);

    expect(setUseful).toHaveBeenCalledOnce();
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-pressed", "true");
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

/**
Eighteen runners matched in the viewer's feels 44° damp.
*/
function matched(windowDays: 3 | 14): CompactConditionsResult {
  return {
    status: "matched",
    runners: 18,
    groups: [],
    dialed: { runners: 0, types: [] },
    windowDays,
    band: { feelsC: 6.7, minC: 3.7, maxC: 9.7, precip: "damp" },
  };
}

/**
The line, once it has arrived.
*/
async function arrivedLine(): Promise<Element | null> {
  return waitFor(() => {
    const line = document.querySelector("[data-part='compact-conditions']");
    expect(line).not.toBeNull();
    return line;
  });
}

describe("E1's compact line (FEED-9)", () => {
  it("says one runner in the singular (#1348)", async () => {
    await renderWithLine(
      feed({ items: [feedItem()], compact: { ...matched(3), runners: 1 } }),
    );
    expect(await arrivedLine()).toHaveTextContent(
      "1 runner logged feels 44° damp in the last 3 days.",
    );
  });

  it("tops Following with how many runners logged the viewer's conditions, feels-like (R65·383)", async () => {
    await renderWithLine(feed({ items: [feedItem()], compact: matched(3) }));
    const line = await arrivedLine();
    expect(line).toHaveTextContent(
      "18 runners logged feels 44° damp in the last 3 days.",
    );
    expect(line).toHaveTextContent(/^Same conditions · Feels/u);
    expect(line).toHaveClass("bg-teal");
    // Above the posts, inside Following.
    expect(line?.closest("[data-part='feed']")).not.toBeNull();
    // Visual Crossing's credit directly under the band, on the page's
    // ground rather than the teal (D-144), then the posts.
    const credit = line?.nextElementSibling;
    expect(credit).toHaveAccessibleName(WEATHER_CREDIT);
    expect(credit?.nextElementSibling).toBeNull();
    const posts = line?.parentElement?.nextElementSibling;
    expect(posts).toHaveAttribute("data-part", "posts");
    expect(posts?.firstElementChild).toHaveAttribute("data-part", "post");
  });

  it("says two weeks when the match had to widen", async () => {
    await renderWithLine(feed({ items: [feedItem()], compact: matched(14) }));
    expect(await arrivedLine()).toHaveTextContent(
      "18 runners logged feels 44° damp in the last 2 weeks.",
    );
  });

  it("draws the posts first, and the line when it arrives (owner, 2026-11-30)", async () => {
    const { promise: late, resolve: arrive } =
      Promise.withResolvers<CompactConditionsResult>();
    await renderWithLine(feed({ items: [feedItem()], compact: late }));

    expect(document.querySelector('[data-part="post"]')).not.toBeNull();
    expect(
      document.querySelector("[data-part='compact-conditions']"),
    ).toBeNull();

    await act(async () => {
      arrive(matched(3));
      await late;
    });
    expect(await arrivedLine()).toHaveTextContent("18 runners logged");
  });

  it("draws nothing without a match", async () => {
    await renderWithLine(feed({ items: [feedItem()] }));
    expect(
      document.querySelector("[data-part='compact-conditions']"),
    ).toBeNull();
  });
});

/**
 * A line the loader has not had back yet, and its arrival, inside `act`.
 */
function pendingLine() {
  const { promise, resolve } = Promise.withResolvers<
    CompactConditionsResult | undefined
  >();
  return {
    promise,
    arrive: async (result: CompactConditionsResult | undefined) => {
      await act(async () => {
        resolve(result);
        await promise;
      });
    },
  };
}

function theLine(): Element | null {
  return document.querySelector("[data-part='compact-conditions']");
}

/**
 * The route handing over a second load's line, as a loader refresh does
 * under a mounted screen.
 */
function Reloading({
  first,
  second,
}: Readonly<{
  first: Promise<CompactConditionsResult | undefined>;
  second: Promise<CompactConditionsResult | undefined>;
}>) {
  const [compact, setCompact] = useState(first);
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setCompact(second);
        }}
      >
        Reload
      </button>
      {feed({ items: [feedItem()], compact })}
    </>
  );
}

describe("E1's late line enters only at the top, with nothing focused (R65·383)", () => {
  afterEach(() => {
    globalThis.scrollTo(0, 0);
  });

  it("is inserted when it arrives at the top, with no space held for it before, and is not announced", async () => {
    const late = pendingLine();
    await renderWithLine(feed({ items: [feedItem()], compact: late.promise }));
    // Before: the posts come first. No placeholder.
    const list = document.querySelector("[data-part='feed']");
    expect(list?.children[0]).toHaveAttribute("data-part", "posts");

    await late.arrive(matched(3));

    const line = await arrivedLine();
    expect(list?.children[0]).toContainElement(line as HTMLElement);
    // Not announced: outside every live region, and the screen's one
    // status region says nothing about it.
    expect(
      line?.closest(
        "[aria-live], [role='status'], [role='alert'], [role='log']",
      ),
    ).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("");
  });

  it("is dropped when it arrives with the page scrolled, and stays dropped back at the top", async () => {
    const user = userEvent.setup();
    const late = pendingLine();
    await renderWithLine(feed({ items: [feedItem()], compact: late.promise }));
    globalThis.scrollTo(0, 1);

    await late.arrive(matched(3));
    expect(theLine()).toBeNull();

    // Back at the top, and the list drawn again: that load is decided.
    globalThis.scrollTo(0, 0);
    await user.click(screen.getByRole("button", { name: "Your conditions" }));
    await user.click(screen.getByRole("button", { name: "Following" }));
    expect(document.querySelector("[data-part='post']")).not.toBeNull();
    expect(theLine()).toBeNull();
  });

  it("is dropped when it arrives with a post focused", async () => {
    const late = pendingLine();
    await renderWithLine(feed({ items: [feedItem()], compact: late.promise }));
    act(() => {
      screen.getByRole("button", { name: /Useful/u }).focus();
    });

    await late.arrive(matched(3));
    expect(theLine()).toBeNull();
  });

  it("is inserted when the focus is above it, on the tabs", async () => {
    const late = pendingLine();
    await renderWithLine(feed({ items: [feedItem()], compact: late.promise }));
    act(() => {
      screen.getByRole("button", { name: "Following" }).focus();
    });

    await late.arrive(matched(3));
    expect(await arrivedLine()).toBeVisible();
  });

  it("is kept for Following when it arrives while Your conditions shows", async () => {
    const user = userEvent.setup();
    const late = pendingLine();
    await renderWithLine(feed({ items: [feedItem()], compact: late.promise }));
    await user.click(screen.getByRole("button", { name: "Your conditions" }));

    await late.arrive(matched(3));
    await user.click(screen.getByRole("button", { name: "Following" }));
    expect(await arrivedLine()).toBeVisible();
  });

  it("decides again on a reload", async () => {
    const user = userEvent.setup();
    const first = pendingLine();
    const second = pendingLine();
    await renderWithLine(
      <Reloading first={first.promise} second={second.promise} />,
    );
    await first.arrive(matched(3));
    expect(await arrivedLine()).toHaveTextContent("18 runners");

    await user.click(screen.getByRole("button", { name: "Reload" }));
    await second.arrive({ ...matched(3), runners: 7 });
    expect(theLine()).toHaveTextContent("7 runners");
  });

  it("leaves the line as it was when a reload lands scrolled", async () => {
    const user = userEvent.setup();
    const first = pendingLine();
    const second = pendingLine();
    await renderWithLine(
      <Reloading first={first.promise} second={second.promise} />,
    );
    await first.arrive(matched(3));
    await user.click(screen.getByRole("button", { name: "Reload" }));
    globalThis.scrollTo(0, 1);

    await second.arrive(undefined);
    expect(theLine()).toHaveTextContent("18 runners");
  });

  it("is not replaced by an earlier load that settles after a later one", async () => {
    const user = userEvent.setup();
    const first = pendingLine();
    const second = pendingLine();
    await renderWithLine(
      <Reloading first={first.promise} second={second.promise} />,
    );
    await user.click(screen.getByRole("button", { name: "Reload" }));

    await second.arrive({ ...matched(3), runners: 7 });
    await first.arrive(matched(3));
    expect(theLine()).toHaveTextContent("7 runners");
  });
});

describe("lineOrNothing", () => {
  it("passes the line through", async () => {
    const line = matched(3);
    expect(await lineOrNothing(Promise.resolve(line))).toBe(line);
  });

  it("answers nothing for a dropped request rather than rejecting", async () => {
    const dropped = Promise.reject(new TypeError("offline"));
    expect(await lineOrNothing(dropped)).toBeUndefined();
  });
});

describe("Feed: the phone's bell (Design 169.1)", () => {
  it("ends the title row, after Find a runner", async () => {
    await renderFeedScreen(withBell(feed()));
    expectBellEnding(screen.getByRole("heading", { name: "Feed" }));
  });
});
