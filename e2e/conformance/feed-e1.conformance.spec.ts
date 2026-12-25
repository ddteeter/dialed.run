import { expect, test } from "../support/a11y";

import { nowSeconds } from "../../src/lib/now";
import { storageStateFor } from "../support/accounts";
import { PHONE } from "../support/bars";
import {
  cellsOf,
  fillOf,
  hydrated,
  leavesOf,
  openBoard,
  part,
} from "../support/conformance";
import {
  feedUserId,
  folded,
  partsIn,
  removeSeeded,
  seedEntry,
  seeded,
  seedFollow,
  seedPhoto,
  seedRunner,
  unfollowEveryone,
} from "./feed-support";

/**
 * E1, Following — round 22's "E1v1 Following" and "E1v1 Following empty".
 *
 * **A post's words are data, so the card is compared by composition**:
 * which parts, in what order, wearing which fill. The board's `dana_k`
 * and `8.1 MI` never enter the diff; its order and its teal do. The empty
 * state is copy and nothing else, so it is compared word for word.
 */
test.use({ storageState: storageStateFor("feed") });

const BOARD = "Round 22 Coverage.dc.html";
const CARD = "E1v1 Following";
const EMPTY = "E1v1 Following empty";

function drawnPost(state: string): string {
  return `${part(CARD, "post")}[data-state="${state}"]`;
}

/**
 * A drawn post's parts, less its caption: cut for v1 (D-167), and round
 * 48's notices supersede boards where they still draw it.
 */
async function drawnParts(
  page: import("@playwright/test").Page,
  state: string,
): Promise<string[]> {
  const parts = await partsIn(page, drawnPost(state));
  return parts.filter((name) => name !== "caption");
}

function builtPost(entryId: string): string {
  return `[data-part="post"]:has(a[href="/feed/entry/${entryId}"])`;
}

/**
The visible words of a region's leaves, as one line.
*/
async function spoken(
  page: import("@playwright/test").Page,
  selector: string,
): Promise<string> {
  const leaves = await leavesOf(page, selector);
  return folded(leaves.map((leaf) => leaf.text.toUpperCase())).join(" ");
}

/**
 * A zone where `now` is between 06:00 and 18:00: UTC through the day, and
 * twelve hours ahead (Etc/GMT-12) through the UTC night.
 */
function zoneAwayFromMidnight(nowS: number): string {
  const hour = new Date(nowS * 1000).getUTCHours();
  return hour >= 6 && hour < 18 ? "UTC" : "Etc/GMT-12";
}

