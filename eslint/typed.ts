/**
 * What the `dialed/*` rules share: they all read the TypeScript program
 * that typed linting built, not ESLint's own tree, because what they check
 * (which table a write names, which handle a read takes) is in the types.
 */
import type { Rule } from "eslint";
import ts from "typescript";

export type FunctionLike = ts.SignatureDeclaration & {
  readonly body?: ts.Node;
};

export type Report = (
  node: ts.Node,
  messageId: string,
  data?: Record<string, string>,
) => void;

function isProgram(value: unknown): value is ts.Program {
  return (
    typeof value === "object" &&
    value !== null &&
    "getTypeChecker" in value &&
    typeof value.getTypeChecker === "function"
  );
}

/**
The program typed linting built, or undefined when the run has none.
*/
function programOf(context: Rule.RuleContext): ts.Program | undefined {
  const services: unknown = context.sourceCode.parserServices;
  if (
    typeof services !== "object" ||
    services === null ||
    !("program" in services)
  )
    return undefined;
  return isProgram(services.program) ? services.program : undefined;
}

/**
Reports at a TypeScript node, in ESLint's positions.
*/
function reporterFor(
  context: Rule.RuleContext,
  sourceFile: ts.SourceFile,
): Report {
  return (at, messageId, data) => {
    context.report({
      loc: {
        start: context.sourceCode.getLocFromIndex(at.getStart(sourceFile)),
        end: context.sourceCode.getLocFromIndex(at.getEnd()),
      },
      messageId,
      ...(data !== undefined && { data }),
    });
  };
}

/**
 * The listener every typed rule starts from: `check` gets the file as the
 * program has it, or the file gets `noTypes` when the run has no program.
 */
export function typedListener(
  context: Rule.RuleContext,
  check: (
    program: ts.Program,
    sourceFile: ts.SourceFile,
    report: Report,
  ) => void,
): Rule.RuleListener {
  const program = programOf(context);
  const sourceFile = program?.getSourceFile(context.filename);
  return {
    Program(node) {
      if (program === undefined || sourceFile === undefined) {
        context.report({ node, messageId: "noTypes" });
      } else {
        check(program, sourceFile, reporterFor(context, sourceFile));
      }
    },
  };
}

/**
A rule whose every file is one `check` of the program typed linting built.
*/
export function typedRule(
  meta: Rule.RuleMetaData,
  check: (
    context: Rule.RuleContext,
    program: ts.Program,
    sourceFile: ts.SourceFile,
    report: Report,
  ) => void,
): Rule.RuleModule {
  return {
    meta,
    create: (context) =>
      typedListener(context, (program, sourceFile, report) => {
        check(context, program, sourceFile, report);
      }),
  };
}

export function unwrap(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

/**
Calls `visit` with a node and everything under it, in the file's order.
*/
export function eachNode(root: ts.Node, visit: (node: ts.Node) => void): void {
  const walk = (node: ts.Node): void => {
    visit(node);
    ts.forEachChild(node, walk);
  };
  walk(root);
}

/**
 * What an identifier names as a value: its declaration, through
 * `{ shorthand }` and through an import.
 */
export function valueDeclarationOf(
  checker: ts.TypeChecker,
  identifier: ts.Identifier,
): ts.Declaration | undefined {
  const symbol = ts.isShorthandPropertyAssignment(identifier.parent)
    ? checker.getShorthandAssignmentValueSymbol(identifier.parent)
    : checker.getSymbolAtLocation(identifier);
  const resolved =
    symbol === undefined || (symbol.flags & ts.SymbolFlags.Alias) === 0
      ? symbol
      : checker.getAliasedSymbol(symbol);
  return resolved?.valueDeclaration;
}

/**
 * A value held in a `const` reads as what the `const` was given:
 * `const mine = eq(t.id, id)`. Anything else stays as it is written.
 */
export function builtAs(
  checker: ts.TypeChecker,
  expression: ts.Expression,
): ts.Expression {
  if (!ts.isIdentifier(expression)) return expression;
  const declaration = checker.getSymbolAtLocation(expression)?.valueDeclaration;
  const isConst =
    declaration !== undefined &&
    ts.isVariableDeclaration(declaration) &&
    (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
  return isConst && declaration.initializer !== undefined
    ? unwrap(declaration.initializer)
    : expression;
}

/**
The expression a node sits in, climbing through what changes nothing.
*/
export function unwrapUp(node: ts.Node): ts.Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isNonNullExpression(current.parent) ||
    ts.isAsExpression(current.parent) ||
    ts.isSatisfiesExpression(current.parent)
  ) {
    current = current.parent;
  }
  return current;
}

export function isFunctionLike(node: ts.Node): node is FunctionLike {
  return ts.isFunctionLike(node);
}

