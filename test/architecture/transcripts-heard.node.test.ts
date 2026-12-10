/**
 * **What the transcripts say aloud** (design 362, PR 4; owner,
 * 2026-12-08 and 2026-12-10 on #1639). Each file under `e2e/transcripts/`
 * is what Guidepup's virtual reader says on a test's last screen, one
 * phrase a line, normalized by `e2e/support/a11y-transcript.ts` (`#` for
 * digits). Four problems the screen-reader audit fixed by hand are
 * checked here so they cannot come back unnoticed:
 *
 * 1. **No glyph heard**: a "·", "›", "▾" or "✓", or a "+" said as a word
 *    on its own. A drawn glyph is said as a comma or a word, or hidden.
 * 2. **No unit mark heard alone**: "(mi)", "(km)", or a "°" (with or
 *    without its F or C) that does not follow a number. A temperature
 *    ("#°", "#.#°") is said as drawn, by the measures rule.
 * 3. **One current item per navigation**: inside one navigation landmark,
 *    at most one item says aria-current.
 * 4. **One h1 per transcript**. The page behind an open sheet is listed
 *    with the sheet (a reader artifact, skill `a11y-judgment`), but
 *    `Sheet` titles itself with an h2, so a sheet adds no h1 and the
 *    count needs no carve-out.
 *
 * Each rule reports every transcript and line at once, not the first.
 * In the `node` project because it reads the transcripts from disk.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const TRANSCRIPTS = "e2e/transcripts";

/**
 * A glyph drawn for the eye, or a "+" standing alone as a word ("+ Add").
 * A "+" before a number ("+#", a verdict) is a sign, not a word.
 */
const GLYPH = /[·›▾✓]|(?:^|\s)\+(?=\s|$)/u;

/**
 * A unit mark with no number before it. "°F" and "°C" start with "°".
 */
