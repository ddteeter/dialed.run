/**
 * The iOS design contract is what `design/` says now (DES-05, #1945; design
 * 382), and the generator stops, naming the field, on a contract it cannot
 * read.
 */
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";
import { z } from "zod";

import {
  buildContract,
  contractDifferences,
  provisionalReport,
  type ContractSources,
} from "../../scripts/design/ios-contract";
import {
  CONTRACT,
  COLOR_ASSETS,
  contractText,
  GENERATED,
  generatedDifferences,
  ICON_ASSETS,
  PROVISIONAL,
  readContract,
  readJson,
} from "../../scripts/design/ios-contract-files";
import { colorAssets, iconAssets, swiftFiles } from "../../scripts/design/ios-swift";
import { GOLDEN_FOLDER } from "../../scripts/ios/golden-vectors";

const hues = z.object({ fill: z.string(), onFill: z.string(), text: z.string() });
const verdictsSchema = z.object({ verdictScale: z.array(hues) });
const paletteSchema = z.object({ palette: z.record(z.string(), z.unknown()) });

/**
 * A repo with only the generator's inputs, its `design/tokens.js` edited.
 */
function copyWithTokens(edit: (text: string) => string): string {
  const root = mkdtempSync(path.join(tmpdir(), "design-gen-"));
  writeFileSync(path.join(root, "package.json"), '{ "type": "module" }');
  for (const input of [
    "design/tokens.js",
    "design/motion.js",
    "design/icons.js",
    "design/ios.js",
    "design/Theme.dc.html",
    PROVISIONAL,
  ])
    cpSync(input, path.join(root, input));
  const edited = path.join(root, "design/tokens.js");
  const before = readFileSync(edited, "utf8");
  const after = edit(before);
  expect(after, "the edit changed nothing").not.toBe(before);
  writeFileSync(edited, after);
  return root;
}

const BREATHE = { duration: 900, from: 1, to: 0.35, easing: "linear" };

/**
 * The smallest sources the generator reads, each part replaceable.
 */
function sources(
  change: Partial<Record<"tokens" | "motion" | "ios" | "provisional", object>> & {
    t1?: ContractSources["t1"];
  } = {},
): ContractSources {
  const step = {
    family: "text",
    size: 15,
    lineHeight: 1.5,
    tracking: 0,
    transform: "none",
  };
  return {
    tokens: {
      TYPE: { body: step },
      MONO: { xs: { ...step, family: "mono", transform: "uppercase" } },
      WEIGHT: { regular: 400 },
      SPACE: { 1: 4 },
      HEIGHT: { target: 44 },
      RADIUS: { card: 12, sheet: 20 },
      BREAKPOINT: { wide: 720 },
      MEASURE: { panel: 390 },
      ELEVATION: {
        lift: { light: "0 8px 28px rgb(11 11 14 / 0.10)", dark: "none" },
      },
      ...change.tokens,
    },
    motion: {
      DURATION: { quick: 140 },
      EASING: { snap: "cubic-bezier(0.2, 0, 0, 1)" },
      TRAVEL: { frame: 8 },
      STAGGER: { step: 30 },
      LOOP: { breathe: BREATHE },
      ...change.motion,
    },
    icons: {
      ICONS: { feed: { group: "nav", keywords: "home", d: "M3 5h18" } },
      FOREIGN_MARK_PARTS: ["google-button"],
    },
    ios: {
      BOLD_TEXT: { text: { 400: 600 } },
      DYNAMIC_TYPE: {
        body: { relativeTo: "subheadline", largest: "accessibility5" },
        "mono-xs": { relativeTo: "caption2", largest: "accessibility5" },
      },
      ICON_SCALING: "with-adjacent-text",
      ACCESSIBILITY_LAYOUT: ["Chips wrap."],
      MONO_FLOOR: 11,
      NAVIGATION: { push: "push" },
      NAVIGATION_NOTES: [{ edge: "Signed in", type: "cut", note: "Swaps." }],
      HAPTICS: { verdictLock: "success" },
      FEED_STALE_MINUTES: 5,
      ...change.ios,
    },
    t1: change.t1 ?? [
      { role: "--ink", light: "#0b0b0e", dark: "#f4f3ef" },
      { role: "--dialed-text", light: "#00776a", dark: "#00e0c6" },
      { role: "--hiviz-text", light: "#f5ff3d", dark: "#f5ff3d" },
    ],
    provisional: { ...change.provisional },
  };
}