/**
The function a node is written in, if it is in one.
*/
export function enclosingFunction(node: ts.Node): FunctionLike | undefined {
  let current = node.parent;
  while (!ts.isSourceFile(current)) {
    if (isFunctionLike(current)) return current;
    current = current.parent;
  }
  return undefined;
}

/**
 * A function a caller can be found for: declared, a method, or a function
 * held in a variable. A callback written in place is called by whatever it
 * is handed to, which these rules cannot follow.
 */
export function isNamedHelper(fn: FunctionLike): boolean {
  if (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) return true;
  const isExpression = ts.isArrowFunction(fn) || ts.isFunctionExpression(fn);
  return isExpression && ts.isVariableDeclaration(fn.parent);
}

/**
 * The type of `path`'s properties in turn, from an expression's own type,
 * or undefined when one of them is not there. An optional property is read
 * past its `undefined`.
 */
export function typeAtPath(
  checker: ts.TypeChecker,
  expression: ts.Expression,
  path: readonly string[],
): ts.Type | undefined {
  let type: ts.Type = checker.getTypeAtLocation(expression);
  for (const name of path) {
    const property = checker.getPropertyOfType(
      checker.getApparentType(checker.getNonNullableType(type)),
      name,
    );
    if (property === undefined) return undefined;
    type = checker.getTypeOfSymbolAtLocation(property, expression);
  }
  return type;
}

/**
 * What a function's body yields node by node, `read` asked of each node,
 * cached per function. A function already being read (through a cycle of
 * calls) or with no body yields nothing.
 */
export function bodyReader<T>(
  read: (node: ts.Node, fn: FunctionLike) => readonly T[],
): (fn: FunctionLike) => readonly T[] {
  const cache = new WeakMap<ts.Node, readonly T[]>();
  const inProgress = new WeakSet<ts.Node>();
  return (fn) => {
    const cached = cache.get(fn);
    if (cached !== undefined) return cached;
    if (inProgress.has(fn) || fn.body === undefined) return [];
    inProgress.add(fn);
    const found: T[] = [];
    const visit = (node: ts.Node): void => {
      found.push(...read(node, fn));
      ts.forEachChild(node, visit);
    };
    visit(fn.body);
    inProgress.delete(fn);
    cache.set(fn, found);
    return found;
  };
}

/**
The function of ours a call runs, if its declaration is in the program.
*/
export function declarationOf(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
): FunctionLike | undefined {
  const declaration = checker.getResolvedSignature(call)?.getDeclaration();
  if (declaration === undefined || !isFunctionLike(declaration)) {
    return undefined;
  }
  return declaration.getSourceFile().isDeclarationFile
    ? undefined
    : declaration;
}

/**
A call `x.method(t)` whose `t` is a table: the method's name, and `t`.
*/
interface TableCall {
  readonly method: string;
  readonly table: ts.Expression;
}

/**
Reads drizzle tables from their types.
*/
export function tableReader(checker: ts.TypeChecker) {
  function literalProperty(type: ts.Type, name: string): string | undefined {
    const property = checker.getPropertyOfType(type, name);
    if (property === undefined) return undefined;
    const value = checker.getTypeOfSymbol(property);
    return value.isStringLiteral() ? value.value : undefined;
  }

  /**
   * A drizzle table's `_`, which carries `brand: "Table"` and its name, or
   * undefined when the type is not a table.
   */
  function tableMeta(type: ts.Type): ts.Type | undefined {
    const underscore = checker.getPropertyOfType(
      checker.getApparentType(type),
      "_",
    );
    if (underscore === undefined) return undefined;
    const meta = checker.getTypeOfSymbol(underscore);
    return literalProperty(meta, "brand") === "Table" ? meta : undefined;
  }

  function partsOf(type: ts.Type): readonly ts.Type[] {
    return type.isUnion() ? type.types : [type];
  }

  function isTable(type: ts.Type): boolean {
    return partsOf(type).every((part) => tableMeta(part) !== undefined);
  }

  /**
  Every table the type can be, or undefined if one of them has no name.
  */
  function namesOf(type: ts.Type): readonly string[] | undefined {
    const names: string[] = [];
    for (const part of partsOf(type)) {
      const meta = tableMeta(part);
      const name = meta && literalProperty(meta, "name");
      if (name === undefined) return undefined;
      names.push(name);
    }
    return names;
  }

  function tableCall(call: ts.CallExpression): TableCall | undefined {
    const callee = call.expression;
    const [table] = call.arguments;
    if (table === undefined || !ts.isPropertyAccessExpression(callee)) {
      return undefined;
    }
    return isTable(checker.getTypeAtLocation(table))
      ? { method: callee.name.text, table }
      : undefined;
  }

  return { tableCall, namesOf };
}
