import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

import type { Virtual } from "@guidepup/virtual-screen-reader";
import type { Page } from "@playwright/test";

/**
 * Plan 161, step 4: what a screen reader would say on a test's final
 * state, read by Guidepup's virtual screen reader in the page
 * (`docs/designs/161-a11y-coverage.md` §4). The fixture snapshots it, so
 * a change in what is announced is a diff someone reviews.
 */

/**
 * Guidepup's browser build is one ES module with one `export {…}`. The
 * app's CSP admits no blob or inline module, so it is rewritten into a
 * script that sets a global, and evaluated through the debugger protocol,
 * which the CSP does not govern. Its last line is a source-map comment,
 * hence the closer on a line of its own.
 */
export function classicScript(module: string): string {
  const exported = /export\{(?<names>[^}]*)\};?/u.exec(module);
  const names = exported?.groups?.names;
  if (exported === null || names === undefined) {
    throw new Error("Guidepup's browser build has no export statement");
  }
  const fields = names.split(",").map((pair) => {
    const [local = "", as = local] = pair.trim().split(" as ", 2);
    return `${as}: ${local}`;
  });
  const end = exported.index + exported[0].length;
  const assign = `globalThis.__guidepup = { ${fields.join(", ")} };`;
  const body = `${module.slice(0, exported.index)}${assign}${module.slice(end)}`;
  return `(() => {\n${body}\n})();`;
}

const GUIDEPUP = classicScript(
  readFileSync(
    createRequire(import.meta.url).resolve(
      "@guidepup/virtual-screen-reader/browser.js",
    ),
    "utf8",
  ),
);

/**
 * How far a transcript may run before it is cut: a long feed is a few
 * hundred phrases, and a page that never ends must still end.
 */
const MAX_PHRASES = 1500;

/**
 * The phrases it says last, which mark the end of the walk: Guidepup
 * moves past it back to the start.
 */
const END = "end of document";

/**
 * The last line of a transcript that was cut, so nobody takes it for the
 * whole page (#1794).
 */
function cutLine(max: number): string {
  return `[transcript cut at ${String(max)} phrases: the rest of the page was not read]`;
}

/**
 * What differs between two runs of the same test, and between the dev
 * server and the build: ids (whole or short), seeded handles and every number (counts,
 * times, dates, temperatures), and a post's "2h ago" or "Yesterday",
 * which depends on the hour the test runs, and the Desk rail's breaker
 * state, which depends on what the suite's earlier specs left in the hour
 * (design 238). A transcript is about what is said and in what order; the
 * values are other tests' business. Heading levels and list positions
 * stay.
 */