describe("the committed contract", () => {
  it("is what design/ says now", async () => {
    const generated = await readContract(".");
    expect(
      contractDifferences(readJson(CONTRACT), generated),
      "Run ios/scripts/design-gen.",
    ).toStrictEqual([]);
    expect(readFileSync(CONTRACT, "utf8")).toBe(contractText(generated));
  });

  it("names the value when a token moves", async () => {
    const root = copyWithTokens((text) =>
      text.replace("card: 12,", "card: 14,"),
    );
    const differences = contractDifferences(
      readJson(CONTRACT),
      await readContract(root),
    );
    expect(differences).toContain(
      "radius.card: committed 12, design/ says 14",
    );
    // The file's own hash moved with it, and nothing else did.
    expect(differences).toHaveLength(2);
  });

  it("gives a mutation run's copy of a script the committed SHA-256", async () => {
    // Stryker puts the line under the comment a file opens with, if it has one.
    const root = copyWithTokens(
      (text) =>
        `// @ts-nocheck\n${text.replace("*/\n", "*/\n// @ts-nocheck\n\n")}`,
    );
    expect(
      contractDifferences(readJson(CONTRACT), await readContract(root)),
    ).toStrictEqual([]);
  });

  it("agrees with what the Theme board says in words", () => {
    // The two roles T1 has no row for, and the cell its own note overrules.
    const theme = readFileSync("design/Theme.dc.html", "utf8");
    expect(theme).toContain("Teal as a surface is #00E0C6 on both.");
    expect(theme).toContain("Never text on paper; there it is --ink.");
    expect(readJson(CONTRACT)).toMatchObject({
      palette: {
        teal: { light: "#00e0c6", dark: "#00e0c6" },
        "accent-ink": { light: "#0b0b0e", dark: "#0b0b0e" },
        "hiviz-text": { light: "#0b0b0e", dark: "#f5ff3d" },
      },
    });
  });
});

/**
 * The committed contract with some of it changed.
 */
function contractWith(changes: object): object {
  return Object.assign({}, readJson(CONTRACT), changes);
}

describe("the generated Swift", () => {
  it("is what the contract gives", () => {
    const swift = swiftFiles(readJson(CONTRACT));
    expect(
      generatedDifferences(".", GENERATED, swift),
      "Run ios/scripts/design-gen.",
    ).toStrictEqual([]);
  });

  it("names a file edited by hand, one missing and one nothing writes", () => {
    const root = mkdtempSync(path.join(tmpdir(), "design-swift-"));
    const folder = path.join(root, GENERATED);
    mkdirSync(folder, { recursive: true });
    cpSync(GENERATED, folder, { recursive: true });
    writeFileSync(path.join(folder, "Space.swift"), "public enum Space {}\n");
    writeFileSync(path.join(folder, "Extra.swift"), "");
    rmSync(path.join(folder, "Type.swift"));
    const swift = swiftFiles(readJson(CONTRACT));
    expect(new Set(generatedDifferences(root, GENERATED, swift))).toStrictEqual(
      new Set([
        "Extra.swift is not generated: delete it",
        "Space.swift is not what the contract gives",
        "Type.swift is not what the contract gives",
      ]),
    );
  });

  it("has the app's launch and accent colours as the contract gives them", () => {
    const assets = colorAssets(readJson(CONTRACT));
    expect(generatedDifferences(".", COLOR_ASSETS, assets)).toStrictEqual([]);
    // The launch screen is `--ground`, #F4F3EF, and a wrong value is no
    // build error, so the format is pinned once by hand.
    expect(assets.get("LaunchBackground.colorset/Contents.json")).toContain(
      `"blue": "0xEF",
          "green": "0xF3",
          "red": "0xF4"`,
    );
    expect(() => colorAssets(contractWith({ palette: {} }))).toThrow(
      "the palette has no ink",
    );
  });

  it("has the bars' glyphs as images the system can tint", () => {
    const assets = iconAssets(readJson(CONTRACT));
    expect(generatedDifferences(".", ICON_ASSETS, assets)).toStrictEqual([]);
    expect(assets.get("call.imageset/call.svg")).toContain('stroke="#000000"');
    expect(assets.get("call.imageset/Contents.json")).toContain(
      '"template-rendering-intent": "template"',
    );
    expect(() => iconAssets(contractWith({ icons: {} }))).toThrow(
      "the contract has no feed",
    );
  });

  it("stops on a step with no text size to grow with", () => {
    const contract = readJson(CONTRACT);
    expect(() =>
      swiftFiles(Object.assign({}, contract, { dynamicType: {} })),
    ).toThrow("dynamicType has no display");
  });

  it("stops on a weight no font file draws", () => {
    const weight = { resting: {}, boldText: { text: { 400: 500 } } };
    const contract = Object.assign({}, readJson(CONTRACT), { weight });
    expect(() => swiftFiles(contract)).toThrow("no font file draws text at 500");
  });
});

describe("the verdict's hues", () => {
  it("are roles the contract has", () => {
    // The Swift for a verdict names its roles as text, so nothing there
    // would notice a role that is not in the palette (design 381).
    const { verdictScale } = verdictsSchema.parse(
      readJson(path.join(GOLDEN_FOLDER, "verdicts.json")),
    );
    const { palette } = paletteSchema.parse(readJson(CONTRACT));
    const named = verdictScale.flatMap(({ fill, onFill, text }) => [
      fill,
      onFill,
      text,
    ]);
    expect(Object.keys(palette)).toEqual(expect.arrayContaining(named));
    expect(named).toHaveLength(15);
  });
});

