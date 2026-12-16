/**
 * The text edits a plan makes (design 373): each declaration becomes a
 * function, and each use calls it.
 *
 * Every edit is small and placed by the syntax tree, so two never
 * overlap: a declaration keeps its initializer's text and only its head
 * and tail change, which leaves the uses inside that initializer to
 * their own edits. `applyEdits` refuses an overlap rather than guess.
 */
import ts from "typescript";

import { unwrap } from "../../eslint/typed";

import type { Change } from "./plan";
import { queryOf, roleOf, type Use } from "./uses";

export interface Edit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}

/**
 * The variable names `eslint.config.js` reads Tailwind classes from. A
 * function's `return "…"` is in no lint's sight, so a class string keeps
 * a variable of its own inside the function.
 */
const CLASS_NAME = /(?:CLASS(?:ES)?|[Cc]lass(?:es)?)$/u;

function isScalarAssertion(
  expression: ts.Expression,
): expression is ts.AsExpression {
  return (
    ts.isAsExpression(expression) &&
    expression.type.getText() === "const" &&
    !ts.isArrayLiteralExpression(unwrap(expression.expression)) &&
    !ts.isObjectLiteralExpression(unwrap(expression.expression))
  );
}

function literalType(expression: ts.Expression): string | undefined {
  const at = unwrap(expression);
  return ts.isStringLiteral(at) || ts.isNoSubstitutionTemplateLiteral(at)
    ? JSON.stringify(at.text)
    : undefined;
}

/**
 * Whether a use takes any string, so the function's widened return type
 * serves it: every use but a `typeof`, a shorthand property, and a place
 * whose expected type a plain string does not fit.
 */
function doesTakeAnyString(checker: ts.TypeChecker, use: Use): boolean {
  if (!ts.isIdentifier(use)) return true;
  if (roleOf(use) !== "value") return false;
  const parent = use.parent;
  const expression =
    ts.isPropertyAccessExpression(parent) && parent.name === use ? parent : use;
  const expected = checker.getContextualType(expression);
  return (
    expected === undefined ||
    checker.isTypeAssignableTo(checker.getStringType(), expected)
  );
}

/**
 * The literal return type an unannotated constant's function declares
 * where a use needs it, since a function that returns one string literal
 * is inferred to return `string`. An annotation is left where it stands,
 * and becomes the return type.
 */
function literalReturnOf(checker: ts.TypeChecker, change: Change): string {
  const { type, initializer } = change.declaration;
  if (type !== undefined || initializer === undefined) return "";
  const literal = literalType(
    isScalarAssertion(initializer) ? initializer.expression : initializer,
  );
  if (literal === undefined) return "";
  const isNeeded =
    isScalarAssertion(initializer) ||
    change.uses.some((use) => !doesTakeAnyString(checker, use));
  return isNeeded ? `: ${literal}` : "";
}

/**
 * Whether trivia before a node holds a line break. `return` followed by
 * one returns nothing, so such a value is wrapped in parentheses.
 */
function doesStartOnANewLine(node: ts.Node): boolean {
  return node
    .getSourceFile()
    .text.slice(node.getFullStart(), node.getStart())
    .includes("\n");
}

/**
 * `const NAME: T = value;` becomes `function name(): T { return value; }`.
 * The annotation and the value are not rewritten here, only what stands
 * around them, so a use inside either gets its own edit.
 *
 * A class string keeps a variable for the Tailwind lint to read:
 * `function name() { const classes: T = value; return classes; }`.
 */
