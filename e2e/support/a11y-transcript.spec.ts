import type { Virtual } from "@guidepup/virtual-screen-reader";
import { expect, test } from "@playwright/test";

import {
  classicScript,
  loadReader,
  normalize,
  READER_METHODS,
  transcriptOf,
} from "./a11y-transcript";

/**
 * Plan 161, step 4: the transcript a test's final state is snapshotted
 * as (`a11y-transcript.ts`).
 */

test("a probe page is read top to bottom, once", async ({ page }) => {
  await page.setContent(`
    <header><a href="/">dialed.run</a></header>
    <main>
      <h1>Closet</h1>
      <h2>Tops</h2>
      <ul><li>Half-zip</li><li>Tee</li></ul>
      <label>Name <input value="Rover"></label>
      <p>Worn on 14 runs since Sat Aug 29</p>
    </main>`);
  expect(await transcriptOf(page)).toEqual([
    "document",
    "banner",
    "link, dialed.run",
    "end of banner",
    "main",
    "heading, Closet, level 1",
    "heading, Tops, level 2",
    "list",
    "listitem, level 1, position 1, set size 2",
    "Half-zip",
    "end of listitem, level 1, position 1, set size 2",
    "listitem, level 1, position 2, set size 2",
    "Tee",
    "end of listitem, level 1, position 2, set size 2",
    "end of list",
    "Name",
    "textbox, Name, Rover",
    "paragraph",
    "Worn on # runs since :day :month #",
    "end of paragraph",
    "end of main",
    "end of document",
  ]);
});

test("a box ticked since it was rendered is read as checked, and the page is left as it was", async ({
  page,
}) => {
  await page.setContent(`
    <main>
      <label><input type="checkbox" id="was-off"> Tights</label>
      <label><input type="checkbox" id="was-on" checked> Beanie</label>
      <label><input type="checkbox" id="untouched"> Gloves</label>
      <label><input type="radio" name="unit" id="f" checked> F</label>
      <label><input type="radio" name="unit" id="c"> C</label>
    </main>`);
  await page.locator("#was-off").check();
  await page.locator("#was-on").uncheck();
  await page.locator("#c").check();

  const spoken = await transcriptOf(page);
  expect(
    spoken.filter((phrase) => /^(?:checkbox|radio),/u.test(phrase)),
  ).toEqual([
    "checkbox, Tights, checked",
    "checkbox, Beanie, not checked",
    "checkbox, Gloves, not checked",
    "radio, F, not checked, position 1, set size 2",
    "radio, C, checked, position 2, set size 2",
  ]);
  // The attributes are as the page wrote them, and the state as the
  // test left it.
  expect(
    await page
      .locator("input")
      .evaluateAll((inputs) =>
        inputs.map((input) => [
          input.hasAttribute("checked"),
          (input as HTMLInputElement).checked,
        ]),
      ),
  ).toEqual([
    [false, true],
    [true, false],
    [false, false],
    [true, false],
    [false, true],
  ]);
});

/**
 * The class guard (#1464, #1565): the reader takes a control's state from
 * its markup, and the page can hold another in a property. Every state a
 * page can change that way is changed here, and must be said as it is.
 */
test("a state changed since render is read as it is now, whichever control holds it", async ({
  page,
}) => {
  await page.setContent(`
    <main>
      <label><input type="checkbox" id="box"> Tights</label>
      <label><input type="radio" name="unit" checked> F</label>
      <label><input type="radio" name="unit" id="radio"> C</label>
      <label>Name <input id="name" value="Rover"></label>
      <label>Note <textarea id="note">Old</textarea></label>
      <select id="kind" aria-label="Kind">
        <option>Top</option><option selected>Bottom</option><option>Shoes</option>
      </select>
      <select id="sort" aria-label="Sort"><option>Newest</option><option>Name</option></select>
      <select id="none" aria-label="Why"><option selected>Spam</option></select>
      <details id="closed"><summary>MIT</summary><p>Permission is granted</p></details>
      <details id="opened"><summary>ISC</summary><p>Use is allowed</p></details>
    </main>`);
  const changes: readonly (readonly [string, object])[] = [
    ["#box", { checked: true }],
    ["#radio", { checked: true }],
    ["#name", { value: "Pegasus" }],
    ["#note", { value: "New" }],
    ["#kind", { value: "Shoes" }],
    ["#none", { selectedIndex: -1 }],
    ["#opened", { open: true }],
  ];
  for (const [control, state] of changes) {
    await page.locator(control).evaluate((element, now) => {
      Object.assign(element, now);
    }, state);
  }
  // What the page holds: its markup, and each control's own state.
  const held = () =>
    page.locator("main").evaluate((main) => ({
      html: main.getHTML(),
      values: Array.from(
        main.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
          "input, textarea",
        ),
        (control) => control.value,
      ),
      picked: [...main.querySelectorAll("select")].map(
        (select) => select.selectedIndex,
      ),
    }));
  const before = await held();
  expect(before.picked).toEqual([2, 0, -1]);

  const spoken = await transcriptOf(page);
  expect(spoken.filter((phrase) => !phrase.startsWith("end of"))).toEqual([
    "document",
    "main",
    "checkbox, Tights, checked",
    "Tights",
    "radio, F, not checked, position 1, set size 2",
    "F",
    "radio, C, checked, position 2, set size 2",
    "C",
    "Name",
    "textbox, Name, Pegasus",
    "Note",
    "textbox, Note",
    "New",
    "combobox, Kind, Shoes, has popup listbox, not expanded",
    "option, Top, not selected, position 1, set size 3",
    "option, Bottom, not selected, position 2, set size 3",
    "option, Shoes, selected, position 3, set size 3",
    "combobox, Sort, Newest, has popup listbox, not expanded",
    "option, Newest, selected, position 1, set size 2",
    "option, Name, not selected, position 2, set size 2",
    "combobox, Why, has popup listbox, not expanded",
    "option, Spam, not selected, position 1, set size 1",
    "group",
    "MIT",
    "group",
    "ISC",
    "paragraph",
    "Use is allowed",
  ]);
  expect(await held()).toEqual(before);
});

