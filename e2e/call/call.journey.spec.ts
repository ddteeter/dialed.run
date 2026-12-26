/**
 * Covers: the Call tab on `/call` over the verdict threshold (design 361,
 * Round 69): "The Call" as a plain title and the verb as the one h1; C0's
 * header (366.4) with the day pill, the effort segment and 366.2's line;
 * an effort picked and the hour line saying it; the hour sheet ("When",
 * Design 428) asking for today now, then tomorrow at another time; the
 * Call's kit, the hour's reading with its credit, WHY NOT's disclosures
 * and "1 more" (365, Round 63 370), RUNNERS IN THESE CONDITIONS (367.4),
 * YOUR COVERAGE's rungs and credit (363.5, Design 429); and C0a, the Call
 * with no forecast (371), for a runner with no home. One journey, one
 * video. C0b, the count below the threshold, is the onboarding journey's.
 *
 * Playwright because the loader, the search params (`day`, `at`,
 * `effort`) and the sheet only meet in the running app (design 361,
 * Test plan). The runner is a fresh sign-up, seeded straight to sixteen
 * counted runs at home with a forecast for every hour the journey asks
 * about (`./call-seed`).
 */
import type { Page } from "@playwright/test";

import { forgetPlace, removeSeeded, seeded } from "../conformance/feed-support";
import { hydrated, scene } from "../support/demo";
import { expect, test } from "../support/walkthrough";
import { nowSeconds } from "../../src/lib/now";
import {
  COUNTED_RUNS,
  OTHER_RUNNERS,
  OTHERS_DIALED,
  placeRunner,
  seedCountedRuns,
  seedHomeForecasts,
  seedOthersInTheHour,
} from "./call-seed";

/**
Visual Crossing's credit, by the sentence it is heard as (D-144).
*/
const CREDIT = "Weather data provided by Visual Crossing";

/**
The day pill's name: "Today, 9:15 PM", as a screen reader hears it.
*/
const PILL = /^(?:Today|Tomorrow), \d{1,2}:\d{2} [AP]M$/u;

function pill(page: Page) {
  return page.getByRole("button", { name: PILL });
}

/**
The hour line over the verb, as drawn: "TODAY · 9:15 PM · EASY".
*/
function hourLine(page: Page) {
  return page
    .locator('[data-part="heading"] > :first-child')
    .locator('[aria-hidden="true"]')
    .first();
}

