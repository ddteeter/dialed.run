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
import type ts from "typescript";

import { eachNode, typedRule, type Report } from "./typed.ts";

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

/**
 * One file's opt-outs for a marker: `covers` says whether a node carries
 * one, and remembers that the rule leaned on it.
 */
export interface OptOuts {
  readonly covers: (node: ts.Node) => boolean;
}

/**
What a rule with an opt-out is made of.
*/
interface OptOutRule {
  /**
  The rule's name, as `dialed/<name>`.
  */
  readonly name: string;
  readonly marker: string;
  readonly description: string;
  /**
  The rule's own messages, by id.
  */
  readonly messages: Readonly<Record<string, string>>;
  /**
   * The opt-out's two messages, in the rule's words: what a reason says,
   * and what an opt-out the rule never leaned on sits before ("nothing
   * the rule checks") and belongs before ("the write").
   */
  readonly optOut: {
    readonly says: string;
    readonly nothing: string;
    readonly site: string;
  };
  /**
   * Set up once for a file, then called with each of its nodes in the
   * file's order.
   */
  readonly visitor: (
    program: ts.Program,
    sourceFile: ts.SourceFile,
  ) => (node: ts.Node, report: Report, optOuts: OptOuts) => void;
}

/**
 * A typed rule with an opt-out. The file's nodes go to the rule's
 * visitor with its opt-outs to lean on; the ones it never leaned on, or
 * whose reason is too short, are reported after it.
 */
export function optOutRule(rule: OptOutRule): Rule.RuleModule {
  const { marker, optOut } = rule;
  const meta: Rule.RuleMetaData = {
    type: "problem",
    docs: { description: rule.description },
    schema: [],
    messages: {
      noTypes: `dialed/${rule.name} needs type information: run it with typed linting.`,
      ...rule.messages,
      shortReason: `A \`${marker}\` opt-out gives its reason after \`--\`, in at least {{min}} characters: ${optOut.says}.`,
      unused: `This \`${marker}\` opt-out is on the line before ${optOut.nothing}. Remove it, or move it to the line before ${optOut.site}.`,
    },
  };
  return typedRule(meta, (context, program, sourceFile, report) => {
    const used = new Map<number, string>();
    const optOuts: OptOuts = {
      covers(node) {
        const found = optOutAbove(marker, node);
        if (found !== undefined) used.set(found.line, found.reason);
        return found !== undefined;
      },
    };
    const visit = rule.visitor(program, sourceFile);
    eachNode(sourceFile, (node) => {
      visit(node, report, optOuts);
    });
    reportMarkers(context, sourceFile, marker, used);
  });
}
