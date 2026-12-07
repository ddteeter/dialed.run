/**
 * Whether a PR changes only docs that nothing reads, so it runs no
 * Mutation shard (design 360). Asked of the PR's own diff, before
 * `select.ts` adds main's changes since its reports and keeps the shards
 * with no report: those are main's, and main's push run measures them.
 *
 * A file can change a mutant's result only if code or a test reads it:
 * by an import, which the graph holds (`?raw` included), or through a
 * path a string literal names. A doc neither reaches is read by nothing.
 * A path assembled from pieces at runtime is not seen; main's run is the
 * backstop for it.
 *
 * Pure: the changes, the graph and the literals in, the answer out. The
 * literals are read in `graph.ts`.
 */
import nodePath from "node:path";

import type { Change, Graph } from "./select";

/**
`docs/**`, and a `*.md` outside `src/` and `test/`. Not `design/`, the
archive: tests read its tokens and boards.
*/
const DOC = /^(?:docs\/|(?!src\/|test\/|design\/)[^"]*\.md$)/u;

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
Whether a literal names `file`: the file itself, a folder above it, or a
glob that matches it.
*/
function isNamedBy(path: string, file: string): boolean {
  return (
    file === path ||
    file.startsWith(`${path}/`) ||
    nodePath.matchesGlob(file, path)
  );
}

function importedFiles(graph: Graph): Set<string> {
  return new Set([...graph.imports].flatMap(([, files]) => files));
}

export function isDocsOnly(
  changes: readonly Change[],
  graph: Graph,
  literals: Iterable<string>,
): boolean {
  if (changes.length === 0) return false;
  const imported = importedFiles(graph);
  const paths = [...literals].flatMap((literal) => pathOf(literal) ?? []);
  return changes.every(
    ({ path: file }) =>
      DOC.test(file) &&
      !imported.has(file) &&
      paths.every((path) => !isNamedBy(path, file)),
  );
}
