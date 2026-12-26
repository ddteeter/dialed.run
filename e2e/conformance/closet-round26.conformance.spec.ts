import type { Page } from "@playwright/test";
import { eq, inArray, sql } from "drizzle-orm";

import {
  outfitEntries,
  outfitEntryItems,
  runs,
  wardrobeItems,
} from "../../src/db/schema-core";
import { manualConditions } from "../../src/db/schema-weather";
import { unitToC } from "../../src/lib/contracts/temperature";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { expect, test } from "../support/a11y";
import { storageStateFor } from "../support/accounts";
import { cellsOf, hydrated, openBoard } from "../support/conformance";
import { reworded } from "../support/reworded";
import { drawnTextsOf } from "../support/drawn-text";
import { withLocalDb } from "../support/local-db";
import { closetUserId } from "./closet-seed";

/**
 * Round 26's closet frames — "Y Delete with runs", "F Photo failed" and
 * "F Add garment desk" (task 128 · SAF-16, 17, 18) — against the build.
 *
 * **The board's own garments are seeded**, so the words in each region
 * compare as words. Known gaps, each named and taken out of the board's
 * side before comparing, never waved through by loosening the reader:
 *
 * - **The photo's reason.** The board's is a type refusal
 *   ("IMG_2231.HEIC isn't…"), which a browser cannot send any more: W3's
 *   canvas re-encodes every photo. The spec reaches the state the way a
 *   runner does, by a dropped connection, so the reason reads "Your
 *   connection dropped." — and Try again is offered, as the board draws.
 *
 * Two gaps closed in design PR C: F asks the type now (R-112), so the
 * kicker and the rail's title say `· HALF-ZIP`; and the rail dates a
 * retirement by month and year (round 28 #13), so the Rover is seeded
 * retired in March 2026 and its row reads as drawn.
 *
 * **The rail's title is round 40's, not round 26's** (C4): the same words,
 * set as a heading in sentence case rather than the board's mono capitals.
 * The words are still compared against the board; the case is round 40's.
 *
 * A named piece is linked to a product (any id will do: nothing here reads
 * the product), because that is what makes the closet call it by brand
 * and name — as a save through F does.
 */
test.use({ storageState: storageStateFor("closet") });

const BOARD = "Round 26 Rulings.dc.html";

/**
2026-03-15 12:00 UTC: the board's "RETIRED MAR 2026" in any runner's zone.
*/
const RETIRED_MARCH_2026 = 1_773_576_000;

function frame(label: string): string {
  return `[data-screen-label="${label}"]`;
}

const created: {
  itemIds: string[];
  runIds: string[];
  entryIds: string[];
} = { itemIds: [], runIds: [], entryIds: [] };

/**
The piece F's save made, which the desk's rail test takes out first.
*/
const savedByF: { itemId?: string } = {};

async function seedPiece(
  values: Omit<typeof wardrobeItems.$inferInsert, "id" | "userId">,
): Promise<string> {
  const userId = await closetUserId();
  const id = newUlid();
  created.itemIds.push(id);
  await withLocalDb(async ({ core }) => {
    await core
      .insert(wardrobeItems)
      .values({ id, userId, origin: "manual", ...values });
  });
  return id;
}

/**
 * `count` verdicted runs in the piece — `dialed` of them dialed — each in
 * a band the runner set, spread over `bands` 5 °C bands.
 */
async function wear(
  itemId: string,
  options: { count: number; dialed: number; bands: number },
): Promise<void> {
  const userId = await closetUserId();
  const startedAt = nowSeconds() - 60 * 86_400;
  await withLocalDb(async ({ core, weather }) => {
    for (let index = 0; index < options.count; index += 1) {
      const runId = newUlid();
      const entryId = newUlid();
      created.runIds.push(runId);
      created.entryIds.push(entryId);
      await core.insert(runs).values({
        id: runId,
        userId,
        title: "Conformance",
        startedAt: startedAt + index * 3600,
        durationS: 2400,
        distanceM: 8000,
        lat: 44.98,
        lng: -93.27,
        source: "manual",
        indoor: false,
      });
      await weather.insert(manualConditions).values({
        runId,
        tempC: 1 + (index % options.bands) * 5,
        setAt: startedAt,
      });
      await core.insert(outfitEntries).values({
        id: entryId,
        userId,
        runId,
        verdict: index < options.dialed ? 0 : -1,
        audience: "private",
        createdAt: startedAt + index * 3600,
      });
      await core.insert(outfitEntryItems).values({ entryId, itemId });
    }
  });
}

