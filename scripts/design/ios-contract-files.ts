/**
 * The files the iOS design contract is made from, and the one it is
 * written to (DES-05, #1945; design 382).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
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
/**
 * Design's file for iOS-only values, once round iOS-1 is imported.
 */
const IOS = "design/ios.js";

export function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf8"));
}

/**
 * A contract file's exports. `design/` is untyped and the typechecker does
 * not read it, so what comes back is `unknown` until `buildContract` has
 * parsed it.
 */
async function exportsOf(root: string, file: string): Promise<unknown> {
  const url = pathToFileURL(path.resolve(root, file)).href;
  const loaded: unknown = await import(/* @vite-ignore */ url);
  return loaded;
}

/**
 * The contract `design/` gives now, with the SHA-256 of each file it was
 * read from. `root` is the repo, or a copy of its inputs in a test.
 */
export async function readContract(
  root: string,
): Promise<Record<string, object | string>> {
  if (existsSync(path.join(root, IOS)))
    throw new Error(
      `${IOS} is here: read its values in scripts/design/ios-contract.ts, and take what it rules out of ${PROVISIONAL}`,
    );
  const text = (file: string): string =>
    readFileSync(path.join(root, file), "utf8");
  const inputs = [TOKENS, MOTION, ICONS, THEME, PROVISIONAL];
  return {
    generated: "Written by ios/scripts/design-gen. Do not edit.",
    inputs: Object.fromEntries(
      inputs.map((file) => [
        file,
        createHash("sha256").update(text(file)).digest("hex"),
      ]),
    ),
    ...buildContract({
      tokens: await exportsOf(root, TOKENS),
      motion: await exportsOf(root, MOTION),
      icons: await exportsOf(root, ICONS),
      t1: parseT1(text(THEME)),
      provisional: readJson(path.join(root, PROVISIONAL)),
    }),
  };
}

export function contractText(contract: object): string {
  return `${JSON.stringify(contract, undefined, 2)}\n`;
}
