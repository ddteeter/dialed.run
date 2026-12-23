/**
 * What the iOS app takes from `design/` (DES-05, #1945; design 382).
 *
 * One pure function, from the contract files' own exports to
 * `ios/DesignContract/contract.json`: every type step, space, colour,
 * curve and glyph the app may draw with. The Swift is written from that
 * file, so nothing on the iOS side reads `design/` or types a value.
 *
 * `scripts/design/ios-design-gen.ts` reads and writes the files. Each
 * input is parsed here, so a contract that changes its shape stops the
 * generator and names the field.
 */
import { z } from "zod";

import type { T1Row } from "./t1";

const family = z.enum(["display", "text", "mono"]);
const transform = z.enum(["none", "uppercase"]);
const positive = z.number().positive();
const step = z.object({
  family,
  size: positive,
  lineHeight: positive,
  tracking: z.number(),
  transform,
});
const steps = z.record(z.string(), step);
const numbers = z.record(z.string(), z.number());
const words = z.record(z.string(), z.string());
const lift = z.object({ light: z.string(), dark: z.literal("none") });

/**
 * `design/tokens.js`, as far as the app reads it. `MARKETING` never appears
 * in-app, and `COLLAPSE`, `LINT` and the rules are the web's.
 */
const tokensSchema = z.object({
  TYPE: steps,
  MONO: steps,
  WEIGHT: numbers,
  SPACE: numbers,
  HEIGHT: numbers,
  RADIUS: numbers,
  BREAKPOINT: numbers,
  MEASURE: numbers,
  ELEVATION: z.object({ lift }),
});

const opacity = z.number().min(0).max(1);
/**
 * One loop, there and back: `duration` is the whole cycle.
 */
const breathe = z.object({
  duration: positive,
  from: opacity,
  to: opacity,
  easing: z.literal("linear"),
});

/**
 * `design/motion.js`. `NAV` and `SURFACES` are the web's tables.
 */
const motionSchema = z.object({
  DURATION: numbers,
  EASING: words,
  TRAVEL: numbers,
  STAGGER: numbers,
  LOOP: z.object({ breathe }),
});

const glyph = z.object({ group: z.string(), d: z.string() });
const iconsSchema = z.object({
  ICONS: z.record(z.string(), glyph),
  FOREIGN_MARK_PARTS: z.array(z.string()),
});

/**
 * One value Design has not ruled, with the item of round iOS-1 (DES-03)
 * that asks for it.
 */
const guess = <Value extends z.ZodType>(value: Value) =>
  z.strictObject({ item: z.string().min(1), value });

const textStyles = z.enum([
  "largeTitle",
  "title",
  "title2",
  "title3",
  "headline",
  "body",
  "callout",
  "subheadline",
  "footnote",
  "caption",
  "caption2",
]);

const scaling = z.strictObject({
  relativeTo: textStyles,
  largest: z.enum(["accessibility2", "accessibility5"]),
});
const presentation = z.enum(["push", "fullScreenCover", "sheet", "cut"]);
const feedback = z.enum(["selection", "success", "none"]);
const scalings = z.record(z.string(), scaling);
const presentations = z.record(z.string(), presentation);
const feedbacks = z.record(z.string(), feedback);

const boldText = z.record(z.string(), numbers);
const note = z.strictObject({
  edge: z.string(),
  type: z.string(),
  note: z.string(),
});

/**
 * `design/ios.js`: the values Design has ruled for iOS alone. Strict, so a
 * ruling this does not read yet stops the generator instead of going unused.
 *
 * `ACCESSIBILITY_LAYOUT` and `NAVIGATION_NOTES` are rules in words for
 * whoever builds a view. They are read in that file and not copied out.
 */
const iosSchema = z.strictObject({
  BOLD_TEXT: boldText,
  DYNAMIC_TYPE: scalings,
  // The app's `Icon` is written to this rule, so another one stops here.
  ICON_SCALING: z.literal("with-adjacent-text"),
  ACCESSIBILITY_LAYOUT: z.array(z.string()),
  MONO_FLOOR: positive,
  NAVIGATION: presentations,
  NAVIGATION_NOTES: z.array(note),
  HAPTICS: feedbacks,
  FEED_STALE_MINUTES: positive,
});

