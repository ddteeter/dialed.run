/**
 * The opt-out the `dialed/*` rules share: a `//` comment on the line
 * before a site, naming the rule, then `--` and a reason,
 *
 *     // <marker> -- <reason, MIN_REASON characters or more>
 *
 * carried on over more `//` lines if it is long. Among JSX children,
 * where a `//` line would be text, it is a comment child instead:
 * `{/* <marker> -- <reason> *\/}`. A marker the rule never
 * leaned on is reported, so a reason cannot outlive its site.
 */
import type { Rule } from "eslint";
import ts from "typescript";

/**
The shortest reason an opt-out may give, as `fallow-ignore`'s is.
*/
export const MIN_REASON = 20;

/**
An opt-out: the file and line its marker is on, from 0, and its reason.
*/
export interface OptOut {
  readonly sourceFile: ts.SourceFile;
  readonly line: number;
  readonly reason: string;
}

const linesCache = new WeakMap<ts.SourceFile, readonly string[]>();

function linesOf(sourceFile: ts.SourceFile): readonly string[] {
  const cached = linesCache.get(sourceFile);
  if (cached !== undefined) return cached;
  const lines = sourceFile.text.split("\n");
  linesCache.set(sourceFile, lines);
  return lines;
}

/**
 * What a line says if it is a `//` comment and nothing else, or the `?`
 * or `:` of a conditional and then one, where prettier puts the comment
 * on a branch: `? // batch-unguarded -- …`. Or a JSX comment child alone
 * on its line: `{/* measures-door -- … *\/}`.
 */
function commentOn(line: string | undefined): string | undefined {
  const trimmed = line?.trim().replace(/^[?:]\s*/u, "") ?? "";
  return trimmed.startsWith("//")
    ? trimmed.slice(2).trim()
    : /^\{\/\*(.*)\*\/\}$/u.exec(trimmed)?.[1]?.trim();
}

/**
 * The opt-out on the lines before a node: the marker, then any `//` lines
 * that carry its reason on, with nothing else between them and the node.
 */
export function optOutAbove(marker: string, node: ts.Node): OptOut | undefined {
  const sourceFile = node.getSourceFile();
  const lines = linesOf(sourceFile);
  const start = node.getStart(sourceFile);
  const { line } = sourceFile.getLineAndCharacterOfPosition(start);
  const reason: string[] = [];
  for (let index = line - 1; index >= 0; index -= 1) {
    const text = commentOn(lines[index]);
    if (text === undefined) return undefined;
    if (text.startsWith(marker)) {
      reason.unshift(text.slice(marker.length).replace(/^\s*--/u, ""));
      return { sourceFile, line: index, reason: reason.join(" ").trim() };
    }
    reason.unshift(text);
  }
  return undefined;
}

/**
Every line of a file that starts an opt-out.
*/
export function markerLines(
  marker: string,
  sourceFile: ts.SourceFile,
): readonly number[] {
  const marked: number[] = [];
  for (const [index, line] of linesOf(sourceFile).entries()) {
    if (commentOn(line)?.startsWith(marker) === true) marked.push(index);
  }
  return marked;
}

/**
 * Reports the markers of a file: one the rule never leaned on as
 * `unused`, and one whose reason is under `MIN_REASON` as `shortReason`.
 * `used` maps each marker line the rule leaned on to its reason.
 */
export function reportMarkers(
  context: Rule.RuleContext,
  sourceFile: ts.SourceFile,
  marker: string,
  used: ReadonlyMap<number, string>,
): void {
  for (const line of markerLines(marker, sourceFile)) {
    const reason = used.get(line);
    if (reason !== undefined && reason.length >= MIN_REASON) continue;
    const start = sourceFile.getPositionOfLineAndCharacter(line, 0);
    const length = linesOf(sourceFile)[line]?.length ?? 0;
    context.report({
      loc: {
        start: context.sourceCode.getLocFromIndex(start),
        end: context.sourceCode.getLocFromIndex(start + length),
      },
      messageId: reason === undefined ? "unused" : "shortReason",
      data: { min: String(MIN_REASON) },
    });
  }
}
