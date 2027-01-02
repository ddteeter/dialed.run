/**
 * Covers: #2546, #2555 and #2566, what the next page shows after something is
 * added, changed or deleted. Only a browser and its server together show it: the router draws a page
 * it kept while it reads that page again. So every read is held here, and
 * the page is looked at the moment it is drawn. And #2554: a deleted piece's
 * page, reached inside the app, says the piece is gone.
 */
import type { Page } from "@playwright/test";

import { closetDrafts, notifications } from "../../src/db/schema-core";
import { newUlid } from "../../src/lib/ids";
import { nowSeconds } from "../../src/lib/now";
import { type Afterwards, expect, test } from "../support/a11y";
import { hydrated } from "../support/demo";
import { withLocalDb } from "../support/local-db";
import {
  addPiece,
  logRun,
  signInAsLoggedRunner,
} from "../support/logged-runner";
import { deleteOwnRows } from "../support/own-rows";

const RUNNER = { id: "e2e-fresh-after-change", handle: "fresh_after_change" };
const HELD_MS = 1000;

/**
 * Holds the answer of every read, which is what a page kept from before the
 * change shows in place of. A test can end with an answer still held, so once
 * it is over they are let go and waited for (#2579): one left to the page's
 * closing fails the test.
 */
async function holdReads(page: Page, afterwards: Afterwards): Promise<void> {
  const over = Promise.withResolvers<undefined>();
  afterwards(async () => {
    over.resolve(undefined);
    await page.unrouteAll({ behavior: "wait" });
  });
  await page.route("**/_serverFn/**", async (route) => {
    if (route.request().method() !== "GET") {
      await route.fallback();
      return;
    }
    const response = await route.fetch();
    const held = new Promise((resolve) => {
      setTimeout(resolve, HELD_MS);
    });
    await Promise.race([held, over.promise]);
    await route.fulfill({ response });
  });
}

/**
Opens a link of this page's, in place, so the router keeps the page left.
*/
async function follow(page: Page, href: string): Promise<void> {
  await page.locator(`a[href="${href}"]:visible`).first().click();
  await expect(page).toHaveURL(href);
}

test("a deleted piece is off the closet as soon as it shows, and gone from Back", async ({
  page,
  afterwards,
}) => {
  let piece = "";
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    piece = `/closet/${await addPiece(core, RUNNER.id, { name: "Old tee" })}`;
    await addPiece(core, RUNNER.id, { name: "Kept tee" });
  });
  await page.goto("/closet");
  await hydrated(page);
  await follow(page, piece);
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await holdReads(page, afterwards);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete" })
    .click();

  await expect(page.getByRole("heading", { name: /^Closet/u })).toBeVisible();
  expect(await page.locator(`a[href="${piece}"]`).count()).toBe(0);

  await page.goBack();
  await expect(page).toHaveURL(piece);
  await expect(page.getByRole("heading", { name: /^Closet/u })).toBeHidden();
  expect(await page.getByRole("heading", { name: "Old tee" }).count()).toBe(0);
  await expect(
    page.getByText("That piece isn't in your closet."),
  ).toBeVisible();
});

test("a saved piece shows its new name at once, and Edit opens on it", async ({
  page,
  afterwards,
}) => {
  let id = "";
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    id = await addPiece(core, RUNNER.id, { name: "Old tee" });
  });
  await page.goto(`/closet/${id}`);
  await hydrated(page);
  await follow(page, `/closet/edit/${id}`);
  const name = page.getByLabel(/^(?:Name|Model)/u).first();
  await name.fill("New tee");
  await holdReads(page, afterwards);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  await expect(page).toHaveURL(`/closet/${id}`);
  await expect(
    page.getByRole("link", { name: "Edit", exact: true }),
  ).toBeVisible();
  expect(await page.getByRole("heading", { name: "Old tee" }).count()).toBe(0);

  await follow(page, `/closet/edit/${id}`);
  await expect(name).toHaveValue("New tee");
});

test("a deleted run is off Runs as soon as it shows", async ({
  page,
  afterwards,
}) => {
  let run = "";
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    const { runId } = await logRun(core, RUNNER.id, { daysAgo: 2 });
    run = `/runs/${runId}`;
    await logRun(core, RUNNER.id, { daysAgo: 4 });
  });
  await page.goto("/runs");
  await hydrated(page);
  await follow(page, run);
  await page.getByRole("button", { name: "Delete this run" }).click();
  await holdReads(page, afterwards);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete", exact: true })
    .click();

  await expect(
    page.getByRole("heading", { name: "Runs", exact: true }),
  ).toBeVisible();
  expect(await page.locator(`a[href="${run}"]`).count()).toBe(0);
});