test.afterAll(async () => {
  await withLocalDb(async ({ core, weather }) => {
    if (created.entryIds.length > 0) {
      await core
        .delete(outfitEntryItems)
        .where(inArray(outfitEntryItems.entryId, created.entryIds));
      await core
        .delete(outfitEntries)
        .where(inArray(outfitEntries.id, created.entryIds));
    }
    if (created.runIds.length > 0) {
      await weather
        .delete(manualConditions)
        .where(inArray(manualConditions.runId, created.runIds));
      await core.delete(runs).where(inArray(runs.id, created.runIds));
    }
    if (created.itemIds.length > 0) {
      await core
        .delete(wardrobeItems)
        .where(inArray(wardrobeItems.id, created.itemIds));
    }
  });
});

async function drawn(page: Page, baseURL: string, selector: string) {
  await openBoard(page, BOARD, baseURL);
  const cells = await cellsOf(page, selector);
  expect(cells, `the board has nothing at ${selector}`).not.toHaveLength(0);
  return cells;
}

test("Y · deleting a piece with runs is round 26's sheet, word for word", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const itemId = await seedPiece({
    category: "shoes",
    brand: "Nike",
    name: "Pegasus 40",
    createdAt: nowSeconds() - 90 * 86_400,
  });
  await wear(itemId, { count: 38, dialed: 30, bands: 4 });

  const board = await drawn(
    page,
    baseURL,
    `${frame("Y Delete with runs")} > div:nth-child(2)`,
  );

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`/closet/${itemId}`);
  await hydrated(page);
  await page.getByRole("button", { name: "Delete" }).click();
  const sheet = '[data-part="sheet"][data-state="delete-with-runs"]';
  await expect(page.locator(sheet)).toBeVisible();
  // The band count is asked for when the sheet opens, not with the page,
  // so its row arrives a moment after the sheet does.
  await expect(
    page.locator(sheet).getByText("Its record in 4 temperature ranges"),
  ).toBeVisible();

  // `PendingLabel` keeps each action's in-flight label in the DOM, hidden
  // until needed, so it is taken off before the words are compared.
  // The heading is the sheet's own (R55·173): its title column, then the
  // body, in reading order.
  const built = [
    ...(await cellsOf(page, "dialog[open] [data-part='sheet-header'] > div")),
    ...(await cellsOf(page, sheet)),
  ];
  // Round 71 #424 names the bands, "4 temperature ranges" where round 26
  // drew "4 bands", and two sentences are the owner's (design-deltas 464).
  // Every other word is the board's.
  expect(
    built.map((cell) => cell.replace(/ \[ [A-Z]+ \]$/u, "")),
  ).toStrictEqual(
    reworded(board, [
      ["Its record in 4 bands", "Its record in 4 temperature ranges"],
      [
        "Retiring takes it out of the picker and keeps everything it taught you.",
        "Retire it and it won't show when you pick a kit, but its history stays.",
      ],
      ["Every entry and verdict", "Every run and verdict"],
    ]),
  );
});