test("a transcript that reaches the cap says it was cut", async ({ page }) => {
  await page.setContent("<main><p>One</p><p>Two</p></main>");
  const whole = await transcriptOf(page);
  expect(whole.at(-1)).toBe("end of document");
  // "document" is said before the first step.
  expect(await transcriptOf(page, 3)).toEqual([
    ...whole.slice(0, 4),
    "[transcript cut at 3 phrases: the rest of the page was not read]",
  ]);
});

test("what differs between runs is normalized, and structure is not", () => {
  expect(normalize("Kit 01M6H3VMJB8Y4HRSP8T7FPRGG8, closet_17")).toBe(
    "Kit :id, closet_#",
  );
  expect(normalize("entry · 01M6…RGG8 · @rude_3")).toBe(
    "entry · :id · @rude_#",
  );
  expect(normalize("Ran at 6:42 AM on Monday, November 3")).toBe(
    "Ran at #:# on :day, :month #",
  );
  expect(normalize("heading, 7 waiting, level 2")).toBe(
    "heading, # waiting, level 2",
  );
  expect(normalize("listitem, level 1, position 3, set size 12")).toBe(
    "listitem, level 1, position 3, set size 12",
  );
  expect(normalize("@trail_7 2h ago · 6:04 AM, SAT AUG 29")).toBe(
    "@trail_# :when · #:#, :day :month #",
  );
  // The same run in January, when its year shows; a date with no weekday
  // keeps its year.
  expect(normalize("SAT AUG 29, 2026 · 6:04 AM; Sat Aug 29, 6.2 miles")).toBe(
    ":day :month # · #:#; :day :month #, #.# miles",
  );
  expect(normalize("Retired Sep 12, 2025")).toBe("Retired :month #, #");
  expect(normalize("Yesterday · 6:04 AM; 15m ago")).toBe(":when · #:#; :when");
  // Said in words as well as drawn (#1633 A53), one or many.
  expect(
    normalize("1 minute ago; 12 minutes ago; 1 hour ago; 3 hours ago"),
  ).toBe(":when; :when; :when; :when");
  // The Desk rail's breaker state, which earlier specs decide (design 238).
  // Said with a comma, as the rail's said half has it (#1126).
  expect(normalize("Screening, OK")).toBe("Screening, :state");
  expect(normalize("Screening, holding")).toBe("Screening, :state");
  expect(normalize("Screening photos, OK to post")).toBe(
    "Screening photos, OK to post",
  );
  // Whole names only: a word that starts like one is a word.
  expect(normalize("IBM Plex Mono; Garmin may satisfy a marked notice")).toBe(
    "IBM Plex Mono; Garmin may satisfy a marked notice",
  );
});

test("the module build becomes a script that sets a global", async ({
  page,
}) => {
  const script = classicScript(
    "var a=1,b=2;export{a as virtual,b as Virtual};\n//# sourceMappingURL=x.js.map",
  );
  await page.evaluate(script);
  expect(await page.evaluate(() => globalThis.__guidepup)).toEqual({
    virtual: 1,
    Virtual: 2,
  });
  expect(await page.evaluate(() => "a" in globalThis)).toBe(false);
  expect(() => classicScript("var a=1;")).toThrow(/no export statement/u);
});

test("the installed build has every method the transcript calls", async ({
  page,
}) => {
  await loadReader(page);
  const methods: readonly (keyof Virtual)[] = READER_METHODS;
  const kinds = await page.evaluate(
    (names) =>
      names.map(
        (name) =>
          typeof Reflect.get(globalThis.__guidepup?.virtual ?? {}, name),
      ),
    [...methods],
  );
  expect(kinds).toEqual(methods.map(() => "function"));
});
