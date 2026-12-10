/**
 * The policy in WebKit (#849 item 3, design 366): Safari is most of the
 * phones runners carry, and it reads a CSP on its own terms. The face
 * blur above all: MediaPipe compiles WebAssembly under
 * `'wasm-unsafe-eval'` (Safari 16 and later) and runs its model in a
 * worker built from a blob, and either refused means a photo the runner
 * cannot blur.
 *
 * Run only by the `webkit` project, on the build (`E2E_SERVER=preview`):
 * what ships, in the other engine. The CSP fixture
 * (`support/csp-violations.ts`) fails any test here on a violation; each
 * test also reads its list, so the spec says what it is for. The a11y
 * fixture stays in Chromium, so this imports `test` from beneath it.
 */
import { expect } from "@playwright/test";

import { PNG_1X1 } from "../closet/closet-support";
import { storageStateFor } from "../support/accounts";
import { visitHydrated } from "../support/csp-violations";
import { test } from "../support/turnstile-stub";

test.describe("signed out, no page raises a violation", () => {
  for (const { name, path, status } of [
    { name: "the landing", path: "/", status: 200 },
    { name: "sign-in", path: "/auth/login", status: 200 },
    { name: "a page that does not exist", path: "/no-such-page", status: 404 },
    // Design 163: a page the edge stores admits its scripts by hash.
    { name: "a page the edge stores", path: "/kit/no-such-kit", status: 404 },
  ]) {
    test(name, async ({ page, cspViolations }) => {
      await visitHydrated(page, path, status);
      expect(cspViolations.seen()).toStrictEqual([]);
    });
  }
});

test.describe("signed in", () => {
  test.use({ storageState: storageStateFor("closet") });

  test("the closet raises no violation", async ({ page, cspViolations }) => {
    await visitHydrated(page, "/closet", 200);
    expect(cspViolations.seen()).toStrictEqual([]);
  });

  test("a photo goes through face blur, and the detector runs", async ({
    page,
    cspViolations,
  }) => {
    await visitHydrated(page, "/closet/new", 200);
    await page.getByRole("button", { name: "Add by hand" }).click();
    await page.setInputFiles('[data-part="photo-well"] input[type="file"]', {
      name: "probe.png",
      mimeType: "image/png",
      buffer: PNG_1X1,
    });

    // The detector's own words for having looked: a refused compile or
    // worker reads "Auto-blur couldn't check this photo" instead.
    await expect(
      page.getByText("Auto-blur found nothing to cover.", { exact: false }),
    ).toBeVisible({ timeout: 20_000 });
    expect(cspViolations.seen()).toStrictEqual([]);
  });
});
