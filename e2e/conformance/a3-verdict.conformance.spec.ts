import { eq } from "drizzle-orm";
import { expect, test } from "../support/a11y";

import { user } from "../../src/db/schema-auth";
import {
  outfitEntries,
  outfitEntryItems,
  runs,
  wardrobeItems,
} from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { accountEmail, storageStateFor } from "../support/accounts";
import {
  alignmentsOf,
  colorRole,
  cellsOf,
  fillsOf,
  openBoard,
  part,
  signatureOf,
} from "../support/conformance";
import { withLocalDb } from "../support/local-db";
import type { Seeded } from "./logging-fixtures";
import {
  hydrated,
  seedEntry,
  seedItem,
  seedRun,
  unseed,
  userIdOf,
} from "./logging-fixtures";

/**
 * A3's verdict row, built against drawn.
 *
 * **The first screen through the conformance harness**, and the one worth
 * doing first because it is where the technique was invented: three
 * defects shipped on this control inside a day, all of them invisible to
 * 3,480 passing unit tests, because the `ui` project runs in happy-dom and
 * happy-dom lays nothing out. In order they were a vertical stack where
 * the ruling said one row, "Dialed" floating off its neighbours' baseline,
 * and the brackets first stacking as rows of their own and then splitting
 * across a wrapping label.
 *
 * The middle one is the reason this file exists rather than more geometry
 * assertions. A geometry test checks a rule someone remembered to write
 * down; this checks the drawing. "Dialed" was found by diffing a signature
 * against the board, and nobody would have thought to assert "the five
 * labels share a first baseline" in advance.
 *
 * **Region, not whole screen.** Design's round-18 packet names the regions
 * (`data-part`), and this repo already spelled the same idea `data-slot`
 * on the two bars. Comparing `verdict-row` to `verdict-row` means the
 * board's fake conditions and our real ones never enter the diff, and a
 * failure reports against a region a person can open.
 */
test.use({ storageState: storageStateFor("verdict") });

/**
Design's label for the screen, on both the light and dark boards.
*/
const A3 = "A3";

