/**
 * Which names are bound where a node sits (design 373). The codemod
 * gives a converted constant a camelCase name, and that name must not
 * already mean something in any scope that uses the constant: `const
 * themeKey = THEME_KEY` would become a function calling itself.
 *
 * Read from syntax: the tree has no `var`, so a name is bound by the
 * block, function, loop, `catch` or file that declares it.
 */
import ts from "typescript";

import { importedNames } from "./scope";

function patternNames(name: ts.BindingName): string[] {
  return ts.isIdentifier(name)
    ? [name.text]
    : name.elements.flatMap((element) =>
        ts.isOmittedExpression(element) ? [] : patternNames(element.name),
      );
}

function listNames(list: ts.VariableDeclarationList): string[] {
  return list.declarations.flatMap((declaration) =>
    patternNames(declaration.name),
  );
}

function statementNames(statement: ts.Statement): string[] {
  if (ts.isVariableStatement(statement)) {
    return listNames(statement.declarationList);
  }
  if (ts.isImportDeclaration(statement)) return importedNames(statement);
  const isNamed =
    ts.isFunctionDeclaration(statement) ||
    ts.isClassDeclaration(statement) ||
    ts.isEnumDeclaration(statement);
  return isNamed && statement.name !== undefined ? [statement.name.text] : [];
}

function loopNames(
  loop: ts.ForStatement | ts.ForInStatement | ts.ForOfStatement,
): string[] {
  const { initializer } = loop;
  return initializer !== undefined && ts.isVariableDeclarationList(initializer)
    ? listNames(initializer)
    : [];
}

function functionNames(fn: ts.SignatureDeclaration): string[] {
  const own =
    (ts.isFunctionExpression(fn) || ts.isArrowFunction(fn)) &&
    fn.name !== undefined
      ? [fn.name.getText()]
      : [];
  return [
    ...own,
    ...fn.parameters.flatMap((parameter) => patternNames(parameter.name)),
  ];
}

/**
The names `scope` itself binds, and none from the scopes around it.
*/
function namesBoundBy(scope: ts.Node): string[] {
  if (
    ts.isSourceFile(scope) ||
    ts.isBlock(scope) ||
    ts.isModuleBlock(scope) ||
    ts.isCaseClause(scope) ||
    ts.isDefaultClause(scope)
  ) {
    return scope.statements.flatMap((statement) => statementNames(statement));
  }
  if (
    ts.isForStatement(scope) ||
    ts.isForInStatement(scope) ||
    ts.isForOfStatement(scope)
  ) {
    return loopNames(scope);
  }
  if (ts.isCatchClause(scope)) {
    return scope.variableDeclaration === undefined
      ? []
      : patternNames(scope.variableDeclaration.name);
  }
  return ts.isFunctionLike(scope) ? functionNames(scope) : [];
}

const bound = new WeakMap<ts.Node, ReadonlySet<string>>();

function boundBy(scope: ts.Node): ReadonlySet<string> {
  const known = bound.get(scope);
  if (known !== undefined) return known;
  const names = new Set(namesBoundBy(scope));
  bound.set(scope, names);
  return names;
}

/**
 * Whether `name` is bound in a scope `node` sits in, its file's top level
 * included.
 */
export function isBoundAt(node: ts.Node, name: string): boolean {
  let at = node;
  while (!boundBy(at).has(name)) {
    if (ts.isSourceFile(at)) return false;
    at = at.parent;
  }
  return true;
}
