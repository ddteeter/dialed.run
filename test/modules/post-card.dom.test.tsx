import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { PostCard } from "../../src/modules/feed/following/components/PostCard";
import { VerdictBadge } from "../../src/modules/feed/entries/components/VerdictBadge";
import type { SetUsefulFn } from "../../src/modules/feed/entries/components/useful-reaction";
import type { FeedItem } from "../../src/modules/feed/following/feed";
import { pointConditions } from "../feed/conditions-fixture";
import { WEATHER_CREDIT } from "../ui/weather-credit";
import {
  feedItem,
  MILES,
  NOW,
  renderFeedScreen,
  unconfirmed,
} from "./feed-fixtures";

/**
 * The v1 post card (round 22, "E1v1 Following"): author and badge, photo,
 * strip, Useful — in that order, and a missing part absent. The caption
 * is cut for v1 (D-167).
 */
const nothing: Setter = () =>
  Promise.resolve({ status: "set", useful: true, count: 1 });

type Setter = SetUsefulFn;

async function card(
  overrides: Partial<FeedItem> = {},
  setUseful: Setter = nothing,
  onStatus: (status: string) => void = vi.fn(),
) {
  await renderFeedScreen(
    <PostCard
      item={feedItem(overrides)}
      units={MILES}
      now={NOW}
      setUseful={setUseful}
      onStatus={onStatus}
    />,
  );
  const post = document.querySelector<HTMLElement>('[data-part="post"]');
  if (post === null) throw new Error("no post");
  return post;
}

/**
The card's parts, in document order, by round 22's names.
*/
function partsOf(post: HTMLElement): string[] {
  return [...post.querySelectorAll<HTMLElement>("[data-part]")].map(
    (element) => element.dataset.part ?? "",
  );
}

describe("PostCard: Garmin's credit (G1)", () => {
  it("is the line under the byline on a Garmin run", async () => {
    const post = await card({ deviceName: "Garmin" });
    const credit = post.querySelector("[data-part='garmin-attribution']");
    expect(credit).toHaveTextContent(/^Garmin$/u);
    // In the byline's own column, after the handle and the time.
    expect(credit?.parentElement?.firstElementChild).toHaveClass("text-body");
    expect(credit?.previousElementSibling).toHaveClass("text-muted");
  });

  it("is not there for any other run", async () => {
    const post = await card();
    expect(post.querySelector("[data-part='garmin-attribution']")).toBeNull();
  });
});

describe("PostCard: Visual Crossing's credit (R-179)", () => {
  it("is heard on a card alone, and drawn unheard when the list says it repeats", async () => {
    const reading = pointConditions({ tempC: 8, feelsLikeC: 6 });
    const alone = await card({ conditions: reading });
    expect(
      within(alone).getByRole("link", { name: WEATHER_CREDIT }),
    ).toBeVisible();
  });

  it("keeps the credit drawn, out of the tree and the Tab order, on a repeat", async () => {
    await renderFeedScreen(
      <PostCard
        item={feedItem({
          conditions: pointConditions({ tempC: 8, feelsLikeC: 6 }),
        })}
        units={MILES}
        now={NOW}
        setUseful={nothing}
        onStatus={vi.fn()}
        isCreditRepeated
      />,
    );
    const credit = screen.getByText("Visual Crossing", { selector: "a" });
    expect(credit).toBeVisible();
    expect(credit).toHaveAttribute("aria-hidden", "true");
    expect(credit).toHaveAttribute("tabindex", "-1");
    expect(credit).not.toHaveAttribute("aria-label");
  });

  it("is the strip's last item on a card, the label alone, and no sentence (Round 54 · 170)", async () => {
    const post = await card({
      conditions: pointConditions({ tempC: 8, feelsLikeC: 6 }),
    });
    const credit = within(post).getByRole("link", { name: WEATHER_CREDIT });
    expect(credit).toHaveTextContent(/^Visual Crossing$/u);
    expect(credit).toHaveClass(
      "font-mono",
      "text-mono-xs",
      "uppercase",
      "underline",
      "target",
    );
    expect(within(post).queryByText(WEATHER_CREDIT)).toBeNull();
    // It lies over the strip's right end, and the strip keeps that room
    // with an unseen copy of the label in the same step.
    const seat = credit.parentElement;
    expect(seat).toHaveClass("absolute", "right-0", "bottom-0", "min-h-target");
    expect(seat?.parentElement).toHaveClass("relative");
    expect(seat?.previousElementSibling).toContainElement(strip(post));
    const room = strip(post).lastElementChild;
    expect(room).toHaveTextContent(/^Visual Crossing$/u);
    expect(room).toHaveClass("invisible", "ml-auto", "text-mono-xs");
    expect(strip(post)).toHaveClass("min-h-target", "items-center");
  });
});

