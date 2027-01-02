import { eq } from "drizzle-orm";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { userProfiles, wardrobeItems } from "../../src/db/schema-core";
import { primaryCoreDb } from "../../src/env";
import { newUlid } from "../../src/lib/ids";
import { GarmentDetail } from "../../src/modules/closet/components/GarmentDetail";
import { createItem } from "../../src/modules/closet/service";
import { getItemDetailWithPairs } from "../../src/modules/closet/ops";
import { makeUser } from "../feed/helpers";
import { keepAsPicked } from "../photo-steps";

/**
 * Garment detail's first paint, from a real stored row: what the server
 * sends before any script runs. A real D1 row is the only way to get the
 * genuine `null`s a garment with no photo and no link carries, without the
 * literal this repo's lint forbids (`unicorn/no-null`).
 */

function db() {
  return primaryCoreDb();
}

async function renderedMarkup(
  isRetired = false,
  userId: string = newUlid(),
): Promise<string> {
  const created = await createItem(db(), userId, {
    category: "top",
    name: "Rover Half-Zip",
    productUrl: "https://janji.com/p/rover-half-zip",
  });
  if (isRetired) {
    await db()
      .update(wardrobeItems)
      .set({ retired: true, retiredAt: 1_789_257_000 })
      .where(eq(wardrobeItems.id, created.id));
  }
  const detail = await getItemDetailWithPairs(db(), userId, created.id);
  const rootRoute = createRootRoute({
    component: () => (
      <GarmentDetail
        units={{ temp: "c", distance: "km" }}
        now={1_789_257_000}
        detail={detail}
        retire={vi.fn()}
        unretire={vi.fn()}
        remove={vi.fn()}
        uploadPhoto={vi.fn()}
        removePhoto={vi.fn()}
        renderPhotoStep={keepAsPicked}
      />
    ),
  });
  const router = createRouter({
    routeTree: rootRoute,
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  await router.load();
  return renderToString(<RouterProvider router={router} />);
}

describe("GarmentDetail's first paint, against a real stored row", () => {
  it("has no photo well and no empty Add box when the garment has no photo", async () => {
    // Round 22: "no photo means no well here; adding one is Edit's job".
    const markup = await renderedMarkup();

    expect(markup).not.toContain('data-part="photo-well"');
    expect(markup).not.toContain("Add a photo");
  });

  it("dates a retired piece in its runner's home zone on the server's frame, so the day does not move once the page loads (#1618)", async () => {
    // 2026-09-12 23:50 UTC is already the 13th in Auckland.
    const userId = await makeUser();
    await db()
      .update(userProfiles)
      .set({ timeZone: "Pacific/Auckland" })
      .where(eq(userProfiles.userId, userId));
    const markup = await renderedMarkup(true, userId);

    // Between Bracketed's two aria-hidden brackets (D-150), so the date is
    // the whole value rather than a substring of some other one.
    expect(markup).toMatch(
      /\[<\/span>Retired Sep 13<span aria-hidden="true">\]/u,
    );
  });

  it("dates a retired piece in UTC when its runner has no zone", async () => {
    const markup = await renderedMarkup(true);

    expect(markup).toMatch(
      /\[<\/span>Retired Sep 12<span aria-hidden="true">\]/u,
    );
  });

  it("draws a stored link as the shop page, with the line the real read gives it", async () => {
    // Round 43 #95, through closet's one read on a real row: a piece with
    // a link and no brand gets no product, so nothing will be read (#94).
    const markup = await renderedMarkup();

    // Through /out, which opens this garment's stored link (#1680).
    expect(markup).toMatch(/href="\/out\/g_[0-9A-Z]{26}\?d=janji\.com"/u);
    expect(markup).toContain("janji.com");
    expect(markup).toContain('rel="ugc nofollow"');
    expect(markup).toContain("Shop page");
    expect(markup).toContain("Not read");
    expect(markup).toContain("Add a brand and model");
  });
});
