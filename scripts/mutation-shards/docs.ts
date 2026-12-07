/**
 * Whether a PR changes only docs that nothing reads, so it runs no
 * Mutation shard (design 360). Asked of the PR's own diff before the
 * selector, so a shard with no report to read does not run for a doc.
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
import { filesNaming, type Named } from "./literals";
import type { Change, Graph } from "./select";

/**
`docs/**`, and a `*.md` outside `src/` and `test/`. Not `design/`, the
archive: tests read its tokens and boards.
*/
const DOC = /^(?:docs\/|(?!src\/|test\/|design\/)[^"]*\.md$)/u;

function importedFiles(graph: Graph): Set<string> {
  return new Set([...graph.imports].flatMap(([, files]) => files));
}

export function isDocsOnly(
  changes: readonly Change[],
  graph: Graph,
  named: Named,
): boolean {
  if (changes.length === 0) return false;
  const imported = importedFiles(graph);
  return changes.every(
    ({ path: file }) =>
      DOC.test(file) &&
      !imported.has(file) &&
      filesNaming(file, named).length === 0,
  );
}
