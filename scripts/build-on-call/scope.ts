/**
 * What a mutated file's module scope may hold (design 373, #2021).
 *
 * A mutant in code that runs when its module loads is static: Stryker
 * cannot tell which test covers it, so it re-runs every related test for
 * it. The rule is that a file a Mutation shard mutates builds nothing at
 * module scope. Its top level holds imports, exports, types, function
 * declarations, classes with no static initializer, and `const`
 * declarations whose initializer is inert: it holds nothing Stryker
 * mutates and runs no project code.
 *
 * Inert is a number, `null`, a name or a property of one; an array or
 * object under `as const` that holds only literals and names (Stryker
 * skips everything under an `as` expression); and a call or `new` of a
 * bare name from a package or the platform, with inert arguments.
 *
 * `moduleScopeSites` returns everything else. It reads syntax only, so
 * the check (`test/architecture/module-scope.node.test.ts`) needs no type
 * checker, and the codemod (`convert.ts`) takes the same list as its
 * work.
 */
import ts from "typescript";

import { unwrap } from "../../eslint/typed";
import { hasModifier } from "../diagrams/syntax";

export interface Site {
  /**
  The declared name, or a word for a statement that declares none.
  */
  readonly name: string;
  /**
  What was found, in the words the check prints.
  */
  readonly what: string;
  /**
  The declaration, or the statement when it declares no single name.
  */
  readonly node: ts.Node;
}

/**
 * Module-scope `let`s that hold the one instance a module must share
 * (design 373, "Sites that need one instance"): each is declared with no
 * initializer and built the first time its function is asked. By file,
 * with the reason.
 */
export const HOLDERS: Readonly<
  Record<string, Readonly<Record<string, string>>>
> = {};

/**
Where a file's top-level names come from.
*/
interface Names {
  /**
  Names the file declares at its top level.
  */
  readonly local: ReadonlySet<string>;
  /**
  Names it imports from the project (a relative path, or `@/`).
  */
  readonly project: ReadonlySet<string>;
}

function isProjectPath(specifier: string): boolean {
  return specifier.startsWith(".") || specifier.startsWith("@/");
}

/**
Every name an import binds.
*/
export function importedNames(statement: ts.ImportDeclaration): string[] {
  const clause = statement.importClause;
  if (clause === undefined) return [];
  const names = clause.name === undefined ? [] : [clause.name.text];
  const bindings = clause.namedBindings;
  if (bindings === undefined) return names;
  return ts.isNamespaceImport(bindings)
    ? [...names, bindings.name.text]
    : [...names, ...bindings.elements.map((element) => element.name.text)];
}

function declaredNames(statement: ts.Statement): string[] {
  if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) {
    return statement.name === undefined ? [] : [statement.name.text];
  }
  if (!ts.isVariableStatement(statement)) return [];
  return statement.declarationList.declarations.flatMap((declaration) =>
    ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
  );
}

function namesOf(source: ts.SourceFile): Names {
  const local = new Set<string>();
  const project = new Set<string>();
  for (const statement of source.statements) {
    for (const name of declaredNames(statement)) local.add(name);
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      isProjectPath(statement.moduleSpecifier.text)
    ) {
      for (const name of importedNames(statement)) project.add(name);
    }
  }
  return { local, project };
}

function isConstType(type: ts.TypeNode): boolean {
  return (
    ts.isTypeReferenceNode(type) &&
    ts.isIdentifier(type.typeName) &&
    type.typeName.text === "const"
  );
}

function isConstAssertion(
  expression: ts.Expression,
): expression is ts.AsExpression {
  return ts.isAsExpression(expression) && isConstType(expression.type);
}

/**
Literals that are one value: what Stryker mutates, bar the numbers.
*/
function isScalarLiteral(expression: ts.Expression): boolean {
  const { kind } = expression;
  return (
    (ts.isLiteralExpression(expression) &&
      !ts.isRegularExpressionLiteral(expression)) ||
    kind === ts.SyntaxKind.TrueKeyword ||
    kind === ts.SyntaxKind.FalseKeyword ||
    kind === ts.SyntaxKind.NullKeyword
  );
}

