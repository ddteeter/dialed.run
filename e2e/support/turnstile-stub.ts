import type { BrowserContext } from "@playwright/test";

import type { TurnstileApi } from "../../src/ui/Turnstile";
import { test as base } from "./csp-violations";
import { TURNSTILE_TEST_TOKEN } from "./invites";

/**
 * Turnstile's widget, stubbed in the browser (#1501).
 *
 * The real widget's script comes from `challenges.cloudflare.com`, and in
 * CI that fetch, or the challenge it runs, sometimes didn't settle within
 * `turnstileAnswered`'s 15 seconds. A spec then failed on a form it never
 * got to send. The suite tests our forms, not Cloudflare's widget, so
 * every context the suite makes gets this stand-in in its place. The
 * production smoke spec (`e2e/smoke/`) still loads the real one.
 *
 * The stand-in does what `ui/Turnstile.tsx` reads from the real widget:
 * `render` puts the hidden `cf-turnstile-response` input in the widget's
 * element, then answers with the dummy token Cloudflare's always-pass test
 * secret accepts, through both the input and `callback`. `remove` takes
 * the input away. A token answered after `remove` is never delivered, as
 * with the real widget.
 */
function fakeTurnstile(token: string): void {
  let widgets = 0;
  const api: TurnstileApi = {
    render(container, options) {
      widgets += 1;
      const id = `stub-${String(widgets)}`;
      container.insertAdjacentHTML(
        "beforeend",
        `<input type="hidden" name="cf-turnstile-response" data-stub-widget="${id}">`,
      );
      setTimeout(() => {
        const input = container.querySelector<HTMLInputElement>(
          `[data-stub-widget="${CSS.escape(id)}"]`,
        );
        if (input === null) return;
        input.value = token;
        options.callback(token);
      }, 0);
      return id;
    },
    remove(id) {
      document
        .querySelector(`[data-stub-widget="${CSS.escape(id)}"]`)
        ?.remove();
    },
  };
  // What the real script does: one global, read by `ui/Turnstile.tsx`.
  Object.defineProperty(globalThis, "turnstile", {
    value: api,
    configurable: true,
  });
}

/**
 * Puts the stand-in in every document `context` opens, before the app's
 * own scripts run. `ui/Turnstile.tsx` then finds Turnstile's API already
 * there and never asks Cloudflare for its script.
 *
 * An init script, not `context.route` on the script's URL: a route makes
 * Playwright intercept every request in the context, which slowed each
 * page load enough for the a11y fixture to check a document still being
 * parsed (`document.body` null) in the auth journey.
 */
export async function stubTurnstileWidget(
  context: BrowserContext,
): Promise<void> {
  await context.addInitScript(fakeTurnstile, TURNSTILE_TEST_TOKEN);
}

/**
 * Next to the bottom of the suite's fixtures, on the CSP watch
 * (`csp-violations.ts`): every spec that imports `test` from `a11y.ts`,
 * `demo.ts` or `walkthrough.ts` gets the stand-in.
 */
export const test = base.extend<{ turnstileStub: undefined }>({
  turnstileStub: [
    async ({ context }, use) => {
      await stubTurnstileWidget(context);
      await use(undefined);
    },
    { auto: true },
  ],
});
