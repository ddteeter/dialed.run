/**
 * What a person reads after the codemod runs (design 373): the uses
 * where a value built on every call costs something, or stops being the
 * same object.
 *
 * - **A schema built in a loop.** Building a zod object or union costs
 *   20 to 700 µs in workerd and parsing with one about 2, so a schema is
 *   built once a request and passed down. Listed: a converted schema
 *   read in a loop or an iterator's callback, or in a function called
 *   from one.
 * - **An object handed to React.** A prop or a hook argument that was
 *   one object is now a new one each render, which re-runs an effect or
 *   a memo that depends on it.
 *
 * Neither is refused: most are fine, and the fix (hoist the call, or
 * read the value inside the effect) is a hand edit.
 */
import ts from "typescript";

import type { Change } from "./plan";

/**
Array methods that call their callback once an item.
*/
const ITERATORS = new Set([
  "every",
  "filter",
  "find",
  "findIndex",
  "findLast",
  "findLastIndex",
  "flatMap",
  "forEach",
  "from",
  "map",
  "reduce",
  "reduceRight",
  "some",
  "sort",
  "toSorted",
]);

function isLoop(node: ts.Node): boolean {
  return ts.isIterationStatement(node, false);
}

/**
Whether `node` is an argument of a call to an iterator method.
*/
function isIteratorArgument(node: ts.Node): boolean {
  const call = node.parent;
  if (
    !ts.isCallExpression(call) ||
    !call.arguments.some((argument) => argument === node)
  ) {
    return false;
  }
  const callee = call.expression;
  return (
    ts.isPropertyAccessExpression(callee) && ITERATORS.has(callee.name.text)
  );
}

/**
The function whose body holds `node`, if any.
*/
function functionAround(node: ts.Node): ts.SignatureDeclaration | undefined {
  let at = node.parent;
  while (!ts.isSourceFile(at)) {
    if (ts.isFunctionLike(at)) return at;
    at = at.parent;
  }
  return undefined;
}

/**
 * Whether `node` runs once an item: it sits in a loop, or in a callback
 * an iterator method is given, within its own function.
 */
function isRepeated(node: ts.Node): boolean {
  let at = node.parent;
  while (!ts.isSourceFile(at)) {
    if (isLoop(at)) return true;
    if (ts.isFunctionLike(at)) return isIteratorArgument(at);
    at = at.parent;
  }
  return false;
}

function isSchema(checker: ts.TypeChecker, change: Change): boolean {
  const type = checker.getTypeAtLocation(change.declaration.name);
  return checker.getPropertyOfType(type, "safeParse") !== undefined;
}

function placeOf(node: ts.Node, root: string): string {
  const source = node.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(node.getStart());
  return `${source.fileName.slice(root.length)}:${String(line + 1)}`;
}

/**
Every call of a declared function in `sources`, by the function.
*/
function callsOfFunctions(
  checker: ts.TypeChecker,
  sources: readonly ts.SourceFile[],
  wanted: ReadonlySet<ts.Node>,
): Map<ts.Node, ts.Identifier[]> {
  const calls = new Map<ts.Node, ts.Identifier[]>();
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && !ts.isFunctionDeclaration(node.parent)) {
      const found = checker.getSymbolAtLocation(node);
      const symbol =
        found === undefined || (found.flags & ts.SymbolFlags.Alias) === 0
          ? found
          : checker.getAliasedSymbol(found);
      const declaration = symbol?.valueDeclaration;
      if (declaration !== undefined && wanted.has(declaration)) {
        calls.set(declaration, [...(calls.get(declaration) ?? []), node]);
      }
    }
    ts.forEachChild(node, visit);
  };
  for (const source of sources) ts.forEachChild(source, visit);
  return calls;
}

/**
One read of a converted schema, and the function that builds it.
*/
interface Read {
  readonly use: ts.Identifier;
  readonly name: string;
}

/**
 * Each place a converted schema is built once an item: read in a loop, or
 * in a function a loop calls.
 */
