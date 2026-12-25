/**
 * Covers: O1 (calibrate), O3 (the one list), P2.5 (make them real), P3 (now
 * go run), C0b (the Call's count at 15, Round 69 363.5), U1/N (settings) — one journey, one video.
 *
 * The journey is the packet's own done-criterion read literally: a fresh
 * account reaches "now go run" with a real closet, and the Call tab then
 * shows an honest empty ladder rather than a promise. Both halves matter
 * and neither is visible in a diff — the ladder in particular is a screen
 * whose whole job is to *not* make a recommendation.
 *
 * The account is created by the `demo-setup` project and left *unfinished*
 * — every other demo is seeded past onboarding, this one is not, because
 * walking the flow is the journey. Nothing else is seeded but the one city
 * Find finds: the only other state this depends on is what the runner
 * types into it.
 */
import { eq, sql } from "drizzle-orm";

import { userProfiles } from "../../src/db/schema-core";
import { counted } from "../../src/lib/counted";
import { storageStateFor } from "../support/accounts";
import { expect, scene, test } from "../support/demo";
import { userIdOf } from "../conformance/logging-fixtures";
import { MINNEAPOLIS, seedCity } from "../support/cities";
import { withLocalDb } from "../support/local-db";

// Signed in already, and deliberately NOT past onboarding: the setup leaves
// this one account unfinished, because walking the flow is the journey.
test.use({ storageState: storageStateFor("onboarding") });

/** Layout stamps html[data-hydrated] once React attaches; driving
 *  controlled inputs before that races hydration's state reset. */
async function hydrated(page: import("@playwright/test").Page): Promise<void> {
  await page
    .locator('html[data-hydrated="true"]')
    .waitFor({ state: "attached" });
}

