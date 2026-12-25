/**
 * Covers, beside `feed.journey.spec.ts`: the author's own under-review
 * entry marked `[UNDER REVIEW]` on the card, first on G's Recent entries
 * row (round 35 #53b) and with HIDDEN WHILE WE CHECK on D (FEED-6, D-67;
 * round 28 #6, round 29 #4), posts divided by a hairline, not a gutter
 * (round 40 C5b), a runner taking back their own entry — one photo by the
 * remove glyph on it, then the whole entry from under YOURS (task 128 ·
 * SAF-3; round 27 #26) — `/feed/u/old` saying the runner changed their
 * name (FEED-10) and a never-held `/feed/u/<handle>` saying "This runner
 * isn't here." (round 28 #11), and the shell at both widths (task 115).
 * Show more reaching the 21st kit past the first page (#1355). The
 * unconfirmed runner is `feed-unconfirmed.spec.ts`'s.
 *
 * Each test seeds the rows it reads, with ids it generated, and removes
 * exactly those: the feed account is the journey's too.
 */
import { eq, inArray } from "drizzle-orm";

import {
  entryPhotos,
  idempotencyKeys,
  usernameHistory,
} from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import {
  feedUserId,
  removeSeeded,
  seedEntry,
  seedFollow,
  seedRunner,
  seeded,
} from "../conformance/feed-support";
import type { Seeded } from "../conformance/feed-support";
import { storageStateFor } from "../support/accounts";
import { expect, test } from "../support/a11y";
import { DESK, PHONE, bar, launcher } from "../support/bars";
import { hydrated } from "../support/demo";
import { drawnTextsOf } from "../support/drawn-text";
import { withLocalDb } from "../support/local-db";
import { putSamplePhotos } from "../support/media";
import { RUNNER_PLACE, seedFollowedPost } from "./followed-runner";

test.use({ storageState: storageStateFor("feed") });

/**
 * What the running test seeded. Removed in a hook, not in the test's own
 * `finally`: a test that times out is never resumed, so its `finally` never
 * runs, and "Show more"'s 21 kits once broke the three tests after it.
 */
const toRemove: Seeded[] = [];

function seededHere(): Seeded {
  const rows = seeded();
  toRemove.push(rows);
  return rows;
}

test.afterEach(async () => {
  for (const rows of toRemove.splice(0)) {
    await removeSeeded(rows);
    // Each seeded photo's upload key is the photo's own id.
    await withLocalDb(({ core }) =>
      core
        .delete(idempotencyKeys)
        .where(inArray(idempotencyKeys.idempotencyKey, rows.photos)),
    );
  }
});

/**
 * The feed runner's own shared entry with two photos, in storage as well
 * as in the table, so the card has a "1 / 2" and D has two to take back.
 */
async function seedOwnEntry(
  rows: Seeded,
  ownerId: string,
  params: { isUnderReview: boolean },
): Promise<string> {
  const { entryId } = await seedEntry(rows, {
    userId: ownerId,
    place: RUNNER_PLACE,
    startedAt: nowSeconds() - 7200,
    verdict: 0,
    moderationStatus: params.isUnderReview ? "hidden_pending_review" : "ok",
  });
  const photoIds = [newUlid(), newUlid()];
  rows.photos.push(...photoIds);
  const photoKeys = photoIds.map(
    (photoId) => `entries/${ownerId}/${entryId}/${photoId}`,
  );
  await putSamplePhotos(photoKeys);
  await withLocalDb(async ({ core }) => {
    await core.insert(entryPhotos).values(
      photoIds.map((id, position) => ({
        id,
        entryId,
        photoKey: photoKeys[position] ?? "",
        position,
        screenStatus: "pass" as const,
      })),
    );
    // The row a real upload leaves beside its photo: without it a photo
    // this new reads as one still uploading, and a clean-up asks more.
    await core.insert(idempotencyKeys).values(
      photoIds.map((idempotencyKey, position) => ({
        userId: ownerId,
        kind: "entry_photo" as const,
        idempotencyKey,
        targetId: photoKeys[position] ?? "",
        createdAt: nowSeconds(),
      })),
    );
  });
  return entryId;
}