export function schemasBuiltInLoops(
  checker: ts.TypeChecker,
  sources: readonly ts.SourceFile[],
  changes: readonly Change[],
  root: string,
): string[] {
  const reads = changes
    .filter((change) => change.shape === "value" && isSchema(checker, change))
    .flatMap((change) =>
      change.uses
        .filter((use) => ts.isIdentifier(use))
        .map((use): Read => ({ use, name: change.builder })),
    );
  const direct = reads.filter(({ use }) => isRepeated(use));
  const within: (Read & { readonly fn: ts.FunctionDeclaration })[] = [];
  for (const read of reads) {
    const fn = functionAround(read.use);
    if (fn !== undefined && ts.isFunctionDeclaration(fn)) {
      within.push({ ...read, fn });
    }
  }
  const calls = callsOfFunctions(
    checker,
    sources,
    new Set(within.map(({ fn }) => fn)),
  );
  return [
    ...direct.map(
      ({ use, name }) => `${placeOf(use, root)} ${name}() is built in a loop`,
    ),
    ...within.flatMap(({ use, name, fn }) =>
      (calls.get(fn) ?? [])
        .filter((call) => isRepeated(call) || isIteratorArgument(call))
        .map(
          (call) =>
            `${placeOf(use, root)} ${name}() is built by ${fn.name?.text ?? "a function"}(), which ${placeOf(call, root)} calls in a loop`,
        ),
    ),
  ];
}

const PRIMITIVE =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.Undefined |
  ts.TypeFlags.Null;

function isObject(checker: ts.TypeChecker, change: Change): boolean {
  const type = checker.getTypeAtLocation(change.declaration.name);
  const parts = type.isUnion() ? type.types : [type];
  return parts.some((part) => (part.flags & PRIMITIVE) === 0);
}

function isHookCall(node: ts.Node): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    /^use[A-Z]/u.test(node.expression.text)
  );
}

/**
What a value passes through whole on its way somewhere: a property or
an entry of a literal, a spread, a wrapper that changes only its type.
*/
const CARRIES: readonly ((node: ts.Node) => boolean)[] = [
  ts.isPropertyAssignment,
  ts.isShorthandPropertyAssignment,
  ts.isSpreadAssignment,
  ts.isSpreadElement,
  ts.isObjectLiteralExpression,
  ts.isArrayLiteralExpression,
  ts.isParenthesizedExpression,
  ts.isAsExpression,
  ts.isSatisfiesExpression,
  ts.isNonNullExpression,
];

const FALLS_BACK = new Set([
  ts.SyntaxKind.QuestionQuestionToken,
  ts.SyntaxKind.BarBarToken,
]);

/**
 * Whether `parent` hands `node` on as its own value, or as part of it: a
 * carrier above, a branch of a conditional, or a side of `??` or `||`.
 */
function doesCarry(parent: ts.Node, node: ts.Node): boolean {
  if (ts.isConditionalExpression(parent)) return parent.condition !== node;
  return ts.isBinaryExpression(parent)
    ? FALLS_BACK.has(parent.operatorToken.kind)
    : CARRIES.some((isCarrier) => isCarrier(parent));
}

/**
 * Whether `parent` is where React takes `node`: a prop's value, a
 * spread of props, or an argument of a hook.
 */
function doesTake(parent: ts.Node, node: ts.Node): boolean {
  return ts.isJsxExpression(parent)
    ? ts.isJsxAttribute(parent.parent)
    : ts.isJsxSpreadAttribute(parent) ||
        (isHookCall(parent) && parent.expression !== node);
}

/**
 * Whether a use hands its value to React, whole or inside a literal: a
 * prop, a hook's argument, an entry of a hook's dependency list, or a
 * property of a hook's options (`useFormSubmit({ schema: X })`).
 */
function isHandedToReact(use: ts.Identifier): boolean {
  let at: ts.Node = use;
  while (!doesTake(at.parent, at)) {
    if (!doesCarry(at.parent, at)) return false;
    at = at.parent;
  }
  return true;
}

/**
Each place a converted object is handed to React, new on every render.
*/
export function objectsHandedToReact(
  checker: ts.TypeChecker,
  changes: readonly Change[],
  root: string,
): string[] {
  return changes
    .filter((change) => change.shape === "value" && isObject(checker, change))
    .flatMap((change) =>
      change.uses
        .filter((use) => ts.isIdentifier(use) && isHandedToReact(use))
        .map(
          (use) =>
            `${placeOf(use, root)} ${change.builder}() is a new object each render`,
        ),
    );
}
