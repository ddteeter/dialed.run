/**
 * Each table's keys, read from its `sqliteTable(...)` call (design 277 §4):
 * the column sets that name at most one row. A key is a `.primaryKey()` or
 * `.unique()` column, a `primaryKey({ columns })`, or a
 * `uniqueIndex(...).on(...)` over plain columns.
 *
 * Not a key: a partial unique index (`.on(...).where(...)`), which is
 * unique only among the rows its condition picks, and an index on an
 * expression, which names no column. Both are left out, so a WHERE on
 * their columns reads as beyond the key.
 *
 * Read from the schema's source so there is no second copy of the keys.
 * Columns are named as the code names them (`userId`, not `user_id`),
 * because that is how a WHERE names them.
 */
import ts from "typescript";

import { isFunctionLike, unwrap } from "./typed.ts";

export type Keys = readonly ReadonlySet<string>[];

/**
A table's keys by its SQL name; undefined where two tables share a name.
*/
export type TableKeys = ReadonlyMap<string, Keys | undefined>;

const SINGLE_COLUMN_KEYS: ReadonlySet<string> = new Set([
  "primaryKey",
  "unique",
]);

const UNIQUE_BUILDERS: ReadonlySet<string> = new Set(["uniqueIndex", "unique"]);

const cache = new WeakMap<ts.Program, TableKeys>();

/**
The methods chained on a column: `text("id").notNull().primaryKey()`.
*/
function chainedNames(expression: ts.Expression): readonly string[] {
  const names: string[] = [];
  let current = unwrap(expression);
  while (
    ts.isCallExpression(current) &&
    ts.isPropertyAccessExpression(current.expression)
  ) {
    names.push(current.expression.name.text);
    current = unwrap(current.expression.expression);
  }
  return names;
}

function columnKeys(columns: ts.Expression | undefined): Keys {
  if (columns === undefined || !ts.isObjectLiteralExpression(columns)) {
    return [];
  }
  const keys: ReadonlySet<string>[] = [];
  for (const property of columns.properties) {
    if (!ts.isPropertyAssignment(property)) continue;
    const isKey = chainedNames(property.initializer).some((name) =>
      SINGLE_COLUMN_KEYS.has(name),
    );
    if (isKey) keys.push(new Set([property.name.getText()]));
  }
  return keys;
}

/**
The columns `t.a, t.b` name, or undefined if one is not a plain column.
*/
function columnsNamed(
  expressions: readonly ts.Expression[],
  table: string,
): ReadonlySet<string> | undefined {
  const names = new Set<string>();
  for (const expression of expressions) {
    const isColumn =
      ts.isPropertyAccessExpression(expression) &&
      ts.isIdentifier(expression.expression) &&
      expression.expression.text === table;
    if (!isColumn) return undefined;
    names.add(expression.name.text);
  }
  return names.size > 0 ? names : undefined;
}

/**
The array a `primaryKey({ columns: [...] })` lists.
*/
function primaryKeyColumns(call: ts.CallExpression): readonly ts.Expression[] {
  const [config] = call.arguments;
  if (config === undefined || !ts.isObjectLiteralExpression(config)) return [];
  for (const property of config.properties) {
    const isColumns =
      ts.isPropertyAssignment(property) &&
      property.name.getText() === "columns" &&
      ts.isArrayLiteralExpression(property.initializer);
    if (isColumns) return property.initializer.elements;
  }
  return [];
}

function isUniqueOn(call: ts.CallExpression): boolean {
  const callee = call.expression;
  if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "on") {
    return false;
  }
  const builder = callee.expression;
  const isUnique =
    ts.isCallExpression(builder) &&
    ts.isIdentifier(builder.expression) &&
    UNIQUE_BUILDERS.has(builder.expression.text);
  const access = call.parent;
  const isPartial =
    ts.isPropertyAccessExpression(access) && access.name.text === "where";
  return isUnique && !isPartial;
}

function keyOfCall(
  call: ts.CallExpression,
  table: string,
): ReadonlySet<string> | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee) && callee.text === "primaryKey") {
    return columnsNamed(primaryKeyColumns(call), table);
  }
  return isUniqueOn(call) ? columnsNamed(call.arguments, table) : undefined;
}

/**
The keys the table's third argument declares: `(t) => [...]`.
*/
function extraKeys(extra: ts.Expression | undefined): Keys {
  if (extra === undefined || !isFunctionLike(extra)) return [];
  const parameter = extra.parameters[0]?.name;
  if (parameter === undefined || !ts.isIdentifier(parameter)) return [];
  const keys: ReadonlySet<string>[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const key = keyOfCall(node, parameter.text);
      if (key !== undefined) keys.push(key);
    }
    ts.forEachChild(node, visit);
  };
  visit(extra.body);
  return keys;
}

function collect(
  sourceFile: ts.SourceFile,
  found: Map<string, Keys | undefined>,
): void {
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "sqliteTable"
    ) {
      const [name, columns, extra] = node.arguments;
      if (name !== undefined && ts.isStringLiteralLike(name)) {
        const keys = [...columnKeys(columns), ...extraKeys(extra)];
        found.set(name.text, found.has(name.text) ? undefined : keys);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
}

/**
Every table's keys, read once per program.
*/
export function tableKeys(program: ts.Program): TableKeys {
  const cached = cache.get(program);
  if (cached !== undefined) return cached;
  const found = new Map<string, Keys | undefined>();
  for (const sourceFile of program.getSourceFiles()) {
    const isMayDeclare =
      !sourceFile.isDeclarationFile && sourceFile.text.includes("sqliteTable(");
    if (isMayDeclare) collect(sourceFile, found);
  }
  cache.set(program, found);
  return found;
}
