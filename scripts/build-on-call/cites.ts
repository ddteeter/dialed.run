/**
 * A flow's story names, above each step, what the step was read from
 * (`scripts/diagrams/anchors.ts`):
 *
 *     // source: <path> <symbol>[, <symbol>…] [(<note>)][; <path> …]
 *
 * and a test fails a symbol its file no longer holds. A constant that
 * becomes a function takes a new name, so a cite of a file that declared
 * or used it is given the new one. A note in parentheses is prose and
 * stays as it is written.
 *
 * Pure: the story's text and the new names in, the story's text out.
 */
import type ts from "typescript";

import type { Change } from "./plan";

/**
Each file's renamed constants: the old name to the new one.
*/
export type Renames = ReadonlyMap<string, ReadonlyMap<string, string>>;

/**
 * The new names by file: the file that declares the constant and every
 * file that uses it, since a story may cite either. `pathOf` gives a file
 * the path a story writes.
 */
export function renamesOf(
  changes: readonly Change[],
  pathOf: (file: ts.SourceFile) => string,
): Renames {
  const renames = new Map<string, Map<string, string>>();
  for (const { declaration, name, builder, uses } of changes) {
    if (builder === name) continue;
    for (const node of [declaration, ...uses]) {
      const path = pathOf(node.getSourceFile());
      const ofFile = renames.get(path) ?? new Map<string, string>();
      ofFile.set(name, builder);
      renames.set(path, ofFile);
    }
  }
  return renames;
}

const SOURCE = /^(\s*\/\/ source:)(.*)$/u;
const PIECE = /[();]|[^\s();,]+|[\s,]+/gu;
const WORD = /^[^\s();,]/u;

/**
`LABELS.title` is renamed by its first part: the rest is read from it.
*/
function renamed(symbol: string, names: ReadonlyMap<string, string>): string {
  const [first = "", ...rest] = symbol.split(".");
  return [names.get(first) ?? first, ...rest].join(".");
}

/**
 * One comment's cites, each symbol renamed. A cite starts with its path,
 * its symbols end where its note opens, and it ends at a `;` no
 * parenthesis holds.
 */
function renameComment(comment: string, renames: Renames): string {
  let depth = 0;
  let path: string | undefined;
  let out = "";
  for (const [piece] of comment.matchAll(PIECE)) {
    if (piece === "(") depth += 1;
    else if (piece === ")") depth -= 1;
    else if (piece === ";" && depth === 0) path = undefined;
    const isWord = depth === 0 && WORD.test(piece);
    const names = path === undefined ? undefined : renames.get(path);
    out += isWord && names !== undefined ? renamed(piece, names) : piece;
    if (isWord) path ??= piece;
    else if (piece === "(") path = "";
  }
  return out;
}

/**
 * A story file's text with each source comment's symbols renamed. Every
 * other line comes back as it was.
 */
export function renameCites(text: string, renames: Renames): string {
  return text
    .split("\n")
    .map((line) => {
      const [, lead, comment] = SOURCE.exec(line) ?? [];
      return lead === undefined || comment === undefined
        ? line
        : `${lead}${renameComment(comment, renames)}`;
    })
    .join("\n");
}
