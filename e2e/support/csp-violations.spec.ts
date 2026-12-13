/**
 * The CSP fixture (`csp-violations.ts`, #849) sees a violation, names it,
 * and fails the test on one. Every other spec passes by its silence, so
 * this is what shows that silence means something.
 *
 * The probe pages are served by `page.route` with the app's own policy
 * (enforced, as the app sends it), so the browser judges them as
 * it judges the app's.
 */
import { expect } from "@playwright/test";
import type { Browser, Page } from "@playwright/test";

import {
  contentSecurityPolicy,
  CSP_HEADER,
} from "../../src/modules/ops/edge/security-headers";
import {
  describeViolation,
  nextTask,
  test,
  violationFailure,
  watchViolations,
} from "./csp-violations";
import type { Watch } from "./csp-violations";

const NONCE = "cHJvYmUtbm9uY2UtMTIzNA==";

/**
 * A page with one inline script the policy admits (it carries the nonce,
 * and marks the page when the browser raises a violation) and one it
 * refuses (it does not). The event fires whether the policy blocks the
 * second or only reports it, so nothing here depends on which.
 */
const PROBE = `<!doctype html><html lang="en"><title>probe</title><main>
<script nonce="${NONCE}">addEventListener("securitypolicyviolation", () => { document.documentElement.dataset.violated = "yes"; });</script>
<script>void 0;</script>
</main></html>`;

/**
 * Waits until the browser has raised the probe's violation.
 */
async function violated(page: Page): Promise<void> {
  await expect(page.locator("html[data-violated='yes']")).toBeAttached();
}

/**
 * Serves `PROBE` at `url` under `policy`, the app's by default.
 */
async function serveProbe(
  page: Page,
  url: string,
  policy = contentSecurityPolicy(undefined, { nonce: NONCE }),
): Promise<void> {
  await page.route(url, (route) =>
    route.fulfill({
      contentType: "text/html",
      headers: { [CSP_HEADER]: policy },
      body: PROBE,
    }),
  );
}

/**
 * A context of the test's own, watched in the open, so the probe's
 * violation can be read rather than failing the test: the fixture has no
 * switch for that. Closed unchecked, at the end.
 */
async function probeContext(
  browser: Browser,
  appURL = "",
): Promise<{ page: Page; watching: Watch; close: () => Promise<void> }> {
  const context = await browser.newContext({ baseURL: appURL });
  const watching = await watchViolations(context, new URL(appURL).origin);
  return {
    page: await context.newPage(),
    watching,
    close: () => context.close(),
  };
}

test.describe("on an app page", () => {
  test("records an inline script without the nonce, by page and directive", async ({
    browser,
    baseURL,
  }) => {
    const { page, watching, close } = await probeContext(browser, baseURL);
    await serveProbe(page, "**/csp-probe");
    await page.goto("/csp-probe");
    await violated(page);

    await expect
      .poll(() => watching.seen())
      .toContainEqual(
        expect.stringMatching(/^\/csp-probe · script-src-elem refused inline/u),
      );
    await close();
  });

  test("leaves a page on another origin to its own policy", async ({
    browser,
    baseURL,
  }) => {
    const { page, watching, close } = await probeContext(browser, baseURL);
    const elsewhere = "http://elsewhere.localhost/csp-probe";
    await serveProbe(page, elsewhere);
    await page.goto(elsewhere);
    await violated(page);
    // A task more, for the binding call the event made to land.
    await nextTask(page);

    expect(watching.seen()).toStrictEqual([]);
    await close();
  });

  test("leaves a frame on another origin to its own policy", async ({
    browser,
    baseURL,
  }) => {
    const { page, watching, close } = await probeContext(browser, baseURL);
    // Turnstile's origin, which the app's `frame-src` admits; the frame's
    // document breaks its own policy, and the page's console carries it.
    // Its own policy, not the app's: ours says `frame-ancestors 'none'`,
    // and a frame under it would never load.
    const frame = "https://challenges.cloudflare.com/csp-probe";
    await serveProbe(page, frame, `script-src 'nonce-${NONCE}'`);
    await page.route("**/csp-frame", (route) =>
      route.fulfill({
        contentType: "text/html",
        headers: { [CSP_HEADER]: contentSecurityPolicy(undefined) },
        body: `<!doctype html><html lang="en"><title>frame</title><iframe src="${frame}"></iframe></html>`,
      }),
    );
    await page.goto("/csp-frame");
    await expect(
      page.frameLocator("iframe").locator("html[data-violated='yes']"),
    ).toBeAttached();
    await nextTask(page);

    expect(watching.seen()).toStrictEqual([]);
    await close();
  });
});

test.describe("in a test that enforces", () => {
  // The fixture's teardown throws on the violation, so the test fails;
  // `fail` is what makes that the pass.
  test.fail();

  test("fails the test", async ({ page }) => {
    await serveProbe(page, "**/csp-probe");
    await page.goto("/csp-probe");
    await violated(page);
  });
});

test.describe("the failure", () => {
  test("names the page, the directive, what was refused, and from where", () => {
    expect(
      describeViolation({
        disposition: "report",
        directive: "img-src",
        blocked: "https://tracker.example/pixel.gif",
        source: "http://localhost:3000/assets/app.js",
        line: 12,
        page: "http://localhost:3000/closet?tab=all",
      }),
    ).toBe(
      "/closet?tab=all · img-src refused https://tracker.example/pixel.gif (from http://localhost:3000/assets/app.js:12) [report]",
    );
    expect(
      describeViolation({
        disposition: "enforce",
        directive: "script-src-elem",
        blocked: "",
        source: "",
        line: 0,
        page: "http://localhost:3000/",
      }),
    ).toBe("/ · script-src-elem refused (none) [enforce]");
  });

  test("lists each violation under the test's title, console lines last", () => {
    const message = violationFailure(
      ["/ · script-src-elem refused inline [report]"],
      ["/ · [Report Only] Refused to execute inline script"],
      { titlePath: ["closet.spec.ts", "adds a piece"] },
    );

    expect(message.split("\n")).toStrictEqual([
      'Content-Security-Policy: 2 violation(s) in "closet.spec.ts › adds a piece" (#849).',
      "Each line is the page, the directive, and what it refused. Once the policy is enforced, each one breaks that page.",
      "The policy is src/modules/ops/edge/security-headers.ts; an inline script must come from the router (eslint's inline-script rule says how).",
      "  / · script-src-elem refused inline [report]",
      "The browser's console said:",
      "  / · [Report Only] Refused to execute inline script",
    ]);
  });

  test("leaves the console heading out when the console said nothing", () => {
    expect(
      violationFailure(["/ · img-src refused data [report]"], [], {
        titlePath: ["t"],
      }),
    ).not.toContain("console");
  });
});
