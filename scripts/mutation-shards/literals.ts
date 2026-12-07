/**
 * The paths a file's string literals name (design 360): where code or a
 * test reads a file at runtime rather than importing it. The literals
 * are read in `graph.ts`; the docs rule (`docs.ts`) and the selector
 * (`select.ts`, rule f) ask which files name a changed path.
 */
import nodePath from "node:path";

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
`../../docs/legal/terms.md?raw` is `docs/legal/terms.md`; `docs/x/` is
`docs/x`, and a template's `/docs/x/` after `${root}` is too. A literal
with no `/` names no path: a label, a word, a key.
*/
function pathOf(literal: string): string | undefined {
  if (!literal.includes("/") || GLOB_ONLY.test(literal)) return undefined;
  const query = literal.search(/[?#]/u);
  const parts = (query === -1 ? literal : literal.slice(0, query))
    .split("/")
    .filter((part) => part !== "");
  const start = parts.findIndex((part) => !LEADING.has(part));
  return start === -1 ? undefined : parts.slice(start).join("/");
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
  const named = new Map<string, string[]>();
  for (const [file, found] of literals) {
    for (const literal of found) {
      const path = pathOf(literal);
      if (path === undefined) continue;
      const namers = named.get(path);
      if (namers === undefined) named.set(path, [file]);
      else if (!namers.includes(file)) namers.push(file);
    }
  }
  return named;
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
