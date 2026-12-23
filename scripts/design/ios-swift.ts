/**
 * The iOS design contract as Swift (DES-05, #1945; design 382): one file a
 * subject, written from `ios/DesignContract/contract.json` alone.
 *
 * Each file is a table of values and holds no logic, since `Generated/` is
 * outside the mutation bar. The types are written by hand beside it, in
 * `DialedDesignCore`. What comes out passes SwiftFormat and SwiftLint as it
 * is, so a long line is wrapped here.
 */
import { z } from "zod";

const number = z.number();
const text = z.string();
const numbers = z.record(text, number);
const step = z.object({
  family: text,
  size: number,
  lineHeight: number,
  tracking: number,
  uppercase: z.boolean(),
});
const steps = z.record(text, step);
const scaling = z.object({ relativeTo: text, largest: text });
const pair = z.object({ light: text, dark: text });
const curve = z.tuple([number, number, number, number]);

const lift = z.object({
  x: number,
  y: number,
  blur: number,
  color: text,
  opacity: number,
});
const weight = z.object({
  resting: numbers,
  boldText: z.record(text, numbers),
});
const motion = z.object({
  duration: numbers,
  easing: z.record(text, curve),
  travel: numbers,
  stagger: z.object({ step: number, maxItems: number }),
  breathe: z.object({ duration: number, from: number, to: number }),
});
const icon = z.object({ group: text, d: text });

const contractSchema = z.object({
  type: steps,
  mono: steps,
  weight,
  dynamicType: z.record(text, scaling),
  monoFloor: z.object({ size: number }),
  space: numbers,
  height: numbers,
  radius: numbers,
  elevation: z.object({ lift }),
  palette: z.record(text, pair),
  motion,
  icons: z.record(text, icon),
  haptics: z.record(text, text),
  feed: numbers,
  iPadOnly: z.object({ breakpoint: numbers, measure: numbers }),
});
type Contract = z.infer<typeof contractSchema>;

const HEADER = "// Written by ios/scripts/design-gen. Do not edit.\n";
const WIDTH = 100;

/**
 * A contract's name as Swift writes one: `hairline-2` is `hairline2`.
 */
function swiftName(name: string): string {
  return name.replaceAll(/-(.)/gu, (_, next: string) => next.toUpperCase());
}

function hex(color: string): string {
  return `HexColor(0x${color.slice(1).toUpperCase()})`;
}

/**
 * Milliseconds as the seconds SwiftUI takes.
 */
function seconds(ms: number): string {
  return String(ms / 1000);
}

function indented(lines: readonly string[]): string {
  return lines
    .flatMap((line) => line.split("\n"))
    .map((line) => (line === "" ? "" : `  ${line}`))
    .join("\n");
}

function block(opening: string, lines: readonly string[]): string {
  return `${opening} {\n${indented(lines)}\n}\n`;
}

/**
 * Items on as few lines as fit, for a list nobody reads item by item.
 */
function wrapped(items: readonly string[]): string {
  const lines: string[] = [];
  for (const item of items) {
    const joined = `${lines.at(-1) ?? ""}, ${item}`;
    if (lines.length > 0 && joined.length < WIDTH) lines[lines.length - 1] = joined;
    else lines.push(item);
  }
  return lines.join(",\n");
}

/**
 * `all`, in the contract's order: what a test, or a specimen screen, walks.
 * It goes in a public extension, which makes it public.
 */
function listOf(type: string, names: readonly string[]): string {
  const items = wrapped(names.map((name) => `.${swiftName(name)}`));
  return `/// Every one, in the contract's order.\nstatic let all: [${type}] = [\n${indented([items])}\n]`;
}

/**
 * A namespace of numbers, with a table of them by the contract's names.
 */
function numberTable(
  opening: string,
  values: Readonly<Record<string, number>>,
  nameOf: (name: string) => string = swiftName,
): string {
  const names = Object.keys(values);
  const table = names.map((name) => `"${name}": ${nameOf(name)}`);
  return block(opening, [
    ...Object.entries(values).map(
      ([name, value]) =>
        `public static let ${nameOf(name)}: Double = ${String(value)}`,
    ),
    "",
    `public static let contract: [String: Double] = [\n${indented([wrapped(table)])}\n]`,
  ]);
}