test("the Call: pick an effort, ask for an hour, read the why-nots, then no forecast", async ({
  page,
  runner,
}, testInfo) => {
  // Sign-up has its own budget (the fixture's); the seeding and ~25
  // actions here outlive the 30s default, more so when paced.
  testInfo.setTimeout(150_000);
  const now = nowSeconds();
  const rows = seeded();
  await placeRunner(runner.userId);
  await seedCountedRuns(rows, runner.userId, now);
  await seedHomeForecasts(rows, now);
  await seedOthersInTheHour(rows, String(now).slice(-6), now);

  try {
    // C0 (366.4): "The Call" is the tab's title and not a heading; the
    // verb is the screen's one h1, under the hour line.
    await scene(page, "Over fifteen verdicts, the tab is the Call");
    await page.goto("/call");
    await hydrated(page);
    await expect(page.getByText("The Call", { exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "The Call" })).toHaveCount(
      0,
    );
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(
      page
        .locator('[data-part="heading"]')
        .getByRole("heading", { level: 1, name: "Wear this" }),
    ).toBeVisible();

    // The header: the day pill opens a sheet, the effort is EASY until
    // the runner picks, and 366.2's line is in °F, a 9° step.
    await scene(page, "C0's header · the day pill, the effort, the line");
    await expect(pill(page)).toHaveAttribute("aria-haspopup", "dialog");
    await expect(
      page.getByRole("radio", { name: "Easy", exact: true }),
    ).toBeChecked();
    await expect(
      page.getByText(
        "Dress lighter for harder runs: a workout feels about 9° warmer.",
      ),
    ).toBeVisible();
    await expect(hourLine(page)).toHaveText(/ · Easy$/iu);

    // The Call for the forecast hour: the kit, the hour's reading with
    // Visual Crossing's credit, and the runners in those conditions.
    await scene(page, "The kit, the hour's reading, and who ran in it");
    const kit = page.locator('[data-part="kit"]');
    await expect(kit.getByText("Race singlet")).toBeVisible();
    await expect(kit.getByText("Split shorts")).toBeVisible();
    const reading = page.locator('[data-part="reading"]');
    await expect(reading).toContainText("73°");
    await expect(reading.getByRole("link", { name: CREDIT })).toBeVisible();
    await expect(page.locator('[data-part="paragraph"]')).toContainText(
      "Cotton tee",
    );
    const runners = page.getByRole("region", {
      name: "Runners in these conditions",
    });
    await expect(runners).toContainText(
      `${String(OTHERS_DIALED)} of ${String(OTHER_RUNNERS)} dialed · Last 3 days`,
      { ignoreCase: true },
    );

    // WHY NOT (365): a disclosure per runner-up, one open at a time, and
    // the fourth behind "1 more", which hands it the focus (Round 63, 369).
    await scene(page, "Why not · each piece left out says why");
    const whyNots = page.locator('[data-part="why-nots"]');
    await expect(
      whyNots.getByRole("heading", { name: "Why not" }),
    ).toBeVisible();
    const questions = whyNots.getByRole("listitem").getByRole("button");
    await expect(questions).toHaveCount(3);
    const first = questions.first();
    await expect(first).toHaveAttribute("aria-expanded", "false");
    await first.click();
    await expect(first).toHaveAttribute("aria-expanded", "true");
    const answerId = await first.getAttribute("aria-controls");
    await expect(page.locator(`[id="${answerId ?? ""}"]`)).toBeVisible();
    await page.getByRole("button", { name: "1 more why-not" }).click();
    await expect(questions).toHaveCount(4);
    await expect(questions.nth(3)).toBeFocused();
    await expect(
      page.getByRole("button", { name: /more why-not/u }),
    ).toHaveCount(0);

    // YOUR COVERAGE (363.5): every counted run in its band, and the
    // credit under the rungs (Design 429).
    await scene(page, "Your coverage · the rungs and their credit");
    const coverage = page.locator('[data-part="coverage"]');
    await expect(
      coverage.getByRole("heading", { name: "Your verdicts by temperature" }),
    ).toBeVisible();
    await expect(coverage).toContainText(`${String(COUNTED_RUNS)} verdicts`, {
      ignoreCase: true,
    });
    await expect(coverage.getByRole("link", { name: CREDIT })).toBeVisible();

    // An effort is a search param: the loader runs again, and the hour
    // line ends in the effort picked.
    await scene(page, "Pick WORKOUT · the Call is asked again");
    // Clicked, not `check()`ed: the segment holds the effort the loader
    // answered with, so the radio is checked once the Call comes back.
    await page.getByRole("radio", { name: "Workout", exact: true }).click();
    await expect(page).toHaveURL(/[?&]effort=workout\b/u);
    await expect(
      page.getByRole("radio", { name: "Workout", exact: true }),
    ).toBeChecked();
    await expect(hourLine(page)).toHaveText(/ · Workout$/iu);

    // The hour sheet (Design 428): nothing is asked until "Show this hour".
    await scene(page, "When · today, now, then Show this hour");
    await pill(page).click();
    const sheet = page.getByRole("dialog", { name: "When" });
    await expect(sheet).toBeVisible();
    await sheet.getByRole("radio", { name: "Today", exact: true }).check();
    await sheet.getByRole("radio", { name: "Now", exact: true }).check();
    await expect(page).not.toHaveURL(/[?&]at=now\b/u);
    await sheet.getByRole("button", { name: "Show this hour" }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/[?&]day=today\b/u);
    await expect(page).toHaveURL(/[?&]at=now\b/u);
    await expect(page).toHaveURL(/[?&]effort=workout\b/u);
    await expect(pill(page)).toHaveAccessibleName(/^Today, /u);

    // Tomorrow keeps NOW drawn but unavailable, "Today only"; another
    // quarter hour is the select beside OTHER TIME.
    await scene(page, "Tomorrow at 6 PM, from Other time");
    await pill(page).click();
    await expect(sheet).toBeVisible();
    await sheet.getByRole("radio", { name: "Tomorrow", exact: true }).check();
    await expect(
      sheet.getByRole("radio", { name: "Now Today only", exact: true }),
    ).toHaveAttribute("aria-disabled", "true");
    await sheet
      .getByRole("combobox", { name: "Other time" })
      .selectOption("18:00");
    await expect(
      sheet.getByRole("radio", { name: "Other time", exact: true }),
    ).toBeChecked();
    await sheet.getByRole("button", { name: "Show this hour" }).click();
    await expect(sheet).toBeHidden();
    await expect(page).toHaveURL(/[?&]day=tomorrow\b/u);
    await expect(page).toHaveURL(/[?&]at=18(?::|%3A)00\b/u);
    await expect(pill(page)).toHaveAccessibleName("Tomorrow, 6:00 PM");
    await expect(page.locator('[data-part="reading"]')).toContainText("73°");

    // C0a (371): a runner with no home has no forecast to ask for, so the
    // Call comes from all their runs: NO FORECAST in the heading, the
    // sentence saying why under it, with "Add where you run", no reading
    // and no runners block.
    await scene(page, "No home, no forecast · the Call from all your runs");
    await forgetPlace(runner.userId);
    await page.reload();
    await hydrated(page);
    await expect(
      page.getByRole("heading", { level: 1, name: /^No forecast, /u }),
    ).toBeVisible();
    await expect(
      page.getByText(
        "We don't know where you run, so there's no forecast. This Call comes from all your runs.",
      ),
    ).toBeVisible();
    await expect(
      page
        .locator('[data-part="no-forecast"]')
        .getByRole("link", { name: "Add where you run" }),
    ).toBeVisible();
    await expect(
      page
        .locator('[data-part="no-forecast"]')
        .getByText(`Probable, ${String(COUNTED_RUNS)} runs`),
    ).toBeAttached();
    await expect(page.locator('[data-part="reading"]')).toHaveCount(0);
    await expect(
      page.getByRole("region", { name: "Runners in these conditions" }),
    ).toHaveCount(0);
    await expect(pill(page)).toHaveAccessibleName("Tomorrow, 6:00 PM");
  } finally {
    await removeSeeded(rows);
  }
});