test("E1's v1 card is composed as the board draws it, with a photo, without, and indoors", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");

  // ---- What the board draws ------------------------------------------
  await openBoard(page, BOARD, baseURL);
  const drawn = {
    withPhoto: await drawnParts(page, "with-photo"),
    noPhoto: await drawnParts(page, "no-photo"),
    indoor: await drawnParts(page, "no-conditions"),
    dialedFill: await fillOf(
      page,
      `${drawnPost("with-photo")} [data-part="verdict-badge"]`,
    ),
    indoorStrip: await cellsOf(
      page,
      `${drawnPost("no-conditions")} [data-part="run-strip"]`,
    ),
    zeroUseful: await spoken(
      page,
      `${drawnPost("no-conditions")} [data-part="reactions"]`,
    ),
  };
  // Guard the guard: an empty list compares equal to another empty one.
  expect(drawn.withPhoto, "the board has no E1 post regions").not.toHaveLength(
    0,
  );

  // ---- What we built --------------------------------------------------
  const rows = seeded();
  // Minutes back, not hours: today's run says only how long ago
  // (R55·204). The seeded runs have no zone of their own, so each card
  // reads in its runner's saved place (#925): a zone where now is at least
  // six hours from midnight, so the runs are today whatever the clock.
  const startedAt = nowSeconds() - 10 * 60;
  const runner = await seedRunner(
    rows,
    `e1_runner_${String(Date.now()).slice(-8)}`,
    zoneAwayFromMidnight(nowSeconds()),
  );
  const withPhoto = await seedEntry(rows, {
    userId: runner,
    place: { lat: 61.37, lng: 12.41 },
    startedAt,
    feelsLikeC: 5,
    verdict: 0,
  });
  const noPhoto = await seedEntry(rows, {
    userId: runner,
    place: { lat: 61.38, lng: 12.41 },
    startedAt: startedAt - 60,
    feelsLikeC: 8,
    verdict: 1,
  });
  const indoor = await seedEntry(rows, {
    userId: runner,
    place: { lat: 61.39, lng: 12.41 },
    startedAt: startedAt - 120,
    verdict: 0,
    isIndoor: true,
  });
  await seedPhoto(rows, withPhoto.entryId);
  await seedFollow(await feedUserId(), runner);

  try {
    await page.setViewportSize(PHONE);
    await page.goto("/feed");
    await hydrated(page);
    // Following anyone opens on Following (round 22).
    await expect(
      page.getByRole("button", { name: "Following" }),
    ).toHaveAttribute("aria-pressed", "true");

    // **The same parts, in the same fixed order**: author and badge,
    // photo, strip, Useful — and a missing one absent.
    expect(await partsIn(page, builtPost(withPhoto.entryId))).toEqual(
      drawn.withPhoto,
    );
    expect(await partsIn(page, builtPost(noPhoto.entryId))).toEqual(
      drawn.noPhoto,
    );
    expect(await partsIn(page, builtPost(indoor.entryId))).toEqual(
      drawn.indoor,
    );

    // **The badge is the T2 chip** (Round 62 · 361.5, which retired the
    // board's unfilled off verdicts): dialed teal, as the board draws it,
    // and an off verdict in its own T2 hue, here warm's quiet grey.
    expect(
      await fillOf(
        page,
        `${builtPost(withPhoto.entryId)} [data-part="verdict-badge"]`,
      ),
    ).toBe(drawn.dialedFill);
    expect(
      await fillOf(
        page,
        `${builtPost(noPhoto.entryId)} [data-part="verdict-badge"]`,
      ),
    ).toBe("--quiet");

    // **No conditions reads INDOOR**, behind the same divider — never a
    // dash. The distance is data; the divider and the word are not.
    const strip = await cellsOf(
      page,
      `${builtPost(indoor.entryId)} [data-part="run-strip"]`,
    );
    expect(strip).toHaveLength(drawn.indoorStrip.length);
    expect(strip.slice(1)).toEqual(drawn.indoorStrip.slice(1));

    // **Zero Useful reads "♡ USEFUL"**, with no zero. The board's "♡" is
    // not in the shipped Plex Mono subset, so it is drawn as the filled
    // heart's own "♥" with a stroke and no fill (#632 E2-08): the same
    // outline, in one face with the filled one.
    const reactions = `${builtPost(indoor.entryId)} [data-part="reactions"]`;
    expect(await spoken(page, reactions)).toBe(
      drawn.zeroUseful.replace("♡", "♥"),
    );
    const outline = page.locator(reactions).getByText("♥", { exact: true });
    await expect(outline).toHaveCSS(
      "-webkit-text-fill-color",
      "rgba(0, 0, 0, 0)",
    );
    await expect(outline).toHaveCSS("-webkit-text-stroke-width", "1px");
  } finally {
    await removeSeeded(rows);
  }
});

test("E1's empty Following says what the board says, word for word", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");

  await openBoard(page, BOARD, baseURL);
  const drawnCells = await cellsOf(
    page,
    `${part(EMPTY, "feed")}[data-state="empty"]`,
  );
  const drawnPrimary = await fillOf(page, part(EMPTY, "primary-action"));
  expect(drawnCells, "the board has no E1 empty region").not.toHaveLength(0);

  await unfollowEveryone(await feedUserId());
  await page.setViewportSize(PHONE);
  await page.goto("/feed");
  await hydrated(page);

  // **Zero follows lands on Your conditions** (round 22); Following is a
  // tab away, and the board's empty state is what is there.
  await expect(
    page.getByRole("button", { name: "Your conditions" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Following" }).click();

  const built = '[data-part="feed"][data-state="empty"]';
  await page.locator(built).waitFor();
  // The board's words but two lines (design-deltas 464): the owner's
  // (2026-12-24) for a runner who follows nobody. The board must still
  // draw the old ones, so this fails loudly once Design redraws it.
  const boardLead = "Nobody you follow has posted yet.";
  const boardLine = "Follow runners you already know by their username.";
  expect(drawnCells).toContain(boardLead);
  expect(drawnCells).toContain(boardLine);
  const accepted = drawnCells.map((cell) =>
    cell
      .replace(boardLead, "You don’t follow anyone yet.")
      .replace(boardLine, "Know a runner’s username? Find them and follow."),
  );
  expect(folded(await cellsOf(page, built))).toEqual(folded(accepted));
  expect(await fillOf(page, `${built} [data-part="primary-action"]`)).toBe(
    drawnPrimary,
  );
});