/**
 * The type steps, mono at the iOS floor where the web's is smaller.
 */
function typeFile({ type, mono, dynamicType, monoFloor }: Contract): string {
  const named = {
    ...type,
    ...Object.fromEntries(
      Object.entries(mono).map(([name, value]) => [
        `mono-${name}`,
        { ...value, size: Math.max(value.size, monoFloor.size) },
      ]),
    ),
  };
  const lets = Object.entries(named).map(([name, value]) => {
    const scale = dynamicType[name];
    if (scale === undefined) throw new Error(`dynamicType has no ${name}`);
    return [
        `static let ${swiftName(name)} = TypeStep(`,
        `  name: "${name}", family: .${value.family}, size: ${String(value.size)},`,
        `  lineHeight: ${String(value.lineHeight)}, tracking: ${String(value.tracking)}, isUppercase: ${String(value.uppercase)},`,
        `  relativeTo: .${scale.relativeTo}, largest: .${scale.largest}`,
        ")",
      ].join("\n");
  });
  return block("public extension TypeStep", [
    ...lets,
    "",
    listOf("TypeStep", Object.keys(named)),
  ]);
}

/**
 * The font file that draws each family's weights, by PostScript name. Plex's
 * Medium is "Medm" in its own name table.
 */
const FONT_NAMES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  display: { 400: "ArchivoBlack-Regular" },
  text: {
    400: "Archivo-Regular",
    600: "Archivo-SemiBold",
    700: "Archivo-Bold",
    800: "Archivo-ExtraBold",
  },
  mono: { 400: "IBMPlexMono", 500: "IBMPlexMono-Medm" },
};
const REGULAR = "400";

function fontName(family: string, cut: string): string {
  const name = FONT_NAMES[family]?.[cut];
  if (name === undefined)
    throw new Error(`no font file draws ${family} at ${cut}`);
  return name;
}

function fontFamily(
  family: string,
  weights: Readonly<Record<string, number>>,
): string {
  const cutOf = (from: string): string => {
    const resting = fontName(family, from);
    const bold = fontName(family, String(weights[from]));
    return `FontCut(resting: "${resting}", boldText: "${bold}")`;
  };
  const heavier = Object.keys(weights)
    .filter((from) => from !== REGULAR)
    .map((from) => `FontWeight(value: ${from}): ${cutOf(from)}`);
  const table =
    heavier.length === 0
      ? "[:]"
      : `[\n${indented([heavier.join(",\n")])}\n]`;
  const parts = [
    `name: "${family}",`,
    `regular: ${cutOf(REGULAR)},`,
    `heavier: ${table}`,
  ];
  return `static let ${family} = FontFamily(\n${indented(parts)}\n)`;
}

function fontsFile({ weight: weights }: Contract): string {
  const resting = Object.entries(weights.resting);
  const table = resting.map(([name]) => `"${name}": .${name}`);
  const families = Object.entries(weights.boldText);
  return [
    block("public extension FontWeight", resting.map(
      ([name, value]) =>
        `static let ${name} = FontWeight(value: ${String(value)})`,
    )),
    block("public extension FontWeight", [
      `static let contract: [String: FontWeight] = [\n${indented([wrapped(table)])}\n]`,
    ]),
    block(
      "public extension FontFamily",
      [...families.map(([family, map]) => fontFamily(family, map)), "", listOf("FontFamily", families.map(([family]) => family))],
    ),
  ].join("\n");
}

function paletteFile({ palette }: Contract): string {
  const names = Object.keys(palette);
  return block("public extension Role", [
    ...Object.entries(palette).map(
      ([name, { light, dark }]) =>
        `static let ${swiftName(name)} = Role(\n  name: "${name}", light: ${hex(light)}, dark: ${hex(dark)}\n)`,
    ),
    "",
    listOf("Role", names),
  ]);
}

