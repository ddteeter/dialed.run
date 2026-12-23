/**
 * `src/modules/api/operation-rows.ts` holds the API's rows and nothing
 * else (owner, 2026-12-21).
 *
 * The duplicate check ignores that file, because every row has the shape
 * of every other. So anything else in it would be code no duplicate check
 * reads. This scan is an allow-list over the file's syntax: what it does
 * not name is refused, whatever it is.
 *
 * - At the top level: named imports, and one exported `operationRows`.
 * - In that function: `const`s built by a call, then one returned array.
 * - In the array: a call to a row builder with one object literal, whose
 *   members are a row's own fields, or a spread of an input helper's call.
 * - A field's value is plain: a literal, a name, a member of a name, a
 *   list or an object of plain values, or a call given plain values.
 * - `run` names its handler, or is an arrow that calls it with no more
 *   than a rearranged input, and may answer `NOT_FOUND` for nothing.
 *
 * A row that needs more puts it in its handler's file, which the
 * duplicate check reads. Widening this list is the owner's decision.
 *
 * In the `node` project because it reads the file from disk.
 */
import { readFileSync } from "node:fs";

import ts from "typescript";
import { describe, expect, it } from "vitest";

const ROWS_FILE = "src/modules/api/operation-rows.ts";
const ROWS_FUNCTION = "operationRows";

const BUILDERS = new Set([
  "openOperation",
  "tokenOperation",
  "sessionOperation",
]);

const INPUT_HELPERS = new Set(["noInput", "ownRead", "signedInRead"]);

const FIELDS = new Set([
  "answersBearer",
  "body",
  "gate",
  "id",
  "method",
  "params",
  "path",
  "problems",
  "query",
  "repeats",
  "response",
  "run",
]);

const LITERALS = new Set([
  ts.SyntaxKind.FalseKeyword,
  ts.SyntaxKind.NumericLiteral,
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.TrueKeyword,
]);

function isNameIn(node: ts.Node, names: ReadonlySet<string>): boolean {
  return ts.isIdentifier(node) && names.has(node.text);
}

/**
A member of an object literal in a plain value.
*/
function isPlainMember(member: ts.ObjectLiteralElementLike): boolean {
  if (ts.isShorthandPropertyAssignment(member)) return true;
  if (ts.isSpreadAssignment(member)) return ts.isIdentifier(member.expression);
  return (
    ts.isPropertyAssignment(member) &&
    ts.isIdentifier(member.name) &&
    isPlain(member.initializer)
  );
}

/**
A value that only names, lists or calls: no operator, branch or function.
*/
function isPlain(node: ts.Expression): boolean {
  if (ts.isIdentifier(node) || LITERALS.has(node.kind)) return true;
  if (ts.isPropertyAccessExpression(node)) {
    return node.questionDotToken === undefined && isPlain(node.expression);
  }
  if (ts.isArrayLiteralExpression(node))
    return node.elements.every((element) => isPlain(element));
  if (ts.isObjectLiteralExpression(node)) {
    return node.properties.every((member) => isPlainMember(member));
  }
  return isPlainCall(node);
}

function isPlainCall(node: ts.Expression): boolean {
  return (
    ts.isCallExpression(node) &&
    node.questionDotToken === undefined &&
    (ts.isIdentifier(node.expression) ||
      ts.isPropertyAccessExpression(node.expression)) &&
    isPlain(node.expression) &&
    node.arguments.every((argument) => isPlain(argument))
  );
}

/**
`(await handler(input)) ?? NOT_FOUND`.
*/
function isCallOrNotFound(node: ts.Expression): boolean {
  return (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
    isNameIn(node.right, new Set(["NOT_FOUND"])) &&
    ts.isParenthesizedExpression(node.left) &&
    ts.isAwaitExpression(node.left.expression) &&
    isPlainCall(node.left.expression.expression)
  );
}

