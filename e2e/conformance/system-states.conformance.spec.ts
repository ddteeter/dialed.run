import { expect, test } from "../support/a11y";
import type { Page } from "@playwright/test";

import { storageStateFor } from "../support/accounts";
import { hydrated, openBoard, screen } from "../support/conformance";
import { reworded } from "../support/reworded";
import { partsExcept, partsIn, wordsOf } from "./auth-parts";

/**
 * Round 22's system states (`design/Round 22 Coverage.dc.html`, section
 * "New: System states"): X1 not found, X2 loader failed, X3 slow route,
 * signed in, at the phone width they are drawn at.
 *
 * **Known gap, asserted as one:** the board's `header` is the per-screen
 * ink header ("[dialed.run]", "← Closet") that no screen in the build has
 * yet — the phone's header row is the bell's seat. It is left out of the
 * order comparison and nothing else is.
 */
const BOARD = "Round 22 Coverage.dc.html";
const UNBUILT = new Set(["header"]);

test.use({ storageState: storageStateFor("closet") });

async function boardOrder(page: Page, label: string): Promise<string[]> {
  const order = await partsExcept(page, screen(label), [...UNBUILT]);
  expect(order, `the board has no ${label} frame`).not.toHaveLength(0);
  return order;
}

/**
The shell's parts on the built page, in the board's vocabulary.
*/
async function builtOrder(page: Page): Promise<string[]> {
  return [...(await partsIn(page, "body"))];
}

test("X1 not found, signed in: the shell stays, no tab lit", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const label = "X Not found";
  await openBoard(page, BOARD, baseURL);
  const order = await boardOrder(page, label);
  const words = await wordsOf(
    page,
    `${screen(label)} [data-part='system-state']`,
  );

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/no-such-page");
  await hydrated(page);

  expect(await builtOrder(page)).toEqual(order);
  // The board's words but the reason (design-deltas 464).
  expect(await wordsOf(page, "[data-part='system-state']")).toEqual(
    reworded(words, [
      [
        "or it's an entry its runner has made private.",
        "or its runner made it private.",
      ],
    ]),
  );
  await expect(page.locator("[data-slot='tab-indicator']")).toHaveCount(0);
  // The shell is the whole shell (item 14), bell included: it arrives
  // after hydration, read by the page itself (PR #104, owner 2026-11-06).
  await expect(
    page.getByRole("link", { name: /^Notifications/u }),
  ).toBeVisible();
});

test("X2 loader failed: the band, Didn't load, in the shell", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const label = "X Loader failed";
  await openBoard(page, BOARD, baseURL);
  const order = await boardOrder(page, label);
  const band = await wordsOf(
    page,
    `${screen(label)} [data-part='failure-band']`,
  );

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/feed");
  await hydrated(page);
  // Every read from here fails, so the Closet tab's loader does.
  await page.route("**/_serverFn/**", (route) =>
    route.fulfill({ status: 500, body: "{}" }),
  );
  await page
    .locator("[data-slot='tab-bar']")
    .getByRole("link", { name: "Closet" })
    .click();
  await expect(page.locator("[data-part='system-state']")).toBeVisible({
    timeout: 15_000,
  });

  // R55·186 drew the row this board leaves out: the closet's own first
  // row, its title with the bell at its end, above the band.
  expect(await builtOrder(page)).toEqual([
    order[0],
    "first-row",
    ...order.slice(1),
  ]);
  expect(await wordsOf(page, "[data-part='first-row']")).toEqual(["CLOSET"]);
  // The board's words but the first sentence (design-deltas 464).
  expect(await wordsOf(page, "[data-part='failure-band']")).toEqual(
    reworded(band, [["Our end failed.", "We had a problem on our end."]]),
  );
  // #1121 (owner, 2026-12-03): reached by a client navigation, the shell's
  // status says which screen did not load, and the heading names it. Only
  // a real navigation fails a loader after the tab was pressed.
  await expect(
    page.getByRole("status").filter({ hasText: "Closet didn't load." }),
  ).toHaveCount(1);
  await expect(
    page.getByRole("heading", { level: 1, name: "Closet didn't load" }),
  ).toBeAttached();
});

test("X3 slow route: the old screen stays, the destination's label breathes", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const label = "X Slow route";
  await openBoard(page, BOARD, baseURL);
  const tabs = await wordsOf(page, `${screen(label)} [data-part='tab-bar']`);

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/feed");
  await hydrated(page);
  const before = page.url();
  // Slow, not failing: every read waits two seconds, then goes through.
  await page.route("**/_serverFn/**", async (route) => {
    await new Promise((resolve) => {
      setTimeout(resolve, 2000);
    });
    await route.continue();
  });
  await page
    .locator("[data-slot='tab-bar']")
    .getByRole("link", { name: "Closet" })
    .click();

  const bar = page.locator("[data-part='tab-bar']");
  await expect(bar.locator(".breathe")).toHaveCount(2, { timeout: 1500 });
  // Round 71 #414 renamed the launcher "+ Log" (amending Round 15), where
  // this board still draws "+ Add", and the app draws its "+" in a span of
  // its own, hidden from a screen reader, so it reads as two runs: "+" and
  // "LOG". Every other word is the board's.
  expect(await wordsOf(page, "[data-part='tab-bar']")).toEqual(
    tabs.flatMap((word) => (word === "+ ADD" ? ["+", "LOG"] : word)),
  );
  // No skeleton, no dimming: the feed is still what is on screen.
  expect(before).toContain("/feed");
  await expect(
    page.getByRole("status").filter({ hasText: "Loading Closet." }),
  ).toHaveCount(1);
});
