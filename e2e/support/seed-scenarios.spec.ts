/**
 * Covers: the seed scenarios the iPhone app's friends journeys start from
 * (#2165), each opened on the website as the runner it was made for, so a
 * web change that breaks one fails here, on the web PR.
 *
 * It is e2e because its subject is the running Worker: every scenario is
 * made by calling it, and what the runner then sees is its answer.
 */
import { expect, type Page } from "@playwright/test";
import { z } from "zod";

import { test as base } from "./csp-violations";
import { startSeedServer } from "./seed-server";

const accountSchema = z.object({
  email: z.string(),
  password: z.string(),
  userId: z.string(),
  handle: z.string().optional(),
  token: z.string(),
});
type Account = z.infer<typeof accountSchema>;
const seededSchema = z.object({ ids: z.record(z.string(), z.string()) });

interface Seeds {
  readonly newAccount: (stopAt?: string) => Promise<Account>;
  /**
  Runs a scenario for a runner; what it answers reads one id by name.
  */
  readonly seed: (
    scenario: string,
    account: Account,
    params?: Readonly<Record<string, boolean>>,
  ) => Promise<(id: string) => string>;
}

/**
The seed server beside this test's Worker, asked over HTTP as a journey asks.
*/
function seedsAt(origin: string): Seeds {
  async function post(route: string, body: unknown): Promise<unknown> {
    const response = await fetch(new URL(route, origin), {
      method: "POST",
      body: JSON.stringify(body),
    });
    const answered: unknown = await response.json();
    expect(response.status, JSON.stringify(answered)).toBe(200);
    return answered;
  }
  return {
    newAccount: async (stopAt) =>
      accountSchema.parse(
        await post("/accounts", { journey: "scenario-spec", stopAt }),
      ),
    seed: async (scenario, { userId }, params = {}) => {
      const answered = await post(`/seed/${scenario}`, { userId, ...params });
      const { ids } = seededSchema.parse(answered);
      return (id) => {
        const value = ids[id];
        if (value === undefined) {
          throw new Error(`${scenario} answered no ${id}`);
        }
        return value;
      };
    },
  };
}

const test = base.extend<{ seeds: Seeds }>({
  seeds: async ({ baseURL: appURL = "" }, use) => {
    const server = await startSeedServer(Number(new URL(appURL).port));
    await use(seedsAt(server.origin));
    await server.close();
  },
});

/**
A scenario is dozens of requests, and a dev server compiles on the first.
*/
test.describe.configure({ timeout: 180_000 });

/**
 * Signs the page's browser in to the website as `account`. The auth
 * endpoints refuse a POST that names no origin, and Playwright sends none.
 */
async function signIn(
  page: Page,
  baseURL: string | undefined,
  account: Account,
): Promise<void> {
  const { email, password } = account;
  const signedIn = await page.request.post("/api/auth/sign-in/email", {
    headers: { origin: new URL(baseURL ?? "").origin },
    data: { email, password },
  });
  expect(signedIn.status(), await signedIn.text()).toBe(200);
}

test("full-closet: a piece in each group, one worn, one retired", async ({
  page,
  baseURL,
  seeds,
}) => {
  const account = await seeds.newAccount();
  const id = await seeds.seed("full-closet", account);
  await signIn(page, baseURL, account);

  await page.goto("/closet");
  for (const name of ["Cotton tee", "Rain shell", "Mesh cap", "Road flats"]) {
    await expect(page.getByText(name).first()).toBeVisible();
  }
  await expect(page.getByText("Old race singlet")).toHaveCount(0);
  await page.goto(`/closet/${id("retired")}`);
  await expect(page.getByText("Old race singlet").first()).toBeVisible();
  await page.goto(`/feed/entry/${id("entryId")}`);
  await expect(page.getByText("Cotton tee").first()).toBeVisible();
});

test("run-waiting: with weather and an earlier kit, or with neither", async ({
  page,
  baseURL,
  seeds,
}) => {
  const account = await seeds.newAccount();
  const id = await seeds.seed("run-waiting", account, { earlierKit: true });
  await signIn(page, baseURL, account);
  await page.goto(`/feed/attach/${id("runId")}`);
  await expect(page.getByText(/most likely/iu).first()).toBeVisible();
  await expect(page.getByText("63°").first()).toBeVisible();

  const other = await seeds.newAccount();
  const bare = await seeds.seed("run-waiting", other, { conditions: false });
  await signIn(page, baseURL, other);
  await page.goto(`/feed/attach/${bare("runId")}`);
  await expect(page.getByText("Merino long sleeve").first()).toBeVisible();
  await expect(page.getByText("63°")).toHaveCount(0);
});

