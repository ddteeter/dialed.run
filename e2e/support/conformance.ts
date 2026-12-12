import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import type { ConsoleMessage, Page, Route } from "@playwright/test";

/**
 * Composition conformance: does the built screen match the board?
 *
 * **The boards are HTML, which is the whole opportunity.** A design spec
 * that is a picture can only be compared by eye; one that is a document
 * can be rendered, measured, and diffed. So this loads the artboard in the
 * same browser as the app, extracts the same signature from both, and
 * compares them.
 *
 * **It compares relations, not pixels.** What comes out is "which strings
 * sit on which row, in what order, in which colour role" — never a
 * screenshot. That matters for three reasons, each learned the expensive
 * way:
 *
 * - A pixel diff would be defeated by the board's fake data ("SAT AUG 29",
 *   "6.2 AT 41°") where the app has real rows.
 * - A pixel diff pins whatever shipped. It would have baselined the
 *   verdict stack as correct, which is the bug this was built after.
 * - A pixel diff fails as a red blob. This fails as two lists of strings
 *   and the row that differs, which a person can act on.
 *
 * Values — type steps, colour, radius, motion, icons — are already checked
 * against the contracts by the unit suite (`tokens`, `contrast`,
 * `motion-css`, `icons`). This is the axis those cannot see: composition.
 */

/**
Where the imported boards live. Read-only; see CLAUDE.md.
*/
const BOARDS = new URL("../../design/", import.meta.url);

/**
 * The T1 colour table, as `hex -> role`.
 *
 * **The bridge that makes colour comparable.** The boards are a prototype
 * and style with raw hex; the app compiles to `var(--role)` and resolves
 * to the same hex. Mapping both back to a role name means the diff reads
 * "board `--action`, app `--ink`" rather than two six-digit numbers, and
 * it is why a colour check is possible at all without asking design to
 * restyle 8,728 declarations.
 *
 * Both columns are indexed, so a dark-mode board resolves to the same role
 * as its light twin and one table serves both themes.
 *
 * Parsed from `Theme.dc.html` exactly as `test/ui/contrast.dom.test.tsx`
 * does — the same regex against the same rows, because a second spelling
 * of "what T1 says" is a rival truth.
 */