const UNIT_ALONE = /\((?:mi|km)\)|(?<![\d#])°/u;

/**
 * How Guidepup says each of aria-current's values on the element's own
 * line ("link, Feed, current page"). Its "end of …" line repeats it, and
 * a slider's "current value" is aria-valuenow, not aria-current.
 */
const CURRENT =
  /^(?!end of ).*, current (?:page|step|location|date|time|item)(?:,|$)/u;

const NAVIGATION_START = /^navigation(?:,|$)/u;
const NAVIGATION_END = /^end of navigation(?:,|$)/u;

/**
 * A level-1 heading's own line; its "end of heading" line is not counted.
 */
const H1 = /^heading, .*, level 1$/u;

/**
 * The 1-based numbers of the lines `pattern` matches.
 */
function linesMatching(
  lines: readonly string[],
  pattern: RegExp,
): readonly number[] {
  return lines
    .map((line, index) => (pattern.test(line) ? index + 1 : 0))
    .filter((number) => number > 0);
}

function glyphsHeard(lines: readonly string[]): readonly number[] {
  return linesMatching(lines, GLYPH);
}

function unitMarksAlone(lines: readonly string[]): readonly number[] {
  return linesMatching(lines, UNIT_ALONE);
}

/**
 * Every current item's line in each navigation landmark that has more
 * than one. A landmark the transcript never closes ends with it.
 */
function currentItemsOverOne(lines: readonly string[]): readonly number[] {
  const open: number[][] = [];
  const over: number[] = [];
  const close = (): void => {
    const current = open.pop() ?? [];
    if (current.length > 1) over.push(...current);
  };
  for (const [index, line] of lines.entries()) {
    if (NAVIGATION_START.test(line)) open.push([]);
    else if (NAVIGATION_END.test(line)) close();
    else if (CURRENT.test(line)) open.at(-1)?.push(index + 1);
  }
  while (open.length > 0) close();
  return over.toSorted((a, b) => a - b);
}

function h1Lines(lines: readonly string[]): readonly number[] {
  return linesMatching(lines, H1);
}

interface Transcript {
  readonly file: string;
  readonly lines: readonly string[];
}

function transcripts(): readonly Transcript[] {
  return readdirSync(TRANSCRIPTS, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".txt"))
    .toSorted((a, b) => a.localeCompare(b))
    .map((name) => {
      const file = path.join(TRANSCRIPTS, name);
      const lines = readFileSync(file, "utf8").split("\n");
      if (lines.at(-1) === "") lines.pop();
      return { file, lines };
    });
}

/**
 * "path:line: phrase" for each line a rule names.
 */
function located(
  transcript: Transcript,
  numbers: readonly number[],
): readonly string[] {
  return numbers.map(
    (number) =>
      `${transcript.file}:${String(number)}: ${transcript.lines[number - 1] ?? ""}`,
  );
}

describe("the rules, on samples", () => {
  it("hears no glyph", () => {
    expect(glyphsHeard(["link, Edit Pegasus #", "+#", "a+b"])).toEqual([]);
    expect(
      glyphsHeard(["#.# mi · # min", "Closet › Tops", "Sort ▾", "✓", "+ Add"]),
    ).toEqual([1, 2, 3, 4, 5]);
    expect(glyphsHeard(["button, Add +", "a + b", "+"])).toEqual([1, 2, 3]);
  });

  it("hears a unit mark only after a number", () => {
    expect(unitMarksAlone(["#°", "#.#°F", "-#°C", "# miles"])).toEqual([]);
    expect(
      unitMarksAlone(["Distance (mi)", "(km)", "°F", "Feels like °", "# °C"]),
    ).toEqual([1, 2, 3, 4, 5]);
  });

  it("hears one current item per navigation", () => {
    const one = [
      "navigation, Main",
      "link, Feed, current page",
      "end of link, Feed, current page",
      "link, You",
      "end of navigation, Main",
      "navigation, Desk",
      "link, Today, current item",
      "end of navigation, Desk",
      "slider, Lowest, current value # degrees",
      "slider, Highest, current value # degrees",
    ];
    expect(currentItemsOverOne(one)).toEqual([]);
    const two = [
      "link, Outside, current page",
      "navigation, Main",
      "link, Feed, current page",
      "navigation, Inner",
      "link, A, current step",
      "end of navigation, Inner",
      "link, You, current item",
      "end of navigation, Main",
      "navigation, Unclosed",
      "link, B, current date",
      "link, C, current time",
    ];
    expect(currentItemsOverOne(two)).toEqual([3, 7, 10, 11]);
  });

  it("counts h1 lines, not their ends or list levels", () => {
    expect(
      h1Lines([
        "listitem, level 1, position 1, set size 4",
        "heading, Closet, level 1",
        "end of heading, Closet, level 1",
        "heading, Tops, # of # match, level 2",
      ]),
    ).toEqual([2]);
    expect(h1Lines(["heading, A, level 1", "heading, B, C, level 1"])).toEqual([
      1, 2,
    ]);
  });
});

describe("every transcript", () => {
  const all = transcripts();

  it("is read", () => {
    expect(all.length).toBeGreaterThan(0);
  });

  it("hears no glyph", () => {
    expect(all.flatMap((t) => located(t, glyphsHeard(t.lines)))).toEqual([]);
  });

  it("hears no unit mark alone", () => {
    expect(all.flatMap((t) => located(t, unitMarksAlone(t.lines)))).toEqual([]);
  });

  it("hears one current item per navigation", () => {
    expect(
      all.flatMap((t) => located(t, currentItemsOverOne(t.lines))),
    ).toEqual([]);
  });

  it("hears exactly one h1", () => {
    const wrong = all.flatMap((t) => {
      const h1s = h1Lines(t.lines);
      return h1s.length === 1
        ? []
        : [`${t.file}: ${String(h1s.length)} h1s`, ...located(t, h1s)];
    });
    expect(wrong).toEqual([]);
  });
});
