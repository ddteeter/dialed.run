/**
 * Every use of a module-scope `const`, found through the type checker
 * (design 373). The codemod rewrites a constant's uses by what they
 * resolve to, never by their text: a function passed where `unknown` or
 * a template takes it still compiles, so `tsc` cannot be the one to find
 * a use left behind (`Object.keys(X)`, `` `${X}` ``, `toEqual(X)`).
 */
import ts from "typescript";

/**
 * One use: a name in an expression or a `typeof` query, or the import or
 * export specifier that carries the constant into or out of a file.
 */
export type Use = ts.Identifier | ts.ImportSpecifier | ts.ExportSpecifier;

export type Uses = ReadonlyMap<ts.VariableDeclaration, readonly Use[]>;

/**
A `const` declared at a file's top level.
*/
export function isModuleConst(node: ts.Node): node is ts.VariableDeclaration {
  if (!ts.isVariableDeclaration(node)) return false;
  const list = node.parent;
  return (
    ts.isVariableDeclarationList(list) &&
    (list.flags & ts.NodeFlags.Const) !== 0 &&
    ts.isVariableStatement(list.parent) &&
    ts.isSourceFile(list.parent.parent)
  );
}

function throughAlias(
  checker: ts.TypeChecker,
  symbol: ts.Symbol | undefined,
): ts.Symbol | undefined {
  return symbol === undefined || (symbol.flags & ts.SymbolFlags.Alias) === 0
    ? symbol
    : checker.getAliasedSymbol(symbol);
}

function symbolBehind(
  checker: ts.TypeChecker,
  use: Use,
): ts.Symbol | undefined {
  if (ts.isExportSpecifier(use)) {
    return checker.getExportSpecifierLocalTargetSymbol(use);
  }
  if (ts.isImportSpecifier(use)) return checker.getSymbolAtLocation(use.name);
  return ts.isShorthandPropertyAssignment(use.parent)
    ? checker.getShorthandAssignmentValueSymbol(use.parent)
    : checker.getSymbolAtLocation(use);
}

/**
 * The module-scope constant `use` resolves to, through any chain of
 * imports and re-exports.
 */
export function constantBehind(
  checker: ts.TypeChecker,
  use: Use,
): ts.VariableDeclaration | undefined {
  const declaration = throughAlias(
    checker,
    symbolBehind(checker, use),
  )?.valueDeclaration;
  return declaration !== undefined && isModuleConst(declaration)
    ? declaration
    : undefined;
}

/**
 * Whether a name is read as a value. A declaration's own name is not, and
 * neither is a name in a type, except under `typeof`.
 */
function isValueName(node: ts.Identifier): boolean {
  const parent = node.parent;
  const isOwnName = ts.isVariableDeclaration(parent) && parent.name === node;
  return !isOwnName && !ts.isPartOfTypeNode(node);
}

/**
Every use of a module-scope constant in `files`, by its declaration.
*/
export function usesOfConstants(
  checker: ts.TypeChecker,
  files: readonly ts.SourceFile[],
): Uses {
  const uses = new Map<ts.VariableDeclaration, Use[]>();
  const record = (use: Use): void => {
    const constant = constantBehind(checker, use);
    if (constant === undefined) return;
    const known = uses.get(constant);
    if (known === undefined) uses.set(constant, [use]);
    else known.push(use);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isImportSpecifier(node) || ts.isExportSpecifier(node)) {
      record(node);
    } else if (ts.isIdentifier(node)) {
      if (isValueName(node)) record(node);
    } else {
      ts.forEachChild(node, visit);
    }
  };
  for (const file of files) ts.forEachChild(file, visit);
  return uses;
}

/**
 * How a use reads its constant, which decides how it is rewritten.
 *
 * - `specifier`: an import or export specifier.
 * - `query`: `typeof X` in a type.
 * - `shorthand`: `{ X }` in an object literal.
 * - `tag`: a JSX tag, `<X>` or `<X.Provider>`.
 * - `key`: a computed key in a type, `{ [X]: string }`.
 * - `value`: anything else, an expression.
 */
export type Role =
  "specifier" | "query" | "shorthand" | "tag" | "key" | "value";

/**
The outermost `a.b.X` a name is the last part of, or the name itself.
*/
function chainOf(use: ts.Identifier): ts.Node {
  const parent = use.parent;
  const isLast =
    (ts.isQualifiedName(parent) && parent.right === use) ||
    (ts.isPropertyAccessExpression(parent) && parent.name === use);
  return isLast ? parent : use;
}

/**
 * The `typeof` query a name is read in: `typeof X`, `typeof ns.X`, or
 * `typeof X.shape`, where it is any part of the queried name.
 */
export function queryOf(use: ts.Identifier): ts.TypeQueryNode | undefined {
  let at: ts.Node = use;
  while (ts.isQualifiedName(at.parent)) at = at.parent;
  return ts.isTypeQueryNode(at.parent) && at.parent.exprName === at
    ? at.parent
    : undefined;
}

function isJsxTag(chain: ts.Node): boolean {
  let at = chain;
  while (ts.isPropertyAccessExpression(at.parent)) at = at.parent;
  const parent = at.parent;
  return (
    (ts.isJsxOpeningElement(parent) ||
      ts.isJsxSelfClosingElement(parent) ||
      ts.isJsxClosingElement(parent)) &&
    parent.tagName === at
  );
}

function isTypeKey(chain: ts.Node): boolean {
  const parent = chain.parent;
  return (
    ts.isComputedPropertyName(parent) &&
    (ts.isPropertySignature(parent.parent) ||
      ts.isMethodSignature(parent.parent))
  );
}

export function roleOf(use: Use): Role {
  if (!ts.isIdentifier(use)) return "specifier";
  if (ts.isShorthandPropertyAssignment(use.parent)) return "shorthand";
  if (queryOf(use) !== undefined) return "query";
  const chain = chainOf(use);
  if (isJsxTag(chain)) return "tag";
  return isTypeKey(chain) ? "key" : "value";
}