describe("buildContract", () => {
  it("reads each contract into numbers the app can use", () => {
    expect(buildContract(sources())).toStrictEqual({
      type: {
        body: {
          family: "text",
          size: 15,
          lineHeight: 1.5,
          tracking: 0,
          uppercase: false,
        },
      },
      mono: {
        xs: {
          family: "mono",
          size: 15,
          lineHeight: 1.5,
          tracking: 0,
          uppercase: true,
        },
      },
      weight: { resting: { regular: 400 }, boldText: { text: { 400: 600 } } },
      dynamicType: {
        body: { relativeTo: "subheadline", largest: "accessibility5" },
        "mono-xs": { relativeTo: "caption2", largest: "accessibility5" },
      },
      monoFloor: { size: 11 },
      space: { 1: 4 },
      height: { target: 44 },
      radius: { card: 12 },
      elevation: {
        lift: { x: 0, y: 8, blur: 28, color: "#0b0b0e", opacity: 0.1 },
      },
      palette: {
        ink: { light: "#0b0b0e", dark: "#f4f3ef" },
        "dialed-text": { light: "#00776a", dark: "#00e0c6" },
        "hiviz-text": { light: "#0b0b0e", dark: "#f5ff3d" },
        teal: { light: "#00e0c6", dark: "#00e0c6" },
        "accent-ink": { light: "#0b0b0e", dark: "#0b0b0e" },
      },
      motion: {
        duration: { quick: 140 },
        easing: { snap: [0.2, 0, 0, 1] },
        travel: { frame: 8 },
        stagger: { step: 30 },
        breathe: BREATHE,
      },
      icons: { feed: { group: "nav", d: "M3 5h18" } },
      foreignMarks: ["google-button"],
      navigation: { push: "push" },
      haptics: { verdictLock: "success" },
      feed: { staleMinutes: 5 },
      iPadOnly: { breakpoint: { wide: 720 }, measure: { panel: 390 } },
    });
  });

  it.each([
    {
      what: "a weight with no Bold Text cut",
      change: { tokens: { WEIGHT: { regular: 400, bold: 700 } } },
      error: "BOLD_TEXT has no cut for weight 700",
    },
    {
      what: "a text size for a step the contract dropped",
      change: { tokens: { MONO: {} } },
      error: "DYNAMIC_TYPE: missing [], not in the contract [mono-xs]",
    },
    {
      what: "a Bold Text map from a weight that does not exist",
      change: { ios: { BOLD_TEXT: { text: { 400: 600, 500: 600 } } } },
      error: "BOLD_TEXT.text starts from 500, which WEIGHT does not have",
    },
    {
      what: "an iOS ruling it does not read yet",
      change: { ios: { DETENTS: { panel: "large" } } },
      error: "DETENTS",
    },
    {
      what: "another rule for how an icon grows",
      change: { ios: { ICON_SCALING: "fixed" } },
      error: "with-adjacent-text",
    },
    {
      what: "a motion contract with no breathe loop",
      change: { motion: { LOOP: {} } },
      error: "breathe",
    },
    {
      what: "a curve that is not a cubic-bezier",
      change: { motion: { EASING: { snap: "ease-out" } } },
      error: "EASING.snap is not a cubic-bezier: ease-out",
    },
    {
      what: "a curve with a point missing",
      change: { motion: { EASING: { snap: "cubic-bezier(0.2, 0, 0)" } } },
      error: "EASING.snap is not a cubic-bezier",
    },
    {
      what: "a curve with a point that is not a number",
      change: { motion: { EASING: { snap: "cubic-bezier(0.2, 0, x, 1)" } } },
      error: "EASING.snap is not a cubic-bezier",
    },
    {
      what: "a lift that is not a shadow",
      change: {
        tokens: { ELEVATION: { lift: { light: "none", dark: "none" } } },
      },
      error: "ELEVATION.lift.light is not a shadow: none",
    },
    {
      what: "no ink row",
      change: { t1: [] },
      error: "T1 has no --ink row",
    },
    {
      what: "a guess it does not read",
      change: { provisional: { detents: { item: "iOS-2", value: "large" } } },
      error: "detents",
    },
  ])("stops on $what", ({ change, error }) => {
    expect(() => buildContract(sources(change))).toThrow(error);
  });
});

describe("contractDifferences", () => {
  it("names a value that moved, came or went, and nothing else", () => {
    expect(
      contractDifferences(
        { a: { b: 1, gone: true }, same: ["x"] },
        { a: { b: 2 }, same: ["x"], came: "y" },
      ),
    ).toStrictEqual([
      "a.b: committed 1, design/ says 2",
      "a.gone: committed true, design/ says nothing",
      'came: committed nothing, design/ says "y"',
    ]);
  });
});

describe("provisionalReport", () => {
  it("lists every guess with the item that asks for it", () => {
    expect(
      provisionalReport({
        haptics: { item: "item 7", value: { runLogged: "success" } },
      }),
    ).toStrictEqual(['haptics (item 7): {"runLogged":"success"}']);
    expect(provisionalReport(readJson(PROVISIONAL))).toStrictEqual([]);
  });
});