const T1_ROW =
  /\[\s*'[^']*',\s*'(?<role>--\w[\w-]*)',\s*'(?<light>#[\dA-Fa-f]{6})',\s*'(?<dark>#[\dA-Fa-f]{6})'/gu;

function roleByHex(): Map<string, string> {
  const theme = readFileSync(new URL("Theme.dc.html", BOARDS), "utf8");
  const table = new Map<string, string>();
  for (const match of theme.matchAll(T1_ROW)) {
    const role = match.groups?.role ?? "";
    table.set((match.groups?.light ?? "").toLowerCase(), role);
    table.set((match.groups?.dark ?? "").toLowerCase(), role);
  }
  return table;
}

const ROLE_BY_HEX = roleByHex();

/**
`rgb(11, 11, 14)` -> `#0b0b0e`. Both sides resolve to `rgb()`.
*/
function hexOf(computed: string): string {
  // An unfilled element computes to `rgba(0, 0, 0, 0)`, and reading only
  // the first three channels would call that `#000000` — a black fill
  // where there is no fill at all.
  if (/rgba\([^)]*,\s*0\)$/u.test(computed)) return "transparent";
  const parts = /rgba?\((\d+),\s*(\d+),\s*(\d+)/u.exec(computed);
  if (parts === null) return computed;
  const channel = (index: number): string =>
    Number(parts[index] ?? 0)
      .toString(16)
      .padStart(2, "0");
  return `#${channel(1)}${channel(2)}${channel(3)}`;
}

/**
 * A colour as its T1 role, or as its hex when it is not one.
 *
 * **An unmapped colour is a finding, not an error.** 93% of colour uses
 * inside the boards' screen frames resolve to a role; the remainder are
 * hover tints T1 has no pair for, pre-round-13 drift, and placeholder
 * hatch fills. Returning the hex rather than throwing keeps those visible
 * in a diff instead of hiding them behind a failure.
 */
export function colorRole(computed: string): string {
  const hex = hexOf(computed);
  return ROLE_BY_HEX.get(hex) ?? hex;
}

/**
One run of text, with where it sits and what it is wearing.
*/
export interface Leaf {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly weight: string;
  readonly size: string;
}

/**
Text leaves grouped into rows by their top edge, each ordered by x.
*/
export type Signature = readonly (readonly string[])[];

/**
 * Runs in the browser, so it may not close over anything in this file.
 *
 * `data-annotation` is skipped wholesale — design marks every caption and
 * commentary with it, which is what lets a screen's own copy be compared
 * without the notes about that copy coming along. Before those markers
 * existed the first spike stripped the last row heuristically.
 */
const EXTRACT = ({
  selector,
  rowHeight,
}: {
  selector: string;
  rowHeight: number;
}): Leaf[] => {
  const root = document.querySelector(selector);
  if (!root) return [];
  const leaves: Leaf[] = [];

  // **The browser walks, and its filter decides what not to descend
  // into.** `FILTER_REJECT` drops an element *and its whole subtree*,
  // which is exactly the semantics each of these needs:
  //
  // - `data-annotation` — design's captions and commentary, not the
  //   screen;
  // - `data-status="unbuilt"` — a region design marks as not built yet
  //   (round 19), skipped by design's word rather than by a list kept by
  //   hand here;
  // - `sr-only` — words said to a screen reader and never drawn ("5 of 6
  //   runners", a pace in words), which the board has no copy of. Its
  //   box is clipped to a pixel, but a range over its text measures the
  //   text, so the size check below does not catch it. The drawn half of
  //   such a pair is `aria-hidden` and stays: the walk reads what is
  //   drawn, whoever it is said to;
  // - anything not rendered.
  //
  // A TreeWalker rather than a recursive function with a helper, because
  // this whole function is serialised into the browser: a helper hoisted
  // to module scope (which lint asks for) would not exist when it runs.
  const walker = document.createTreeWalker(
    root,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    {
      acceptNode(node) {
        if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
        const element = node as HTMLElement;
        const style = getComputedStyle(element);
        const isHidden =
          Object.hasOwn(element.dataset, "annotation") ||
          element.dataset.status === "unbuilt" ||
          element.classList.contains("sr-only") ||
          style.display === "none" ||
          style.visibility === "hidden";
        return isHidden ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
      },
    },
  );

  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = (node.textContent ?? "").trim().replaceAll(/\s+/gu, " ");
    if (text === "" || node.parentElement === null) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    const style = getComputedStyle(node.parentElement);
    leaves.push({
      text,
      x: box.x,
      y: box.y,
      color: style.color,
      weight: style.fontWeight,
      size: style.fontSize,
    });
  }

  const base = root.getBoundingClientRect();
  return leaves.map((leaf) => ({
    ...leaf,
    x: Math.round(leaf.x - base.x),
    // Quantised, because "same row" is the question — a one-pixel
    // difference in baseline between two fonts is not a composition
    // difference and must not read as one.
    y: Math.round((leaf.y - base.y) / rowHeight),
  }));
};

/**
Text leaves inside `selector`, ordered top-to-bottom then left-to-right.
*/
export async function leavesOf(
  page: Page,
  selector: string,
  rowHeight = 8,
): Promise<Leaf[]> {
  const leaves = await page.evaluate(EXTRACT, { selector, rowHeight });
  return leaves.toSorted((a, b) => a.y - b.y || a.x - b.x);
}

/**
The same leaves, as rows of plain text — the coarsest useful diff.
*/
export async function signatureOf(
  page: Page,
  selector: string,
  rowHeight = 8,
): Promise<Signature> {
  const rows = new Map<number, string[]>();
  const leaves = await leavesOf(page, selector, rowHeight);
  for (const leaf of leaves) {
    const row = rows.get(leaf.y) ?? [];
    row.push(leaf.text.toUpperCase());
    rows.set(leaf.y, row);
  }
  return [...rows].toSorted((a, b) => a[0] - b[0]).map(([, row]) => row);
}

/**
 * The region's own children, each as the text it contains.
 *
 * **The right granularity for a row of cells, and rows are the wrong
 * one.** Grouping text by its top edge reads a wrapped cell as two rows,
 * and flattening those rows back out is row-major — so a board whose
 * cells wrap ("WAY" / "COLD") and an app whose cells do not produce
 * `WAY A BIT DIALED A BIT WAY COLD COLD …` against `WAY COLD A BIT COLD
 * …`. Same composition, scrambled by a fold.
 *
 * A cell's text content does not care where it folded, which is why the
 * comparison happens here: the elements are the composition, and the
 * wrapping is a consequence of width. `signatureOf` stays for the
 * question rows genuinely answer — "is this one band or a stack".
 */
