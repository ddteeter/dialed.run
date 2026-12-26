/**
 * The paths a file's string literals name (design 360): where code or a
 * test reads a file at runtime rather than importing it. The literals
 * are read in `graph.ts`; the docs rule (`docs.ts`) and the selector
 * (`select.ts`, rule f) ask which files name a changed path.
 */
import nodePath from "node:path";

import { reversed } from "../lib/reach";

/**
Only glob syntax, such as the `**` and `/` a glob is built from: a
fragment, not a path, so it anchors no folder.
*/
const GLOB_ONLY = /^[*?/]*$/u;

/**
The segments a relative path opens with: `./`, `../`.
*/
const LEADING = new Set([".", ".."]);

/**
A character only a glob gives meaning to.
*/
const GLOB = /[*?[\]{}]/u;

/**
The first character a glob does not match as itself.
*/
const GLOB_START = /[*?[\]{}()!+@\\]/u;

/**
Whether a glob matches a file. A file that does not open with what the glob
opens with, before its first special character, cannot match it, and is told
so without compiling the glob: the selector asks this hundreds of thousands
of times.
*/
export function doesGlobMatch(file: string, glob: string): boolean {
  const start = glob.search(GLOB_START);
  const opening = start === -1 ? glob : glob.slice(0, start);
  return file.startsWith(opening) && nodePath.matchesGlob(file, glob);
}

/**
A literal without its query or fragment.
*/
function relativePart(literal: string): string {
  const query = literal.search(/[?#]/u);
  return query === -1 ? literal : literal.slice(0, query);
}

/**
`../../docs/legal/terms.md?raw` is `docs/legal/terms.md`; `docs/x/` is
`docs/x`, and a template's `/docs/x/` after `${root}` is too. A literal
with no `/` names no path: a label, a word, a key.
*/
function pathOf(literal: string): string | undefined {
  if (!literal.includes("/") || GLOB_ONLY.test(literal)) return undefined;
  const parts = relativePart(literal)
    .split("/")
    .filter((part) => part !== "");
  const start = parts.findIndex((part) => !LEADING.has(part));
  return start === -1 ? undefined : parts.slice(start).join("/");
}

/**
What a literal in `from` can name: its path as `pathOf` reads it, and one
that opens with `./` or `../` also from the folder `from` is in, which is
what `new URL("./rows.ts", import.meta.url)` reads.
*/
function pathsOf(literal: string, from: string): string[] {
  const path = pathOf(literal);
  if (path === undefined) return [];
  return /^\.{1,2}\//u.test(literal)
    ? [path, fromFolderOf(from, relativePart(literal))]
    : [path];
}

/**
A relative path from the folder `from` is in, with no `/` at its end.
*/
function fromFolderOf(from: string, relative: string): string {
  return nodePath.join(nodePath.dirname(from), relative).replace(/\/$/u, "");
}

/**
Each file's literals, by file, as `graph.ts` reads them.
*/
export type Literals = ReadonlyMap<string, readonly string[]>;

/**
Each path the literals name, with the files that name it, and the paths
among them that are globs: built once, then asked of every changed file and
of every file on the way from a helper to its tests.
*/
export interface Named {
  readonly namers: ReadonlyMap<string, readonly string[]>;
  readonly globs: readonly string[];
}

export function namedPaths(literals: Literals): Named {
  const namers = reversed(
    [...literals].map(([file, found]) => [file, pathsIn(file, found)] as const),
  );
  const globs: string[] = [];
  for (const path of namers.keys()) {
    if (GLOB.test(path)) globs.push(path);
  }
  return { namers, globs };
}

/**
The distinct paths a file's literals name.
*/
function pathsIn(file: string, found: readonly string[]): Set<string> {
  return new Set(found.flatMap((literal) => pathsOf(literal, file)));
}

/**
A path and every folder above it: `a/b/c.ts` is `a`, `a/b` and itself.
*/
function withFolders(file: string): string[] {
  const parts = file.split("/");
  return parts.map((_, index) => parts.slice(0, index + 1).join("/"));
}

/**
The files with a literal that names `file`: the file itself, a folder above
it, or a glob that matches it.
*/
export function filesNaming(file: string, named: Named): string[] {
  const paths = [
    ...withFolders(file),
    ...named.globs.filter((glob) => doesGlobMatch(file, glob)),
  ];
  return [...new Set(paths.flatMap((path) => named.namers.get(path) ?? []))];
}
