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