test("calibrate -> tap what you own -> now go run -> an honest ladder", async ({
  page,
}, testInfo) => {
  // ~30 actions at the demo project's slowMo 1800 is ~54s of pacing before
  // any real work, past Playwright's 30s default. Same bump as the closet
  // and run-logging demos.
  testInfo.setTimeout(150_000);
  // Onboarding is where an unfinished account lands from anywhere (R-52),
  // so this opens by going to `/` and being sent here — the real entry,
  // not a typed URL.
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding\/calibrate/, { timeout: 15_000 });
  await hydrated(page);

  // O1. One question is the whole requirement — the location ask is
  // refusable and the units are a guess the runner can change, so the demo
  // answers the one and types a city rather than granting geolocation.
  // That is deliberately the *worst* path: it is the one a denied
  // permission produces, and it has to work.
  await scene(page, "O1 · one question is the whole requirement");
  // Round 47 #120: three steps, the city the second and optional.
  await expect(page.getByText("Step 2 of 3 · Optional")).toBeVisible();
  await page.getByLabel(/^Run a little cold/).check();

  // Round 22, item 19: "Use my location" is a text button, and a refusal
  // moves focus to the field with one plain line — not a failure.
  await scene(page, "Location refused: focus to the field, one plain line");
  await page.getByRole("button", { name: "Use my location" }).click();
  await expect(
    page.getByText("We couldn’t get your location. Type your city instead."),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel("Where you run")).toBeFocused();
  await scene(page, "Units are two segmented pairs, from the locale");
  // Exact: the warmth answers' offsets are said "minus 4 degrees" (#1124).
  await expect(
    page.getByRole("radio", { name: "Fahrenheit", exact: true }),
  ).toBeChecked();
  await expect(
    page.getByRole("radio", { name: "miles", exact: true }),
  ).toBeChecked();
  // Round 26 #12: the typed city is found before it is used. Next with a
  // city nobody found says so on the field; Find shows the one city the
  // name matches (#967); Use this makes it the chip.
  await page.getByLabel("Where you run").fill("Minneapolis");
  await scene(page, "A typed city is found before it is used");
  await page.getByRole("button", { name: "Next" }).click();
  await expect(
    page.getByText("Press Find, or clear the field to skip."),
  ).toBeVisible();
  // The real Find (#967): GeoNames' Minneapolis, in the local weather
  // database, is the one city the typed name matches.
  await seedCity(MINNEAPOLIS);
  await page.getByRole("button", { name: "Find" }).click();
  await expect(page.locator("[data-part='resolved']")).toContainText(
    "Weather for Minneapolis, MN, United States",
  );
  await page.getByRole("button", { name: "Use this" }).click();
  await expect(page.locator("[data-part='city-chip']")).toContainText(
    "Minneapolis, MN, United States",
    { ignoreCase: true },
  );
  // R55·228: the chip's × is the one way out; no Change city.
  await expect(
    page.getByRole("button", { name: "Remove Minneapolis, MN, United States" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();

  // O3. Every row is on offer and nothing arrives ticked — the counter
  // starts at zero and counts taps, which is the fact design round 6
  // changed and the artboard used to contradict.
  //
  // **A generous timeout, because this asserts behaviour and not speed.**
  // The dev server transforms a module the first time it is *used*, and
  // `saveCalibrationFn` is only reached by a real submit — so the first
  // paced run of any session pays a compile inside this wait. Fifteen
  // seconds made that a failure, which is the test enforcing a latency
  // budget nobody set; `playwright.config.ts` records the same trap from
  // the other direction, where raising the pacing "made the 30s default
  // timeout a moving target". A timeout here is for catching a hang.
  //
  // None of it reaches production: that is a pre-built bundle, and a
  // Worker cold start is an isolate rather than a compile.
  await scene(page, "O3 · every row on offer, nothing arrives ticked");
  await expect(page.getByText("Closet: 0 pieces")).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByText("Step 3 of 3 · Optional")).toBeVisible();
  await hydrated(page);
  await expect(page.getByText("Tap what you own")).toBeVisible();

  // **The counter is asserted after every tap, not once at the end.** The
  // first version checked all five and then looked — and at recording
  // pace the first two taps landed before this page was interactive, so
  // the run ended at three and the assertion failed with no clue why.
  //
  // `html[data-hydrated]` does not help here: it is stamped once and never
  // cleared, so it is already true from O1 and says nothing about whether
  // *this* screen has attached (R-53). Waiting on the count is waiting on
  // the state the tap actually changes, which is both the honest check and
  // the one a viewer watches tick up.
  const tapped = [
    "Running tights",
    "Merino base layer",
    "Beanie",
    "Running gloves",
    "Short sleeve tee",
  ];
  await scene(page, "The counter counts taps, and is checked after each one");
  for (const [index, piece] of tapped.entries()) {
    await page.getByRole("checkbox", { name: piece }).check();
    await expect(
      page.getByText(`Closet: ${counted(index + 1, "piece", "pieces")}`),
    ).toBeVisible();
  }

  // The remainder is one tap behind a disclosure that states its own
  // count — never absent, whatever the climate band decided.
  await scene(page, "The remainder states its own count — never absent");
  await page.getByRole("button", { name: /Everything else/ }).click();
  await page.getByRole("checkbox", { name: "Running socks" }).check();

  // "Enough to start" is advice and appears at three. Next has been live
  // since the first tap, which is why this is a caption and not a gate.
  // The drawn caption, not the status region's "Enough to start." (#1638
  // A60).
  await expect(
    page.getByText("Enough to start", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Closet: 6 pieces")).toBeVisible();
  await page.getByRole("button", { name: "Next" }).click();

  // P2.5. Led by the paste (Design 390.5); naming is "Add by hand" away
  // (393). Every generic row is offered — ranked, never filtered — and
  // naming one is two fields with only the first required. The screen
  // never gates: the counter is a fraction, not a quota.
  await expect(
    page.getByRole("textbox", { name: "Product links" }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Add by hand" }).click();
  await scene(page, "P2.5 · ranked, never filtered; a fraction, not a quota");
  await expect(
    page.getByText(/That.s how we tell your pieces apart/),
  ).toBeVisible();
  // Not a step of its own: the tap list's kicker, with the bar full.
  await expect(page.getByText("Step 3 of 3 · Optional")).toBeVisible();
  await expect(
    page.locator("[data-part='onboarding-progress'] [data-state='done']"),
  ).toHaveCount(3);
  await expect(page.getByText("0 of 6 named")).toBeVisible();

  await page.getByRole("button", { name: "Name it" }).first().click();
  await page.getByLabel("Brand").fill("Smartwool");
  await page.getByLabel("Model").fill("Intraknit 200");
  await page.getByRole("button", { name: "Save" }).click();

  // The payout is what actually happened and nothing more (R-54): the
  // piece is linked to a shared product. Design's three GAINED/KEPT lines
  // need lane 107, an owner count and O4, none of which exist.
  await scene(page, "The payout states what happened, and stops (R-54)");
  await expect(page.getByText("Smartwool Intraknit 200")).toBeVisible();
  await expect(page.getByText("1 of 6 named")).toBeVisible();
  // The step's one way on (394): "Skip for now" until a paste drafts a
  // piece, then "Next".
  await page.getByRole("button", { name: "Skip for now" }).click();

  // P3. An instruction and a promise, not a payoff — there is nothing to
  // celebrate yet and the screen does not pretend otherwise.
  await scene(page, "P3 · an instruction and a promise, not a payoff");
  await expect(page.getByRole("heading", { name: "Now go run." })).toBeVisible({
    timeout: 15_000,
  });
  await expect(
    page.getByText(/verdicts, the Call tells you what to wear/),
  ).toBeVisible();

  // The closet the tap list actually created — six real rows, grouped, and
  // every one of them generic. Links rather than headings: a heading is
  // what the *detail* page gives an item, and the grid lists them.
  //
  // The nudge is the assertion worth having. "6 of 6 pieces are still
  // generic" is the closet telling the runner what P2.5 exists to fix, and
  // it is what proves the tap list created scaffolding rather than
  // finished garments.
  await scene(page, "The closet the tap list built — six rows, all generic");
  await page.goto("/closet");
  await hydrated(page);
  await expect(page.getByRole("link", { name: /^Beanie/ })).toBeVisible();
  // The named piece carries its brand now, and the nudge counts one fewer
  // — the closet and P2.5 agreeing without either being told about the
  // other.
  await expect(
    page.getByRole("link", { name: /Smartwool Intraknit 200/ }),
  ).toBeVisible();
  await expect(page.getByText("5 of 6 pieces are still generic")).toBeVisible();

  // O6. The Call with no verdicts behind it: C0b's count toward the first
  // one, and no Call. A recommendation here would be the one thing this
  // screen exists to avoid shipping (Round 69, 363.5).
  await scene(page, "C0b · fifteen verdicts to the first Call");
  await page.goto("/call");
  await hydrated(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "15 more verdicts" }),
  ).toBeVisible();
  await expect(page.getByText("0 of 15 verdicts counted")).toBeVisible();
  await expect(page.getByRole("link", { name: "Log a run" })).toBeVisible();

  // Settings as U1's index (round 22, item 20): rows that say their value,
  // and one small form per sub-page with its own Save.
  await scene(page, "Settings · an index that says every value");
  await page.goto("/onboarding/settings");
  await hydrated(page);
  await expect(
    page.getByRole("link", { name: /^How you run.*a little cold/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /^Units.*Fahrenheit, miles/u }),
  ).toBeVisible();
  await scene(page, "Units is its own small form, with its own Save");
  await page.getByRole("link", { name: /^Units/u }).click();
  await hydrated(page);
  await page.getByRole("radio", { name: "Celsius" }).check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: "Units saved." }),
  ).toHaveCount(1);
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(
    page.getByRole("link", { name: /^Units.*Celsius, miles/u }),
  ).toBeVisible({ timeout: 15_000 });

  // How you run (#1134) is a settings sub-page too: the tab bar and its
  // way back, started on what is saved, and saving goes back to Settings
  // with the units left as they are.
  await scene(page, "How you run starts on what is saved");
  await page.getByRole("link", { name: /^How you run/u }).click();
  await expect(page).toHaveURL(/\/onboarding\/settings\/calibration$/u);
  await hydrated(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "How you run" }),
  ).toBeVisible();
  await expect(page.getByText("Step 2 of 3 · Optional")).toHaveCount(0);
  await expect(page.getByLabel(/^Run a little cold/u)).toBeChecked();
  await expect(page.getByRole("radio", { name: "Celsius" })).toBeChecked();
  await expect(page.locator("[data-part='city-chip']")).toContainText(
    "Minneapolis",
    { ignoreCase: true },
  );
  await page.getByLabel(/^Run a little warm/u).check();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page).toHaveURL(/\/onboarding\/settings$/u, {
    timeout: 15_000,
  });
  await expect(
    page.getByRole("link", { name: /^How you run.*a little warm/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: /^Units.*Celsius, miles/u }),
  ).toBeVisible();

  // Privacy (round 38 #61): one name, a row that states both settings, and
  // a sub-page whose two controls save two ways — the default with its
  // Save, the totals switch as it is switched, after the form and last.
  await scene(page, "Privacy · the row states both settings");
  const privacyRow = page.getByRole("link", { name: /^Privacy New runs/u });
  await expect(privacyRow).toContainText("New runs shared · Counted in totals");
  await privacyRow.click();
  await hydrated(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "Privacy" }),
  ).toBeVisible();
  await scene(
    page,
    "Three groups: a form with its Save, and two that save as you switch",
  );
  // Round 42 #92: the legend is the group's kicker, printed once.
  await expect(
    page.getByRole("heading", { level: 2, name: "Who sees new runs" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Public profile",
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", {
      level: 2,
      name: "Anonymous totals",
    }),
  ).toBeVisible();
  // Round 41 #86b: PRIVATE / SHARED, and PUBLIC only once the profile is.
  const newRuns = page.getByRole("group", { name: "Who sees new runs" });
  await expect(newRuns.getByRole("radio", { name: "Shared" })).toBeChecked();
  await expect(newRuns.getByRole("radio")).toHaveCount(2);
  const totals = page.getByRole("switch", {
    name: "Count my runs in anonymous totals",
  });
  await expect(totals).toHaveAccessibleDescription(
    /Shared runs also count in Same conditions, which other runners see\./u,
  );
  await scene(page, "Off saves at once, and says what leaves when");
  await totals.click();
  await expect(totals).not.toBeChecked();
  await expect(totals).toHaveAccessibleDescription(
    /^Off\. Your runs leave the guides at the next rebuild, within a month\. They leave Same conditions now/u,
  );
  // Design 321 (#1403): a press holds the switch's state as its page saw
  // it. Another tab turns totals on and off again: the same value, at a
  // newer revision. This page's press is refused, and the page reads
  // itself again behind the band.
  const userId = await userIdOf("onboarding");
  await withLocalDb(async ({ core }) => {
    await core
      .update(userProfiles)
      .set({
        countInTotalsRevision: sql`${userProfiles.countInTotalsRevision} + 2`,
      })
      .where(eq(userProfiles.userId, userId));
  });
  await totals.click();
  await expect(
    page
      .locator("[data-part='totals-optout']")
      .getByText("This changed since the page loaded."),
  ).toBeVisible();
  await expect(totals).not.toBeChecked();
  await scene(
    page,
    "A press from a stale page is refused, and the page reads again",
  );
  // #523: the guides' own section of /how-it-works, then back.
  await page.getByRole("link", { name: "How the guides are made" }).click();
  await expect(page).toHaveURL(/\/how-it-works#totals$/u);
  await expect(
    page.getByRole("heading", { level: 2, name: "How the guides are made" }),
  ).toBeInViewport();
  await scene(page, "How the guides are made, on How it works");
  await page.goBack();
  await expect(totals).not.toBeChecked();
  await page.getByRole("link", { name: "Settings" }).first().click();
  await expect(
    page.getByRole("link", { name: /^Privacy New runs/u }),
  ).toContainText("New runs shared · Not counted in totals", {
    timeout: 15_000,
  });
});