describe("PostCard: order and absence", () => {
  it("puts every part in the drawn order", async () => {
    const post = await card({
      verdict: 0,
      photoKeys: ["user/01/a.jpg", "user/01/b.jpg"],
    });

    expect(post).toHaveAttribute("data-state", "with-photo");
    // No caption: cut for v1 (D-167).
    expect(partsOf(post)).toStrictEqual([
      "author",
      "verdict-badge",
      "photo",
      "photo-counter",
      "run-strip",
      "reactions",
    ]);
    // One photo on the card, the first; the rest are D's pager.
    expect(post.querySelectorAll("img")).toHaveLength(1);
    expect(post.querySelector("img")).toHaveAttribute(
      "src",
      "/feed/photo/user/01/a.jpg",
    );
    // It carries only the counter, in mono, saying how many D has.
    const counter = within(post).getByText("1 / 2").parentElement;
    expect(counter).toHaveClass("text-mono-xs");
    // The card shows one photo of two, and says so (#1124).
    expect(within(post).getByText("Photo 1 of 2")).toHaveClass("sr-only");
    expect(counter?.parentElement).toHaveClass(
      "absolute",
      "right-3",
      "bottom-3",
    );
  });

  it("gives a lone photo no counter (round 35 #53c)", async () => {
    const post = await card({ photoKeys: ["user/01/a.jpg"] });
    expect(
      post.querySelector('[data-part="photo"]')?.querySelector("img"),
    ).toHaveAttribute("src", "/feed/photo/user/01/a.jpg");
    expect(within(post).queryByText(/\d \/ \d/u)).toBeNull();
  });

  it("is a whole post with no photo or verdict: author, strip, Useful", async () => {
    const post = await card();

    expect(post).toHaveAttribute("data-state", "no-photo");
    expect(partsOf(post)).toStrictEqual(["author", "run-strip", "reactions"]);
  });

  it("links everything but Useful to the entry", async () => {
    const post = await card({ entryId: "01A", verdict: 0 });

    const link = within(post).getByRole("link");
    expect(link).toHaveAttribute("href", "/feed/entry/01A");
    expect(link.querySelector('[data-part="run-strip"]')).not.toBeNull();
    expect(link).not.toContainElement(
      within(post).getByRole("button", { name: /Useful/u }),
    );
  });
});

describe("PostCard: the author row", () => {
  it("names the author, with their initial and when the run was", async () => {
    const post = await card({ authorUsername: "dana_k" });

    const author = post.querySelector('[data-part="author"]');
    // Today's run drops the clock (R55·204).
    expect(author).toHaveTextContent("D@dana_k2h ago");
    expect(screen.getByText("2h ago")).toHaveClass("font-mono");
  });

  it("says A runner for someone with no handle", async () => {
    const post = await card();
    expect(screen.getByText("A runner")).toBeVisible();
    // The avatar's initial falls back to "A runner" too.
    expect(
      post
        .querySelector('[data-part="author"]')
        ?.querySelector('[aria-hidden="true"]'),
    ).toHaveTextContent("A");
  });

  it("dates the run in its own zone", async () => {
    const post = await card({
      // Yesterday, so the clock shows: 10am UTC is 5am in Chicago.
      startedAt: NOW - 26 * 3600,
      conditions: {
        ...pointConditions({ tempC: 5, feelsLikeC: 3 }),
        timeZone: "America/Chicago",
      },
    });
    // The "·" is bound to the time (R55·204), which a text matcher would
    // normalise away, so the raw text is read.
    expect(post.querySelector('[data-part="author"]')?.textContent).toContain(
      "Yesterday\u{A0}· 5:00 AM",
    );
  });
});