export async function cellsOf(
  page: Page,
  selector: string,
): Promise<readonly string[]> {
  return page.$$eval(`${selector} > *`, (cells) =>
    cells
      .filter((cell) => {
        if ((cell as HTMLElement).dataset.status === "unbuilt") return false;
        const style = getComputedStyle(cell);
        return style.display !== "none" && style.visibility !== "hidden";
      })
      .map((cell) => {
        // **Text nodes joined with a space, not the cell's `textContent`.**
        // The boards separate a cell's two words with a hard `<br />`, and
        // `textContent` concatenates across it to "WAYCOLD" while ours
        // reads "WAY COLD" — a difference in markup reported as a
        // difference in copy. Walking the nodes puts the separator back
        // wherever the markup had a boundary, `<br />` or nested span
        // alike.
        //
        // Text inside `sr-only` is said, not drawn, so the board has no
        // copy of it; `EXTRACT` gives the reason.
        const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        const words: string[] = [];
        let node = walker.nextNode();
        while (node !== null) {
          const text = (node.textContent ?? "").trim();
          const isSaid = Boolean(node.parentElement?.closest(".sr-only"));
          if (text !== "" && !isSaid) words.push(text);
          node = walker.nextNode();
        }
        return words.join(" ").replaceAll(/\s+/gu, " ").toUpperCase();
      })
      .filter((text) => text !== ""),
  );
}

/**
 * Where each cell's text sits vertically inside the cell: `top`, `centre`
 * or `bottom`.
 *
 * **Compared against the board, never asserted as a rule.** The spec used
 * to say "every label starts on the band's first row" — true of round 18,
 * whose Dialed cell had two lines, and false of round 19, where it has one
 * and the board centres it. The assertion held against a build that no
 * longer matched the drawing, and the owner saw the difference on film.
 * A rule derived from one round's content is a snapshot; reading the
 * board's own alignment follows the board when it moves.
 *
 * Classified rather than measured in pixels, because the board's cells and
 * ours are not the same height — what has to match is the alignment, not
 * the offset. Brackets are excluded: they are absolutely positioned and
 * frame the cell rather than sit in it.
 */
export async function alignmentsOf(
  page: Page,
  selector: string,
): Promise<readonly string[]> {
  return page.$$eval(`${selector} > *`, (cells) =>
    cells.map((cell) => {
      const box = cell.getBoundingClientRect();
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      let top = Infinity;
      let bottom = -Infinity;
      for (
        let node = walker.nextNode();
        node !== null;
        node = walker.nextNode()
      ) {
        const parent = node.parentElement;
        if (
          parent === null ||
          getComputedStyle(parent).position === "absolute" ||
          (node.textContent ?? "").trim() === ""
        )
          continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        const rect = range.getBoundingClientRect();
        top = Math.min(top, rect.top);
        bottom = Math.max(bottom, rect.bottom);
      }
      const offset = (top + bottom) / 2 - (box.top + box.height / 2);
      if (Math.abs(offset) < 2) return "centre";
      return offset < 0 ? "top" : "bottom";
    }),
  );
}

/**
 * Each of the region's cells as the T1 role its fill resolves to.
 *
 * **The colour axis**, and the one no other check here covers: the unit
 * suite proves T1's values are ported correctly, never that a given
 * surface wears the right role. That gap is how A3's chosen verdict came
 * to be `--ink` in the build and `--action` on the board while the
 * backlog that mirrors it filled by hue — three answers, all green.
 *
 * Waits on the cells' own animations first. A chosen cell's fill lands
 * over `--dur-reveal` (round 19's one beat), so a colour read straight
 * after the click is a colour mid-transition and resolves to no role.
 */
export async function fillsOf(
  page: Page,
  selector: string,
): Promise<readonly string[]> {
  const computed = await page.$$eval(`${selector} > *`, async (cells) => {
    await Promise.all(
      cells.flatMap((cell) =>
        cell.getAnimations().map(async (animation) => animation.finished),
      ),
    );
    return cells
      .filter((cell) => (cell as HTMLElement).dataset.status !== "unbuilt")
      .map((cell) => getComputedStyle(cell).backgroundColor);
  });
  return computed.map((color) => colorRole(color));
}

