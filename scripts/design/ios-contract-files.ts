/**
 * The files the iOS design contract is made from, and the one it is
 * written to (DES-05, #1945; design 382).
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import { buildContract } from "./ios-contract";
import { parseT1 } from "./t1";

export const CONTRACT = "ios/DesignContract/contract.json";
export const PROVISIONAL = "ios/DesignContract/provisional.json";

const TOKENS = "design/tokens.js";
const MOTION = "design/motion.js";
const ICONS = "design/icons.js";
const THEME = "design/Theme.dc.html";
const IOS = "design/ios.js";

export function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * What each contract script under `root` exports. `design/` is untyped and
 * the typechecker does not read it, so what comes back is `unknown` until
 * `buildContract` has parsed it.
 *
 * Each path ends written out, so the Mutation shard picker can tell that
 * these load `design/` and no test helper (design 465, #2315).
 */
async function exportsOf(root: string): Promise<{
  readonly tokens: unknown;
  readonly motion: unknown;
  readonly icons: unknown;
  readonly ios: unknown;
}> {
  const at = pathToFileURL(path.resolve(root)).href;
  const loaded: readonly unknown[] = await Promise.all([
    import(/* @vite-ignore */ `${at}/design/tokens.js`),
    import(/* @vite-ignore */ `${at}/design/motion.js`),
    import(/* @vite-ignore */ `${at}/design/icons.js`),
    import(/* @vite-ignore */ `${at}/design/ios.js`),
  ]);
  const [tokens, motion, icons, ios] = loaded;
  return { tokens, motion, icons, ios };
}

/**
 * A file's SHA-256, as it is committed: a mutation run's copy of a script
 * has a `@ts-nocheck` line that Stryker added.
 */
function sha256(text: string): string {
  const committed = text.replaceAll(/\n?\/\/ @ts-nocheck\n/gu, "");
  return createHash("sha256").update(committed).digest("hex");
}

/**
 * The contract `design/` gives now, with the SHA-256 of each file it was
 * read from. `root` is the repo, or a copy of its inputs in a test.
 */
export async function readContract(
  root: string,
): Promise<Record<string, object | string>> {
  const text = (file: string): string =>
    readFileSync(path.join(root, file), "utf8");
  const inputs = [TOKENS, MOTION, ICONS, IOS, THEME, PROVISIONAL];
  return {
    generated: "Written by ios/scripts/design-gen. Do not edit.",
    inputs: Object.fromEntries(
      inputs.map((file) => [file, sha256(text(file))]),
    ),
    ...buildContract({
      ...(await exportsOf(root)),
      t1: parseT1(text(THEME)),
      provisional: readJson(path.join(root, PROVISIONAL)),
    }),
  };
}

export function contractText(contract: object): string {
  return `${JSON.stringify(contract, undefined, 2)}\n`;
}

/**
 * Where the generated Swift goes, from the repo's root.
 */
export const GENERATED =
  "ios/Packages/DialedDesignCore/Sources/DialedDesignCore/Generated";

/**
 * The glyphs the system draws in its own bars, as images it can tint.
 */
export const ICON_ASSETS = "ios/App/Resources/Icons.xcassets";

function filesIn(folder: string): readonly string[] {
  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) =>
      path.relative(folder, path.join(entry.parentPath, entry.name)),
    );
}

/**
 * The colours iOS itself draws with, which only an asset catalog can hold.
 */
export const COLOR_ASSETS = "ios/App/Resources/Colors.xcassets";

/**
 * Each generated file that is not what the contract gives now: changed,
 * missing, or in the folder with nothing that writes it.
 */
export function generatedDifferences(
  root: string,
  generated: string,
  expected: ReadonlyMap<string, string>,
): readonly string[] {
  const folder = path.join(root, generated);
  const names = new Set([...expected.keys(), ...filesIn(folder)]);
  return Array.from(names, (name) => {
    const text = expected.get(name);
    if (text === undefined) return `${name} is not generated: delete it`;
    const file = path.join(folder, name);
    return existsSync(file) && readFileSync(file, "utf8") === text
      ? undefined
      : `${name} is not what the contract gives`;
  }).filter((difference) => difference !== undefined);
}