describe("VerdictBadge", () => {
  it("fills dialed with the teal surface, as A3 does", async () => {
    await renderFeedScreen(<VerdictBadge verdict={0} />);
    const badge = screen.getByText("Dialed").parentElement;
    expect(badge).toHaveAttribute("data-part", "verdict-badge");
    expect(badge).toHaveClass("bg-teal");
    expect(badge).not.toHaveClass("border-ink");
    expect(screen.getByText("Dialed")).toHaveClass("font-mono");
  });

  it("draws an off verdict as an ink hairline, unfilled", async () => {
    await renderFeedScreen(<VerdictBadge verdict={1} />);
    const badge = screen.getByText("A bit warm").parentElement;
    expect(badge).toHaveClass("border", "border-ink");
    expect(badge).not.toHaveClass("bg-teal");
  });

  it("draws nothing for a verdict off the scale", async () => {
    const { container } = await renderFeedScreen(<VerdictBadge verdict={7} />);
    expect(container.querySelector('[data-part="verdict-badge"]')).toBeNull();
  });
});

function strip(post: HTMLElement): HTMLElement {
  const element = post.querySelector<HTMLElement>('[data-part="run-strip"]');
  if (element === null) throw new Error("no strip");
  return element;
}

function useful(): HTMLElement {
  return screen.getByRole("button", { name: /Useful/u });
}

function heart(): HTMLElement {
  return within(useful()).getByText("♥");
}

function divider(post: HTMLElement): HTMLElement | null {
  return strip(post).querySelector<HTMLElement>(".text-hairline");
}

const credit = () =>
  screen.queryByRole("link", {
    name: "Weather data provided by Visual Crossing",
  });

describe("PostCard: the strip", () => {
  it("reads DIST | TEMP · CONDITION, the conditions in teal", async () => {
    const post = await card({
      conditions: pointConditions({
        tempC: 5,
        feelsLikeC: 3,
        condition: "Rain",
      }),
    });

    expect(strip(post)).toHaveTextContent(
      "5.0 mi5.0 miles|41° · Rain41 degrees, RainVisual Crossing",
    );
    // Round 52 #158: drawn for the eye, said in words, once each.
    const reading = screen.getByText("41° · Rain");
    expect(reading.parentElement).toHaveClass("text-dialed-text");
    expect(reading).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByText("41 degrees, Rain")).toHaveClass("sr-only");
    // Spaced, as the Feed board writes "8.1 MI" (E1-08).
    expect(screen.getByText("5.0 mi").parentElement).toHaveClass("font-mono");
    // The board's "|", in the strip's mono on a centred row, not a
    // body-size sans one below the line (E1-08); a cell of the strip's
    // own, as the board's are.
    const rule = divider(post);
    expect(rule).toHaveAttribute("aria-hidden", "true");
    expect(rule).toHaveTextContent(/^\|$/u);
    expect(rule?.firstElementChild).toHaveClass("font-mono");
    expect(rule?.parentElement).toBe(strip(post));
    expect(strip(post)).toHaveClass("items-center", "whitespace-nowrap");
    // The sky word truncates before the credit wraps.
    expect(reading.closest(".truncate")).toHaveClass("min-w-0");
    expect(screen.getByText("5.0 miles")).toHaveClass("sr-only");
  });

  it("reads INDOOR when the run was indoors and has no conditions", async () => {
    const post = await card({ indoor: true });

    expect(strip(post)).toHaveTextContent("5.0 mi5.0 miles|Indoor");
    expect(divider(post)).not.toBeNull();
    expect(screen.getByText("Indoor")).toHaveClass("text-muted", "font-mono");
  });

  it("is one cell otherwise — no divider, no dash", async () => {
    const post = await card();
    expect(strip(post)).toHaveTextContent(/^5\.0 mi5\.0 miles$/u);
    expect(divider(post)).toBeNull();
  });

  it("credits Visual Crossing beside its reading, outside the link to D (FEED-8)", async () => {
    const post = await card({
      conditions: pointConditions({ tempC: 5, feelsLikeC: 3 }),
    });

    const link = credit();
    expect(link).toHaveAttribute("href", "https://www.visualcrossing.com/");
    expect(post).toContainElement(link);
    // A link inside a link is not a link: it sits between the strip's
    // link and Useful.
    expect(link?.parentElement?.closest("a")).toBeNull();
  });

  it("credits nobody for a band the runner set, or for no weather", async () => {
    await card({
      conditions: {
        ...pointConditions({ tempC: 5, feelsLikeC: 3 }),
        source: "manual",
      },
    });
    expect(credit()).toBeNull();
  });

  it("credits nobody when there are no conditions", async () => {
    await card({ indoor: true });
    expect(credit()).toBeNull();
  });
});