test("F · saved with its photo refused is round 26's band and Done", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  const band = await drawn(
    page,
    baseURL,
    `${frame("F Photo failed")} [data-part="control-failure"]`,
  );
  const identity = await cellsOf(
    page,
    `${frame("F Photo failed")} > div > div:nth-child(2)`,
  );

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/closet/new");
  await hydrated(page);
  // Design 390.1: F opens on the paste; this spec is about F itself.
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByLabel("Brand").fill("Janji");
  await page.getByLabel("Model / name").fill("Rover Half-zip");
  await page.getByRole("radio", { name: "Half-zip" }).check();
  await page.setInputFiles('[data-part="photo-well"] input[type="file"]', {
    name: "rover.png",
    mimeType: "image/png",
    buffer: Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    ),
  });
  // W3 waits for the runner (round 28 #5): nothing is attached until
  // Use this photo, which waits behind aria-disabled while it blurs.
  await page
    .getByRole("button", { name: "Use this photo" })
    .click({ timeout: 20_000 });
  await expect(page.locator('[data-part="photo-well"]')).toHaveAttribute(
    "data-state",
    "filled",
    { timeout: 20_000 },
  );
  await page.route("**/_serverFn/**", async (route) => {
    const type = route.request().headers()["content-type"] ?? "";
    await (type.includes("multipart/form-data")
      ? route.abort("internetdisconnected")
      : route.continue());
  });
  await page.getByRole("button", { name: "Add to closet" }).click();
  const built = '[data-part="failure-band"]';
  await expect(page.locator(built)).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/closet/new");

  const builtBand = await cellsOf(page, built);
  // The reason is the known gap above, and the sentence is the owner's
  // (design-deltas 464); the rest is compared as drawn.
  expect(builtBand.toSpliced(2, 1)).toStrictEqual(
    reworded(band.toSpliced(2, 1), [
      [
        "Garment saved, photo didn't. Try again?",
        "Your piece is saved, but the photo didn't upload.",
      ],
    ]),
  );
  expect(builtBand[2]).toBe("YOUR CONNECTION DROPPED.");
  const heading = await cellsOf(page, '[data-part="primary"] > div:has(h1)');
  expect(heading).toStrictEqual(identity);
  // What a screen reader hears of the band. The transcript is taken on the
  // page Done opens, so it no longer reads F (#1289): the refusal is
  // announced, and Try again and Done are buttons by those names.
  await expect(
    page
      .getByRole("status")
      .filter({ hasText: "Your piece is saved, but the photo didn't upload." }),
  ).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Done" })).toBeVisible();

  // The refusal reads the rail again so it lists the piece the save made
  // (R-114), without waiting for it: until the re-read lands, the rail
  // still shows the rows F opened with (#1289).
  await expect(
    page
      .locator('[data-part="rail"] section')
      .getByText("Same name", { exact: true }),
  ).toBeVisible();

  // Done goes to the garment the save made — and names it, so it can be
  // taken back out and the next run starts clean.
  await page.unroute("**/_serverFn/**");
  await page.getByRole("button", { name: "Done" }).click();
  await page.waitForURL(/\/closet\/[0-9A-Z]{26}$/u);
  const savedId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
  savedByF.itemId = savedId;
  created.itemIds.push(savedId);
  // The URL moves before the detail page's loader has answered, and F
  // stays on screen until it does. The transcript is the page Done opens.
  await expect(page.getByRole("button", { name: "Delete" })).toBeVisible();
});

/**
 * A rail row's piece and its run count, which the board and the build
 * share; other specs may leave a piece of the same name with other runs.
 */
function pieceOf(row: string): string {
  return /^.*? \d+ RUNS/u.exec(row)?.[0] ?? row;
}

