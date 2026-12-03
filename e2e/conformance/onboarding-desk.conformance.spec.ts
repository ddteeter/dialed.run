import { readFileSync } from "node:fs";

import { expect, test } from "../support/a11y";
import type { Locator, Page } from "@playwright/test";

import { storageStateFor } from "../support/accounts";
import { fillOf, hydrated } from "../support/conformance";
import { signInAsKnownUser } from "../support/known-user";
import type { Seeded } from "./logging-fixtures";
import { seedItem, unseed } from "./logging-fixtures";

const UNFILLED = "transparent";

/**
 * Onboarding at desk width and P3 in light (round 49, R49·138; drawn on
 * `design/Round 49 Rulings.dc.html` at 390 and 1280).
 *
 * From 720 there is no panel: the step is the centred MEASURE.column every
 * runner screen is (Round 54 · 168.1, a guess for onboarding until #654),
 * under a bar that shows only the wordmark. On a phone the wordmark bar
 * stays as well (#630 F-09: R49's P3 board draws it at 390), and P3's body
 * leaves ink.
 *
 * Geometry is read from the page, and the measure from `tokens.js`;
 * neither is typed here.
 *
 * The `closet` account has finished onboarding, so visiting `/done` (which
 * writes `onboarding_complete`) changes nothing another spec reads.
 */
test.use({ storageState: storageStateFor("closet") });

const BAR = "header[data-part='top-bar']";
// P3's band holds the h1; the body is the block after it.
const BAND = "main div:has(> h1)";
const BODY = `${BAND} + div`;

async function open(page: Page, path: string, width: number): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await page.goto(path);
  await hydrated(page);
}

/**
 * `MEASURE.column`, read from the contract itself (`design/tokens.js`)
 * rather than typed here.
 */
function columnMeasure(): number {
  const tokens = readFileSync(
    new URL("../../design/tokens.js", import.meta.url),
    "utf8",
  );
  const found = /MEASURE = \{[^}]*?column:\s*(?<px>\d+)/u.exec(tokens);
  return Number(found?.groups?.px);
}

async function box(locator: Locator): Promise<{ x: number; width: number }> {
  const found = await locator.boundingBox();
  if (found === null) throw new Error("not laid out");
  return found;
}

test("O1 at 1280: the step is the centred column under a wordmark-only bar", async ({
  page,
}) => {
  await open(page, "/onboarding/calibrate", 1280);

  const bar = page.locator(BAR);
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("link")).toHaveCount(0);
  await expect(bar.getByRole("navigation")).toHaveCount(0);
  await expect(bar).toContainText("dialed.run");
  await expect(page.locator("[data-slot='tab-bar']")).toHaveCount(0);

  const main = await box(page.getByRole("main"));
  const step = await box(page.getByRole("main").locator("> div"));
  // Centred in the window (168.1), not left-aligned in the page.
  expect(
    Math.abs(step.x - main.x - (main.width - step.width) / 2),
  ).toBeLessThanOrEqual(1);
  expect(step.width).toBeLessThanOrEqual(columnMeasure());
  expect(main.width).toBeGreaterThan(step.width);
});

test("O1 at 390: the wordmark bar, as at desk (#630 F-09)", async ({
  page,
}) => {
  await open(page, "/onboarding/calibrate", 390);

  await expect(page.locator(BAR)).toBeVisible();
  await expect(page.getByRole("banner")).toHaveCount(1);
  await expect(page.locator(BAR).getByRole("link")).toHaveCount(0);
});

test("P3 at 1280: the band and the body keep the column, on the ground", async ({
  page,
}) => {
  await open(page, "/onboarding/done", 1280);

  const heading = page.getByRole("heading", { name: "Now go run." });
  const band = heading.locator("..");
  const body = band.locator("xpath=following-sibling::div[1]");
  const measure = columnMeasure();

  const bandBox = await box(band);
  const bodyBox = await box(body);
  // The close is the centred column now (168.1, #654): the band runs the
  // column's width and no further.
  expect(bandBox.width).toBeLessThanOrEqual(measure);
  expect(bandBox.width).toBeGreaterThanOrEqual(bodyBox.width);
  expect(bodyBox.width).toBeLessThanOrEqual(measure);
  // The band is the one fill; the body wears none, so it is the ground.
  expect(await fillOf(page, BAND)).not.toBe(UNFILLED);
  expect(await fillOf(page, BODY)).toBe(UNFILLED);
});

test("P3 at 390: the band bleeds edge to edge under the wordmark bar, and the body is light", async ({
  page,
}) => {
  await open(page, "/onboarding/done", 390);

  expect(await fillOf(page, BODY)).toBe(UNFILLED);
  await expect(page.locator(BAR)).toBeVisible();
  // #630 F-09: full-bleed, flush under the bar, three segments.
  const band = page.getByRole("heading", { name: "Now go run." }).locator("..");
  const bandBox = await band.boundingBox();
  const barBox = await page.locator(BAR).boundingBox();
  expect(bandBox?.x).toBe(0);
  expect(bandBox?.width).toBe(390);
  expect(bandBox?.y).toBe((barBox?.y ?? 0) + (barBox?.height ?? 0));
  await expect(band.locator("> div[aria-hidden='true'] > div")).toHaveCount(3);
});

// O3 and P2.5 have no drawing at 390 to compare with here; they end at
// the phone's width so what a screen reader says on each is checked in
// (#582). Nothing is saved: the closet account's closet is other specs'.
test("O3 at 390: every row is a checkbox, and the counter counts the taps", async ({
  page,
}) => {
  await open(page, "/onboarding/taplist", 390);

  await page.getByRole("checkbox", { name: "Running tights" }).check();
  await page.getByRole("checkbox", { name: "Beanie" }).check();
  await expect(page.getByText("Closet: 2 pieces")).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: "Running tights" }),
  ).toBeChecked();
});

test.describe("P2.5, for a runner with generic pieces", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  const seeded: Seeded = {
    userId: "e2e-naming",
    runIds: [],
    itemIds: [],
    entryIds: [],
  };

  test.afterEach(async () => {
    await unseed(seeded);
  });

  test("P2.5 at 390: a piece open for naming, with brands on offer", async ({
    page,
  }) => {
    await signInAsKnownUser(page, seeded.userId, "naming_pieces");
    await seedItem(seeded, "Merino base layer", "top");
    await seedItem(seeded, "Running tights", "bottom");
    await open(page, "/onboarding/name", 390);

    // Design 390.5: P2.5 leads with bulk paste, and naming is "Add by
    // hand", opened in place under OR NAME THEM (Round 67's 393).
    await page.getByRole("button", { name: "Add by hand" }).click();
    await expect(page.getByText("0 of 2 named")).toBeVisible();
    await page.getByRole("button", { name: "Name it" }).first().click();
    await page.getByLabel("Brand").fill("Sm");
    await expect(
      page.locator("[data-part='suggestions'] button"),
    ).not.toHaveCount(0);
  });
});
