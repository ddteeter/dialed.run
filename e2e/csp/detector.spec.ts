/**
 * The face blur's detector under the policy, in both engines (#849,
 * design 366). MediaPipe compiles WebAssembly under
 * `'wasm-unsafe-eval'` and runs its model in a worker built from a blob,
 * and either refused means a photo the runner cannot blur. The CSP
 * fixture does not watch workers (`support/csp-violations.ts`), so this
 * is what covers the app's one worker: the detector's own words for
 * having looked come only from a worker that loaded and ran.
 *
 * The `e2e` project runs it in Chromium on both servers, and the `webkit`
 * project runs it on the build (`playwright.config.ts`). The a11y
 * fixture stays in Chromium, so this takes `test` from beneath it, the
 * same in both.
 */
import { expect } from "@playwright/test";

import { MODEL_PATH } from "../../src/modules/safety/blur/detect";
import { PNG_1X1 } from "../closet/closet-support";
import { storageStateFor } from "../support/accounts";
import { visitHydrated } from "../support/csp-violations";
import { test } from "../support/turnstile-stub";

test.use({ storageState: storageStateFor("closet") });

test("a photo goes through face blur, and the detector runs", async ({
  page,
  cspViolations,
}) => {
  // MediaPipe's own files: a pass on the browser's built-in face detector
  // would fetch neither, so these say the model is what looked.
  const wasm = page.waitForResponse((response) =>
    /\/mediapipe\/wasm\/[^/]+\.wasm$/u.test(new URL(response.url()).pathname),
  );
  const model = page.waitForResponse(
    (response) => new URL(response.url()).pathname === MODEL_PATH,
  );
  await visitHydrated(page, "/closet/new", 200);
  await page.getByRole("button", { name: "Add by hand" }).click();
  await page.setInputFiles('[data-part="photo-well"] input[type="file"]', {
    name: "probe.png",
    mimeType: "image/png",
    buffer: PNG_1X1,
  });

  // A refused compile or worker reads "Auto-blur couldn't check this
  // photo" instead. The live region repeats the words, so read the
  // dialog's.
  await expect(
    page
      .getByRole("dialog", { name: "Check the blur" })
      .getByText("Auto-blur found nothing to cover.", { exact: false }),
  ).toBeVisible({ timeout: 20_000 });
  const [wasmResponse, modelResponse] = await Promise.all([wasm, model]);
  expect(wasmResponse.ok()).toBe(true);
  expect(modelResponse.ok()).toBe(true);
  // The model runs on the page itself: the app starts no worker.
  expect(page.workers().map((worker) => worker.url())).toStrictEqual([]);
  expect(cspViolations.seen()).toStrictEqual([]);
});
