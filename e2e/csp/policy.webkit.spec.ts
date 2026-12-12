/**
 * The policy in WebKit (#849 item 3, design 366): Safari is most of the
 * phones runners carry, and it reads a CSP on its own terms. The face
 * blur above all (`'wasm-unsafe-eval'` is Safari 16 and later): its
 * detector has a spec of its own, `detector.spec.ts`, which this project
 * runs too.
 *
 * Run only by the `webkit` project, on the build (`E2E_SERVER=preview`):
 * what ships, in the other engine. The CSP fixture
 * (`support/csp-violations.ts`) fails any test here on a violation; each
 * test also reads its list, so the spec says what it is for. The a11y
 * fixture stays in Chromium, so this imports `test` from beneath it.
 */
import { expect } from "@playwright/test";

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
});