function elevationFile({ elevation: { lift } }: Contract): string {
  return block("public extension Shadow", [
    "/// On the light theme only: on the dark one a hairline does its work.",
    `static let lift = Shadow(\n  offsetX: ${String(lift.x)}, offsetY: ${String(lift.y)}, blur: ${String(lift.blur)}, color: ${hex(lift.color)}, opacity: ${String(lift.opacity)}\n)`,
  ]);
}

function motionFile({ motion }: Contract): string {
  const { breathe } = motion;
  const easings = Object.entries(motion.easing);
  const named = easings.map(([name]) => `"${name}": .${swiftName(name)}`);
  const inSeconds = Object.fromEntries(
    Object.entries(motion.duration).map(([name, ms]) => [
      name,
      Number(seconds(ms)),
    ]),
  );
  return [
    numberTable(
      "/// How long a move takes, in seconds.\npublic enum MotionDuration",
      inSeconds,
    ),
    numberTable(
      "/// How far something moves as it comes or goes, in points.\npublic enum MotionTravel",
      motion.travel,
    ),
    block(
      "/// The dressing order's reveal, the one list whose rows come in turn.\npublic enum MotionStagger",
      [
        "/// Seconds between one row and the next.",
        `public static let step: Double = ${seconds(motion.stagger.step)}`,
        "/// Rows after this many come together.",
        `public static let maxItems = ${String(motion.stagger.maxItems)}`,
      ],
    ),
    block("public extension Curve", easings.map(
        ([name, [x1, y1, x2, y2]]) =>
          `static let ${swiftName(name)} = Curve(startX: ${String(x1)}, startY: ${String(y1)}, endX: ${String(x2)}, endY: ${String(y2)})`,
      )),
    block("public extension Curve", [
      `static let contract: [String: Curve] = [${named.join(", ")}]`,
    ]),
    block("public extension Breathe", [
      "/// Brackets only, and linear. Under Reduce Motion it holds at `highOpacity`.",
      `static let loop = Breathe(cycle: ${seconds(breathe.duration)}, highOpacity: ${String(breathe.from)}, lowOpacity: ${String(breathe.to)})`,
    ]),
  ].join("\n");
}

/**
 * A glyph, its path on more than one line when one would be too long. Swift
 * joins a line that ends in a backslash to the next.
 */
function glyphLine(name: string, d: string): string {
  const opening = `static let ${swiftName(name)} = Glyph(name: "${name}", path: `;
  const line = `${opening}"${d}")`;
  if (line.length < WIDTH) return line;
  const lines = d.match(/.{1,80}/gu) ?? [];
  return `${opening}"""\n${lines.join("\\\n")}\n""")`;
}

function iconsFile({ icons }: Contract): string {
  const names = Object.keys(icons);
  const groups = Array.from(
    new Set(Object.values(icons).map(({ group }) => group)),
    (group) =>
      block(
        `// ${group}\n\npublic extension Glyph`,
        Object.entries(icons)
          .filter(([, icon]) => icon.group === group)
          .map(([name, { d }]) => glyphLine(name, d)),
      ),
  );
  return [
    ...groups,
    block("public extension Glyph", [listOf("Glyph", names)]),
  ].join("\n");
}

function iosFile({ haptics, feed, iPadOnly }: Contract): string {
  const events = Object.entries(haptics).map(
    ([name, value]) =>
      `static let ${swiftName(name)} = HapticEvent(name: "${name}", feedback: .${value === "none" ? "silent" : value})`,
  );
  return [
    block("public extension HapticEvent", [
      ...events,
      "",
      listOf("HapticEvent", Object.keys(haptics)),
    ]),
    numberTable(
      "/// How the feed keeps itself fresh.\npublic enum FeedTiming",
      feed,
    ),
    block(
      "/// Widths for a wide screen. The iPhone app draws one column and reads none.\npublic enum IPadOnly",
      [
        numberTable("public enum Breakpoint", iPadOnly.breakpoint),
        numberTable("public enum Measure", iPadOnly.measure).trimEnd(),
      ],
    ),
  ].join("\n");
}