function valueEdits(checker: ts.TypeChecker, change: Change): Edit[] {
  const { declaration, builder } = change;
  const initializer = declaration.initializer;
  if (initializer === undefined) return [];
  const statement = declaration.parent.parent;
  const value = isScalarAssertion(initializer)
    ? initializer.expression
    : initializer;
  const opening = `function ${builder}()${literalReturnOf(checker, change)}`;
  const start = declaration.parent.getStart();
  const nameEnd = declaration.name.end;
  if (CLASS_NAME.test(change.name) && !/\bclasses\b/u.test(value.getText())) {
    return [
      { start, end: nameEnd, text: `${opening} {\n  const classes` },
      { start: value.end, end: statement.end, text: ";\n  return classes;\n}" },
    ];
  }
  const [open, close] = doesStartOnANewLine(value) ? ["(", ")"] : ["", ""];
  const body = { end: value.getFullStart(), text: ` {\n  return ${open}` };
  const head: Edit[] =
    declaration.type === undefined
      ? [{ start, end: body.end, text: `${opening}${body.text}` }]
      : [
          { start, end: nameEnd, text: opening },
          { start: declaration.type.end, ...body },
        ];
  return [
    ...head,
    { start: value.end, end: statement.end, text: `${close};\n}` },
  ];
}

function hasAsync(fn: ts.ArrowFunction | ts.FunctionExpression): boolean {
  return (ts.getModifiers(fn) ?? []).some(
    (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
  );
}

function functionEdits(change: Change): Edit[] {
  const { declaration, builder } = change;
  const statement = declaration.parent.parent;
  const fn =
    declaration.initializer === undefined
      ? undefined
      : unwrap(declaration.initializer);
  if (
    fn === undefined ||
    !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))
  ) {
    return [];
  }
  const text = fn.getSourceFile().text;
  const generics =
    fn.typeParameters === undefined
      ? ""
      : `<${text.slice(fn.typeParameters.pos, fn.typeParameters.end)}>`;
  const parameters = text.slice(fn.parameters.pos, fn.parameters.end);
  const returns = fn.type === undefined ? "" : `: ${fn.type.getText()}`;
  const head = `${hasAsync(fn) ? "async " : ""}function ${builder}${generics}(${parameters})${returns} `;
  const isBlock = ts.isBlock(fn.body);
  return [
    {
      start: declaration.parent.getStart(),
      end: fn.body.getFullStart(),
      text: isBlock ? head : `${head}{\n  return (`,
    },
    { start: fn.body.end, end: statement.end, text: isBlock ? "" : ");\n}" },
  ];
}

function partsOf(name: ts.EntityName): ts.Identifier[] {
  return ts.isIdentifier(name) ? [name] : [...partsOf(name.left), name.right];
}

/**
 * `typeof X` is `ReturnType<typeof x>`; `typeof X.shape` is
 * `ReturnType<typeof x>["shape"]`.
 */
function queryEdit(
  query: ts.TypeQueryNode,
  use: ts.Identifier,
  called: string,
): Edit {
  const parts = partsOf(query.exprName);
  const at = parts.indexOf(use);
  const head = [...parts.slice(0, at).map((part) => part.text), called];
  const rest = parts
    .slice(at + 1)
    .map((part) => `[${JSON.stringify(part.text)}]`);
  return {
    start: query.getStart(),
    end: query.exprName.end,
    text: `ReturnType<typeof ${head.join(".")}>${rest.join("")}`,
  };
}

function useEdit(change: Change, use: Use): Edit | undefined {
  const { name, builder } = change;
  if (!ts.isIdentifier(use)) {
    const imported = use.propertyName ?? use.name;
    return builder !== name && imported.text === name
      ? { start: imported.getStart(), end: imported.end, text: builder }
      : undefined;
  }
  // A use through a renamed import keeps the name its file gave it.
  const called = use.text === name ? builder : use.text;
  const query = queryOf(use);
  if (query !== undefined) return queryEdit(query, use, called);
  const text =
    roleOf(use) === "shorthand" ? `${use.text}: ${called}()` : `${called}()`;
  return { start: use.getStart(), end: use.end, text };
}

function renameEdit(change: Change, use: Use): Edit | undefined {
  // An arrow keeps its name, so only a specifier could differ, and none does.
  return ts.isIdentifier(use) ? undefined : useEdit(change, use);
}

