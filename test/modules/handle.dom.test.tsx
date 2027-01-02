import { render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { EntryDetail } from "../../src/modules/feed/entries/components/EntryDetail";
import { NoticeBand } from "../../src/modules/safety/notices/components/NoticeBand";
import {
  Handle,
  handleText,
} from "../../src/modules/feed/following/components/Handle";
import { OwnProfile } from "../../src/modules/feed/following/components/OwnProfile";
import { RunnerAtHandle } from "../../src/modules/feed/following/components/RunnerAtHandle";
import type { entryDetailForViewer } from "../../src/modules/feed/entries/entries";
import type {
  OtherProfile,
  OwnProfile as OwnProfileData,
} from "../../src/modules/feed/following/profiles";
import {
  expectBellEnding,
  MILES,
  renderFeedScreen,
  unconfirmed,
  withBell,
} from "./feed-fixtures";
import { expectTheColumn } from "../ui/the-column";

/**
 * Round 26 #7's handle placements (FEED-10), `/@handle`'s two pages, and
 * R-62's under-review marker on D (FEED-6).
 */
const NOTHING = z.null().parse(JSON.parse("null"));
const done = () => Promise.resolve();
const followed = () => Promise.resolve(1_755_000_000);

describe("Handle", () => {
  it("is the handle with its @, in Archivo 600 and never mono", () => {
    render(<Handle username="maya_runs" />);
    const handle = screen.getByText("@maya_runs");
    expect(handle).toHaveClass("font-sans", "font-semibold");
    expect(handle).not.toHaveClass("font-mono");
  });

  it("keeps the handle as stored — it is lowercase already, so nothing shouts it", () => {
    render(<Handle username="maya_runs" />);
    expect(screen.getByText("@maya_runs")).not.toHaveClass("uppercase");
  });

  it("says A runner, without an @, for an account with no handle", () => {
    expect(handleText(undefined)).toBe("A runner");
    expect(handleText(NOTHING)).toBe("A runner");
    expect(handleText("ana")).toBe("@ana");
  });
});

function ownProfile(overrides: Partial<OwnProfileData> = {}): OwnProfileData {
  return {
    userId: "01USER",
    username: "dana_kim",
    cityLabel: undefined,
    thermalLevel: undefined,
    followerCount: 0,
    followingCount: 0,
    entryCount: 0,
    runCount: 0,
    coverage: [],
    mostWornItems: [],
    units: { temp: "f", distance: "mi" },
    recentEntries: [],
    ...overrides,
  };
}

describe("G's heading", () => {
  it("is the runner's @handle in the handle style", async () => {
    await renderFeedScreen(
      <OwnProfile confirmBand={undefined} profile={ownProfile()} />,
    );
    const heading = screen.getByRole("heading", { name: "@dana_kim" });
    expect(heading.querySelector(".font-semibold")).toHaveTextContent(
      "@dana_kim",
    );
    expect(heading.querySelector(".font-mono")).toBeNull();
  });
});

const ravi: OtherProfile = {
  userId: "01RAVI",
  username: "ravi_k",
  cityLabel: NOTHING,
  recentPublicEntries: [],
  units: { temp: "f", distance: "mi" },
};

describe("RunnerAtHandle", () => {
  it("shows the runner holding the handle, with the report control made for them", async () => {
    const reportFor = vi.fn((profile: OtherProfile) => (
      <button type="button">Report {profile.userId}</button>
    ));
    await renderFeedScreen(
      <RunnerAtHandle
        found={{ kind: "runner", profile: ravi, followedAt: 1_755_000_000 }}
        follow={followed}
        unfollow={done}
        reportAffordanceFor={reportFor}
      />,
    );

    expectTheColumn();
    expect(screen.getByRole("heading", { name: "@ravi_k" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Following" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Report 01RAVI" })).toBeVisible();
    expect(reportFor).toHaveBeenCalledOnce();
    expect(reportFor.mock.calls[0]?.[0]).toBe(ravi);
  });

  it("opens the confirm sheet when the server refuses a follow, and stays unfollowed (design 133, D-113)", async () => {
    const user = userEvent.setup();
    const follow = vi.fn(unconfirmed);
    await renderFeedScreen(
      <RunnerAtHandle
        found={{ kind: "runner", profile: ravi, followedAt: undefined }}
        follow={follow}
        unfollow={done}
        reportAffordanceFor={() => NOTHING}
      />,
    );
    expect(screen.queryByRole("dialog")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Follow" }));

    expect(follow).toHaveBeenCalledWith({ data: { userId: "01RAVI" } });
    expect(
      await screen.findByRole("dialog", { name: "Confirm your email first" }),
    ).toHaveTextContent("Opened from follow");
    // Nothing changed, and nothing failed: the pill is as it was, with no
    // band under it.
    expect(screen.getByRole("button", { name: "Follow" })).toBeVisible();
    expect(screen.queryByText("Not following")).toBeNull();
  });

  it("says only that an old handle's runner changed their name, with the way back", async () => {
    const reportFor = vi.fn((): ReactNode => NOTHING);
    await renderFeedScreen(
      <RunnerAtHandle
        found={{ kind: "changed" }}
        follow={followed}
        unfollow={done}
        reportAffordanceFor={reportFor}
      />,
      // Under /feed, where the router would call a prefix match current.
      "/feed/u/old_name",
    );

    expectTheColumn();
    expect(
      screen.getByText("This runner changed their username."),
    ).toBeVisible();
    // The sentence is the page's one heading, its h1, in the lead it was
    // drawn in (#1633 A33).
    expectOneH1("This runner changed their username.");
    expect(screen.getByRole("link", { name: "Back to feed" })).toHaveAttribute(
      "href",
      "/feed",
    );
    // Back is never where the runner is.
    expect(
      screen.getByRole("link", { name: "Back to feed" }),
    ).not.toHaveAttribute("aria-current");
    // Nobody to follow, report or name.
    expect(screen.queryByRole("button")).toBeNull();
    expect(reportFor).not.toHaveBeenCalled();
  });

  it("says only that a deleted account's runner isn't here — not a rename, not a deletion — with the way back", async () => {
    const reportFor = vi.fn((): ReactNode => NOTHING);
    await renderFeedScreen(
      <RunnerAtHandle
        found={{ kind: "gone" }}
        follow={followed}
        unfollow={done}
        reportAffordanceFor={reportFor}
      />,
    );

    expect(screen.getByText("This runner isn't here.")).toBeVisible();
    expectOneH1("This runner isn't here.");
    expect(screen.queryByText(/changed their username/u)).toBeNull();
    expect(screen.getByRole("link", { name: "Back to feed" })).toHaveAttribute(
      "href",
      "/feed",
    );
    expect(screen.queryByRole("button")).toBeNull();
    expect(reportFor).not.toHaveBeenCalled();
  });
});

/**
 * A missing runner's page: exactly one heading, the h1, and it is the
 * sentence, drawn as the lead (#1633 A33).
 */
function expectOneH1(sentence: string): void {
  const [h1, ...others] = screen.getAllByRole("heading");
  expect(others).toHaveLength(0);
  expect(h1).toHaveProperty("tagName", "H1");
  expect(h1).toHaveAccessibleName(sentence);
  expect(h1).toHaveClass("m-0", "text-lead");
}

type Entry = NonNullable<Awaited<ReturnType<typeof entryDetailForViewer>>>;

function entry(isUnderReview: boolean): Entry {
  return {
    id: "01ENTRY",
    userId: "01USER",
    authorUsername: "mark_t",
    runnerZone: undefined,
    runId: "01RUN",
    distanceM: 8047,
    durationS: 2600,
    startedAt: 1_755_000_000,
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
    underReview: isUnderReview,
    effort: undefined,
    revision: undefined,
    viewerHasReacted: false,
  };
}

async function detailFor(isUnderReview: boolean) {
  await renderFeedScreen(
    <EntryDetail
      noticeBand={NoticeBand}
      deletePhoto={() => Promise.resolve()}
      units={MILES}
      now={1_755_000_000}
      entry={entry(isUnderReview)}
      viewerId="01USER"
      shouldPromptVerdict={false}
      recordPrompted={done}
      setUseful={() =>
        Promise.resolve({ status: "set", useful: true, count: 1 })
      }
    />,
  );
}

describe("D's under-review band (R-62; round 28 #6)", () => {
  it("puts HIDDEN WHILE WE CHECK at the top, in the board's words, and no tag", async () => {
    await detailFor(true);
    const band = document.querySelector<HTMLElement>(
      '[data-part="notice-band"]',
    );
    if (band === null) throw new Error("no band");

    expect([...band.children].map((line) => line.textContent)).toStrictEqual([
      "Hidden while we check",
      "Other runners can't see this while we look at it.",
      "You can still change its pieces or delete it.",
    ]);
    // First under the heading row, before the strip: "the band at the top".
    const heading = screen.getByRole("heading", { name: "Your run" });
    expect(heading.parentElement?.nextElementSibling).toBe(band);
    // Nothing to retry, so no button in it.
    expect(band.querySelector("button")).toBeNull();
    expect(document.querySelector('[data-part="review-tag"]')).toBeNull();
  });

  it("is absent on an entry nobody has hidden", async () => {
    await detailFor(false);
    expect(document.querySelector('[data-part="notice-band"]')).toBeNull();
    expect(screen.queryByText(/while we check/iu)).toBeNull();
  });
});

describe("RunnerAtHandle: the phone's bell (Design 169.1)", () => {
  it("ends the back row when nobody holds the handle", async () => {
    await renderFeedScreen(
      withBell(
        <RunnerAtHandle
          found={{ kind: "gone" }}
          follow={followed}
          unfollow={done}
          reportAffordanceFor={() => NOTHING}
        />,
      ),
    );
    expectBellEnding(screen.getByRole("link", { name: "Back to feed" }));
  });
});