describe("PostCard: Useful", () => {
  it("reads ♡ USEFUL with no zero when nobody has marked it", async () => {
    await card({ usefulCount: 0 });
    expect(useful()).toHaveTextContent(/^♥ Useful\[Noting\]$/u);
    // ♡ is drawn as the same glyph outlined, so the two hearts are one
    // size from one face (E2-08).
    expect(heart()).toHaveClass(
      "[-webkit-text-fill-color:transparent]",
      "[-webkit-text-stroke:1px_currentColor]",
    );
    expect(useful()).toHaveAttribute("aria-pressed", "false");
    expect(useful()).toHaveClass("text-quiet");
    expect(useful()).toHaveAttribute("data-part", "reactions");
  });

  it("reads ♡ 11 USEFUL with a count, and ♥ in pink once the viewer has marked it", async () => {
    await card({ usefulCount: 11 });
    expect(useful()).toHaveTextContent(/^♥11 Useful\[Noting\]$/u);
  });

  it("wears the viewer's mark", async () => {
    await card({ usefulCount: 24, viewerHasReacted: true });
    expect(useful()).toHaveTextContent(/^♥24 Useful\[Noting\]$/u);
    expect(heart()).not.toHaveAttribute("class");
    expect(useful()).toHaveAttribute("aria-pressed", "true");
    expect(useful()).toHaveClass("font-semibold", "text-cold-text");
    expect(useful()).not.toHaveClass("text-quiet");
  });

  it("hides the heart from a screen reader — the pressed state says it", async () => {
    await card({ usefulCount: 3, authorUsername: "trail_7" });
    // The drawn words first, count and all (WCAG 2.5.3), then whose run.
    expect(useful()).toHaveAccessibleName("3 Useful, @trail_7’s run");
    expect(useful()).not.toHaveAttribute("aria-describedby");
  });

  it("names no zero when nobody has marked it", async () => {
    await card({ usefulCount: 0 });
    expect(useful()).toHaveAccessibleName("Useful, a runner’s run");
  });

  it("calls the viewer's own post their run", async () => {
    await card({ isOwn: true, authorUsername: "me", usefulCount: 1 });
    expect(useful()).toHaveAccessibleName("1 Useful, your run");
  });

  it("asks to mark it, waits behind [ Noting ], then shows the server's count", async () => {
    const user = userEvent.setup();
    const pending = Promise.withResolvers<{
      status: "set";
      useful: boolean;
      count: number;
    }>();
    const set = vi.fn(() => pending.promise);
    await card({ entryId: "01A", usefulCount: 2 }, set);
    const button = useful();

    await user.click(button);
    expect(set).toHaveBeenCalledWith({
      data: { entryId: "01A", useful: true },
    });
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Noting")).toBeVisible();
    // Set flush to the card's edge, where the heart starts (E1-07, N2-09).
    expect(button.querySelector(".grid")).toHaveClass("justify-items-start");
    expect(button).toHaveAttribute("aria-pressed", "false");
    // While it waits, the drawn [ Noting ] is the name.
    expect(button).toHaveAccessibleName("Noting");

    // The server's count, not the card's 2 + 1: two others marked it
    // while this card sat open.
    pending.resolve({ status: "set", useful: true, count: 5 });
    await waitFor(() => {
      expect(button).toHaveAttribute("aria-pressed", "true");
    });
    await waitFor(() => {
      expect(button).toHaveTextContent(/^♥5 Useful\[Noting\]$/u);
    });
    // The name follows the server's count, as the drawn words do.
    expect(button).toHaveAccessibleName("5 Useful, a runner’s run");
    expect(button).not.toHaveAttribute("aria-busy");
  });

  it("asks to take it back, and shows what the server then has", async () => {
    const user = userEvent.setup();
    const set = vi.fn<Setter>(() =>
      Promise.resolve({ status: "set", useful: false, count: 1 }),
    );
    await card({ entryId: "01A", usefulCount: 2, viewerHasReacted: true }, set);

    await user.click(useful());

    expect(set).toHaveBeenCalledWith({
      data: { entryId: "01A", useful: false },
    });
    await waitFor(() => {
      expect(useful()).toHaveAttribute("aria-pressed", "false");
    });
    // Once the leaving digit has rolled away.
    await waitFor(() => {
      expect(useful()).toHaveTextContent(/^♥1 Useful\[Noting\]$/u);
    });
  });

  it("believes the server over a stale card: marking what is already marked stays marked", async () => {
    // Another tab marked it; this card still says unmarked. The press asks
    // for "marked", and the server — which already has it — says so.
    const user = userEvent.setup();
    await card({ usefulCount: 0 }, () =>
      Promise.resolve({ status: "set", useful: true, count: 1 }),
    );

    await user.click(useful());

    await waitFor(() => {
      expect(useful()).toHaveTextContent(/^♥1 Useful\[Noting\]$/u);
    });
  });

  it("fails with the band under it, naming the state still true, and reports the sentence", async () => {
    const user = userEvent.setup();
    const onStatus = vi.fn();
    await card(
      { usefulCount: 2 },
      () => Promise.reject(new TypeError("offline")),
      onStatus,
    );

    await user.click(useful());

    expect(await screen.findByText("Not marked")).toBeVisible();
    expect(screen.getByText("Your connection dropped.")).toBeVisible();
    expect(onStatus).toHaveBeenLastCalledWith(
      "Not marked. Your connection dropped.",
    );
    // No optimistic count to take back.
    expect(useful()).toHaveTextContent(/^♥2 Useful\[Noting\]$/u);
  });

  it("says Still marked when taking one back fails", async () => {
    const user = userEvent.setup();
    await card({ usefulCount: 2, viewerHasReacted: true }, () =>
      Promise.reject(new TypeError("offline")),
    );

    await user.click(useful());

    expect(await screen.findByText("Still marked")).toBeVisible();
  });

  it("tries again with the same request, so a mark whose answer was lost is not taken back", async () => {
    // The first press landed and only its answer was lost. A toggle would
    // have unmarked it on the retry; a set asks for "marked" again.
    const user = userEvent.setup();
    const set = vi
      .fn<Setter>()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce({ status: "set", useful: true, count: 1 });
    await card({ entryId: "01A", usefulCount: 0 }, set);

    await user.click(useful());
    await user.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(useful()).toHaveAttribute("aria-pressed", "true");
    });
    expect(set.mock.calls).toStrictEqual([
      [{ data: { entryId: "01A", useful: true } }],
      [{ data: { entryId: "01A", useful: true } }],
    ]);
    expect(screen.queryByText("Not marked")).toBeNull();
  });
});

