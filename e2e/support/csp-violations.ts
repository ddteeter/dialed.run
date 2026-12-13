import { expect, test as base } from "@playwright/test";
import type { BrowserContext, ConsoleMessage, Page } from "@playwright/test";
import { z } from "zod";

/**
 * #849 (design 366): every e2e test fails on a Content-Security-Policy
 * violation on an app page, so the policy can be enforced on the strength
 * of the suite rather than of reports from production.
 *
 * The bottom of the suite's fixtures (`turnstile-stub.ts` builds on it),
 * so every spec that imports `test` from `a11y.ts`, `demo.ts`,
 * `walkthrough.ts` or `turnstile-stub.ts` carries it, on both
 * `E2E_SERVER` legs. Its teardown runs after every fixture above it, the
 * a11y fixture's end-of-test walk included, so what they do is watched
 * too.
 *
 * **Two witnesses, because each misses something.** The
 * `securitypolicyviolation` event carries the directive, the blocked URI
 * and the page, and an init script registers its listener before the first
 * byte of each document parses; a binding hands each one to the test as it
 * fires, so a navigation cannot lose it. The browser's console line
 * catches a violation where no listener sees one (one before the
 * listener, or on a page with scripts off). The enforced policy (#362)
 * fires both as it blocks; a report-only one, as it was before, fires
 * them too.
 *
 * **Workers are not watched.** A worker runs no init script, and
 * Playwright passes on only a worker's own `console` calls, not the
 * browser's line about what its policy refused (Playwright 1.65). The
 * app starts none: the face blur's detector runs MediaPipe on the page,
 * and its spec in both engines checks that (`e2e/csp/detector.spec.ts`).
 *
 * Only the app's own origin counts: a page on another origin (a design
 * board `openBoard` loads, a stub) answers to its own policy, not ours.
 */

const BINDING = "__dialedCspViolation";

const violationSchema = z.object({
  disposition: z.string(),
  directive: z.string(),
  blocked: z.string(),
  source: z.string(),
  line: z.number(),
  page: z.string(),
});

/**
 * One violation, as the event reports it.
 */
export type CspViolation = z.infer<typeof violationSchema>;

/**
 * What a spec can ask of the fixture.
 */
export type CspViolations = Pick<Watch, "seen">;

/**
 * Runs in every document, before its own scripts. Serialized by
 * Playwright, so it may use nothing from this file's scope.
 */
function listenForViolations(binding: string): void {
  globalThis.addEventListener(
    "securitypolicyviolation",
    (event) => {
      const report: unknown = Reflect.get(globalThis, binding);
      if (typeof report !== "function") return;
      // A promise the page never awaits: the test side records it.
      void Reflect.apply(report, undefined, [
        {
          disposition: event.disposition,
          directive: event.effectiveDirective,
          blocked: event.blockedURI,
          source: event.sourceFile,
          line: event.lineNumber,
          page: event.documentURI,
        },
      ]);
    },
    { capture: true },
  );
}

/**
 * Where a console line arose. A page's console carries its frames' lines
 * too, so the page's own URL would make a frame on another origin
 * (Turnstile's challenge) answer to ours; the line's location names the
 * document or the script file the violation arose in. WebKit leaves some
 * locations blank, and those fall back to the page. A script from another
 * origin acting on our page so escapes this witness: the event's, which
 * reads the document it fired on, is what catches that one, so keep both.
 */
function documentOf(message: ConsoleMessage): string {
  const { url } = message.location();
  return url === "" ? (message.page()?.url() ?? "") : url;
}

/**
 * Whether `url` is a page of the app at `origin`.
 */
function isAppPage(url: string, origin: string): boolean {
  return URL.canParse(url) && new URL(url).origin === origin;
}

/**
 * A violation as a line a lane can act on without reading this file: the
 * page's path, the directive, what it blocked, and where.
 */
export function describeViolation(violation: CspViolation): string {
  const page = new URL(violation.page);
  const where =
    violation.source === ""
      ? ""
      : ` (from ${violation.source}:${String(violation.line)})`;
  const blocked = violation.blocked === "" ? "(none)" : violation.blocked;
  return `${page.pathname}${page.search} · ${violation.directive} refused ${blocked}${where} [${violation.disposition}]`;
}

/**
 * Whether a console message is the browser's word on a CSP violation.
 * Chromium and WebKit both name the policy in it.
 */
function isPolicyLine(message: ConsoleMessage): boolean {
  return /Content[ -]Security[ -]Policy/iu.test(message.text());
}