export function normalize(phrase: string): string {
  return (
    phrase
      .replaceAll(/[0-9A-HJKMNP-TV-Z]{26}/gu, ":id")
      // The Desk's short id (`src/ui/short-id.ts`): an id's
      // first and last four, whose tail is the id's random part.
      .replaceAll(/[0-9A-HJKMNP-TV-Z]{4}…[0-9A-HJKMNP-TV-Z]{4}/gu, ":id")
      .replaceAll(DAY_NAME, ":day")
      .replaceAll(MONTH_NAME, ":month")
      // A run of another year shows its year (Round 74 #442), so the same
      // journey's old run has one in January and none in December.
      .replaceAll(/(:day :month \d{1,2}), \d{4}\b/gu, "$1")
      // A heading's level and a list item's place are structure, not data.
      .replaceAll(/(?<!level |position |set size |\d)\d+/gu, "#")
      .replaceAll(/#:# ?[AP]M/gu, "#:#")
      // When a post's run was, against the clock (`feed/posted.ts`).
      // Drawn "5m ago", said "5 minutes ago" (#1633 A53).
      .replaceAll(
        /# ?(?:[mhd]|minutes?|hours?) ago\b|\b(?:Yesterday|Today)\b/gu,
        ":when",
      )
      // The rail's foot (`DeskShell.tsx`): a journey that sets the state
      // up asserts it with `expect`.
      .replaceAll(/\bScreening, (?:OK|holding)\b/gu, "Screening, :state")
  );
}

/**
 * Whole names only, as the app writes them or shouts them: "Sat" and
 * "SATURDAY" are days, "Mono" and "satisfy" are not, and "may" in a
 * sentence is not a month.
 */
function namesOf(names: readonly string[]): RegExp {
  const all = names.flatMap((name) => [name, name.toUpperCase()]);
  return new RegExp(String.raw`\b(?:${all.join("|")})\b`, "gu");
}

const DAY_NAME = namesOf([
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
  "Sun",
]);

const MONTH_NAME = namesOf([
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Sept",
  "Oct",
  "Nov",
  "Dec",
]);

/**
The native controls whose checked state lives in a property.
*/
const NATIVE_BOXES = 'input[type="checkbox"], input[type="radio"]';

/**
What a closed `<details>` keeps from a reader: all but its summary.
*/
const FOLDED = "details:not([open]) > :not(summary)";

/**
 * Guidepup's reader, as `globalThis.__guidepup.virtual`.
 */
export async function loadReader(page: Page): Promise<void> {
  await page.evaluate(GUIDEPUP);
}

/**
 * Guidepup reads a native control's state from its markup, which is only
 * its state as first rendered: a box ticked since then reads "not
 * checked", and an option picked since then "not selected". So the markup
 * is made to follow the state while the reader is on the page. Runs in
 * the page, and returns what puts the markup back.
 */
function matchMarkupToState({
  boxes,
  folded,
}: Readonly<{ boxes: string; folded: string }>): () => void {
  const { document } = globalThis;
  const undo: (() => void)[] = [];
  const mark = (element: Element, name: string, value: string): void => {
    const before = element.getAttribute(name);
    undo.push(() => {
      element.toggleAttribute(name, before !== null);
      if (before !== null) element.setAttribute(name, before);
    });
    element.setAttribute(name, value);
  };
  // Changing `checked` does not move the property: where the two differ
  // the control has been set since render, and the attribute no longer
  // drives it.
  for (const input of document.querySelectorAll<HTMLInputElement>(boxes)) {
    if (input.checked === input.hasAttribute("checked")) continue;
    input.toggleAttribute("checked");
    undo.push(() => input.toggleAttribute("checked"));
  }
  // `selected` is read before `aria-selected`, so it goes from an option
  // no longer picked. Unlike `checked` it can still drive the option, so
  // putting it back could pick it again: the pick is put back after it.
  // (No select in the app takes more than one.)
  for (const select of document.querySelectorAll("select")) {
    const { selectedIndex } = select;
    for (const option of select.options) {
      mark(option, "aria-selected", String(option.selected));
      if (option.selected || !option.hasAttribute("selected")) continue;
      option.removeAttribute("selected");
      undo.push(() => {
        option.toggleAttribute("selected", true);
        select.selectedIndex = selectedIndex;
      });
    }
  }
  // A textarea's text is its default; what is typed is its value.
  for (const area of document.querySelectorAll("textarea")) {
    const { defaultValue, value } = area;
    if (value === defaultValue) continue;
    area.defaultValue = value;
    undo.push(() => {
      area.defaultValue = defaultValue;
    });
  }
  for (const element of document.querySelectorAll(folded)) {
    mark(element, "aria-hidden", "true");
  }
  return () => {
    for (const restore of undo) restore();
  };
}

/**
 * The page's transcript, from the top to the end of the document, or to
 * the cap, which its last line then says.
 */
export async function transcriptOf(
  page: Page,
  max = MAX_PHRASES,
): Promise<string[]> {
  await loadReader(page);
  const putBack = await page.evaluateHandle(matchMarkupToState, {
    boxes: NATIVE_BOXES,
    folded: FOLDED,
  });
  let phrases: string[];
  try {
    phrases = await page.evaluate(
      async ({ end, cap }) => {
        const reader = globalThis.__guidepup?.virtual;
        if (reader === undefined) return [];
        await reader.start({
          container: globalThis.document.body,
          displayCursor: false,
        });
        try {
          for (let step = 0; step < cap; step += 1) {
            await reader.next();
            if ((await reader.lastSpokenPhrase()) === end) break;
          }
          return await reader.spokenPhraseLog();
        } finally {
          await reader.stop();
        }
      },
      { end: END, cap: max },
    );
  } finally {
    await putBack.evaluate((restore) => {
      restore();
    });
  }
  const said = phrases.map((phrase) => normalize(phrase));
  return phrases.at(-1) === END ? said : [...said, cutLine(max)];
}

/**
 * The reader's methods `transcriptOf` calls, typed by Guidepup's own
 * class rather than restated. The spec checks the installed build has
 * each.
 */
export const READER_METHODS = [
  "start",
  "next",
  "lastSpokenPhrase",
  "spokenPhraseLog",
  "stop",
] as const satisfies readonly (keyof Virtual)[];

declare global {
  var __guidepup:
    { virtual: Pick<Virtual, (typeof READER_METHODS)[number]> } | undefined;
}
