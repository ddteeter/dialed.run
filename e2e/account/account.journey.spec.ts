/**
 * Covers: Settings › Account (ACC-7, ACC-8), Change password and its
 * lockout (R-124), Settings › Notifications (ACC-11), the unsubscribe link
 * and its landing (round 26 #19), Sign out everywhere, Export your data
 * (ACC-10: Get a copy, Preparing, the queued ZIP, Download, a dead link), Delete account with Keep inside
 * the week (ACC-9; round 27 #14, round 28 #12), the way back from Google
 * and NOT KEPT once the purge has begun (round 40 C1), "Confirm your email first"
 * from Change email while unconfirmed (round 29 #11–12), Settings › Account ›
 * API tokens (Round 30 #6, design 346: make one, see it once, read the
 * closet with it through the local mount, revoke it, and be refused; and
 * with no password, email a link that opens Create), the app's session
 * reading the closet and a photo on its own rows (design 374),
 * and O0's re-pick after a
 * moderator's rename (ACC-12; round 27 #16) — one journey, one video.
 *
 * Exactly one test() per journey spec (see e2e/auth/auth.journey.spec.ts).
 */
import type { Page } from "@playwright/test";
import { eq, sql } from "drizzle-orm";

import { account, user } from "../../src/db/schema-auth";
import {
  accountDeletions,
  passwordAttempts,
  userProfiles,
  usernameHistory,
  wardrobeItems,
} from "../../src/db/schema-core";
import { garmentSizeKey, photoKeyFor } from "../../src/lib/garment-photo-key";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { expect, scene, test } from "../support/demo";
import {
  confirmAddress,
  tokenLinkFor,
  unsubscribeLinkFor,
} from "../support/email-links";
import { ensureInviteCode, turnstileAnswered } from "../support/invites";
import { withLocalDb } from "../support/local-db";
import { putSamplePhotos } from "../support/media";

/**
 * The purge's claim on the demo runner's deletion, as the daily firing
 * writes it (`purge_started_at`), or cleared (undefined writes NULL:
 * drizzle would skip an undefined column).
 */
async function setPurgeStarted(
  email: string,
  startedAt: number | undefined,
): Promise<void> {
  await withLocalDb(async ({ core }) => {
    const [account] = await core
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    if (account === undefined) throw new Error("no account for the demo");
    await core
      .update(accountDeletions)
      .set({ purgeStartedAt: startedAt ?? sql`NULL` })
      .where(eq(accountDeletions.userId, account.id));
  });
}

/**
 * The demo runner's password, taken away so the account stands as one
 * that signs in only with Google does, and the row handed back to put
 * back: the session stays, and nothing else about the account changes.
 */
async function withoutPassword(email: string): Promise<() => Promise<void>> {
  return withLocalDb(async ({ core }) => {
    const [owner] = await core
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    if (owner === undefined) throw new Error("no account for the demo");
    const taken = await core
      .delete(account)
      .where(
        sql`${account.userId} = ${owner.id} AND ${account.providerId} = 'credential'`,
      )
      .returning();
    expect(taken, "the demo runner had no password").toHaveLength(1);
    return async () => {
      await withLocalDb(({ core: again }) =>
        again.insert(account).values(taken),
      );
    };
  });
}

async function hydrated(page: Page): Promise<void> {
  await page
    .locator('html[data-hydrated="true"]')
    .waitFor({ state: "attached" });
}

/**
 * The demo runner's address, confirmed or not (round 26 #11): flipped for
 * the unconfirmed beat, and always flipped back, because the rest of the
 * journey is a confirmed runner's.
 */
async function setEmailConfirmed(
  email: string,
  isConfirmed: boolean,
): Promise<void> {
  await withLocalDb(async ({ core }) => {
    await core
      .update(user)
      .set({ emailVerified: isConfirmed })
      .where(eq(user.email, email));
  });
}

/**
Not a secret: a throwaway account on the local dev database.
*/
const PASSPHRASE = ["an", "account", "demo", "passphrase"].join("-");

