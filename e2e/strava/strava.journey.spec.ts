/**
 * Covers: T1 (connect, with Strava's official button — round 26 #21), T3a
 * (connected, "LAST RUN SEEN" — round 25), T3b (disconnect: kept and
 * stops), S1 (the reminder a run landing on Strava leaves — round 25),
 * the callback receipt's refused state, and P3's Strava slot (the same
 * consent and button on onboarding's close). The consent Strava's API
 * Policy §2.1 asks for (D-143) sits above the button on T1 and P3.
 *
 * Journey: T1 not connected, the consent above the button -> press the
 * official button and see our brackets beside it -> the connect redirect
 * heads for Strava's authorize screen -> a refused connect's Try again
 * returns to T1 and its consent -> (connected, seeded: Strava's consent
 * screen is off-app) -> a
 * run lands on Strava, posted to our webhook -> S1 shows the reminder ->
 * T3a says when the last run was seen -> disconnect through T3b -> T1 again
 * -> P3's slot carries the same consent and button.
 *
 * **It needs Strava configured**: `STRAVA_CLIENT_ID`, `STRAVA_CLIENT_SECRET`,
 * `STRAVA_SUBSCRIPTION_ID` and `STRAVA_WEBHOOK_PATH_SECRET` in `.dev.vars`
 * (placeholders are enough —
 * nothing here reaches Strava). T1 draws nothing unconfigured, which is its
 * rule. CI gains the three placeholders with task 125's CI change (owner,
 * 2026-09-26).
 *
 * Exactly one test() per journey spec.
 */
import { and, eq } from "drizzle-orm";

import {
  notifications,
  stravaConnections,
  stravaRevocations,
} from "../../src/db/schema-core";
import { STRAVA_CONSENT, stravaConsentText } from "../../src/lib/copy";
import { drawnTextsOf } from "../support/drawn-text";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { hydrated, userIdOf } from "../conformance/logging-fixtures";
import { storageStateFor } from "../support/accounts";
import type { Page } from "@playwright/test";

import { expect, scene, test } from "../support/demo";
import { withLocalDb } from "../support/local-db";

test.use({ storageState: storageStateFor("run-logging") });

/**
 * The `STRAVA_SUBSCRIPTION_ID` the placeholder `.dev.vars` carries.
 */
const SUBSCRIPTION_ID = 1;

/**
 * The `STRAVA_WEBHOOK_PATH_SECRET` the placeholder `.dev.vars` carries:
 * the webhook answers only at this key (design 227).
 */
const WEBHOOK_KEY = "ci-placeholder-not-a-secret";

/**
 * Every paragraph of the consent, in order, above the Connect button.
 */
async function expectConsent(page: Page): Promise<void> {
  const consent = page.locator('[data-slot="strava-consent"]');
  await expect(consent).toBeVisible();
  // As drawn: the path's "›" is said "then" (#1639 A20), and toHaveText
  // would read both.
  await expect
    .poll(() => drawnTextsOf(consent.locator("p")))
    .toEqual(STRAVA_CONSENT.map((paragraph) => stravaConsentText(paragraph)));
  // Round 39 #66: the lead-ins run in, semibold.
  await expect(consent.locator("p [data-part='consent-lead']")).toHaveText([
    "What we collect:",
    "How:",
    "Never:",
    "To stop:",
  ]);
}