test("A3's verdict row and chips are composed as the board draws them", async ({
  page,
  baseURL,
}) => {
  if (baseURL === undefined) throw new Error("no baseURL");

  // ---- What the board draws ------------------------------------------
  await openBoard(page, "Product Screens.dc.html", baseURL);
  const drawnCells = await cellsOf(page, part(A3, "verdict-row"));

  // Guard the guard: a selector that matches nothing returns an empty
  // signature, and an empty signature would compare equal to another
  // empty one. Every assertion below is worthless without this.
  expect(
    drawnCells,
    "the board has no A3 verdict-row region — has the packet changed?",
  ).not.toHaveLength(0);

  // **The board draws one cell chosen**, so the fill comparison reads
  // which from the board rather than hard-coding "Dialed" — if design
  // redraws A3 with another verdict chosen, the test follows.
  const drawnFills = await fillsOf(page, part(A3, "verdict-row"));
  const drawnAlignments = await alignmentsOf(page, part(A3, "verdict-row"));
  // The chips are generated (round 20), so their words are this runner's
  // history and never the board's. What the board fixes is the shape: how
  // many, where MORE sits, and what a chosen one wears.
  const drawnChips = await cellsOf(page, part(A3, "flag-chips"));
  const drawnChipFills = await fillsOf(page, part(A3, "flag-chips"));
  expect(drawnChips, "the board has no A3 flag-chips region").not.toHaveLength(
    0,
  );
  const chosen = drawnFills.findIndex((fill) => fill !== "transparent");
  const chosenLabel = drawnCells[chosen];
  if (chosenLabel === undefined)
    throw new Error("the board draws no chosen cell");

  // ---- What we built --------------------------------------------------
  const itemId = newUlid();
  const runId = newUlid();
  const entryId = newUlid();
  const startedAt = nowSeconds() - 3600;

  await withLocalDb(async ({ core }) => {
    const [row] = await core
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, accountEmail("verdict")))
      .limit(1);
    if (!row) throw new Error("no verdict account — demo-setup did not run");

    await core.insert(wardrobeItems).values({
      id: itemId,
      userId: row.id,
      name: "Houdini Jacket",
      brand: "Patagonia",
      category: "top",
      layer: "outer",
      createdAt: startedAt,
    });
    await core.insert(runs).values({
      id: runId,
      userId: row.id,
      title: "Conformance",
      startedAt,
      durationS: 2700,
      distanceM: 8000,
      source: "manual",
      indoor: false,
      weatherStatus: "attached",
    });
    await core.insert(outfitEntries).values({
      id: entryId,
      userId: row.id,
      runId,
      audience: "private",
      createdAt: startedAt,
    });
    await core.insert(outfitEntryItems).values({ entryId, itemId });
  });

  try {
    // The width the board is drawn at, since round 18 moved the wrappers
    // from 380 to the device's own 390.
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(`/feed/verdict/${entryId}`);
    await page
      .locator('html[data-hydrated="true"]')
      .waitFor({ state: "attached" });

    const builtCells = await cellsOf(page, '[data-slot="verdict-row"]');
    const builtRows = await signatureOf(page, '[data-slot="verdict-row"]');
    expect(builtCells, "the app has no verdict-row region").not.toHaveLength(0);

    // **The same cells, with the same words, in the same order.**
    //
    // Cell by cell rather than row by row, because the two legitimately
    // fold at different points — the board's cells are a couple of pixels
    // narrower, so "WAY COLD" breaks there and not here. A cell's text
    // does not care where it folded.
    //
    // This carried a known gap until round 19: the board's dialed cell
    // read "DIALED 7 IN BAND" and ours "DIALED". Design moved the count
    // to the line beneath the row, the gap's own check failed saying so,
    // and the entry was deleted — the mechanism doing what it was for.
    expect(builtCells).toEqual(drawnCells);

    // **And the cells really are one band**, which is the question rows
    // do answer and cells cannot: the comparison above would pass just as
    // happily against a vertical stack of five, which is exactly what
    // this control shipped. The board lays its labels across at most two
    // rows, the second being the wrapped half of the first.
    expect(
      builtRows.length,
      "the verdict labels are stacked, not laid across one band",
    ).toBeLessThanOrEqual(2);

    // **Each label sits in its cell where the board puts it.**
    //
    // Compared, not asserted. This used to read "every cell starts on the
    // band's first row" — a rule written from round 18, whose Dialed cell
    // had two lines, so centring put its first line level with its
    // neighbours'. Round 19 moved the count out of the cell and the board
    // still centres, so a one-line Dialed sits mid-cell; the old assertion
    // held against a build that had been top-aligned to satisfy it, and
    // the owner saw the difference on film. Read from the board, this
    // follows the board.
    expect(
      await alignmentsOf(page, '[data-slot="verdict-row"]'),
      "a label sits in its cell differently from the board",
    ).toEqual(drawnAlignments);

    // **Choose the cell the board has chosen, and wear what it wears.**
    //
    // The colour axis. Round 19: *"the chosen cell fills with its T2 hue
    // — cold pink, dialed teal, warm quiet grey — exactly as DS2's row
    // does; --action is never a verdict fill."* Before it, A3 filled
    // `--ink`, its board `--action` and the backlog by hue — three answers
    // and every unit test green, because those prove T1 is ported, never
    // that a surface wears the right role. Compared as roles, so the diff
    // reads "board `--dialed-text`, app `--ink`", not two hex codes.
    // The whole name, in any case: the board writes it in capitals, and
    // SHARED's own name has "dialed.run" in it.
    await page
      .getByRole("radio", { name: new RegExp(`^${chosenLabel}$`, "iu") })
      .click();
    expect(await fillsOf(page, '[data-slot="verdict-row"]')).toEqual(
      drawnFills,
    );

    // **Five chips and MORE, MORE last**, and the board's first chip
    // chosen. A chosen chip stays first whatever else is suggested, so
    // choosing ours puts it where the board's is.
    const builtChips = await cellsOf(page, '[data-slot="flag-chips"]');
    expect(builtChips).toHaveLength(drawnChips.length);
    expect(builtChips.at(-1)).toBe(drawnChips.at(-1));
    await page.locator('[data-slot="flag-chips"] > button').first().click();
    // The board draws the chosen chip at rest. Under the pointer it wears
    // `--ink-hover` (#450), so move the pointer off before reading it.
    await page.mouse.move(0, 0);
    expect(await fillsOf(page, '[data-slot="flag-chips"]')).toEqual(
      drawnChipFills,
    );
  } finally {
    await withLocalDb(async ({ core }) => {
      await core
        .delete(outfitEntryItems)
        .where(eq(outfitEntryItems.entryId, entryId));
      await core.delete(outfitEntries).where(eq(outfitEntries.id, entryId));
      await core.delete(runs).where(eq(runs.id, runId));
      await core.delete(wardrobeItems).where(eq(wardrobeItems.id, itemId));
    });
  }
});

/**
 * Round 21's three frames for A3 (Round 21 Rulings): before a verdict,
 * A3b, and Noted when nothing moved. Seeded through the logging lane's
 * fixtures, so the run is the boards' own — 6.2 miles — and, for the
 * nothing-moved receipt, a run with no weather at all.
 */