describe("PostCard: the author's under-review marker (R-62, D-67; round 29 #4)", () => {
  it("sits in the author row before the badge, where SHARED would be", async () => {
    const post = await card({
      underReview: true,
      isOwn: true,
      verdict: 0,
    });

    expect(partsOf(post).slice(0, 4)).toStrictEqual([
      "author",
      "review-tag",
      "verdict-badge",
      "run-strip",
    ]);
  });

  it("is bracketed MONO.xs in ink, and says the board's sentence aloud", async () => {
    const post = await card({ underReview: true, isOwn: true });
    const tag = post.querySelector<HTMLElement>('[data-part="review-tag"]');
    if (tag === null) throw new Error("no tag");

    // Ink, not muted: the runner can't fix it, and not pink, so it does
    // not read as a press (round 29 #4).
    expect(tag).toHaveClass("text-ink");
    const drawn = tag.querySelector('[aria-hidden="true"]');
    expect(drawn).toHaveTextContent("[Under review]");
    expect(drawn?.firstElementChild).toHaveClass("text-mono-xs");
    // The card's link is what a screen reader lands on, and it says the
    // sentence rather than the brackets.
    const link = within(post).getByRole("link");
    expect(link).toHaveAccessibleName(
      /Under review, other runners can't see this/,
    );
    expect(link).not.toHaveAccessibleName(/\[Under review\]/);
  });

  it("is absent from every other card", async () => {
    const post = await card({ underReview: false });

    expect(post.querySelector('[data-part="review-tag"]')).toBeNull();
    expect(screen.queryByText(/Under review/u)).toBeNull();
  });
});

