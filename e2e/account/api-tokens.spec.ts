/**
 * Covers: Settings › Account › API tokens' states past the journey's
 * make-and-revoke (design 346, PR 3; Round 30 #6, Round 70 #411): a list
 * of seeded tokens (in ink and muted, used and never, live and expired),
 * Create's refusals (the password, a day not after today), a token made
 * to a chosen day and copied, "This wasn't me" landing on its confirm,
 * and the ten-token hint. Each state is opened under the a11y fixture's
 * scan. The runner is new, so no other spec's Account counts its tokens.
 */
import { randomBytes } from "node:crypto";

import { apiTokens } from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { hydrated } from "../support/demo";
import { withLocalDb } from "../support/local-db";
import { expect, test } from "../support/walkthrough";

const DAY_S = 86_400;
const PASSWORD = "a-long-enough-password";
/**
 * Over a year, so a date shown is always in another year and carries it:
 * the transcript reads the same in every month. What is near is today.
 */
const FAR = 400 * DAY_S;

interface Seeded {
  readonly name: string;
  readonly scope: "everything" | "shared_and_public";
  readonly createdAt: number;
  readonly lastUsedAt?: number;
  readonly expiresAt?: number;
}

async function seedTokens(
  userId: string,
  tokens: readonly Seeded[],
): Promise<string[]> {
  const rows = tokens.map((token) => ({
    id: newUlid(),
    userId,
    name: token.name,
    tokenHash: randomBytes(32).toString("hex"),
    scope: token.scope,
    createdAt: token.createdAt,
    lastUsedAt: token.lastUsedAt,
    expiresAt: token.expiresAt,
  }));
  await withLocalDb(async ({ core }) => {
    await core.insert(apiTokens).values(rows);
  });
  return rows.map((row) => row.id);
}

/**
A date input's value, `days` from now, in UTC.
*/
function isoDay(days: number): string {
  return new Date((nowSeconds() + days * DAY_S) * 1000)
    .toISOString()
    .slice(0, 10);
}

test("API tokens: the list, Create's refusals, a copied token, the email's revoke, the cap", async ({
  page,
  context,
  runner,
}, testInfo) => {
  testInfo.setTimeout(180_000);
  const now = nowSeconds();
  const seeded = await seedTokens(runner.userId, [
    {
      name: "Old export",
      scope: "shared_and_public",
      createdAt: now - 502 * DAY_S,
      lastUsedAt: now - 450 * DAY_S,
      expiresAt: now - FAR,
    },
    {
      name: "Blog widget",
      scope: "shared_and_public",
      createdAt: now - 501 * DAY_S,
      expiresAt: now + FAR,
    },
    {
      name: "Training sheet",
      scope: "everything",
      createdAt: now - 500 * DAY_S,
      lastUsedAt: now - 60,
    },
  ]);

  const emailed = seeded[2];
  if (emailed === undefined) throw new Error("no third token seeded");

  // Account counts the live ones: the expired token is not one.
  await page.goto("/account/sign-in");
  await hydrated(page);
  await expect(page.getByRole("link", { name: /^API tokens/u })).toContainText(
    "2 live",
  );

  await page.goto("/account/tokens");
  await hydrated(page);
  const row = (name: string) =>
    page.getByRole("listitem").filter({ hasText: name });
  await expect(row("Training sheet")).toContainText("[EVERYTHING]");
  await expect(row("Training sheet")).toContainText(/Used /u);
  await expect(row("Blog widget")).toContainText("SHARED ONLY");
  await expect(row("Blog widget")).toContainText(/Expires /u);
  await expect(row("Old export")).toContainText(/Expired /u);

  // Create's refusals: the wrong password, then a day not after today.
  await page.getByRole("button", { name: "Create a token" }).click();
  const making = page.getByRole("dialog", { name: "Create a token" });
  await making.getByLabel("Name").fill("Race calendar");
  await making.getByRole("radio", { name: /Shared and public only/u }).check();
  await making.getByLabel("Your password").fill("not-the-password-at-all");
  await making.getByRole("button", { name: "Create token" }).click();
  await expect(making.getByText("That password isn’t right.")).toBeVisible({
    timeout: 15_000,
  });
  await making.getByLabel("Your password").fill(PASSWORD);
  await making.getByLabel(/Expires/u).fill(isoDay(-1));
  await making.getByRole("button", { name: "Create token" }).click();
  await expect(making.getByText("Pick a day after today.")).toBeVisible({
    timeout: 15_000,
  });

  // Made to a chosen day, and copied.
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await making.getByLabel(/Expires/u).fill(isoDay(400));
  await making.getByRole("button", { name: "Create token" }).click();
  const shown = page.getByRole("dialog", { name: "Copy your token" });
  await expect(shown).toContainText(/Expires /u, { timeout: 15_000 });
  await shown.getByRole("button", { name: "Copy" }).click();
  await expect(shown.getByText("Token copied.")).toBeVisible();
  await shown.getByRole("button", { name: "Done" }).click();
  await expect(row("Race calendar")).toContainText("SHARED ONLY");

  // "This wasn't me": the email's link opens that token's confirm.
  await page.goto(`/account/tokens?revoke=${emailed}`);
  await hydrated(page);
  const confirm = page.getByRole("dialog", {
    name: "Revoke “Training sheet”?",
  });
  await expect(confirm).toContainText(/Last used /u);
  await confirm.getByRole("button", { name: "Revoke" }).click();
  await expect(
    page.getByText("Revoked Training sheet. Change your password next."),
  ).toBeVisible({ timeout: 15_000 });

  // At ten live, a hint stands where Create was.
  await seedTokens(
    runner.userId,
    Array.from({ length: 8 }, (_, index) => ({
      name: `Script ${String(index + 1)}`,
      scope: "everything" as const,
      createdAt: now - index,
    })),
  );
  await page.reload();
  await hydrated(page);
  await expect(
    page.getByRole("button", { name: "Create a token" }),
  ).toHaveCount(0);
});