function isNameChain(expression: ts.Expression): boolean {
  let at = expression;
  while (
    ts.isPropertyAccessExpression(at) &&
    at.questionDotToken === undefined
  ) {
    at = at.expression;
  }
  return ts.isIdentifier(at);
}

function isPlainProperty(property: ts.ObjectLiteralElementLike): boolean {
  if (ts.isShorthandPropertyAssignment(property)) return true;
  if (ts.isSpreadAssignment(property)) return isPlainData(property.expression);
  if (!ts.isPropertyAssignment(property)) return false;
  return (
    (!ts.isComputedPropertyName(property.name) ||
      isPlainData(property.name.expression)) &&
    isPlainData(property.initializer)
  );
}

/**
 * Whether `expression` is data with no code in it: literals, names, and
 * arrays, objects and templates of them. What `as const` may wrap.
 */
function isPlainData(expression: ts.Expression): boolean {
  let at = unwrap(expression);
  while (isConstAssertion(at)) at = unwrap(at.expression);
  if (isScalarLiteral(at) || isNameChain(at)) return true;
  if (ts.isPrefixUnaryExpression(at)) {
    return (
      at.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(at.operand)
    );
  }
  if (ts.isTemplateExpression(at)) {
    return at.templateSpans.every((span) => isPlainData(span.expression));
  }
  if (ts.isArrayLiteralExpression(at)) {
    return at.elements.every((element) =>
      isPlainData(ts.isSpreadElement(element) ? element.expression : element),
    );
  }
  return (
    ts.isObjectLiteralExpression(at) &&
    at.properties.every((property) => isPlainProperty(property))
  );
}

function isTable(expression: ts.Expression): boolean {
  const at = unwrap(expression);
  return ts.isArrayLiteralExpression(at) || ts.isObjectLiteralExpression(at);
}

/**
 * Whether a call's arguments leave it inert. `Symbol("…")` is: Stryker
 * does not mutate a symbol's description.
 */
function hasInertArguments(
  call: ts.CallExpression | ts.NewExpression,
  callee: string,
  names: Names,
): boolean {
  const given = call.arguments ?? [];
  return given.every(
    callee === "Symbol"
      ? (argument) => ts.isStringLiteral(argument)
      : (argument) =>
          !ts.isSpreadElement(argument) &&
          foundIn(argument, names) === undefined,
  );
}

function foundInCall(
  call: ts.CallExpression | ts.NewExpression,
  names: Names,
): string | undefined {
  const word = ts.isNewExpression(call) ? "new" : "call";
  const callee = call.expression;
  if (!ts.isIdentifier(callee)) return word;
  if (names.local.has(callee.text) || names.project.has(callee.text)) {
    return `${word} into the project`;
  }
  return hasInertArguments(call, callee.text, names) ? undefined : word;
}

/**
What Stryker mutates or the module runs, by the syntax that says so.
*/
const WHAT = new Map<ts.SyntaxKind, string>([
  [ts.SyntaxKind.StringLiteral, "string"],
  [ts.SyntaxKind.NoSubstitutionTemplateLiteral, "string"],
  [ts.SyntaxKind.TemplateExpression, "template"],
  [ts.SyntaxKind.RegularExpressionLiteral, "regex"],
  [ts.SyntaxKind.TrueKeyword, "boolean"],
  [ts.SyntaxKind.FalseKeyword, "boolean"],
  [ts.SyntaxKind.ArrayLiteralExpression, "array"],
  [ts.SyntaxKind.ObjectLiteralExpression, "object"],
  [ts.SyntaxKind.ArrowFunction, "arrow function"],
  [ts.SyntaxKind.FunctionExpression, "function expression"],
  [ts.SyntaxKind.BinaryExpression, "arithmetic"],
  [ts.SyntaxKind.PrefixUnaryExpression, "signed number"],
  [ts.SyntaxKind.TaggedTemplateExpression, "tagged template"],
]);

/**
 * `expression` without its casts: a cast changes the type and nothing
 * else. An `as const` stays, since what it wraps holds no mutant.
 */