/**
 * What watching a context gives back: what it has seen so far, and the
 * end of the watch, which fails on anything it saw.
 */
export interface Watch {
  /**
   * Every violation on an app page so far, one line each, the event's
   * first and then the console's.
   */
  readonly seen: () => readonly string[];
  /**
   * Lets every open page finish what it queued, stops watching, and
   * throws `violationFailure` if anything was seen.
   */
  readonly check: (titlePath: readonly string[]) => Promise<void>;
}

/**
 * Starts watching `context` for violations on pages of `origin`. The
 * fixture below watches the test's own context; a helper that makes a
 * context of its own (`signUpRunner`) watches it with this and checks it
 * before handing it back, and `test/e2e-support/csp-reach.node.test.ts`
 * holds every `newContext` in `e2e/` to that. With `scripts` false (a
 * context made with JavaScript off) the end of the watch does not wait on
 * the pages, which cannot run the task it would queue.
 */
export async function watchViolations(
  context: BrowserContext,
  origin: string,
  { scripts = true }: Readonly<{ scripts?: boolean }> = {},
): Promise<Watch> {
  const events: string[] = [];
  const lines: string[] = [];
  await context.exposeBinding(BINDING, (_source, payload: unknown) => {
    const violation = violationSchema.parse(payload);
    if (isAppPage(violation.page, origin)) {
      events.push(describeViolation(violation));
    }
  });
  await context.addInitScript(listenForViolations, BINDING);
  const onConsole = (message: ConsoleMessage): void => {
    const url = documentOf(message);
    if (isPolicyLine(message) && isAppPage(url, origin)) {
      lines.push(`${new URL(url).pathname} · ${message.text()}`);
    }
  };
  context.on("console", onConsole);
  return {
    seen: () => [...events, ...lines],
    check: async (titlePath) => {
      if (scripts) await settle(context);
      context.off("console", onConsole);
      if (events.length + lines.length > 0) {
        throw new Error(violationFailure(events, lines, { titlePath }));
      }
    },
  };
}

/**
 * Waits for `page` to run the tasks it has queued, so a binding call a
 * violation made is in before the list is read.
 */
export async function nextTask(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        globalThis.setTimeout(resolve, 0);
      }),
  );
}

/**
 * `nextTask` on every open page. A page that closed, or is navigating as
 * the test ends, has nothing left to say.
 */
async function settle(context: BrowserContext): Promise<void> {
  await Promise.all(
    context.pages().map(async (page) => {
      if (page.isClosed()) return;
      try {
        await nextTask(page);
      } catch {
        // Navigating or closing as the test ended: nothing to wait for.
      }
    }),
  );
}

/**
 * Loads `path`, which answers `status`, and waits for it to hydrate. A
 * policy that blocked the framework's own scripts would never get there,
 * which is a failure of its own, beside the violations the fixture lists.
 */
export async function visitHydrated(
  page: Page,
  path: string,
  status: number,
): Promise<void> {
  const response = await page.goto(path);
  expect(response?.status()).toBe(status);
  await page
    .locator('html[data-hydrated="true"]')
    .waitFor({ state: "attached" });
}

/**
 * The failure, naming every violation and where the policy lives.
 */
export function violationFailure(
  events: readonly string[],
  lines: readonly string[],
  testInfo: Readonly<{ titlePath: readonly string[] }>,
): string {
  const parts = [
    `Content-Security-Policy: ${String(events.length + lines.length)} violation(s) in "${testInfo.titlePath.join(" › ")}" (#849).`,
    "Each line is the page, the directive, and what it refused. Once the policy is enforced, each one breaks that page.",
    "The policy is src/modules/ops/edge/security-headers.ts; an inline script must come from the router (eslint's inline-script rule says how).",
    ...events.map((event) => `  ${event}`),
  ];
  if (lines.length > 0) {
    parts.push("The browser's console said:", ...lines.map((l) => `  ${l}`));
  }
  return parts.join("\n");
}

/**
 * Every test fails on a violation on an app page. There is no way to
 * turn that off: a spec that has to break the policy on purpose (this
 * fixture's own) makes a context of its own and watches it with
 * `watchViolations`, in the open.
 */
export const test = base.extend<{ cspViolations: CspViolations }>({
  cspViolations: [
    async (
      { context, baseURL: appURL = "", javaScriptEnabled },
      use,
      testInfo,
    ) => {
      const watching = await watchViolations(context, new URL(appURL).origin, {
        scripts: javaScriptEnabled,
      });
      await use({ seen: watching.seen });
      await watching.check(testInfo.titlePath);
    },
    { auto: true },
  ],
});
