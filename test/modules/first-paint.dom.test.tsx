import { describe, expect, it } from "vitest";
import { z } from "zod";

import { EntryDetail } from "../../src/modules/feed/entries/components/EntryDetail";
import { NoticeBand } from "../../src/modules/safety/notices/components/NoticeBand";
import { Feed } from "../../src/modules/feed/following/components/Feed";
import { OtherProfile } from "../../src/modules/feed/following/components/OtherProfile";
import { feedItem, firstPaintOf, MILES, NOW } from "./feed-fixtures";

/**
 * A screen's one status region says nothing in the page the server sends
 * (Accessibility Contract rule 08: announce what happened, never on
 * arrival). Read from first paint because every control on these screens
 * reports into the region on mount, which would hide a region that started
 * out saying something.
 */
const NOTHING = z.null().parse(JSON.parse("null"));
const done = () => Promise.resolve();
const followed = () => Promise.resolve(1_755_000_000);
const EMPTY_REGION = /<div role="status"[^>]*><\/div>/u;

describe("the status region on first paint", () => {
  // Arrived from a deleted entry, so each tab has "Kit deleted." to say:
  // it is put in the region after the page is up, never sent in it
  // (#1633 A3).
  it.each([
    ["Following", [feedItem()], 1],
    ["Following, empty", [], 1],
    ["Your conditions", [], 0],
  ])("is empty on %s", async (_, items, followeeCount) => {
    const html = await firstPaintOf(
      <Feed
        confirmBand={undefined}
        compact={Promise.resolve(undefined)}
        entryDeleted
        items={items}
        // A cursor, so Show more is on the page too: it reports into the
        // region only once pressed.
        nextCursor={{ createdAt: NOW, id: "01ENTRY" }}
        loadPage={() => Promise.reject(new Error("not pressed"))}
        followeeCount={followeeCount}
        now={NOW}
        units={MILES}
        unjudgedCount={0}
        setUseful={() =>
          Promise.resolve({ status: "set", useful: true, count: 1 })
        }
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
    expect(html).toMatch(EMPTY_REGION);
    expect(html).not.toContain("Kit deleted.");
  });

  it("is empty on D", async () => {
    const html = await firstPaintOf(
      <EntryDetail
        noticeBand={NoticeBand}
        deletePhoto={() => Promise.resolve()}
        units={MILES}
        now={NOW}
        viewerId="01STRANGER"
        shouldPromptVerdict={false}
        recordPrompted={done}
        setUseful={() =>
          Promise.resolve({ status: "set", useful: true, count: 1 })
        }
        entry={{
          id: "01ENTRY",
          userId: "01USER",
          authorUsername: "mark_t",
          runnerZone: undefined,
          runId: "01RUN",
          distanceM: 8047,
          durationS: 2600,
          startedAt: NOW,
          indoor: false,
          deviceName: undefined,
          verdict: undefined,
          audience: "runners",
          createdAt: NOW,
          items: [],
          photoKeys: [],
          tags: [],
          usefulCount: 0,
          conditions: undefined,
          underReview: false,
          effort: undefined,
          revision: undefined,
          viewerHasReacted: false,
        }}
      />,
    );
    expect(html).toMatch(EMPTY_REGION);
  });

  it("is empty on H", async () => {
    const html = await firstPaintOf(
      <OtherProfile
        profile={{
          userId: "01RAVI",
          username: "Ravi K",
          cityLabel: NOTHING,
          recentPublicEntries: [],
          units: { temp: "f", distance: "mi" },
        }}
        followedAt={undefined}
        follow={followed}
        unfollow={done}
      />,
    );
    expect(html).toMatch(EMPTY_REGION);
  });
});
