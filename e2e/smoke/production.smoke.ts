/**
 * Covers: a deploy's production smoke test (design 186, #504), run by the
 * deploy job against the version it uploaded, before that version takes
 * any traffic. `playwright.smoke.config.ts` adds the version override to
 * every request.
 *
 * **Read-only, always.** This runs in production as the seeded smoke
 * account, and D-108's published anonymous totals count private runs, so
 * it never logs a run, saves a kit, adds a garment or changes a setting.
 * Logging in, which writes a session row, is the only write.
 *
 * Every test runs under the CSP fixture (#849, design 366), so a
 * violation on any page of the uploaded version fails the smoke and the
 * deploy rolls back. The e2e suite stubs Turnstile (#1501); the sign-up
 * test is where the real widget meets the enforced policy (#362), and a
 * frame that never comes only warns.
 */
import { expect, type Page } from "@playwright/test";

import { API_ORIGIN } from "../../src/lib/api-origin";
import { apiMeta } from "../../src/modules/api/meta";
import { test } from "../support/csp-violations";
import { smokeTarget } from "./target";

const target = smokeTarget(process.env);

/**
The garment the checklist has the owner add to the smoke account.
*/
const SMOKE_GARMENT = "Smoke test shirt";

/**
 * Where Cloudflare serves the Turnstile widget's frame from, as the
 * policy's `frame-src` names it.
 */
const TURNSTILE_ORIGIN = "https://challenges.cloudflare.com/";

const NO_FRAME =
  "The sign-up page drew no Turnstile frame in 20 s, and the policy refused nothing. Open /auth/signup on this version and check the widget.";

/**
 * Whether Cloudflare's frame joins the page's frames within 20 s. The
 * widget's frame sits in a closed shadow root, so no locator reaches it.
 */
async function hasTurnstileFrame(page: Page): Promise<boolean> {
  try {
    await expect
      .poll(
        () =>
          page
            .frames()
            .some((frame) => frame.url().startsWith(TURNSTILE_ORIGIN)),
        { timeout: 20_000 },
      )
      .toBe(true);
    return true;
  } catch {
    return false;
  }
}

async function hydrated(page: Page): Promise<void> {
  await page
    .locator('html[data-hydrated="true"]')
    .waitFor({ state: "attached" });
}

test("the override reaches the uploaded version, and it is healthy", async ({
  request,
}) => {
  const response = await request.get("/api/health");
  const body: unknown = await response.json();

  // First, because an override Cloudflare does not apply falls back to
  // the old version without a word, and every check below would pass on
  // the old code.
  expect(body).toMatchObject({ version: target.versionId });
  expect(response.status()).toBe(200);
  // The smoke account is no operator, so it reads `ok` without the why
  // (design 237); `ok` is false whenever anything is missing or stale.
  expect(body).toMatchObject({ ok: true });
});

test("the read API's host answers /v1/meta from the same Worker (design 346)", async ({
  request,
}) => {
  // The API's own host, which the deploy attaches beside the app's. The
  // override header rides on this request too, so it reaches the uploaded
  // version; /v1/meta needs no token and writes nothing.
  const response = await request.get(`${API_ORIGIN}/v1/meta`);
  expect(response.status()).toBe(200);
  expect(await response.json()).toStrictEqual(apiMeta());
});

test("the signed-out landing renders and hydrates", async ({ page }) => {
  await page.goto("/");
  await hydrated(page);

  await expect(
    page.locator("[data-slot='landing-bar']").getByRole("link", {
      name: "Log in",
    }),
  ).toBeVisible();
});

test("the smoke account logs in and sees its closet", async ({ page }) => {
  const { account } = target;

  await page.goto("/auth/login");
  await hydrated(page);
  await page.getByLabel("Email").fill(account.email);
  await page.getByLabel("Password").fill(account.password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/auth\//u, { timeout: 15_000 });

  await page.goto("/closet");
  await hydrated(page);
  await expect(page.getByText(SMOKE_GARMENT)).toBeVisible();
});

test("the sign-up page draws the real Turnstile widget, or warns", async ({
  page,
}) => {
  // Read-only: the page is opened, never submitted. `commit`, not `load`:
  // a Turnstile request that stalls would hold `load` past the test's
  // timeout, and the frame wait below is what bounds Cloudflare.
  const response = await page.goto("/auth/signup", { waitUntil: "commit" });
  expect(response?.status()).toBe(200);
  await hydrated(page);
  // The sign-up page itself, not an error page that hydrates the same way:
  // only a working page earns the warning below instead of a failure.
  await expect(
    page.getByRole("heading", { name: "Create account" }),
  ).toBeVisible();

  // A policy that refused Cloudflare's script or frame raises a violation,
  // and the fixture fails the smoke on it. A frame that never comes with no
  // violation is Cloudflare's to answer for as often as ours, so it warns
  // and leaves the deploy alone (owner, 2026-12-11 on #362).
  if (await hasTurnstileFrame(page)) return;
  test.info().annotations.push({ type: "warning", description: NO_FRAME });
  // A workflow command: Actions shows it as a warning on the smoke job.
  console.log(`::warning title=Turnstile::${NO_FRAME}`);
});
