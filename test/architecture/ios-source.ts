/**
 * Reading `ios/` for the architecture tests about it (design 394,
 * TEST-04). Comments and strings are read as `source-text` reads them:
 * Swift's `//`, block comments and double quotes are TypeScript's.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const IOS = "ios";

const BUILD_OUTPUT = new Set([
  ".build",
  ".derived",
  ".swiftpm",
  "DerivedData",
  "xcuserdata",
]);

export interface Entry {
  readonly path: string;
  readonly directory: boolean;
}

export interface SourceFile {
  readonly path: string;
  readonly text: string;
}

export function isBuildOutput(name: string): boolean {
  return BUILD_OUTPUT.has(name) || name.endsWith(".xcodeproj");
}

/**
Everything under a folder but build output; nothing when it is not there.
*/
export function walk(directory: string): readonly Entry[] {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true })
    .filter((dirent) => !isBuildOutput(dirent.name))
    .flatMap((dirent) => {
      const entry = {
        path: path.join(directory, dirent.name),
        directory: dirent.isDirectory(),
      };
      return entry.directory ? [entry, ...walk(entry.path)] : entry;
    });
}

/**
Each `.swift` file under a folder, with its text.
*/
export function swiftFiles(directory: string): readonly SourceFile[] {
  return walk(directory)
    .filter((entry) => !entry.directory && entry.path.endsWith(".swift"))
    .map((entry) => ({
      path: entry.path,
      text: readFileSync(entry.path, "utf8"),
    }));
}

/**
A fixture file, for a rule's own tests.
*/
export function swift(text: string, file = "Planted.swift"): SourceFile {
  return { path: file, text };
}

/**
The cases of a Swift enum, as `ScreenID` and `CopyKey` declare them: one or more names after `case`, each with or without a raw value.
*/
export function enumCases(code: string): readonly string[] {
  return code
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^case [a-z]/u.test(line) && !line.includes(":"))
    .map((line) => line.slice("case ".length))
    .flatMap((names) => names.split(","))
    .map((name) => /^\s*(\w+)/u.exec(name)?.[1] ?? "");
}
