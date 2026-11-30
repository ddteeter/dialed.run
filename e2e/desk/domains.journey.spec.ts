/**
 * Covers: Desk · Denied domains (#1166; placement is Design 379): the rail
 * opens it, the seeded shorteners are listed, Deny domain asks about the
 * site it will store before it denies it, the new row names its operator,
 * and Undeny takes it off again.
 *
 * Needs `ADMIN_USER_IDS=e2e-desk-operator` in the dev server's
 * `.dev.vars`, as `operator.journey.spec.ts` does.
 *
 * Exactly one test() per journey spec.
 */
import { eq } from "drizzle-orm";

import { domainDenylist } from "../../src/db/schema-core";
import { expect, scene, test } from "../support/demo";
import { withLocalDb } from "../support/local-db";
import { signInAsOperator } from "./operator";

/**
Takes the journey's site off the denylist, whatever state it is in.
*/
async function clearSite(site: string): Promise<void> {
  await withLocalDb(async ({ core }) => {
    await core.delete(domainDenylist).where(eq(domainDenylist.domain, site));
  });
}

test("an operator denies a domain and undenies it", async ({ page }) => {
  // Fixed, so the page's transcript is the same on every run; cleared
  // first, in case a run that failed partway left it.
  const site = "shop.journey-deny.example";
  await clearSite(site);
  try {
    await signInAsOperator(page);
    await page.goto("/desk");
    await page
      .locator('html[data-hydrated="true"]')
      .waitFor({ state: "attached" });

    // The visible line under the form; the form's own status region,
    // for a screen reader, says the same sentence.
    const statusLine = page.locator("[data-part='status-line']");
    await scene(page, "Domains is a Desk destination, after Runners");
    const rail = page.getByRole("navigation", { name: "Desk" });
    await rail.getByRole("link", { name: "Domains" }).click();
    await expect(page).toHaveURL(/\/desk\/domains$/u);
    await page
      .locator('html[data-hydrated="true"]')
      .waitFor({ state: "attached" });
    await expect(rail.getByRole("link", { name: "Domains" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(
      page.getByRole("heading", { name: "Denied domains", level: 1 }),
    ).toBeVisible();

    await scene(page, "The seeded link shorteners are already on the list");
    const row = (domain: string) =>
      page
        .getByRole("listitem")
        .filter({ has: page.getByText(domain, { exact: true }) });
    await expect(row("bit.ly")).toContainText("seed");

    await scene(page, "A pasted link is asked about as the site it will store");
    await page
      .getByLabel("Domain", { exact: true })
      .fill(`https://www.${site}/page?x=1`);
    await page.getByLabel("Why · for you only").fill("journey: fake shop");
    await page.getByRole("button", { name: "Deny domain" }).click();
    await expect(
      page.getByText(
        `Deny ${site}? New links to it are refused, and saved ones stop showing.`,
      ),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();

    await scene(page, "Denied: the new row names its operator");
    await page.getByRole("button", { name: `Deny ${site}` }).click();
    await expect(statusLine).toHaveText(`${site} denied.`);
    await expect(row(site)).toContainText("journey: fake shop");
    await expect(row(site)).toContainText("@desk_operator");

    await scene(page, "Undeny takes it off the list, with no confirm");
    await row(site).getByRole("button", { name: "Undeny" }).click();
    await expect(statusLine).toHaveText(`${site} undenied.`);
    await expect(row(site)).toHaveCount(0);
    await expect(
      page.getByRole("heading", { name: "Denied domains", level: 1 }),
    ).toBeFocused();
  } finally {
    // A walk that fails partway would leave the row for every later spec
    // that saves a link (design 238), so it goes whatever happens.
    await clearSite(site);
  }
});