test("a deleted kit is off the runner's profile as soon as it shows", async ({
  page,
  afterwards,
}) => {
  let kit = "";
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    const tee = await addPiece(core, RUNNER.id, { name: "Old tee" });
    const { entryId } = await logRun(core, RUNNER.id, {
      daysAgo: 2,
      kit: [tee],
    });
    kit = `/feed/entry/${entryId}`;
  });
  await page.goto("/feed/me");
  await hydrated(page);
  await follow(page, kit);
  await page.getByRole("button", { name: "Delete this kit" }).click();
  await holdReads(page, afterwards);
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete kit" })
    .click();
  await expect(page.getByText("Kit deleted.").first()).toBeVisible();

  await follow(page, "/feed/me");
  await expect(
    page.getByRole("heading", { name: /fresh_after_change/u }),
  ).toBeVisible();
  expect(await page.locator(`a[href="${kit}"]`).count()).toBe(0);
});

test("a kit's new pieces show at once, and Change pieces opens on them", async ({
  page,
  afterwards,
}) => {
  const at = { entry: "", pieces: "" };
  // The kit's verdict reminder, or the next test's bell counts it.
  afterwards(() =>
    withLocalDb(({ core }) => deleteOwnRows(core, RUNNER.id, [notifications])),
  );
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    const old = await addPiece(core, RUNNER.id, { name: "Old tee" });
    await addPiece(core, RUNNER.id, { name: "New tee" });
    const { entryId } = await logRun(core, RUNNER.id, {
      daysAgo: 2,
      kit: [old],
    });
    at.entry = `/feed/entry/${entryId}`;
    at.pieces = `/feed/pieces/${entryId}`;
  });
  await page.goto(at.entry);
  await hydrated(page);
  await follow(page, at.pieces);
  const oldTee = page.getByRole("button", { name: "Old tee" });
  const newTee = page.getByRole("button", { name: "New tee" });
  await oldTee.click();
  await newTee.click();
  await holdReads(page, afterwards);
  await page.getByRole("button", { name: "Save pieces" }).click();

  await expect(page).toHaveURL(`${at.entry}?saved=true`);
  const change = page.getByRole("link", { name: "Change pieces" });
  await expect(change).toBeVisible();
  expect(await page.getByText("Old tee").count()).toBe(0);

  await change.click();
  await expect(page).toHaveURL(at.pieces);
  await expect(newTee).toHaveAttribute("aria-pressed", "true");
  await expect(oldTee).toHaveAttribute("aria-pressed", "false");
});

test("a draft added or removed is off the drafts as soon as they show", async ({
  page,
  afterwards,
}) => {
  // Fixed, since the transcript hears a draft's address.
  const url = "https://harrier.example/fresh-after-change";
  const [byHand, unwanted, kept] = [newUlid(), newUlid(), newUlid()];
  afterwards(() =>
    withLocalDb(({ core }) => deleteOwnRows(core, RUNNER.id, [closetDrafts])),
  );
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    await deleteOwnRows(core, RUNNER.id, [closetDrafts]);
    const draft = { userId: RUNNER.id, createdAt: nowSeconds() };
    await core.insert(closetDrafts).values([
      { ...draft, id: byHand, url: `${url}/by-hand` },
      { ...draft, id: unwanted, url: `${url}/unwanted` },
      { ...draft, id: kept, url: `${url}/kept` },
    ]);
  });
  await page.goto("/closet/drafts");
  await hydrated(page);
  const linkTo = (id: string) => page.locator(`a[href="/closet/drafts/${id}"]`);

  await follow(page, `/closet/drafts/${unwanted}`);
  await holdReads(page, afterwards);
  await page.getByRole("button", { name: "Remove draft" }).click();
  await expect(page).toHaveURL("/closet/drafts");
  await expect(linkTo(kept)).toBeVisible();
  expect(await linkTo(unwanted).count()).toBe(0);

  await follow(page, `/closet/drafts/${byHand}`);
  await page.getByLabel("Category").selectOption("top");
  await page.getByRole("radio", { name: "Tee" }).check();
  await page.getByLabel("Model / name").fill("By hand tee");
  await page.getByRole("button", { name: "Add to closet" }).click();
  await expect(page).toHaveURL("/closet/drafts");
  await expect(linkTo(kept)).toBeVisible();
  expect(await linkTo(byHand).count()).toBe(0);
});