test("account settings -> change password -> reminder emails off and on -> sign out everywhere -> export -> delete and keep", async ({
  page,
  request,
}, testInfo) => {
  testInfo.setTimeout(420_000);
  const email = `account-${String(Date.now())}@example.com`;

  // A confirmed runner with a handle, the way the auth demo makes one.
  await page.goto("/auth/signup");
  await hydrated(page);
  await page.getByLabel("Invite code").fill(await ensureInviteCode());
  await page.getByLabel("Date of birth").fill("1990-04-21");
  await turnstileAnswered(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/account\/check-email/u, { timeout: 15_000 });
  await confirmAddress(page, email);
  await page.goto("/auth/login");
  await hydrated(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(PASSPHRASE);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).toHaveURL(/\/onboarding\/handle/u, { timeout: 15_000 });
  await hydrated(page);
  const handle = `acct_${String(Date.now()).slice(-8)}`;
  await page.getByRole("textbox", { name: "Username" }).fill(handle);
  await page.getByRole("button", { name: "Next" }).click();
  await expect(page).toHaveURL(/\/onboarding\/calibrate/u, { timeout: 15_000 });

  await scene(
    page,
    "Settings › Account: the address, the handle, the password",
  );
  await page.goto("/onboarding/settings");
  await hydrated(page);
  await page.getByRole("link", { name: /^Account/u }).click();
  await expect(page).toHaveURL(/\/account\/sign-in/u, { timeout: 15_000 });
  await hydrated(page);
  await expect(page.getByRole("link", { name: /^Email/u })).toContainText(
    email,
  );

  await scene(page, "Change password: the current one, then the new one");
  await page.getByRole("link", { name: /^Password/u }).click();
  await expect(page.getByRole("heading", { name: "Password" })).toBeVisible();
  // Task 126 PR B: both password boxes are a text field's 50, their Show
  // targets inside rather than growing them.
  for (const label of ["Current password", "New password"]) {
    expect(
      await page
        .getByLabel(label)
        .evaluate(
          (input) =>
            (input.closest(".field-box") ?? input).getBoundingClientRect()
              .height,
        ),
    ).toBe(50);
  }
  await page.getByLabel("Current password").fill(PASSPHRASE);
  await page.getByLabel("New password").fill(`${PASSPHRASE}-2`);
  await page.getByRole("button", { name: "Change password" }).click();
  await expect(page.locator("form").getByRole("status")).toHaveText(
    "Password changed. Every other device was logged out.",
    { timeout: 15_000 },
  );

  // R-124: the change is the server's now, so the per-runner count on
  // tries at the current password reaches it, and the sixth try reads
  // round 28 #10's field message rather than the band's rate limit.
  await scene(page, "Change password: five wrong tries, then the wait");
  // The success clears both fields; filling before it does would be wiped.
  await expect(page.getByLabel("Current password")).toHaveValue("");
  const changeButton = page.getByRole("button", { name: "Change password" });
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    await page.getByLabel("Current password").fill(`${PASSPHRASE}-wrong`);
    await page.getByLabel("New password").fill(`${PASSPHRASE}-3`);
    // Each try waits for the server's answer: a press while one is in
    // flight is dropped by the double-submit guard, and is not counted.
    const answered = page.waitForResponse((response) =>
      response.url().includes("/_serverFn/"),
    );
    await changeButton.click();
    await answered;
    await expect(
      page.getByText("That's not your current password."),
    ).toBeVisible({ timeout: 15_000 });
  }
  await page.getByLabel("Current password").fill(`${PASSPHRASE}-2`);
  await changeButton.click();
  await expect(
    page.getByText(/^That's 5 wrong tries\. You can try again at .+\.$/u),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel("Current password")).toHaveAttribute(
    "aria-invalid",
    "true",
  );
  // The rest of the journey proves the password again (Delete account),
  // so the window is closed here rather than waited out.
  await withLocalDb(async ({ core }) => {
    const [row] = await core
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    await core
      .delete(passwordAttempts)
      .where(eq(passwordAttempts.userId, row?.id ?? ""));
  });

  // Design 370 §A3: a session the app signed in for is nobody on the web.
  // Its bearer, sent to the app's host with no cookie, crosses the
  // Worker's host switch (which drops Authorization there) to a page
  // whose loader asks the web's instance, which has no bearer path.
  // `request` is Playwright's own cookie-less context, apart from the page's.
  const origin = new URL(page.url()).origin;
  const signedIn = await request.post(`${origin}/v1/auth/sign-in/email`, {
    data: { email, password: `${PASSPHRASE}-2` },
  });
  expect(signedIn.status()).toBe(200);
  expect(signedIn.headers()["set-cookie"]).toBeUndefined();
  const appBearer = signedIn.headers()["set-auth-token"] ?? "";
  expect(appBearer).not.toBe("");
  const asApp = await request.get(`${origin}/account/sign-in`, {
    headers: { authorization: `Bearer ${appBearer}` },
  });
  expect(new URL(asApp.url()).pathname).toBe("/auth/login");

  // Design 374: the same bearer reads the runner's closet on the app's
  // own rows, and its photo at the path the closet names, through the
  // real dispatch and R2.
  const itemId = newUlid();
  const photoKey = await withLocalDb(async ({ core }) => {
    const [runner] = await core
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    const userId = runner?.id ?? "";
    const key = `${photoKeyFor(userId, itemId)}/${newUlid()}`;
    await core.insert(wardrobeItems).values({
      id: itemId,
      userId,
      name: "Journey shell",
      category: "top",
      photoKey: key,
      createdAt: nowSeconds(),
    });
    return key;
  });
  await putSamplePhotos([garmentSizeKey(photoKey, "card")]);
  const appHeaders = { authorization: `Bearer ${appBearer}` };
  const closet = await request.get(`${origin}/v1/closet/pieces`, {
    headers: appHeaders,
  });
  expect(closet.status()).toBe(200);
  const listed: unknown = await closet.json();
  expect(listed).toMatchObject({
    data: [{ id: itemId, name: "Journey shell" }],
    totalCount: 1,
  });
  const card = await request.get(
    `${origin}/v1/closet/pieces/${itemId}/photos/card?v=${photoKey.slice(-26)}`,
    { headers: appHeaders },
  );
  expect(card.status()).toBe(200);
  expect(card.headers()["cache-control"]).toBe(
    "private, max-age=31536000, immutable",
  );
  const cardBytes = await card.body();
  expect(cardBytes.byteLength).toBeGreaterThan(0);

  // Round 29 #11–12: unconfirmed, Change email is refused into "Confirm
  // your email first", which leads with the email change's own sentence
  // and offers Resend as its outline pill, Not now focused.
  await scene(page, "Unconfirmed: Change email asks to confirm this address");
  await setEmailConfirmed(email, false);
  try {
    await page.goto("/account/email");
    await expect(page.getByRole("heading", { name: "Email" })).toBeVisible({
      timeout: 15_000,
    });
    await hydrated(page);
    await page.getByLabel("New email").fill(`moved-${email}`);
    await page.getByLabel("Current password").fill(`${PASSPHRASE}-2`);
    await page.getByRole("button", { name: "Send link" }).click();
    const confirmFirst = page.getByRole("dialog", {
      name: "Confirm your email first",
    });
    await expect(confirmFirst).toContainText(
      "Confirm this address before you change it.",
      { timeout: 15_000 },
    );
    await expect(confirmFirst).toContainText(`We sent a link to ${email}.`);
    await expect(
      confirmFirst.getByRole("button", { name: "Resend link" }),
    ).toHaveClass(/rounded-pill/u);
    await expect(
      confirmFirst.getByRole("button", { name: "Not now" }),
    ).toBeFocused();
    await confirmFirst.getByRole("button", { name: "Not now" }).click();
    await expect(confirmFirst).toBeHidden();
  } finally {
    await setEmailConfirmed(email, true);
  }

  await scene(page, "Change email: the link goes to the new address");
  await page.goto("/account/email");
  await expect(page.getByRole("heading", { name: "Email" })).toBeVisible({
    timeout: 15_000,
  });
  await hydrated(page);
  await page.getByLabel("New email").fill(`moved-${email}`);
  await page.getByLabel("Current password").fill(`${PASSPHRASE}-2`);
  await page.getByRole("button", { name: "Send link" }).click();
  await expect(page.getByText(/^Sent ✓/u)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("form").getByRole("status")).toHaveText(
    "Link sent.",
  );

  await scene(
    page,
    "Settings › Notifications: only the run reminder can email",
  );
  await page.goto("/account/notifications");
  await hydrated(page);
  await expect(page.getByText("Always sent")).toBeVisible();
  await expect(page.getByRole("switch", { name: "Email" })).toBeChecked();

  // The link in every reminder's footer, opened from the inbox
  // (e2e/support/email-links): opening it asks, and changes nothing until
  // its one button is pressed (D-64 — scanners open every link).
  await scene(page, "The email's unsubscribe link: no log-in, one button");
  await page.goto(await unsubscribeLinkFor(email));
  await expect(
    page.getByRole("heading", { name: "Stop run reminder emails?" }),
  ).toBeVisible({ timeout: 15_000 });
  await hydrated(page);
  await page.getByRole("button", { name: "Unsubscribe" }).click();
  await expect(
    page.getByRole("heading", { name: "Run reminder emails are off" }),
  ).toBeVisible({ timeout: 15_000 });
  // A second visit shows the done state (round 27 #8); turning them back
  // on returns to the question.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Run reminder emails are off" }),
  ).toBeVisible({ timeout: 15_000 });
  await hydrated(page);
  await page.getByRole("button", { name: "Turn them back on" }).click();
  await expect(
    page.getByRole("heading", { name: "Stop run reminder emails?" }),
  ).toBeVisible({ timeout: 15_000 });

  await scene(page, "Sign out everywhere");
  await page.goto("/account/sign-in");
  await hydrated(page);
  // R55·182.2: the last SIGN-IN row, "Every device", its verb Log out, named for its scope (#1637 A8).
  await page.getByRole("button", { name: "Log out every device" }).click();
  await expect(page).toHaveURL(/\/$/u, { timeout: 15_000 });
  await page.goto("/call");
  await expect(page).toHaveURL(/\/auth\/login/u, { timeout: 15_000 });

  // Back in, with the password changed above.
  await logIn(page, email, `${PASSPHRASE}-2`);

  await scene(page, "API tokens: make one, see it once, revoke it");
  await page.goto("/account/sign-in");
  await hydrated(page);
  // Round 70 #411.12: Account's row, with nothing live yet.
  const tokensRow = page.getByRole("link", { name: /^API tokens/u });
  await expect(tokensRow).toContainText("None");
  await tokensRow.click();
  await expect(page).toHaveURL(/\/account\/tokens/u, { timeout: 15_000 });
  await expect(page.getByRole("heading", { name: "API tokens" })).toBeVisible({
    timeout: 15_000,
  });
  await hydrated(page);
  await page.getByRole("button", { name: "Create a token" }).click();
  const making = page.getByRole("dialog", { name: "Create a token" });
  await making.getByLabel("Name").fill("Journey build");
  await making.getByLabel("Your password").fill(`${PASSPHRASE}-2`);
  await making.getByRole("button", { name: "Create token" }).click();
  // Round 30 #6d: shown once, whole, and Done is the only way out.
  const shown = page.getByRole("dialog", { name: "Copy your token" });
  const value = shown.locator("[data-part='token-value']");
  await expect(value).toHaveText(/^drn_\S{80,}$/u, { timeout: 15_000 });
  const bearer = { Authorization: `Bearer ${await value.innerText()}` };
  await shown.getByRole("button", { name: "Done" }).click();
  // Before the token is used: the list loads again once it is made, and
  // a list that loaded after the read below would say it was used today.
  const row = page.getByRole("listitem").filter({ hasText: "Journey build" });
  await expect(row).toContainText("[EVERYTHING]");
  await expect(row).toContainText(/Used never/iu);
  // Design 346 PR 4: the token reads its closet through the local mount,
  // in its scope, and a revoked one is refused on the next request.
  const read = await page.request.get("/v1/pieces", { headers: bearer });
  expect(read.status()).toBe(200);
  expect(await read.json()).toMatchObject({
    data: expect.any(Array),
    scope: "everything",
  });
  await expect(page.locator("[data-part='token-value']")).toHaveCount(0);
  await row.getByRole("button", { name: "Revoke Journey build" }).click();
  const confirm = page.getByRole("dialog", {
    name: "Revoke “Journey build”?",
  });
  await confirm.getByRole("button", { name: "Revoke" }).click();
  await expect(row).toHaveCount(0, { timeout: 15_000 });
  const refused = await page.request.get("/v1/pieces", { headers: bearer });
  expect(refused.status()).toBe(401);
  expect(await refused.json()).toMatchObject({ code: "TOKEN_REVOKED" });
  await expect(
    page.getByRole("button", { name: "Create a token" }),
  ).toBeVisible();

  await scene(
    page,
    "API tokens with no password: email a link, and it opens Create",
  );
  const putPasswordBack = await withoutPassword(email);
  await page.reload();
  await hydrated(page);
  await expect(
    page.getByText(`We’ll send a link to ${email}.`, { exact: false }),
  ).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Email me a link" }).click();
  await expect(
    page.locator("[data-part='token-link'] p[data-state='sent']"),
  ).toHaveText("Check your email. The link works once, within the hour.", {
    timeout: 15_000,
  });
  await page.goto(await tokenLinkFor(email));
  const linked = page.getByRole("dialog", { name: "Create a token" });
  await expect(linked).toBeVisible({ timeout: 15_000 });
  await hydrated(page);
  await expect(linked.getByLabel("Your password")).toHaveCount(0);
  await linked.getByLabel("Name").fill("Linked build");
  await linked.getByRole("button", { name: "Create token" }).click();
  const shownByLink = page.getByRole("dialog", { name: "Copy your token" });
  await expect(shownByLink.locator("[data-part='token-value']")).toHaveText(
    /^drn_\S{80,}$/u,
    { timeout: 15_000 },
  );
  await shownByLink.getByRole("button", { name: "Done" }).click();
  // The spent link leaves the address bar.
  await expect(page).not.toHaveURL(/link=/u, { timeout: 15_000 });
  const linkedRow = page
    .getByRole("listitem")
    .filter({ hasText: "Linked build" });
  await linkedRow.getByRole("button", { name: "Revoke Linked build" }).click();
  await page
    .getByRole("dialog", { name: "Revoke “Linked build”?" })
    .getByRole("button", { name: "Revoke" })
    .click();
  await expect(linkedRow).toHaveCount(0, { timeout: 15_000 });
  await putPasswordBack();

  await scene(
    page,
    "Export your data: Get a copy, and it's Preparing (ACC-10)",
  );
  // Round 28 #15: a download link that is expired, or not this runner's,
  // lands on the row and says so — the same words for both.
  await page.goto("/account/export/not-a-real-link");
  await expect(page).toHaveURL(/\/account\/sign-in\?export=expired/u, {
    timeout: 15_000,
  });
  await expect(page.getByRole("heading", { name: "Account" })).toBeVisible({
    timeout: 15_000,
  });
  await hydrated(page);
  const exportRow = page.locator("[data-part='export-row']");
  await expect(exportRow).toContainText(
    "That link doesn't work anymore. Choose Get a copy for a new one.",
  );
  await exportRow.getByRole("button", { name: "Get a copy" }).click();
  // Preparing — or already past it. `dialed-exports` hands its consumer one
  // job at a time with no batch wait (decision D-86), so the local stack
  // can finish a new account's small ZIP before the row reloads.
  await expect(
    exportRow
      .getByText("We'll email a link when it's ready.")
      .or(exportRow.getByRole("link", { name: "Download" })),
  ).toBeVisible({ timeout: 15_000 });

  // The queued build runs in the local stack's own consumer; the email
  // goes to the local send_email binding. What the page shows once it has
  // run is the day's copy, offered here as well as by email.
  await scene(page, "The ZIP is built and emailed; today the row offers it");
  await expect(async () => {
    await page.reload();
    await expect(exportRow.getByRole("link", { name: "Download" })).toBeVisible(
      { timeout: 2000 },
    );
  }).toPass({ timeout: 60_000 });
  await expect(exportRow).toContainText("Emailed. The link works until");
  await hydrated(page);
  const download = page.waitForEvent("download");
  await exportRow.getByRole("link", { name: "Download" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(
    /^dialed-run-export-\d{4}-\d{2}-\d{2}\.zip$/u,
  );

  // Round 40 C1: the way back from a Google re-sign-in (the URL Google
  // returns to) reopens the sheet with no message and focus on Delete my
  // account. It sends nothing on its own; the press is the runner's.
  await scene(
    page,
    "Back from Google: the sheet reopens, quiet, on Delete my account",
  );
  await page.goto("/account/sign-in?deleting=1");
  await hydrated(page);
  const returned = page.getByRole("dialog", { name: "Delete your account?" });
  await expect(returned).toBeVisible({ timeout: 15_000 });
  await expect(
    returned.getByRole("button", { name: "Delete my account" }),
  ).toBeFocused();
  await expect(returned.getByRole("status")).toHaveText("");
  await returned.getByRole("button", { name: "Keep it" }).click();
  await expect(returned).toBeHidden();

  await scene(page, "Delete account: the password once more, then 7 days");
  await page.getByRole("button", { name: /^Delete account/u }).click();
  const sheet = page.getByRole("dialog", { name: "Delete your account?" });
  await expect(sheet).toBeVisible();
  await sheet.getByLabel("Current password").fill(`${PASSPHRASE}-2`);
  await sheet.getByRole("button", { name: "Delete my account" }).click();
  await expect(
    page.getByRole("heading", { name: /^Your account will be deleted on /u }),
  ).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Deletion scheduled")).toBeVisible();
  // Signed out on every device.
  await page.goto("/call");
  await expect(page).toHaveURL(/\/auth\/login/u, { timeout: 15_000 });

  await scene(page, "Logging in inside the week asks: keep it?");
  await logIn(page, email, `${PASSPHRASE}-2`);
  await expect(
    page.getByRole("heading", { name: "Keep your account?" }),
  ).toBeVisible({ timeout: 15_000 });
  await hydrated(page);
  // Every page asks first; nothing is cancelled silently.
  await page.goto("/onboarding/settings");
  await expect(
    page.getByRole("heading", { name: "Keep your account?" }),
  ).toBeVisible({ timeout: 15_000 });
  await hydrated(page);
  // Keep brings everything back but Strava, and says so (round 28 #12).
  await expect(
    page.getByText(
      /Keep it and your runs, closet, kits and verdicts come back as they were\.$/u,
    ),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Strava is disconnected, and stays that way until you connect it again.",
    ),
  ).toBeVisible();
  // Round 40 C1: Keep pressed once the purge has begun is NOT KEPT in
  // Keep's place, with no Try again; Log out stays.
  await scene(page, "Keep after the purge has begun: NOT KEPT, Log out stays");
  await setPurgeStarted(email, nowSeconds());
  await page.getByRole("button", { name: "Keep my account" }).click();
  const notKept = page.locator(
    "[data-part='failure-band'][data-state='refused']",
  );
  await expect(notKept).toContainText("Not kept", { timeout: 15_000 });
  await expect(notKept).toContainText(
    "Your account is already being deleted. It can't be kept now.",
  );
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Keep my account" }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Log out" })).toBeVisible();
  await expect(page.getByText("Deletion scheduled")).toBeVisible();
  // Not "You were logged out." with a Try again that cannot work.
  await expect(page.getByText("You were logged out.")).toHaveCount(0);
  // The rest of the journey is a purge that never started.
  await setPurgeStarted(email, undefined);
  await page.reload();
  await hydrated(page);

  await scene(page, "Inside the week, Keep brings it back");
  await page.getByRole("button", { name: "Keep my account" }).click();
  // Kept: back into the app (this runner lands on onboarding, which the
  // demo skipped), and never asked again.
  await expect(page).not.toHaveURL(/\/account\/leaving/u, {
    timeout: 15_000,
  });
  await page.goto("/onboarding/settings");
  await expect(page.getByRole("link", { name: /^Account/u })).toBeVisible({
    timeout: 15_000,
  });

  // ACC-12: a moderator renames the handle from the Desk (written here as
  // `forceRename` writes it), and the runner's next load is O0's re-pick.
  await scene(
    page,
    "Renamed by a moderator: the next load asks for a new name",
  );
  await withLocalDb(async ({ core }) => {
    const [account] = await core
      .select({ id: user.id })
      .from(user)
      .where(eq(user.email, email));
    if (account === undefined) throw new Error("no account for the demo");
    const now = nowSeconds();
    await core.insert(usernameHistory).values({
      username: handle,
      userId: account.id,
      retiredAt: now,
      lockedAt: now,
    });
    await core
      .update(userProfiles)
      .set({
        username: `runner_${handle.slice(-4)}`,
        usernameResetReason: "Offensive or sexual",
      })
      .where(eq(userProfiles.userId, account.id));
  });
  await page.goto("/onboarding/settings");
  await expect(
    page.getByRole("heading", { name: "Pick a new username" }),
  ).toBeVisible({ timeout: 15_000 });
  await hydrated(page);
  await expect(page.getByText("Username changed by a moderator")).toBeVisible();
  await expect(
    page.getByText(
      `@${handle} broke the rules on names: offensive or sexual. For now you're @runner_${handle.slice(-4)}. Your runs and closet haven't changed.`,
    ),
  ).toBeVisible();
  await page
    .getByRole("button", { name: `Keep @runner_${handle.slice(-4)} for now` })
    .click();
  await expect(page).not.toHaveURL(/\/onboarding\/handle/u, {
    timeout: 15_000,
  });
  // Shown once: the next load goes where it was going.
  await page.goto("/onboarding/settings");
  await expect(page.getByRole("link", { name: /^Account/u })).toBeVisible({
    timeout: 15_000,
  });
});

async function logIn(page: Page, email: string, password: string) {
  await page.goto("/auth/login");
  await expect(page.getByRole("heading", { name: "Log in" })).toBeVisible({
    timeout: 15_000,
  });
  await hydrated(page);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Log in" }).click();
  await expect(page).not.toHaveURL(/\/auth\/login/u, { timeout: 15_000 });
}