describe("PostCard: the byline and Useful (R55·204–205)", () => {
  it("centres the avatar, tag and badge on the handle's line, and lets the meta wrap under it", async () => {
    const post = await card({ verdict: 0, underReview: true });
    const author = post.querySelector('[data-part="author"]');
    expect(author).toHaveClass("flex", "items-start", "gap-3");
    expect(author).not.toHaveClass("items-center");
    const avatar = author?.querySelector('[aria-hidden="true"]');
    expect(avatar?.parentElement).toHaveClass("-my-2", "shrink-0");
    const badge = post.querySelector('[data-part="verdict-badge"]');
    const end = badge?.parentElement;
    expect(end).toContainElement(
      post.querySelector('[data-part="review-tag"]'),
    );
    expect(end).toHaveClass("flex", "shrink-0", "whitespace-nowrap");
  });

  it("grows Useful's 44 target into the post's padding", async () => {
    const post = await card();
    const useful = within(post).getByRole("button", { name: /Useful/u });
    expect(useful).toHaveClass("target", "-my-3", "self-start");
  });
});

describe("PostCard: the viewer's own post says so (the Feed board)", () => {
  it("ends the time line with YOU on the viewer's own post", async () => {
    const post = await card({ isOwn: true });
    const author = post.querySelector('[data-part="author"]');

    expect(author?.textContent).toMatch(/^AA runner2h ago\u{A0}· You$/u);
  });

  it("says nothing of the kind on anyone else's", async () => {
    const post = await card({ isOwn: false });
    const author = post.querySelector('[data-part="author"]');

    expect(author?.textContent).not.toMatch(/You/u);
  });
});

describe("PostCard: Useful waits for a confirmed address (round 26 #11; seam 7)", () => {
  it("asks the server on every press, and opens the sheet only on its refusal", async () => {
    // Drawn at full strength (rule 07, "not yet"), and the server decides:
    // the page's answer about the address is as old as its loader.
    const user = userEvent.setup();
    const onStatus = vi.fn();
    const set = vi.fn<Setter>(unconfirmed);
    await card({ entryId: "01A", usefulCount: 2 }, set, onStatus);
    expect(useful()).not.toHaveAttribute("aria-disabled");

    await user.click(useful());

    expect(set).toHaveBeenCalledWith({
      data: { entryId: "01A", useful: true },
    });
    // The root's sheet, led by Useful's sentence (D-113).
    expect(
      await screen.findByRole("dialog", { name: "Confirm your email first" }),
    ).toHaveTextContent("Opened from useful");
    await waitFor(() => {
      expect(useful()).not.toHaveAttribute("aria-busy");
    });
    // Nothing changed, so the mark and the count stay as they were.
    expect(useful()).toHaveAttribute("aria-pressed", "false");
    expect(useful()).toHaveTextContent(/^♥2 Useful\[Noting\]$/u);
    // A refusal is an answer, not a failure: no band, nothing announced.
    expect(screen.queryByText("Not marked")).toBeNull();
    expect(onStatus).toHaveBeenLastCalledWith("");
  });

  it("asks a runner the server says yes to nothing", async () => {
    const user = userEvent.setup();
    await card({ usefulCount: 0 }, nothing, vi.fn());

    await user.click(useful());

    await waitFor(() => {
      expect(useful()).toHaveAttribute("aria-pressed", "true");
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("PostCard: a run with no zone of its own (#925)", () => {
  // NOW is 12:00 UTC. A run 13 hours back is yesterday in UTC and the
  // same morning in Tokyo.
  const thirteenHoursBack = NOW - 13 * 3600;

  it("reads its day in its runner's saved zone", async () => {
    const post = await card({
      startedAt: thirteenHoursBack,
      indoor: true,
      conditions: undefined,
      runnerZone: "Asia/Tokyo",
    });
    expect(post).toHaveTextContent("13h ago");
    expect(post).not.toHaveTextContent("Yesterday");
  });

  it("reads it in UTC when its runner has no zone either", async () => {
    const post = await card({
      startedAt: thirteenHoursBack,
      indoor: true,
      conditions: undefined,
      runnerZone: undefined,
    });
    expect(post).toHaveTextContent("Yesterday · 11:00 PM");
  });
});