/**
 * `ios/DesignContract/provisional.json`: the guesses, each until
 * `design/ios.js` rules it. There are none now, so any in the file stops the
 * generator until it is read here.
 */
const provisionalSchema = z.strictObject({});
const guessesSchema = z.record(z.string(), guess(z.json()));

export interface ContractSources {
  readonly tokens: unknown;
  readonly motion: unknown;
  readonly icons: unknown;
  readonly ios: unknown;
  readonly t1: readonly T1Row[];
  readonly provisional: unknown;
}

function stepsOf(table: z.infer<typeof steps>): Record<string, object> {
  const written = Object.entries(table).map(([name, type]) => {
    const { transform: textCase, ...rest } = type;
    return [name, { ...rest, uppercase: textCase === "uppercase" }] as const;
  });
  return Object.fromEntries(written);
}

/**
 * A curve's four control points, from the CSS the motion contract writes.
 */
function controlPoints(name: string, css: string): readonly number[] {
  const inside = /^cubic-bezier\((?<points>[^)]+)\)$/u.exec(css)?.groups?.points;
  const points = (inside ?? "").split(",").map(Number);
  if (inside === undefined || points.length !== 4 || points.some((point) => Number.isNaN(point)))
    throw new Error(`EASING.${name} is not a cubic-bezier: ${css}`);
  return points;
}

/**
 * The lift's shadow in numbers: `0 8px 28px rgb(11 11 14 / 0.10)`.
 */
function shadowOf(css: string): object {
  const found =
    /^(?<x>\d+)(?:px)? (?<y>\d+)px (?<blur>\d+)px rgb\((?<red>\d+) (?<green>\d+) (?<blue>\d+) \/ (?<alpha>[\d.]+)\)$/u.exec(
      css,
    )?.groups;
  if (found === undefined)
    throw new Error(`ELEVATION.lift.light is not a shadow: ${css}`);
  const { x, y, blur, red, green, blue, alpha } = found;
  const color = [red, green, blue]
    .map((channel) => Number(channel).toString(16).padStart(2, "0"))
    .join("");
  return {
    x: Number(x),
    y: Number(y),
    blur: Number(blur),
    color: `#${color}`,
    opacity: Number(alpha),
  };
}

function rowOf(t1: readonly T1Row[], role: string): T1Row {
  const row = t1.find((candidate) => candidate.role === role);
  if (row === undefined) throw new Error(`T1 has no ${role} row`);
  return row;
}

/**
 * Every colour role in both columns, without the CSS dashes.
 *
 * T1's rows as they stand but for one, and two roles T1 states in words:
 *
 * - `--hiviz-text`'s light cell was written for a block that was ink in
 *   both themes. Its note rules paper: "Never text on paper; there it is
 *   --ink". `src/ui/tokens.css` reads it the same way.
 * - teal as a surface is "#00E0C6 on both" (the `--dialed-text` note),
 *   which is that row's dark value.
 * - text on an accent is ink in both themes ("Text on it is always ink"),
 *   which is the ink row's light value: the web's `--accent-ink`.
 */
function paletteOf(t1: readonly T1Row[]): Record<string, object> {
  const ink = rowOf(t1, "--ink");
  const teal = rowOf(t1, "--dialed-text").dark;
  const palette: Record<string, object> = {};
  for (const { role, light, dark } of t1) {
    const onPaper = role === "--hiviz-text" ? ink.light : light;
    palette[role.slice(2)] = { light: onPaper, dark };
  }
  palette.teal = { light: teal, dark: teal };
  palette["accent-ink"] = { light: ink.light, dark: ink.light };
  return palette;
}

/**
 * Fails when a table's keys are not exactly the ones it must cover.
 */
function assertCovers(
  table: string,
  given: readonly string[],
  needed: readonly string[],
): void {
  const missing = needed.filter((name) => !given.includes(name));
  const extra = given.filter((name) => !needed.includes(name));
  if (missing.length > 0 || extra.length > 0)
    throw new Error(
      `${table}: missing [${missing.join(", ")}], not in the contract [${extra.join(", ")}]`,
    );
}

/**
 * Each weight a family is drawn in, with the weight it becomes under Bold
 * Text. A family's resting weights are the ones its map starts from.
 */
