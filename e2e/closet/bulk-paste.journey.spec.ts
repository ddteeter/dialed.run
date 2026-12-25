/**
 * Covers: bulk paste (Design 390.4, #1421): "Paste several links" from
 * the closet's add (390.1), the "Product links" box, its
 * counted button and the lines it keeps, the drafts list's count line,
 * rows and states, "Add N filled pieces", and one NEEDS YOU draft opened
 * in F and added by hand — one journey, one video.
 *
 * Exactly one test() per journey spec (`closet.journey.spec.ts` says why).
 *
 * The journey: from the closet's add to the drafts by "Paste several
 * links"; three links and a line that is not one, pasted; the two
 * the catalogue has read are FILLED at once, the third is still being
 * read; both FILLED drafts added in one press; the last opened in F,
 * finished by hand and added, which empties the list.
 */
import { storageStateFor } from "../support/accounts";
import { expect, hydrated, scene, test } from "../support/demo";
import { clearDrafted, seedReadLinks } from "./drafts-support";

test.use({ storageState: storageStateFor("closet") });

test("closet add -> paste links -> drafts filled from their reads -> add the filled ones -> finish the last in F", async ({
  page,
}, testInfo) => {
  testInfo.setTimeout(150_000);
  const links = await seedReadLinks();
  try {
    await page.goto("/closet/new");
    await hydrated(page);
    await page.getByRole("link", { name: "Paste several links" }).click();
    await expect(page).toHaveURL(/\/closet\/drafts$/u);
    await hydrated(page);

    await scene(page, "390.4 · Product links: one per line, up to 50");
    const box = page.getByRole("textbox", { name: "Product links" });
    await box.fill(
      [links.halfZip, "Harrier half-zip", links.shorts, links.unread].join(
        "\n",
      ),
    );
    await expect(page.getByText("One link per line, up to 50.")).toBeVisible();

    await scene(page, "The button counts the links, and skips the rest");
    await page.getByRole("button", { name: "Read 3 links" }).click();

    await scene(
      page,
      "4b · the drafts: FILLED from the catalogue, the rest reading",
    );
    await expect(
      page.getByRole("heading", { level: 2, name: "3 drafts" }),
    ).toBeVisible();
    await expect(
      page.getByText(/^2 filled · 1 (?:reading|needs you)$/u),
    ).toBeVisible();
    await expect(
      page.getByText(
        "We couldn't use these lines. Each one needs a full link, starting with https://.",
      ),
    ).toBeVisible();
    await expect(box).toHaveValue("Harrier half-zip");
    const halfZip = page.getByRole("link", { name: /Merino half-zip/u });
    await expect(halfZip).toContainText("Harrier · Half-zip");
    await expect(halfZip).toContainText("Filled");

    await scene(page, "Add 2 filled pieces: size and colour to set later");
    await page.getByRole("button", { name: "Add 2 filled pieces" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "1 draft" }),
    ).toBeVisible();

    await scene(
      page,
      "The last draft opens in F, filled from its link where it can be",
    );
    await page.getByRole("link", { name: /mystery\.invalid/u }).click();
    await hydrated(page);
    await page.getByLabel("Category").selectOption("top");
    await page.getByRole("radio", { name: "Tee" }).check();
    await page.getByLabel("Model / name").fill("Mystery tee");
    await page.getByRole("button", { name: "Add to closet" }).click();

    await scene(
      page,
      "Added: the list is empty, the box waits for the next paste",
    );
    await expect(
      page.getByRole("button", { name: "Read links" }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { level: 2 })).toHaveCount(0);

    await page.goto("/closet");
    await hydrated(page);
    await expect(page.getByText("Merino half-zip")).toBeVisible();
    await expect(page.getByText('5" split short')).toBeVisible();
    await expect(page.getByText("Mystery tee")).toBeVisible();
  } finally {
    await clearDrafted(links);
  }
});