/**
A parameter that names or takes apart the input, with no default.
*/
function isInputName(name: ts.BindingName): boolean {
  return (
    ts.isIdentifier(name) ||
    (ts.isObjectBindingPattern(name) &&
      name.elements.every(
        (element) =>
          element.initializer === undefined && isInputName(element.name),
      ))
  );
}

function isRun(node: ts.Expression): boolean {
  if (ts.isIdentifier(node)) return true;
  if (!ts.isArrowFunction(node) || ts.isBlock(node.body)) return false;
  const answer = ts.isParenthesizedExpression(node.body)
    ? node.body.expression
    : node.body;
  return (
    node.parameters.every(
      ({ name, initializer }) => initializer === undefined && isInputName(name),
    ) &&
    (isPlainCall(answer) ||
      isCallOrNotFound(answer) ||
      (ts.isObjectLiteralExpression(answer) && isPlain(answer)))
  );
}

function isRowMember(member: ts.ObjectLiteralElementLike): boolean {
  if (ts.isSpreadAssignment(member)) {
    const { expression } = member;
    return (
      ts.isCallExpression(expression) &&
      isNameIn(expression.expression, INPUT_HELPERS) &&
      isPlain(expression)
    );
  }
  if (!ts.isPropertyAssignment(member) || !isNameIn(member.name, FIELDS)) {
    return false;
  }
  return member.name.getText() === "run"
    ? isRun(member.initializer)
    : isPlain(member.initializer);
}

/**
What in an array's element is not a row, or nothing.
*/
function strangersInRow(element: ts.Expression): ts.Node[] {
  if (
    !ts.isCallExpression(element) ||
    !isNameIn(element.expression, BUILDERS) ||
    element.arguments.length !== 1
  ) {
    return [element];
  }
  const [spec] = element.arguments;
  return spec !== undefined && ts.isObjectLiteralExpression(spec)
    ? spec.properties.filter((member) => !isRowMember(member))
    : [element];
}

/**
A `const` a call builds.
*/
function isBuiltConst(statement: ts.Statement): boolean {
  return (
    ts.isVariableStatement(statement) &&
    (statement.declarationList.flags & ts.NodeFlags.Const) !== 0 &&
    statement.declarationList.declarations.every(
      ({ name, initializer }) =>
        ts.isIdentifier(name) &&
        initializer !== undefined &&
        isPlainCall(initializer),
    )
  );
}

function strangersInRows(rows: ts.FunctionDeclaration): ts.Node[] {
  const statements = rows.body?.statements ?? [];
  const last = statements.at(-1);
  const before = statements.slice(0, -1).filter((one) => !isBuiltConst(one));
  const defaults = rows.parameters.flatMap(({ initializer }) =>
    initializer === undefined || isPlainCall(initializer) ? [] : [initializer],
  );
  const answer =
    last !== undefined &&
    ts.isReturnStatement(last) &&
    last.expression !== undefined &&
    ts.isArrayLiteralExpression(last.expression)
      ? last.expression.elements.flatMap((row) => strangersInRow(row))
      : [last ?? rows];
  return [...defaults, ...before, ...answer];
}

function isNamedImport(statement: ts.Statement): boolean {
  return (
    ts.isImportDeclaration(statement) && statement.importClause !== undefined
  );
}

function isRowsFunction(
  statement: ts.Statement,
): statement is ts.FunctionDeclaration {
  return (
    ts.isFunctionDeclaration(statement) &&
    statement.name?.text === ROWS_FUNCTION
  );
}

/**
Everything in `source` that is not an import or a row, as `line: text`.
*/
function strangersIn(source: string): string[] {
  const file = ts.createSourceFile(
    ROWS_FILE,
    source,
    ts.ScriptTarget.Latest,
    true,
  );
  return file.statements
    .flatMap((statement): ts.Node[] => {
      if (isNamedImport(statement)) return [];
      return isRowsFunction(statement)
        ? strangersInRows(statement)
        : [statement];
    })
    .map((node) => {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      const [text = ""] = node.getText().split("\n", 1);
      return `${String(line + 1)}: ${text}`;
    });
}