function weightsOf(
  weight: Readonly<Record<string, number>>,
  bold: z.infer<typeof boldText>,
): Record<string, object> {
  const resting = new Set(Object.values(weight));
  for (const [family, map] of Object.entries(bold)) {
    const unknown = Object.keys(map).filter((from) => !resting.has(Number(from)));
    if (unknown.length > 0)
      throw new Error(
        `BOLD_TEXT.${family} starts from ${unknown.join(", ")}, which WEIGHT does not have`,
      );
  }
  const covered = new Set(Object.values(bold).flatMap((map) => Object.keys(map)));
  const missing = [...resting].filter((value) => !covered.has(String(value)));
  if (missing.length > 0)
    throw new Error(`BOLD_TEXT has no cut for weight ${missing.join(", ")}`);
  return { resting: weight, boldText: bold };
}

/**
 * Everything the app draws with. Throws, with the field, on a contract it
 * cannot read: there is no fallback value anywhere.
 */
export function buildContract(sources: ContractSources): Record<string, object> {
  const tokens = tokensSchema.parse(sources.tokens);
  const motion = motionSchema.parse(sources.motion);
  const icons = iconsSchema.parse(sources.icons);
  provisionalSchema.parse(sources.provisional);
  const ios = iosSchema.parse(sources.ios);

  assertCovers("DYNAMIC_TYPE", Object.keys(ios.DYNAMIC_TYPE), [
    ...Object.keys(tokens.TYPE),
    ...Object.keys(tokens.MONO).map((name) => `mono-${name}`),
  ]);

  return {
    type: stepsOf(tokens.TYPE),
    mono: stepsOf(tokens.MONO),
    weight: weightsOf(tokens.WEIGHT, ios.BOLD_TEXT),
    dynamicType: ios.DYNAMIC_TYPE,
    monoFloor: { size: ios.MONO_FLOOR },
    space: tokens.SPACE,
    height: tokens.HEIGHT,
    // Not `sheet`: the system draws a sheet's own corners.
    radius: Object.fromEntries(
      Object.entries(tokens.RADIUS).filter(([name]) => name !== "sheet"),
    ),
    elevation: { lift: shadowOf(tokens.ELEVATION.lift.light) },
    palette: paletteOf(sources.t1),
    motion: {
      duration: motion.DURATION,
      easing: Object.fromEntries(
        Object.entries(motion.EASING).map(([name, css]) => [
          name,
          controlPoints(name, css),
        ]),
      ),
      travel: motion.TRAVEL,
      stagger: motion.STAGGER,
      breathe: motion.LOOP.breathe,
    },
    icons: Object.fromEntries(
      Object.entries(icons.ICONS).map(([name, { group, d }]) => [
        name,
        { group, d },
      ]),
    ),
    foreignMarks: icons.FOREIGN_MARK_PARTS,
    navigation: ios.NAVIGATION,
    haptics: ios.HAPTICS,
    feed: { staleMinutes: ios.FEED_STALE_MINUTES },
    iPadOnly: { breakpoint: tokens.BREAKPOINT, measure: tokens.MEASURE },
  };
}

/**
 * Each guess still in force, for `--report-provisional`.
 */
export function provisionalReport(provisional: unknown): readonly string[] {
  return Object.entries(guessesSchema.parse(provisional)).map(
    ([name, { item, value }]) => `${name} (${item}): ${JSON.stringify(value)}`,
  );
}

/**
 * Every value in a JSON document by its path: `type.body.size`.
 */
function leavesOf(
  value: unknown,
  at: string,
): readonly (readonly [string, string])[] {
  return typeof value === "object" && value !== null
    ? Object.entries(value).flatMap(([key, inner]) =>
        leavesOf(inner, at === "" ? key : `${at}.${key}`),
      )
    : [[at, JSON.stringify(value)]];
}

/**
 * Each value that differs between the committed contract and the one
 * `design/` gives now, by its path.
 */
export function contractDifferences(
  committed: unknown,
  generated: unknown,
): readonly string[] {
  const before = new Map(leavesOf(committed, ""));
  const after = new Map(leavesOf(generated, ""));
  return Array.from(new Set([...before.keys(), ...after.keys()]), (path) => ({
    path,
    was: before.get(path) ?? "nothing",
    is: after.get(path) ?? "nothing",
  }))
    .filter(({ was, is }) => was !== is)
    .map(({ path, was, is }) => `${path}: committed ${was}, design/ says ${is}`);
}