/**
 * From the third page after Runs, back to it at once, so none of those
 * between is loaded.
 */
async function backToRuns(page: Page): Promise<void> {
  await page.evaluate(() => {
    globalThis.history.go(-3);
  });
  await expect(
    page.getByRole("heading", { name: "Runs", exact: true }),
  ).toBeVisible();
}

test("a piece just added is in the closet as soon as it shows", async ({
  page,
  afterwards,
}) => {
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    await addPiece(core, RUNNER.id, { name: "Kept tee" });
  });
  await page.goto("/closet");
  await hydrated(page);
  await follow(page, "/closet/new");
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.getByLabel("Category").selectOption("top");
  await page.getByRole("radio", { name: "Tee" }).check();
  await page.getByLabel("Model / name").fill("New tee");
  await holdReads(page, afterwards);
  await page.getByRole("button", { name: "Add to closet" }).click();
  await expect(
    page.getByRole("link", { name: "Edit", exact: true }),
  ).toBeVisible();

  await page.getByRole("main").getByRole("link", { name: "Closet" }).click();
  await expect(page.getByRole("heading", { name: /^Closet/u })).toBeVisible();
  expect(await page.getByRole("link", { name: /New tee/u }).count()).toBe(1);
});

test("a run entered by hand is on Runs as soon as it shows", async ({
  page,
  afterwards,
}) => {
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    await addPiece(core, RUNNER.id, { name: "Kept tee" });
    await logRun(core, RUNNER.id, { daysAgo: 4 });
  });
  await page.goto("/runs");
  await hydrated(page);
  await page.getByRole("button", { name: "Log a run" }).click();
  await follow(page, "/runs/manual");
  await page.getByLabel("Started").fill("2026-09-06T07:15");
  await holdReads(page, afterwards);
  await page.getByRole("button", { name: "Next, pick your kit" }).click();
  await expect(
    page.getByRole("heading", { name: "What did you wear?" }),
  ).toBeVisible();

  await backToRuns(page);
  expect(await page.getByRole("link", { name: /Sep 6/u }).count()).toBe(1);
});

test("a run just given a kit has it on Runs as soon as it shows", async ({
  page,
  afterwards,
}) => {
  let runId = "";
  await signInAsLoggedRunner(page, afterwards, RUNNER, async ({ core }) => {
    await addPiece(core, RUNNER.id, { name: "Kept tee" });
    ({ runId } = await logRun(core, RUNNER.id, { daysAgo: 2 }));
  });
  await page.goto("/runs");
  await hydrated(page);
  await expect(page.getByText("No kit", { exact: true })).toBeVisible();
  await follow(page, `/runs/${runId}`);
  await follow(page, `/feed/attach/${runId}`);
  await page.getByRole("button", { name: "Kept tee" }).click();
  await holdReads(page, afterwards);
  await page.getByRole("button", { name: /^Next/u }).click();
  await expect(
    page.getByRole("heading", { name: "Did it work?" }),
  ).toBeVisible();

  await backToRuns(page);
  expect(await page.getByText("No kit", { exact: true }).count()).toBe(0);
});

test("Settings has How you run's new answer as soon as it shows", async ({
  page,
  afterwards,
}) => {
  await signInAsLoggedRunner(page, afterwards, {
    ...RUNNER,
    profile: { thermalLevel: 1 },
  });
  await page.goto("/onboarding/settings");
  await hydrated(page);
  await follow(page, "/onboarding/settings/calibration");
  await page.getByLabel(/^About average/u).check();
  await holdReads(page, afterwards);
  await page.getByRole("button", { name: "Save", exact: true }).click();

  const howYouRun = page.getByRole("link", { name: /^How you run/u });
  await expect(howYouRun).toBeVisible();
  expect(await howYouRun.textContent()).toContain("average");
});

test("pieces ticked on a second visit are there to name as soon as they show", async ({
  page,
  afterwards,
}) => {
  await signInAsLoggedRunner(page, afterwards, RUNNER);
  await page.goto("/onboarding/taplist");
  await hydrated(page);
  const next = page.getByRole("button", { name: "Next", exact: true });
  await page.getByRole("checkbox").first().check();
  await next.click();
  const byHand = page.getByRole("button", { name: "Add by hand" });
  await byHand.click();
  await expect(page.getByText("0 of 1 named")).toBeVisible();

  await page.goBack();
  await page.getByRole("checkbox").nth(1).check();
  await holdReads(page, afterwards);
  await next.click();
  await byHand.click();
  expect(await page.getByText(/of 1 named/u).count()).toBe(0);
});