test.describe("A3 · round 21", () => {
  const RULINGS = "Round 21 Rulings.dc.html";
  let seeded: Seeded;
  let entryId: string;

  test.beforeEach(async () => {
    seeded = {
      userId: await userIdOf("verdict"),
      runIds: [],
      itemIds: [],
      entryIds: [],
    };
    const runId = await seedRun(seeded, {
      observed: false,
      weatherStatus: "failed",
    });
    const itemId = await seedItem(seeded, "Half-zip", "top");
    entryId = await seedEntry(seeded, runId, [itemId]);
  });

  test.afterEach(async () => {
    await unseed(seeded);
  });

  test("before a verdict: five tags and MORE, none chosen", async ({
    page,
    baseURL,
  }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const label = "A3 Before verdict";
    await openBoard(page, RULINGS, baseURL);
    const drawnChips = await cellsOf(page, part(label, "flag-chips"));
    const drawnFills = await fillsOf(page, part(label, "flag-chips"));
    expect(
      drawnChips,
      "the board has no chips before a verdict",
    ).not.toHaveLength(0);

    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(`/feed/verdict/${entryId}`);
    await hydrated(page);

    const chips = await cellsOf(page, '[data-slot="flag-chips"]');
    expect(chips).toHaveLength(drawnChips.length);
    expect(chips.at(-1)).toBe(drawnChips.at(-1));
    expect(await fillsOf(page, '[data-slot="flag-chips"]')).toEqual(drawnFills);
  });

  test("A3b: titled with the verdict it qualifies, all nine tags", async ({
    page,
    baseURL,
  }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    await openBoard(page, RULINGS, baseURL);
    const drawnSheet = await signatureOf(
      page,
      part("A3b Anything specific", "sheet"),
    );
    expect(drawnSheet, "the board has no A3b sheet").not.toHaveLength(0);

    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(`/feed/verdict/${entryId}`);
    await hydrated(page);
    // The board's sheet opened on "A bit warm".
    await page.getByRole("radio", { name: "A bit warm" }).click();
    await page.getByRole("button", { name: "More, anything specific" }).click();
    const sheet = page.getByRole("dialog", { name: "Anything specific?" });
    await expect(sheet).toBeVisible();

    const built = await signatureOf(page, "dialog[open]");
    // Its first two rows: the question, and the verdict it qualifies.
    expect(built.slice(0, 2)).toEqual(drawnSheet.slice(0, 2));
    // And the nine tags, whatever the kit.
    await expect(sheet.locator("[aria-pressed]")).toHaveCount(9);
  });

  test("Noted, nothing moved: the receipt, the chips read-only, no MORE", async ({
    page,
    baseURL,
  }) => {
    if (baseURL === undefined) throw new Error("no baseURL");
    const label = "A3 Noted, nothing moved";
    await openBoard(page, RULINGS, baseURL);
    const drawnHeader = await signatureOf(page, part(label, "header"));
    const drawnChips = await cellsOf(page, part(label, "flag-chips"));
    const drawnNoted = await signatureOf(page, part(label, "noted"));
    const drawnNotedFill = await page.$eval(
      part(label, "noted"),
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(
      drawnNoted,
      "the board has no nothing-moved receipt",
    ).not.toHaveLength(0);

    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(`/feed/verdict/${entryId}`);
    await hydrated(page);
    await page.getByRole("radio", { name: "Dialed", exact: true }).click();
    await page.getByRole("button", { name: "Log it" }).click();

    const noted = page.locator('[data-slot="noted"]');
    await expect(noted).toBeVisible({ timeout: 15_000 });
    // The board's words, but one: "band record" is jargon, and the build
    // says "temperature record" (a11y judgment audit 2026-11-04, an owner
    // wording proposal awaiting a recorded delta). The board must still
    // draw the old words, so this fails loudly once Design redraws it.
    const board = "NO BAND RECORD MOVED";
    expect(drawnNoted.flat().join(" ")).toContain(board);
    const proposed = drawnNoted.map((row) =>
      row.map((cell) => cell.replace(board, "NO TEMPERATURE RECORD MOVED")),
    );
    expect(await signatureOf(page, '[data-slot="noted"]')).toEqual(proposed);
    const fill = await noted.evaluate(
      (element) => getComputedStyle(element).backgroundColor,
    );
    expect(colorRole(fill)).toBe(colorRole(drawnNotedFill));

    // The header names the unit, with no temperature to be "at". D2-04's
    // "← Back" sits above the title, where the board's frame has none.
    const [back, ...header] = await signatureOf(page, '[data-slot="header"]');
    expect(back?.[0]).toBe("BACK");
    expect(header).toHaveLength(drawnHeader.length);
    expect(header[1]).toEqual(drawnHeader[1]);

    // The chips stay — five, no MORE — and nothing navigated.
    const chips = await cellsOf(page, '[data-slot="flag-chips"]');
    expect(chips).toHaveLength(drawnChips.length);
    await expect(
      page.getByRole("button", { name: "More, anything specific" }),
    ).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(`/feed/verdict/${entryId}`);
  });
});