function uncast(expression: ts.Expression): ts.Expression {
  let at = unwrap(expression);
  while (ts.isAsExpression(at) && !isConstType(at.type)) {
    at = unwrap(at.expression);
  }
  return at;
}

/**
 * Why `expression` is not inert at module scope, in a word or two, or
 * `undefined` when it is.
 */
function foundIn(expression: ts.Expression, names: Names): string | undefined {
  const at = uncast(expression);
  if (
    ts.isNumericLiteral(at) ||
    ts.isBigIntLiteral(at) ||
    at.kind === ts.SyntaxKind.NullKeyword ||
    isNameChain(at)
  ) {
    return undefined;
  }
  if (isConstAssertion(at)) {
    if (!isTable(at.expression)) return "scalar under as const";
    return isPlainData(at.expression) ? undefined : "code under as const";
  }
  return ts.isCallExpression(at) || ts.isNewExpression(at)
    ? foundInCall(at, names)
    : (WHAT.get(at.kind) ?? "expression");
}

/**
Whether a class runs code when it is declared: a static initializer.
*/
function hasStaticInitializer(declaration: ts.ClassDeclaration): boolean {
  return declaration.members.some(
    (member) =>
      ts.isClassStaticBlockDeclaration(member) ||
      (ts.isPropertyDeclaration(member) &&
        member.initializer !== undefined &&
        hasModifier(member, ts.SyntaxKind.StaticKeyword)),
  );
}

function sitesInVariables(
  statement: ts.VariableStatement,
  names: Names,
  holders: Readonly<Record<string, string>>,
): Site[] {
  const isConst = (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
  return statement.declarationList.declarations.flatMap((node) => {
    if (!ts.isIdentifier(node.name)) {
      return [{ name: node.name.getText(), what: "destructuring", node }];
    }
    const name = node.name.text;
    if (!isConst) {
      const isHolder = Object.hasOwn(holders, name) && !node.initializer;
      return isHolder ? [] : [{ name, what: "let", node }];
    }
    const what =
      node.initializer === undefined
        ? undefined
        : foundIn(node.initializer, names);
    return what === undefined ? [] : [{ name, what, node }];
  });
}

function sitesIn(
  statement: ts.Statement,
  names: Names,
  holders: Readonly<Record<string, string>>,
): Site[] {
  if (hasModifier(statement, ts.SyntaxKind.DeclareKeyword)) return [];
  if (ts.isVariableStatement(statement)) {
    return sitesInVariables(statement, names, holders);
  }
  if (ts.isClassDeclaration(statement)) {
    return hasStaticInitializer(statement)
      ? [
          {
            name: statement.name?.text ?? "default",
            what: "static initializer",
            node: statement,
          },
        ]
      : [];
  }
  if (ts.isExportAssignment(statement)) {
    const what = foundIn(statement.expression, names);
    return what === undefined
      ? []
      : [{ name: "default", what, node: statement }];
  }
  // What is left either declares and runs nothing (an import, an export
  // list, a type, a function, an enum) or is a statement that runs. A
  // namespace is a declaration whose body runs as the module loads.
  const isDeclarationOnly =
    ts.isEmptyStatement(statement) ||
    (ts.isDeclarationStatement(statement) &&
      !ts.isModuleDeclaration(statement));
  return isDeclarationOnly
    ? []
    : [{ name: "statement", what: "top-level statement", node: statement }];
}

/**
 * Every place `source`'s module scope builds something. `holders` names
 * the file's `let`s that hold a shared instance, from `HOLDERS`.
 */
export function moduleScopeSites(
  source: ts.SourceFile,
  holders: Readonly<Record<string, string>> = {},
): Site[] {
  const names = namesOf(source);
  return source.statements.flatMap((statement) =>
    sitesIn(statement, names, holders),
  );
}

/**
`file:line name: what`, as the check prints a site.
*/
export function describeSite(source: ts.SourceFile, site: Site): string {
  const { line } = source.getLineAndCharacterOfPosition(site.node.getStart());
  return `${source.fileName}:${String(line + 1)} ${site.name}: ${site.what}`;
}