/**
The file with one row, `row`'s members after its id, and `extra` around it.
*/
function fileWith(row: string, extra = "", before = ""): string {
  return `import { z } from "zod";
${extra}
export function operationRows(names = apiSchemaNames()) {
  const kits = kitSchemas(names);
  ${before}
  return [
    sessionOperation({ id: "kit", ${row} }),
  ];
}`;
}

describe("the API's rows file holds rows and nothing else", () => {
  it("finds only imports and rows in it", () => {
    const source = readFileSync(ROWS_FILE, "utf8");
    expect(source).toContain(`export function ${ROWS_FUNCTION}(`);
    expect(strangersIn(source)).toStrictEqual([]);
  });

  it.each([
    'method: "GET", path: "/v1/kits/:kitId"',
    'problems: ["NOT_FOUND"], answersBearer: true',
    "...noInput(), response: kits.one",
    "...signedInRead({ kitId: apiIdSchema() }, { v: z.string().max(40) })",
    "run: oneKit",
    "run: () => apiMeta()",
    "run: ({ holder }) => ({ data: bands(), scope: holder.scope })",
    "run: async (input) => (await oneKit(input)) ?? NOT_FOUND",
    "run: ({ query: { to, ...rest } }) => page({ ...rest, through: to })",
  ])("takes a row that says %s", (row) => {
    expect(strangersIn(fileWith(row))).toStrictEqual([]);
  });

  it.each([
    "run: (input) => { return oneKit(input); }",
    "run: function (input) { return oneKit(input); }",
    "run: (input) => (input.a ? oneKit(input) : other(input))",
    "run: async (input) => (await oneKit(input)) ?? OTHER",
    "run: async (input) => (await oneKit(input)) || NOT_FOUND",
    "run: (input) => oneKit(input, () => 1)",
    "run: (input) => oneKit(input.a + 1)",
    "run: (input = first()) => oneKit(input)",
    "run: ({ a = 1 }) => oneKit(a)",
    "run: wrapped(oneKit)",
    "run(input) { return oneKit(input); }",
    "path: `/v1/${name}`",
    'path: "/v1/" + name',
    "query: z.string().transform((text) => text.trim())",
    "response: (() => kits.one)()",
    "...{ gate: 1 }",
    "...other()",
    "...noInput(() => 1)",
    "extra: 1",
    '["id"]: 1',
    "gate",
  ])("refuses a row that says %s", (row) => {
    expect(strangersIn(fileWith(row))).toHaveLength(1);
  });

  it.each([
    "function helper() {}",
    "export function other() {}",
    "const LIMIT = 1;",
    "class Rows {}",
    "type Row = string;",
    "interface Row {}",
    "enum Row {}",
    'import "./effects";',
    'export * from "./kits";',
    "register();",
  ])("refuses %s beside the rows", (extra) => {
    expect(strangersIn(fileWith("run: oneKit", extra))).toStrictEqual([
      `2: ${extra}`,
    ]);
  });

  it.each([
    "let kit = kitSchemas(names);",
    "const LIMIT = 1;",
    "const helper = () => kits;",
    "const { one } = kitSchemas(names);",
    "if (names) register();",
    "function helper() {}",
    "register();",
  ])("refuses %s before them", (before) => {
    expect(strangersIn(fileWith("run: oneKit", "", before))).toStrictEqual([
      `5: ${before}`,
    ]);
  });

  it.each([
    "return rows;",
    "return [...rows];",
    "return [row];",
    "return [other({ id: 1 })];",
    "return [openOperation(row)];",
    "return [openOperation({}, 1)];",
    "return rows.map((row) => openOperation(row));",
    "",
  ])("refuses an answer that is %s", (answer) => {
    expect(
      strangersIn(`export function operationRows() { ${answer} }`),
    ).toHaveLength(1);
  });
});