/**
 * What a board fetches from a CDN as it boots: `support.js` loads React
 * and ReactDOM from unpkg on every page (and Babel, for a board that
 * imports JSX), pinned to a version and to its SRI hash (#1769).
 */
const BOARD_CDN = "https://unpkg.com/**";

/**
 * Where the first fetch of each of those files is kept, for every later
 * board in this run and the next. A Playwright context starts with an
 * empty HTTP cache, so without this every conformance test fetched React
 * from unpkg again, and a slow or refused answer on a CI runner left the
 * board without React and the test waiting out its 30 s (#1769). The
 * browser still checks each file against the board's SRI hash, so a
 * kept file that is not the pinned one fails the load, not the reading.
 */
const BOARD_CDN_CACHE = "node_modules/.cache/board-cdn";

/**
 * The longest one fetch from the CDN may take before the board is given
 * up on. Locally it answers in ~150 ms.
 */
const BOARD_CDN_FETCH_MS = 10_000;

/**
 * The longest a board may take to draw its first frame once loaded. A
 * board boots in ~250 ms locally with React already kept (`goto` to first
 * frame), and Chromium on a loaded runner is several times slower, not a
 * hundred: well past that is a board that will never boot, and failing it
 * at 15 s leaves the test the rest of its 30 to report why.
 */
const BOARD_BOOT_MS = 15_000;

/**
 * Answers a board's CDN request from the kept copy, fetching and keeping
 * it on the first ask. Only a 200 is kept; anything else passes through
 * as it came, and the board's own load fails on it.
 */
async function serveBoardCdn(route: Route): Promise<void> {
  const url = route.request().url();
  const kept = `${BOARD_CDN_CACHE}/${encodeURIComponent(url)}`;
  const body = keptCopy(kept);
  if (body !== undefined) {
    await route.fulfill({
      status: 200,
      contentType: "application/javascript",
      // The board loads each file `crossorigin` with an SRI hash, which
      // needs CORS, as unpkg itself answers.
      headers: { "access-control-allow-origin": "*" },
      body,
    });
    return;
  }
  const response = await route.fetch({
    timeout: BOARD_CDN_FETCH_MS,
    maxRetries: 2,
  });
  if (response.status() === 200) {
    keep(kept, await response.body());
  }
  await route.fulfill({ response });
}

/**
 * The kept copy, or `undefined` when there is none yet. One read, not a
 * check and then a read: another worker may be keeping the same file.
 */
function keptCopy(kept: string): Buffer | undefined {
  try {
    return readFileSync(kept);
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return undefined;
    }
    throw error;
  }
}

/**
 * Keeps a file whole or not at all: written beside its name and renamed
 * into place, so a worker reading it while another writes never gets
 * half of React, which the board's SRI check would refuse.
 */
function keep(kept: string, body: Buffer): void {
  mkdirSync(BOARD_CDN_CACHE, { recursive: true });
  const partial = `${kept}.${String(process.pid)}.partial`;
  writeFileSync(partial, body);
  renameSync(partial, kept);
}

/**
 * Opens an artboard with the app's fonts, at the device width.
 *
 * **The fonts are the subtle part.** The boards `<link>` Google Fonts and
 * the app self-hosts; in CI the board's request fails and it falls back to
 * a system face. Different metrics mean different wrap points, so "A BIT
 * COLD" might set on one line for the board and two for the app, and the
 * signature would report a composition difference that is really a font
 * that did not load. Pointing the board at the app's own `/fonts` makes
 * both sides identical, and `document.fonts.ready` makes the wait
 * explicit rather than a timeout.
 *
 * **The frames are drawn after the page loads** (#1705). A board is a
 * React app that `support.js` boots once React arrives from its CDN:
 * until then the board's markup sits in a hidden `<x-dc>`, whose frames
 * match `screen()` but draw no text, and the boot swaps it for
 * `#dc-root`, where React's first render commits on a later task. `goto`
 * resolves at the load event, so on a busy runner a read could meet the
 * hidden copy or a `#dc-root` React has not filled yet, and find no text
 * (Au1, Au7 and D0 each failed that way once). None
 * of the boards loads a part of itself later, so a first frame inside
 * `#dc-root` means the whole board has been committed, and every
 * caller's frame is there.
 * The fonts are checked only after that: before the frames exist there
 * is no text asking for a face, so the status reads `loaded` at once.
 *
 * **React comes from the run's own copy** (#1769): the CDN files a board
 * boots on are fetched once and kept (`serveBoardCdn`), and the frames get
 * `BOARD_BOOT_MS`, with the board's own error if it gave one.
 */
