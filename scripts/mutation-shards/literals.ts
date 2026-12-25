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
    ? [path, nodePath.join(nodePath.dirname(from), relativePart(literal))]
    : [path];
}

/**
Whether a named path names `file`: the file itself, a folder above it,
or a glob that matches it.
*/
function isNamedBy(path: string, file: string): boolean {
  return (
    file === path ||
    file.startsWith(`${path}/`) ||
    (GLOB.test(path) && nodePath.matchesGlob(file, path))
  );
}

/**
Each file's literals, by file, as `graph.ts` reads them.
*/
export type Literals = ReadonlyMap<string, readonly string[]>;

/**
Each path the literals name, with the files that name it: built once,
then asked of every changed file.
*/
export type Named = ReadonlyMap<string, readonly string[]>;

export function namedPaths(literals: Literals): Named {
  return reversed(
    [...literals].map(([file, found]) => [file, pathsIn(file, found)] as const),
  );
}

/**
The distinct paths a file's literals name.
*/
function pathsIn(file: string, found: readonly string[]): Set<string> {
  return new Set(found.flatMap((literal) => pathsOf(literal, file)));
}

/**
The files with a literal that names `file`.
*/
export function filesNaming(file: string, named: Named): string[] {
  const namers = new Set<string>();
  for (const [path, files] of named) {
    if (!isNamedBy(path, file)) continue;
    for (const namer of files) namers.add(namer);
  }
  return [...namers];
}