/**
Each comment in `file`, as where it starts and ends.
*/
function commentRanges(file: ts.SourceFile): [number, number][] {
  const starts = new Set<number>();
  const ranges: [number, number][] = [];
  const keep = (found: readonly ts.CommentRange[] = []): void => {
    for (const range of found) {
      if (!starts.has(range.pos)) ranges.push([range.pos, range.end]);
      starts.add(range.pos);
    }
  };
  const visit = (node: ts.Node): void => {
    // JSX text is prose: a `//` in it is not a comment.
    if (!ts.isJsxText(node)) {
      keep(ts.getLeadingCommentRanges(file.text, node.getFullStart()));
      keep(ts.getTrailingCommentRanges(file.text, node.end));
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return ranges;
}

/**
A constant's old name and its function's, in a file that names it.
*/
interface Rename {
  readonly name: string;
  readonly builder: string;
}

/**
 * A comment that names a renamed constant names its function instead:
 * `THEME_KEY` reads `themeKey()`.
 */
function commentEdits(file: ts.SourceFile, renames: readonly Rename[]): Edit[] {
  const names = renames.map(({ name }) => name.replaceAll("$", String.raw`\$`));
  const named = new RegExp(
    String.raw`(?<![\w$.])(?:${names.join("|")})(?![\w$(])`,
    "gu",
  );
  const builders = new Map(renames.map(({ name, builder }) => [name, builder]));
  return commentRanges(file).flatMap(([start, end]) =>
    Array.from(file.text.slice(start, end).matchAll(named), (match) => ({
      start: start + match.index,
      end: start + match.index + match[0].length,
      text: `${builders.get(match[0]) ?? match[0]}()`,
    })),
  );
}

/**
The files whose top level binds a renamed constant under its own name.
*/
function filesNaming(change: Change): ts.SourceFile[] {
  if (change.builder === change.name) return [];
  return [
    change.declaration.getSourceFile(),
    ...change.uses
      .filter(
        (use) => ts.isImportSpecifier(use) && use.name.text === change.name,
      )
      .map((use) => use.getSourceFile()),
  ];
}

/**
One edit and the file it lands in.
*/
type Placed = readonly [ts.SourceFile, Edit];

function codeEdits(checker: ts.TypeChecker, change: Change): Placed[] {
  const home = change.declaration.getSourceFile();
  const isValue = change.shape === "value";
  const own = isValue ? valueEdits(checker, change) : functionEdits(change);
  const used = change.uses.flatMap((use): Placed[] => {
    const edit = isValue ? useEdit(change, use) : renameEdit(change, use);
    return edit === undefined ? [] : [[use.getSourceFile(), edit]];
  });
  return [...own.map((edit): Placed => [home, edit]), ...used];
}

function grouped<Value>(
  pairs: readonly (readonly [ts.SourceFile, Value])[],
): Map<ts.SourceFile, Value[]> {
  const groups = new Map<ts.SourceFile, Value[]>();
  for (const [file, value] of pairs) {
    const known = groups.get(file);
    if (known === undefined) groups.set(file, [value]);
    else known.push(value);
  }
  return groups;
}

/**
Every edit `changes` make, by the file each lands in.
*/
export function editsFor(
  checker: ts.TypeChecker,
  changes: readonly Change[],
): Map<ts.SourceFile, Edit[]> {
  const renames = grouped(
    changes.flatMap((change) =>
      filesNaming(change).map((file) => [file, change] as const),
    ),
  );
  const inComments = Array.from(renames, ([file, known]) =>
    commentEdits(file, known).map((edit): Placed => [file, edit]),
  );
  return grouped([
    ...changes.flatMap((change) => codeEdits(checker, change)),
    ...inComments.flat(),
  ]);
}

/**
`text` with `edits` made. Two edits that overlap are a bug, and throw.
*/
export function applyEdits(text: string, edits: readonly Edit[]): string {
  const ordered = edits.toSorted((a, b) => a.start - b.start || a.end - b.end);
  let result = "";
  let at = 0;
  for (const edit of ordered) {
    if (edit.start < at) {
      throw new Error(
        `Overlapping edits at ${String(edit.start)}: ${JSON.stringify(edit.text)}`,
      );
    }
    result += text.slice(at, edit.start) + edit.text;
    at = edit.end;
  }
  return result + text.slice(at);
}