test("kit-without-verdict: the kit is saved and the verdict is asked for", async ({
  page,
  baseURL,
  seeds,
}) => {
  const account = await seeds.newAccount();
  const id = await seeds.seed("kit-without-verdict", account);
  await signIn(page, baseURL, account);
  await page.goto(`/feed/entry/${id("entryId")}`);
  await expect(page.getByText("Did it work?").first()).toBeVisible();
});

/**
A run's page shows its photo, and the file came.
*/
async function expectPhotoDrawn(page: Page): Promise<void> {
  const photo = page.locator('img[src*="/feed/photo/"]').first();
  await expect(photo).toBeVisible();
  await expect
    .poll(() =>
      photo.evaluate((image) =>
        image instanceof HTMLImageElement ? image.naturalWidth : 0,
      ),
    )
    .toBeGreaterThan(0);
}

test("following-feed: two runners' shared runs, one with its photo", async ({
  page,
  baseURL,
  seeds,
}) => {
  const account = await seeds.newAccount();
  const id = await seeds.seed("following-feed", account);
  await signIn(page, baseURL, account);
  await page.goto("/feed");
  for (const entry of ["photoEntryId", "otherEntryId"]) {
    await expect(
      page.locator(`a[href*="/feed/entry/${id(entry)}"]`).first(),
    ).toBeVisible();
  }
  await page.goto(`/feed/entry/${id("photoEntryId")}`);
  await expectPhotoDrawn(page);
});

test("followed-run: one more run, above those the feed had", async ({
  page,
  baseURL,
  seeds,
}) => {
  const account = await seeds.newAccount();
  await seeds.seed("following-feed", account);
  const id = await seeds.seed("followed-run", account);
  await signIn(page, baseURL, account);
  await page.goto("/feed");
  await expect(page.locator('a[href*="/feed/entry/"]').first()).toHaveAttribute(
    "href",
    new RegExp(`/feed/entry/${id("entryId")}`, "u"),
  );
});

test("photo-feed: a bright, a dark and a busy photo, each of which draws", async ({
  page,
  baseURL,
  seeds,
}) => {
  const account = await seeds.newAccount();
  const id = await seeds.seed("photo-feed", account);
  await signIn(page, baseURL, account);
  for (const entry of ["brightEntryId", "darkEntryId", "busyEntryId"]) {
    await page.goto(`/feed/entry/${id(entry)}`);
    await expectPhotoDrawn(page);
  }
});

test("your-conditions: five runners, and five again for the next journey", async ({
  page,
  baseURL,
  seeds,
}) => {
  for (const account of [await seeds.newAccount(), await seeds.newAccount()]) {
    await seeds.seed("your-conditions", account);
    await signIn(page, baseURL, account);
    await page.goto("/feed");
    await page.locator('html[data-hydrated="true"]').waitFor();
    await page.getByRole("button", { name: "Your conditions" }).click();
    const block = page.locator('[data-part="match-block"]');
    // `\D`, not `\b`: the block's text runs on, "3 days5 runners logged this".
    await expect(block).toContainText(/\D5 runners logged this/u);
  }
});

test("call-learning and call-ready: either side of the verdicts it needs", async ({
  page,
  baseURL,
  seeds,
}) => {
  const learning = await seeds.newAccount();
  await seeds.seed("call-learning", learning);
  await signIn(page, baseURL, learning);
  await page.goto("/call");
  await expect(page.getByText(/\b14\b/u).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Wear this" })).toHaveCount(0);

  const ready = await seeds.newAccount();
  await seeds.seed("call-ready", ready);
  await signIn(page, baseURL, ready);
  await page.goto("/call");
  await expect(page.getByRole("heading", { name: "Wear this" })).toBeVisible();
  await expect(page.locator('[data-part="kit"]')).toContainText("Race singlet");
});

test("a new runner stands at the gate they were left at", async ({
  page,
  baseURL,
  seeds,
  request,
}) => {
  const noHandle = await seeds.newAccount("no-handle");
  expect(noHandle.handle).toBeUndefined();
  await signIn(page, baseURL, noHandle);
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding\/handle/u);

  const unconfirmed = await seeds.newAccount("unconfirmed");
  const session = await request.get("/v1/session", {
    headers: { authorization: `Bearer ${unconfirmed.token}` },
  });
  expect(await session.json()).toMatchObject({
    user: { id: unconfirmed.userId, emailConfirmed: false },
  });

  const account = await seeds.newAccount();
  await signIn(page, baseURL, account);
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding/u);
  await seeds.seed("onboarded", account);
  await page.goto("/");
  await expect(page).not.toHaveURL(/\/onboarding/u);

  await seeds.seed("leaving", account);
  await signIn(page, baseURL, account);
  await page.goto("/closet");
  await expect(page).toHaveURL(/\/account\/leaving/u);
});