test("F at the desk · the rail card is round 26's rows, newest first, marked, under round 40's heading", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");
  // F's save is a Janji Rover Half-zip too, so it would be a fourth row
  // here only when F passed in this worker (a failed test's worker takes
  // its pieces with it). Take it out first: the rows are the board's three
  // either way (#1289).
  const leftover = savedByF.itemId;
  if (leftover !== undefined) {
    await withLocalDb(async ({ core }) => {
      await core.delete(wardrobeItems).where(eq(wardrobeItems.id, leftover));
    });
  }
  const now = nowSeconds();
  const uniqlo = await seedPiece({
    category: "top",
    type: "halfZip",
    name: "Uniqlo quarter-zip",
    createdAt: now + 86_400,
  });
  await wear(uniqlo, { count: 3, dialed: 0, bands: 1 });
  await withLocalDb(async ({ core }) => {
    await core
      .update(outfitEntries)
      .set({ verdict: sql`NULL` })
      .where(inArray(outfitEntries.id, created.entryIds.slice(-3)));
  });
  const rover = await seedPiece({
    category: "top",
    type: "halfZip",
    brand: "Janji",
    productId: newUlid(),
    name: "Rover Half-zip",
    retired: true,
    retiredAt: RETIRED_MARCH_2026,
    createdAt: now + 2 * 86_400,
  });
  await wear(rover, { count: 12, dialed: 6, bands: 2 });
  const harrier = await seedPiece({
    category: "top",
    type: "halfZip",
    brand: "Tracksmith",
    productId: newUlid(),
    name: "Harrier",
    // The board's 38–46°F, as the Celsius the column holds (R-94).
    estTempLowC: unitToC(38, "f"),
    estTempHighC: unitToC(46, "f"),
    createdAt: now + 3 * 86_400,
  });
  await wear(harrier, { count: 41, dialed: 8, bands: 3 });
  await withLocalDb(async ({ core }) => {
    // 8 of 9 verdicts dialed: the rest of the 41 were never judged.
    await core
      .update(outfitEntries)
      .set({ verdict: sql`NULL` })
      .where(inArray(outfitEntries.id, created.entryIds.slice(-32)));
  });

  const rail = `${frame("F Add garment desk")} [data-part="rail"] > div`;
  const board = await drawn(page, baseURL, rail);
  const [drawnTitle = "", ...drawnRows] = board;

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/closet/new");
  await hydrated(page);
  // Design 390.1: F opens on the paste; this spec is about F itself.
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByLabel("Brand").fill("Janji");
  await page.getByLabel("Model / name").fill("Rover Half-zip");
  await page.getByRole("radio", { name: "Half-zip" }).check();
  const card = '[data-part="rail"] section';
  await expect(
    page.locator(card).getByText("Same name · Retired", { exact: true }),
  ).toBeVisible();

  // Round 40 C4 sets the title as a heading in sentence case. Round 56 ·
  // 248 names the closet's group rather than the category and type, so
  // the board's "TOP · HALF-ZIP" is now its group's word.
  expect(drawnTitle).toBe("ALREADY IN YOUR CLOSET · TOP · HALF-ZIP");
  // The dot drawn, a comma said (#1639's glyph sweep).
  await expect(page.locator(`${card} > h2`)).toHaveAccessibleName(
    "Already in your closet, Tops",
  );
  expect(await drawnTextsOf(page.locator(`${card} > h2`))).toStrictEqual([
    "Already in your closet · Tops",
  ]);
  const rows = await cellsOf(page, `${card} ul`);
  // The closet may hold other tops from other specs, so read the board's
  // three among them by name and run count. Round 56 · 248 orders them in use first,
  // most worn first (Harrier's 41, then the Uniqlo's 3), and retired last.
  const [harrierRow = "", roverRow = "", uniqloRow = ""] = drawnRows;
  const ours = rows.filter((row) =>
    drawnRows.some((drawnRow) => row.startsWith(pieceOf(drawnRow))),
  );
  expect(ours.slice(0, 2)).toStrictEqual([harrierRow, uniqloRow]);
  // 248 keeps RETIRED to once, as the tag, and draws it as the word alone
  // (R2-CLOSET-02): the board's "· RETIRED MAR 2026" on the record and
  // "SAME NAME · RETIRED" beside it read "SAME NAME · RETIRED".
  expect(roverRow).toContain("RETIRED MAR 2026 SAME NAME · RETIRED");
  expect(ours[2]).toMatch(
    /^JANJI ROVER HALF-ZIP 12 RUNS .*SAME NAME · RETIRED$/u,
  );
  expect(ours[2]?.match(/RETIRED/gu)).toHaveLength(1);
});
