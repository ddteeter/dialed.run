import { expect, test as base } from "@playwright/test";
import type {
  BrowserContext,
  ConsoleMessage,
  Page,
  TestInfo,
} from "@playwright/test";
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
 * catches a violation where no listener sees one (a worker's, or one
 * before the listener). A report-only policy fires both, so this sees
 * today what enforcing the policy would block.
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
export interface CspViolations {
  /**
   * Every violation on an app page so far, one line each, the event's
   * first and then the console's.
   */
  readonly seen: () => readonly string[];
}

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
 * Starts watching `context` for violations on pages of `origin`.
 */
async function watch(
  context: BrowserContext,
  origin: string,
): Promise<{ events: string[]; lines: string[]; stop: () => void }> {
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
    const url = message.page()?.url() ?? "";
    if (isPolicyLine(message) && isAppPage(url, origin)) {
      lines.push(`${new URL(url).pathname} · ${message.text()}`);
    }
  };
  context.on("console", onConsole);
  return {
    events,
    lines,
    stop: () => {
      context.off("console", onConsole);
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
  testInfo: Pick<TestInfo, "titlePath">,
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

export const test = base.extend<{
  cspMode: "enforce" | "collect";
  cspViolations: CspViolations;
}>({
  /**
   * `collect` records and fails nothing: for a spec that breaks the
   * policy on purpose to prove the recorder sees it.
   */
  cspMode: ["enforce", { option: true }],
  cspViolations: [
    async ({ context, baseURL: appURL = "", cspMode }, use, testInfo) => {
      const watching = await watch(context, new URL(appURL).origin);
      await use({ seen: () => [...watching.events, ...watching.lines] });
      await settle(context);
      watching.stop();
      if (
        cspMode === "enforce" &&
        watching.events.length + watching.lines.length > 0
      ) {
        throw new Error(
          violationFailure(watching.events, watching.lines, testInfo),
        );
      }
    },
    { auto: true },
  ],
});