test("your own entry under review is marked to you: on the card, on G, on D", async ({
  page,
}) => {
  const rows = seededHere();
  const viewerId = await feedUserId();
  await seedFollowedPost(rows, viewerId);
  // D-67: reports have hidden it pending review. Nobody else can see it
  // now — but its author still does, marked, on the card and on D.
  const ownEntryId = await seedOwnEntry(rows, viewerId, {
    isUnderReview: true,
  });
  await page.goto("/feed");
  await hydrated(page);
  // R55·205: posts are split by an 8 --tint band, edge to edge, and each
  // post keeps SPACE[4] above and below. Read as the browser drew it,
  // so a class Tailwind did not generate fails here.
  const posts = page.locator('[data-part="posts"] > [data-part="post"]');
  await expect(posts.nth(1)).toBeVisible();
  await posts.nth(1).scrollIntoViewIfNeeded();
  // The rule is drawn under every post but the last (`divide-y`).
  const drawn = await posts.first().evaluate((post) => {
    const style = getComputedStyle(post);
    return {
      rule: `${style.borderBottomWidth} ${style.borderBottomStyle}`,
      padding: `${style.paddingTop} ${style.paddingBottom}`,
    };
  });
  expect(drawn).toEqual({ rule: "8px solid", padding: "16px 16px" });
  // Found by its link: the caption that named it is cut (D-167).
  const ownCard = page.locator('[data-part="post"]').filter({
    has: page.locator(`a[href="/feed/entry/${ownEntryId}"]`),
  });
  // Round 29 #4: in the author row, before the badge, in ink — and said
  // aloud as the board's sentence. The card also says YOU, and its photo
  // carries 1 / 2.
  const tag = ownCard.locator('[data-part="author"] [data-part="review-tag"]');
  await expect(tag.locator(':scope > [aria-hidden="true"]')).toHaveText(
    "[Under review]",
    { ignoreCase: true },
  );
  await expect(ownCard.locator('a[href^="/feed/entry/"]')).toHaveAccessibleName(
    /Under review, other runners can't see this/u,
  );
  // "· You" drawn after its time, the dot said as a comma (#1639 A10).
  const you = ownCard.getByText(/You$/u);
  await expect(you).toBeVisible();
  expect(await drawnTextsOf(you)).toEqual([
    expect.stringMatching(/\u{A0}· You$/u),
  ]);
  await expect(ownCard.getByText("1 / 2")).toBeVisible();

  // G's Recent entries (R55·210): the link names the run's day, and
  // the meta line under it carries the tag.
  await page.goto("/feed/me");
  await hydrated(page);
  await expect(
    page.getByRole("heading", { name: "Recent kits" }),
  ).toBeVisible();
  const ownRow = page.locator("li").filter({
    has: page.locator(`a[href="/feed/entry/${ownEntryId}"]`),
  });
  // R55·210: the date is the link, "Sat, Aug 29"; the meta line under
  // it ends on the card's tag, outside the link.
  await expect(ownRow.getByRole("link")).toHaveAccessibleName(
    /^[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2}$/u,
  );
  await expect(
    ownRow.locator('[data-part="run-meta"] [data-part="review-tag"]'),
  ).toHaveCount(1);

  // D · HIDDEN WHILE WE CHECK, at the top.
  await page.goto("/feed");
  await hydrated(page);
  await ownCard.locator('[data-part="run-strip"]').click();
  await hydrated(page);
  const hiddenBand = page.locator('[data-part="notice-band"]');
  await expect(hiddenBand).toContainText(
    "Other runners can't see this while we look at it.",
  );
  await expect(hiddenBand).toContainText(
    "You can still change its pieces or delete it.",
  );
  await expect(page.locator('[data-part="review-tag"]')).toHaveCount(0);
});

/**
 * A fixed-offset zone where it is about noon at `epochSeconds`, for a
 * runner whose kits were seeded in the minutes before it. They all fall on
 * that day there, so each reads "Nm ago" whenever the suite runs (#1456:
 * read in UTC, a run just after midnight heard "Yesterday" and a clock).
 * The `Etc/GMT` zones count hours west of Greenwich as positive.
 */
function noonZoneAt(epochSeconds: number): string {
  const hoursToNoon = 12 - new Date(epochSeconds * 1000).getUTCHours();
  if (hoursToNoon === 0) return "Etc/GMT";
  return hoursToNoon > 0
    ? `Etc/GMT-${String(hoursToNoon)}`
    : `Etc/GMT+${String(-hoursToNoon)}`;
}

test("Show more reaches the kits past the first page (#1355)", async ({
  page,
}) => {
  const rows = seededHere();
  const viewerId = await feedUserId();
  const runnerId = await seedRunner(
    rows,
    `pages_${String(Date.now()).slice(-8)}`,
    noonZoneAt(nowSeconds()),
  );
  await seedFollow(viewerId, runnerId);
  // One more than a page, a minute apart and newer than anything else
  // the feed holds, so the oldest is the one the first page leaves out.
  const entryIds: string[] = [];
  for (let minute = 1; minute <= 21; minute += 1) {
    const { entryId } = await seedEntry(rows, {
      userId: runnerId,
      place: RUNNER_PLACE,
      startedAt: nowSeconds() - minute * 60,
      verdict: 0,
    });
    entryIds.push(entryId);
  }
  const cardOf = (entryId: string) =>
    page.locator('[data-part="posts"] > [data-part="post"]').filter({
      has: page.locator(`a[href="/feed/entry/${entryId}"]`),
    });
  const [newest] = entryIds;
  const oldest = entryIds.at(-1);
  if (newest === undefined || oldest === undefined) {
    throw new Error("no kits seeded");
  }

  await page.goto("/feed");
  await hydrated(page);
  await expect(cardOf(newest)).toBeVisible();
  await expect(cardOf(oldest)).toHaveCount(0);

  await page.getByRole("button", { name: "Show more" }).click();

  await expect(cardOf(oldest)).toBeVisible();
  // That was the last page: the feed's end takes the pill's place and
  // its focus (R65·384).
  await expect(page.getByText("That's everyone you follow")).toBeFocused();
});