export async function openBoard(
  page: Page,
  board: string,
  appOrigin: string,
): Promise<void> {
  await page.setViewportSize({ width: 1600, height: 1200 });
  await page.route(BOARD_CDN, serveBoardCdn);
  const failures: string[] = [];
  const onConsole = (message: ConsoleMessage): void => {
    if (message.type() === "error" && message.text().startsWith("[dc]")) {
      failures.push(message.text());
    }
  };
  page.on("console", onConsole);
  try {
    // `.href` straight from the URL: `BOARDS` is already a `file:` URL, so
    // routing through `pathToFileURL(…pathname)` encodes the space in
    // "Product Screens.dc.html" a second time and asks for `%2520`.
    await page.goto(new URL(board, BOARDS).href);
    await addAppFaces(page, appOrigin);
    await framesDrawn(page, board, failures);
  } finally {
    page.off("console", onConsole);
    // The app this page goes on to load is not the board's, and a route
    // makes Playwright intercept every request the page sends.
    await page.unroute(BOARD_CDN, serveBoardCdn);
  }
  // Not `page.evaluate(() => document.fonts.ready)`:
  // `unicorn/isolated-functions` rejects a callback that reaches
  // `document`, because the callback runs in the browser where this
  // file's scope does not exist. `waitForFunction` takes the same
  // expression as a string. Reading `offsetHeight` lays the frames out
  // first, which is what asks for their faces and makes the status
  // `loading` until they arrive.
  await page.waitForFunction(
    "document.body.offsetHeight >= 0 && document.fonts.status === 'loaded'",
  );
}

/**
 * The app's own faces on the board, from the app's origin (above).
 */
async function addAppFaces(page: Page, appOrigin: string): Promise<void> {
  // `split`/`join` rather than `replaceAll`: a non-literal replacement is
  // a lint error, because `$&` and its siblings are special inside a
  // replacement string and `appOrigin` is a URL that could carry one.
  const faces = readFileSync(
    new URL("../../src/ui/fonts.css", import.meta.url),
    "utf8",
  )
    .split('url("/fonts/')
    .join(`url("${appOrigin}/fonts/`);
  await page.addStyleTag({ content: faces });
}

/**
 * Waits for the board's first frame inside `#dc-root` (above), for at most
 * `BOARD_BOOT_MS`, and says why when it does not come: the board's own
 * `[dc]` console error (React that never arrived, a boot that threw) is
 * the reason a frame never attached, so the failure carries it.
 */
async function framesDrawn(
  page: Page,
  board: string,
  failures: readonly string[],
): Promise<void> {
  try {
    await page
      .locator("#dc-root [data-screen-label]")
      .first()
      .waitFor({ state: "attached", timeout: BOARD_BOOT_MS });
  } catch (error) {
    const why =
      failures.length === 0 ? "" : ` The board said: ${failures.join(" | ")}`;
    throw new Error(
      `${board} drew no frame within ${String(BOARD_BOOT_MS)} ms (#1769).${why}`,
      { cause: error },
    );
  }
}

/**
The board's own wrapper for one screen, by the label design gave it.
*/
export function screen(label: string): string {
  return `[data-screen-label^="${label}"]`;
}

/**
A named region inside a screen — design's `data-part`, our `data-slot`.
*/
export function part(label: string, name: string): string {
  return `${screen(label)} [data-part="${name}"]`;
}

/**
 * One element's computed colour at a given CSS property, as its T1 role —
 * the shape `fillOf` and `auth-parts.ts`'s `borderOf` share once which
 * property differs.
 */
export async function colorRoleOf(
  page: Page,
  selector: string,
  property: "backgroundColor" | "borderTopColor",
): Promise<string> {
  const computed = await page.$eval(
    selector,
    (element, prop) => getComputedStyle(element)[prop],
    property,
  );
  return colorRole(computed);
}

/**
 * One element's own fill, as its T1 role.
 */
export async function fillOf(page: Page, selector: string): Promise<string> {
  return colorRoleOf(page, selector, "backgroundColor");
}

/**
 * Waits for React to attach. A spec that drives controlled inputs needs
 * it: a fill that lands before hydration is silently reset.
 */
export async function hydrated(page: Page): Promise<void> {
  await page
    .locator('html[data-hydrated="true"]')
    .waitFor({ state: "attached" });
}