/**
 * The two colours iOS draws before or outside our views: the launch screen's
 * ground, and the accent of its own controls, which is ink (iOS-1 item 7a).
 */
const ASSET_ROLES = { AccentColor: "ink", LaunchBackground: "ground" };

function assetColor(color: string): object {
  const [red, green, blue] = [1, 3, 5].map(
    (at) => `0x${color.slice(at, at + 2).toUpperCase()}`,
  );
  return {
    "color-space": "srgb",
    components: { alpha: "1.000", blue, green, red },
  };
}

function assetText(contents: object): string {
  const info = { author: "xcode", version: 1 };
  return `${JSON.stringify({ ...contents, info }, undefined, 2)}\n`;
}

/**
 * The asset catalog's files, by their path in it.
 */
export function colorAssets(contract: unknown): ReadonlyMap<string, string> {
  const { palette } = contractSchema.parse(contract);
  const colors = Object.entries(ASSET_ROLES).map(([name, role]) => {
    const value = palette[role];
    if (value === undefined) throw new Error(`the palette has no ${role}`);
    const dark = [{ appearance: "luminosity", value: "dark" }];
    const contents = {
      colors: [
        { color: assetColor(value.light), idiom: "universal" },
        {
          appearances: dark,
          color: assetColor(value.dark),
          idiom: "universal",
        },
      ],
    };
    return [`${name}.colorset/Contents.json`, assetText(contents)] as const;
  });
  return new Map([["Contents.json", assetText({})], ...colors]);
}

/**
 * What a system bar draws: the four tabs, Log a run and the bell (iOS-1 items
 * 7a and 7b). Everywhere else an icon is drawn from its path.
 */
const BAR_GLYPHS = ["feed", "closet", "call", "profile", "add", "bell"];

/**
 * A glyph as an SVG at the size a bar draws it, with the web's line there.
 */
function glyphSvg(d: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#000000" stroke-width="1.75" stroke-linecap="square" stroke-linejoin="miter"><path d="${d}"/></svg>\n`;
}

/**
 * The image catalog's files, by their path in it.
 */
export function iconAssets(contract: unknown): ReadonlyMap<string, string> {
  const { icons } = contractSchema.parse(contract);
  const images = BAR_GLYPHS.flatMap((name) => {
    const glyph = icons[name];
    if (glyph === undefined) throw new Error(`the contract has no ${name}`);
    const contents = {
      images: [{ filename: `${name}.svg`, idiom: "universal" }],
      properties: {
        "preserves-vector-representation": true,
        "template-rendering-intent": "template",
      },
    };
    return [
      [`${name}.imageset/Contents.json`, assetText(contents)],
      [`${name}.imageset/${name}.svg`, glyphSvg(glyph.d)],
    ] as const;
  });
  return new Map([["Contents.json", assetText({})], ...images]);
}

/**
 * Every generated Swift file by its name.
 */
export function swiftFiles(contract: unknown): ReadonlyMap<string, string> {
  const parsed = contractSchema.parse(contract);
  const files = {
    Type: typeFile(parsed),
    Fonts: fontsFile(parsed),
    Space: numberTable(
      "/// The spacing scale, in points: `step4` is 16.\npublic enum Space",
      parsed.space,
      (name) => `step${name}`,
    ),
    Height: numberTable(
      "/// The least height of what is tapped, in points.\npublic enum Height",
      parsed.height,
    ),
    Radius: numberTable(
      "/// Corner radii, in points.\npublic enum Radius",
      parsed.radius,
    ),
    Elevation: elevationFile(parsed),
    Palette: paletteFile(parsed),
    Motion: motionFile(parsed),
    Icons: iconsFile(parsed),
    IOSContract: iosFile(parsed),
  };
  return new Map(
    Object.entries(files).map(([name, text]) => [
      `${name}.swift`,
      `${HEADER}\n${text}`,
    ]),
  );
}