test("your own entry: take back one photo, then the whole entry", async ({
  page,
}) => {
  const rows = seededHere();
  const viewerId = await feedUserId();
  const ownEntryId = await seedOwnEntry(rows, viewerId, {
    isUnderReview: false,
  });
  await page.goto(`/feed/entry/${ownEntryId}`);
  await hydrated(page);
  await page.getByRole("button", { name: "Delete photo 2" }).click();
  await expect(
    page.getByRole("heading", { name: "Delete photo 2?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Delete photo", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Delete photo 2" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Delete photo 1" }),
  ).toBeVisible();
  // Said in D's own region, and focus lands on the photo left
  // (#1633 A3).
  await expect(
    page.getByRole("status").getByText("Photo deleted."),
  ).toBeAttached();
  await expect(
    page.getByRole("button", { name: "Delete photo 1" }),
  ).toBeFocused();

  // …or the whole entry, from the foot under YOURS.
  await page.getByRole("button", { name: "Delete this kit" }).click();
  await expect(
    page.getByRole("heading", { name: "Delete this kit?" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Delete kit", exact: true }).click();
  await expect(page).not.toHaveURL(new RegExp(ownEntryId));
  // The feed says so in its region (#1633 A3).
  await expect(page).toHaveURL(/\/feed\?deleted=true$/u);
  await expect(
    page.getByRole("status").getByText("Kit deleted."),
  ).toBeAttached();
  await page.goto(`/feed/entry/${ownEntryId}`);
  await expect(page).not.toHaveURL(new RegExp(ownEntryId));
  // It lands on the feed, whose weather is still being found: the
  // transcript is read when the test ends, so let that settle first.
  await expect(page.locator("[aria-busy='true']")).toHaveCount(0, {
    timeout: 20_000,
  });
});

test("an old handle says the runner moved on; a never-held one, nobody is here", async ({
  page,
}) => {
  const rows = seededHere();
  const username = `trail_${String(Date.now()).slice(-8)}`;
  // A handle the same runner used to hold (FEED-10): `/feed/u/old` says
  // they changed their name, and never who they are now (D-56).
  const oldUsername = `was_${String(Date.now()).slice(-8)}`;
  const runnerId = await seedRunner(rows, username);
  try {
    await withLocalDb(({ core }) =>
      core.insert(usernameHistory).values({
        username: oldUsername,
        userId: runnerId,
        retiredAt: nowSeconds(),
      }),
    );
    await page.goto(`/feed/u/${oldUsername}`);
    await hydrated(page);
    await expect(
      page.getByText("This runner changed their username."),
    ).toBeVisible();
    await expect(page.getByText(username)).toHaveCount(0);

    // Round 28 #11: a handle nobody ever held gets the same page a deleted
    // one does, never a redirect, so the two cannot be told apart.
    await page.goto(`/feed/u/never_${String(Date.now()).slice(-8)}`);
    await hydrated(page);
    await expect(page).toHaveURL(/\/feed\/u\/never_/u);
    await expect(page.getByText("This runner isn't here.")).toBeVisible();
  } finally {
    await withLocalDb(({ core }) =>
      core
        .delete(usernameHistory)
        .where(eq(usernameHistory.username, oldUsername)),
    );
  }
});

test("one bar from 720 up: the tab bar becomes a top bar, and back", async ({
  page,
}) => {
  // The same screen, the same content, two shells (task 115).
  await page.setViewportSize(DESK);
  await page.goto("/feed");
  await hydrated(page);

  const topBar = page.locator('[data-slot="top-bar"]');
  await expect(topBar).toBeVisible();
  // The wordmark is "the one place the logo appears in the product", and
  // it links to Feed.
  await expect(
    topBar.getByRole("link", { name: "dialed.run" }),
  ).toHaveAttribute("href", "/feed");
  // Four text links in the phone bar's order, plus the pill that says the
  // verb this seat has room for (round 15).
  await expect(bar(page).getByRole("link")).toHaveText([
    "Feed",
    "Closet",
    "Call",
    "You",
  ]);
  await expect(topBar.getByRole("button", { name: "Log a run" })).toBeVisible();
  // One bar at a time: the footer is not merely off-screen, it is not
  // laid out.
  await expect(page.locator('[data-slot="tab-bar"]')).toBeHidden();

  // …and back to the phone, where the footer returns.
  await page.setViewportSize(PHONE);
  await expect(page.locator('[data-slot="tab-bar"]')).toBeVisible();
  await expect(topBar).toBeHidden();
  // The same launcher, in its glyph-sized seat and saying so.
  await expect(launcher(page)).toHaveText("+ Log");
});