test("Strava: connect with the official button, a reminder lands, disconnect", async ({
  page,
}, testInfo) => {
  testInfo.setTimeout(180_000);
  const userId = await userIdOf("run-logging");
  const athleteId = String(900_000_000 + Math.floor(nowSeconds() % 1_000_000));
  const refreshToken = `demo-refresh-${newUlid()}`;

  try {
    // ---- T1 · the consent, then the official button --------------------
    await scene(page, "T1 · what we collect, then Strava's own button");
    await page.goto("/runs/strava");
    await hydrated(page);
    await expectConsent(page);
    const button = page.getByRole("link", { name: "Connect with Strava" });
    await expect(button).toBeVisible();
    await expect(button).toHaveAttribute("data-part", "strava-button");
    await expect(button.locator("img")).toHaveAttribute(
      "src",
      "/strava/btn_strava_connect_with_orange.svg",
    );

    // The connect is a server redirect to Strava's consent screen, which
    // is off-app: drop the navigation so the in-flight state stays on film.
    // Aborted as net::ERR_ABORTED, which Chromium cancels without an error
    // page and Playwright reports as a failed navigation, so the click's
    // after-action wait ends. A 204 used to do the same, but Playwright
    // 1.64 reports a 204 navigation as finished, never aborts it, and the
    // click waits forever (microsoft/playwright#43279).
    await page.route("**/runs/strava-connect", (route) =>
      route.abort("aborted"),
    );
    await scene(page, "Pressed: our brackets beside it, the asset untouched");
    await button.click();
    await expect(page.getByText("[Connecting]")).toBeVisible();
    await page.unroute("**/runs/strava-connect");

    const redirect = await page.request.get("/runs/strava-connect", {
      maxRedirects: 0,
    });
    expect(redirect.status()).toBe(302);
    expect(redirect.headers().location).toMatch(
      /^https:\/\/www\.strava\.com\/oauth\/authorize\?/u,
    );

    // ---- Refused on Strava: Try again comes back to the consent --------
    await scene(page, "Refused on Strava: Try again returns to T1's consent");
    await page.goto("/runs/strava-callback?error=access_denied");
    await hydrated(page);
    await expect(
      page.getByText(
        "Strava didn\u{2019}t connect. You can still add runs by uploading their files.",
      ),
    ).toBeVisible();
    await page.getByRole("link", { name: "Try again" }).click();
    await expect(page).toHaveURL(/\/runs\/strava\?again=true$/u);
    // Round 39 #66: focus on T1's heading, so the consent is read next.
    await expect(
      page.getByRole("heading", { level: 1, name: "Strava" }),
    ).toBeFocused();
    await expectConsent(page);

    // ---- From P3: Try again goes back to P3's offer -------------------
    await scene(page, "Started on P3: Try again returns to P3's offer");
    // P3's button names its screen; the origin rides the state cookie.
    await page.request.get("/runs/strava-connect?from=onboarding", {
      maxRedirects: 0,
    });
    await page.goto("/runs/strava-callback?error=access_denied");
    await hydrated(page);
    await page.getByRole("link", { name: "Try again" }).click();
    await expect(page).toHaveURL(/\/onboarding\/done\?again=true$/u);
    await expect(
      page.getByRole("heading", { level: 2, name: "Connect Strava" }),
    ).toBeFocused();
    await expectConsent(page);
    await expect(
      page.getByText("We read that a run happened. Nothing else."),
    ).toHaveCount(0);

    // ---- Connected (seeded: the consent screen is Strava's) -----------
    await withLocalDb(async ({ core }) => {
      await core.insert(stravaConnections).values({
        userId,
        athleteId,
        refreshToken,
        connectedAt: nowSeconds() - 60,
      });
    });

    // ---- A run lands on Strava ----------------------------------------
    await scene(page, "A run lands on Strava: the webhook, then the reminder");
    const strayed = await page.request.post("/api/strava/not-the-key", {
      data: {
        object_type: "activity",
        object_id: Number(athleteId) + 2,
        aspect_type: "create",
        owner_id: Number(athleteId),
        subscription_id: SUBSCRIPTION_ID,
        event_time: nowSeconds(),
      },
    });
    expect(strayed.status()).toBe(404);
    const posted = await page.request.post(`/api/strava/${WEBHOOK_KEY}`, {
      data: {
        object_type: "activity",
        object_id: Number(athleteId) + 1,
        aspect_type: "create",
        owner_id: Number(athleteId),
        subscription_id: SUBSCRIPTION_ID,
        event_time: nowSeconds(),
        updates: { title: "Never read" },
      },
    });
    expect(posted.status()).toBe(200);

    await expect(async () => {
      await page.goto("/notifications");
      await expect(
        page.getByText(
          "New run on Strava. Upload its file, then add what you wore.",
        ),
      ).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 30_000 });
    // Nothing about the run itself: no title, no distance.
    await expect(page.getByText("Never read")).toHaveCount(0);

    // ---- T3a · connected: R39's one sentence -------------------------
    // Round 55 · 238 draws no "last run seen" (owner, 2026-11-13).
    await scene(page, "T3a · connected, in one sentence");
    await page.goto("/runs/strava");
    await hydrated(page);
    await expect(
      page.getByText("Connected. We’ll remind you when a run lands."),
    ).toBeVisible();
    await expect(page.getByText(/Last run seen/u)).toHaveCount(0);
    await expect(
      page.getByRole("link", { name: "Connect with Strava" }),
    ).toHaveCount(0);

    // ---- T3b · disconnect ---------------------------------------------
    await scene(page, "T3b · what is kept, what stops");
    await page.getByRole("button", { name: "Disconnect" }).click();
    const confirm = page.locator('[data-slot="disconnect-confirm"]');
    await expect(confirm).toContainText("Stops");
    await expect(confirm).toContainText("The reminder after each run");
    await confirm.getByRole("button", { name: "Disconnect" }).click();
    await hydrated(page);
    await expect(
      page.getByRole("link", { name: "Connect with Strava" }),
    ).toBeVisible({ timeout: 15_000 });

    // ---- P3 · the same consent and button on onboarding's close ---------
    await scene(page, "P3 · the same consent and button where our pill was");
    await page.goto("/onboarding/done");
    await hydrated(page);
    await expectConsent(page);
    await expect(
      page.getByRole("link", { name: "Connect with Strava" }),
    ).toBeVisible();
  } finally {
    await withLocalDb(async ({ core }) => {
      await core
        .delete(stravaConnections)
        .where(eq(stravaConnections.userId, userId));
      await core
        .delete(stravaRevocations)
        .where(eq(stravaRevocations.refreshToken, refreshToken));
      await core
        .delete(notifications)
        .where(
          and(
            eq(notifications.userId, userId),
            eq(notifications.kind, "strava_reminder"),
          ),
        );
    });
  }
});
