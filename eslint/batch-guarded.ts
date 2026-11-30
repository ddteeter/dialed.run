/**
 * `dialed/batch-guarded`: a write that goes into a `db.batch()` and can
 * change no row is wrapped in `guarded()` (`src/lib/sql/batch-guard.ts`),
 * or says why not (design 277 §4, design 308).
 *
 * A batch commits whatever each statement did. A write that can miss
 * changes no rows without an error while the statements after it still
 * land. So each such write either stops the batch on a miss (`guarded()`),
 * or carries, on the line before it,
 *
 *     // batch-unguarded -- <why a miss here is a correct no-op>
 *
 * with a reason of at least `MIN_REASON` characters, about that site.
 *
 * Can miss: an update or delete whose WHERE is anything but
 * `eq`/`inArray`/`and` over the columns of one key of the table
 * (`eslint/table-keys.ts`) asks for more than the row (`status =
 * 'pending'`, an owner, a subquery). An insert can miss when it inserts
 * what a `.select()` finds, when its conflict does nothing
 * (`onConflictDoNothing()`, the shape of a claim), or when its
 * `onConflictDoUpdate` has a `setWhere`. Into a batch: the builder is not
 * run where it is written. It sits in an array, is handed to a function,
 * or is held in a `const` that is. A write awaited on its own, or alone
 * in its batch, is one statement and is not checked.
 *
 * A named function that returns such a builder is not reported; each call
 * of it is, where the batch it joins can be read. An opt-out on the
 * builder inside the function settles it for every caller, so it is for a
 * write whose miss is a no-op in any batch (a sweep, a cleanup, a write
 * held to its caller's condition). A callback written in place has no
 * caller to follow, so its builder is reported where it is.
 *
 * A `.where()` put on an update or delete built somewhere else (returned
 * by a function, or held in a variable) is reported wherever it is: the
 * rule reads a WHERE where its builder is made, so it cannot read that
 * one, and no opt-out settles it.
 *
 * An opt-out on the line before nothing the rule holds is reported too,
 * so a reason cannot outlive its write.
 */
import type { Rule } from "eslint";
import ts from "typescript";

import { tableKeys, type TableKeys } from "./table-keys.ts";
import {
  declarationOf,
  enclosingFunction,
  isNamedHelper,
  tableReader,
  typedListener,
  unwrap,
  type FunctionLike,
  type Report,
} from "./typed.ts";

/**
The shortest reason an opt-out may give, as `fallow-ignore`'s is.
*/
export const MIN_REASON = 20;

const MARKER = "batch-unguarded";

type Kind = "update" | "delete" | "insert";

const KINDS: ReadonlySet<string> = new Set(["update", "delete", "insert"]);

const GUARD_FILE = "/src/lib/sql/batch-guard.ts";

/**
 * The `onConflictDoUpdate` fields that hold a condition on the update:
 * drizzle writes `where` (deprecated) and `setWhere` after the SET. A
 * `targetWhere` names a partial index, and decides nothing about the row.
 */
const CONFLICT_WHERE = ["where", "setWhere"] as const;

/**
The declarations of drizzle's update and delete builders, for `.where()`.
*/
const WRITE_BUILDERS =
  /\/drizzle-orm\/sqlite-core\/query-builders\/(?:update|delete)\.d\.c?ts$/u;

const LOGICAL: ReadonlySet<ts.SyntaxKind> = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

/**
A write whose WHERE goes beyond its key, and why the rule says so.
*/
interface Write {
  readonly kind: Kind;
  readonly table: string;
  readonly why: string;
}

/**
A write, and the whole expression that builds it (`db.update(t)…where()`).
*/
interface Found {
  readonly write: Write;
  readonly outer: ts.Expression;
}

/**
 * Where a builder ends up: run on its own, inside `guarded()`, in a batch
 * with other statements, returned to the callers of a named function, or
 * held in a `const`.
 */
type Position =
  | { readonly kind: "alone" | "guarded" | "batched" }
  | { readonly kind: "returned"; readonly fn: FunctionLike }
  | { readonly kind: "held"; readonly declaration: ts.VariableDeclaration };

const ALONE: Position = { kind: "alone" };
const GUARDED: Position = { kind: "guarded" };
const BATCHED: Position = { kind: "batched" };

function isKind(name: string): name is Kind {
  return KINDS.has(name);
}

/**
A wrapper a value passes through unchanged: `(x)`, `c ? x : y`, `c && x`.
*/
function isTransparent(
  parent: ts.Node,
  child: ts.Node,
): parent is ts.Expression {
  if (ts.isConditionalExpression(parent)) return parent.condition !== child;
  if (ts.isBinaryExpression(parent)) {
    return LOGICAL.has(parent.operatorToken.kind);
  }
  return (
    ts.isParenthesizedExpression(parent) ||
    ts.isNonNullExpression(parent) ||
    ts.isSatisfiesExpression(parent) ||
    ts.isAsExpression(parent)
  );
}

function isAsync(fn: FunctionLike): boolean {
  const modifiers = ts.canHaveModifiers(fn) ? ts.getModifiers(fn) : undefined;
  return (
    modifiers?.some(
      (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
    ) ?? false
  );
}

/**
 * A builder a function returns. An async function awaits what it returns,
 * so the statement runs there, alone; a named function's callers are
 * checked instead; a callback has no caller to check.
 */
function returnedFrom(fn: FunctionLike): Position {
  if (isAsync(fn) || isMappedForPromiseAll(fn)) return ALONE;
  return isNamedHelper(fn) ? { kind: "returned", fn } : BATCHED;
}

/**
`Promise.all(x)` or `Promise.allSettled(x)`, which awaits each of `x`.
*/
function isPromiseAll(node: ts.Node, x: ts.Expression): boolean {
  if (!ts.isCallExpression(node) || node.arguments[0] !== x) return false;
  const callee = node.expression;
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.expression.getText() === "Promise" &&
    (callee.name.text === "all" || callee.name.text === "allSettled")
  );
}

/**
 * The callback of `Promise.all(rows.map((row) => …))`: each statement it
 * returns is awaited on its own, so none is in a batch.
 */
function isMappedForPromiseAll(fn: FunctionLike): boolean {
  const map = fn.parent;
  const isMapped =
    ts.isCallExpression(map) &&
    ts.isPropertyAccessExpression(map.expression) &&
    map.expression.name.text === "map";
  return isMapped && isPromiseAll(map.parent, map);
}

/**
The array a `.batch([...])` or a `runGuarded(db, [...])` is given.
*/
function isBatchArray(array: ts.ArrayLiteralExpression): boolean {
  const call = array.parent;
  if (!ts.isCallExpression(call)) return false;
  const callee = call.expression;
  return ts.isPropertyAccessExpression(callee)
    ? callee.name.text === "batch" && call.arguments[0] === array
    : ts.isIdentifier(callee) &&
        callee.text === "runGuarded" &&
        call.arguments[1] === array;
}

/**
A batch of one statement: there is nothing after it to commit without it.
*/
function isLoneBatch(array: ts.ArrayLiteralExpression): boolean {
  const [only] = array.elements;
  return (
    isBatchArray(array) &&
    array.elements.length === 1 &&
    only !== undefined &&
    !ts.isSpreadElement(only)
  );
}

/**
 * A statement that runs where it is written: awaited, a statement of its
 * own, or the only one in its batch.
 */
function isRunHere(parent: ts.Node): boolean {
  return ts.isArrayLiteralExpression(parent)
    ? isLoneBatch(parent) || isPromiseAll(parent.parent, parent)
    : ts.isAwaitExpression(parent) ||
        ts.isExpressionStatement(parent) ||
        ts.isVoidExpression(parent);
}

function isReturn(parent: ts.Node, value: ts.Node): boolean {
  return (
    ts.isReturnStatement(parent) ||
    (ts.isArrowFunction(parent) && parent.body === value)
  );
}

/**
A method called on a builder: its name, and what it is given.
*/
interface Link {
  readonly name: string;
  readonly arguments: readonly ts.Expression[];
}

/**
The whole chain a builder's first call starts, and each call made on it.
*/
function chainOf(root: ts.CallExpression) {
  let outer: ts.Expression = root;
  const links: Link[] = [];
  for (;;) {
    const access = outer.parent;
    if (
      !ts.isPropertyAccessExpression(access) ||
      !ts.isCallExpression(access.parent) ||
      access.parent.expression !== access
    ) {
      return { outer, links };
    }
    links.push({ name: access.name.text, arguments: access.parent.arguments });
    outer = access.parent;
  }
}

function linkNamed(links: readonly Link[], name: string): Link | undefined {
  return links.find((link) => link.name === name);
}

function createChecks(program: ts.Program) {
  const checker = program.getTypeChecker();
  const keys: TableKeys = tableKeys(program);
  const tables = tableReader(checker);
  const returnsCache = new WeakMap<ts.Node, readonly Write[]>();
  const inProgress = new WeakSet<ts.Node>();

  function isDrizzle(call: ts.CallExpression): boolean {
    const declaration = checker.getResolvedSignature(call)?.getDeclaration();
    const file = declaration?.getSourceFile().fileName;
    return file?.includes("/drizzle-orm/") ?? false;
  }

  /**
  SQL, a column or a subquery, where a WHERE compares to a plain value.
  */
  function isSql(expression: ts.Expression): boolean {
    const type = checker.getTypeAtLocation(expression);
    const parts = type.isUnion() ? type.types : [type];
    return parts.some(
      (part) =>
        checker.getPropertyOfType(checker.getApparentType(part), "getSQL") !==
        undefined,
    );
  }

  function tableName(expression: ts.Expression): string | undefined {
    const names = tables.namesOf(checker.getTypeAtLocation(expression));
    return names?.length === 1 ? names[0] : undefined;
  }

  /**
  The column of `table` an expression names: `follows.followerId`.
  */
  function ownColumn(
    expression: ts.Expression | undefined,
    table: string,
  ): string | undefined {
    const column = expression && unwrap(expression);
    if (column === undefined || !ts.isPropertyAccessExpression(column)) {
      return undefined;
    }
    return tableName(column.expression) === table
      ? column.name.text
      : undefined;
  }

  function comparedColumn(
    call: ts.CallExpression,
    table: string,
  ): readonly string[] | undefined {
    const [left, right] = call.arguments;
    const column = ownColumn(left, table);
    const isPlain = right !== undefined && !isSql(right);
    return column !== undefined && isPlain ? [column] : undefined;
  }

  /**
   * A predicate held in a `const` reads as what the `const` was given:
   * `const mine = eq(t.id, id)`. Anything else stays as it is written.
   */
  function builtAs(expression: ts.Expression): ts.Expression {
    if (!ts.isIdentifier(expression)) return expression;
    const declaration =
      checker.getSymbolAtLocation(expression)?.valueDeclaration;
    const isConst =
      declaration !== undefined &&
      ts.isVariableDeclaration(declaration) &&
      (ts.getCombinedNodeFlags(declaration) & ts.NodeFlags.Const) !== 0;
    return isConst && declaration.initializer !== undefined
      ? unwrap(declaration.initializer)
      : expression;
  }

  /**
   * The columns a WHERE names, when it is only `eq`/`inArray`/`and` on the
   * table's own columns against plain values; undefined for anything else.
   */
  function whereColumns(
    expression: ts.Expression,
    table: string,
  ): readonly string[] | undefined {
    const call = builtAs(unwrap(expression));
    const isReadable =
      ts.isCallExpression(call) &&
      ts.isIdentifier(call.expression) &&
      isDrizzle(call);
    if (!isReadable) return undefined;
    const name = call.expression.getText();
    if (name === "eq" || name === "inArray") return comparedColumn(call, table);
    if (name !== "and" || call.arguments.length === 0) return undefined;
    const columns: string[] = [];
    for (const argument of call.arguments) {
      const inner = whereColumns(argument, table);
      if (inner === undefined) return undefined;
      columns.push(...inner);
    }
    return columns;
  }

  /**
  Why a WHERE goes beyond the table's keys, or undefined if it does not.
  */
  function beyondKey(
    where: ts.Expression | undefined,
    table: string,
  ): string | undefined {
    // No WHERE is every row: there is no condition to miss.
    if (where === undefined) return undefined;
    const columns = whereColumns(where, table);
    if (columns === undefined) {
      return "its WHERE is more than `eq`/`inArray` on the table's own columns";
    }
    const tableKeysHere = keys.get(table);
    if (tableKeysHere === undefined) {
      return "the table's keys cannot be read from its `sqliteTable(...)`";
    }
    const isWithinOne = tableKeysHere.some((key) =>
      columns.every((column) => key.has(column)),
    );
    if (isWithinOne) return undefined;
    const named = [...new Set(columns)].map((column) => `\`${column}\``);
    return `no one key of the table holds ${named.join(" and ")}`;
  }

  /**
   * Whether an `onConflictDoUpdate` config holds a condition on its update
   * (`setWhere`, or the `where` drizzle still takes for it), read from its
   * type, so a config a function builds is read too.
   */
  function hasConflictWhere(config: ts.Expression): boolean {
    const type = checker.getTypeAtLocation(config);
    return CONFLICT_WHERE.some(
      (name) => checker.getPropertyOfType(type, name) !== undefined,
    );
  }

  /**
   * Why an insert can write no row while its batch goes on, or undefined
   * for one that writes its row or fails (design 308).
   */
  function insertMiss(links: readonly Link[]): string | undefined {
    if (linkNamed(links, "select") !== undefined) {
      return "it inserts what a select finds, which may be no row";
    }
    if (linkNamed(links, "onConflictDoNothing") !== undefined) {
      return "its conflict does nothing, so it can write no row";
    }
    const [config] = linkNamed(links, "onConflictDoUpdate")?.arguments ?? [];
    return config !== undefined && hasConflictWhere(config)
      ? "its conflict update has a `setWhere`, so a conflict can change no row"
      : undefined;
  }

  /**
  Why an update or delete can change no row: a WHERE beyond the key.
  */
  function whereMiss(links: readonly Link[], table: string | undefined) {
    return table === undefined
      ? "which table it writes cannot be read from its type"
      : beyondKey(linkNamed(links, "where")?.arguments[0], table);
  }

  /**
   * An `.update(t)` or `.delete(t)` whose WHERE goes beyond `t`'s key, or
   * an `.insert(t)` that can write no row.
   */
  function directWrite(call: ts.CallExpression): Found | undefined {
    const built = tables.tableCall(call);
    if (built === undefined || !isKind(built.method)) return undefined;
    const kind = built.method;
    const { outer, links } = chainOf(call);
    const table = tableName(built.table);
    const why = kind === "insert" ? insertMiss(links) : whereMiss(links, table);
    return why === undefined
      ? undefined
      : { write: { kind, table: table ?? "a table", why }, outer };
  }

  /**
  A beyond-key write built here, or returned by the function called here.
  */
  function writeAt(call: ts.CallExpression): Found | undefined {
    const direct = directWrite(call);
    if (direct !== undefined) return direct;
    const [write] = helperReturns(declarationOf(checker, call));
    return write && { write, outer: chainOf(call).outer };
  }

  function isGuardCall(call: ts.CallExpression): boolean {
    if (!ts.isIdentifier(call.expression) || call.expression.text !== "guarded")
      return false;
    const declaration = declarationOf(checker, call);
    return declaration?.getSourceFile().fileName.endsWith(GUARD_FILE) ?? false;
  }

  /**
  A value a call is given: `guarded()`'s write, or any other argument.
  */
  function passedTo(call: ts.CallExpression, value: ts.Expression): Position {
    const isGuarded = isGuardCall(call) && call.arguments[1] === value;
    return isGuarded ? GUARDED : BATCHED;
  }

  function positionOf(node: ts.Expression): Position {
    let current = node;
    while (isTransparent(current.parent, current)) current = current.parent;
    const parent = current.parent;
    if (isRunHere(parent)) return ALONE;
    if (ts.isCallExpression(parent)) return passedTo(parent, current);
    if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name)) {
      return { kind: "held", declaration: parent };
    }
    const fn = isReturn(parent, current)
      ? enclosingFunction(current)
      : undefined;
    return fn === undefined ? BATCHED : returnedFrom(fn);
  }

  /**
  The variable an identifier reads, through `{ shorthand }` too.
  */
  function variableOf(identifier: ts.Identifier): ts.Symbol | undefined {
    return ts.isShorthandPropertyAssignment(identifier.parent)
      ? checker.getShorthandAssignmentValueSymbol(identifier.parent)
      : checker.getSymbolAtLocation(identifier);
  }

  /**
  Every later use of a held builder's variable.
  */
  function referencesOf(
    declaration: ts.VariableDeclaration,
  ): readonly ts.Identifier[] {
    const { name } = declaration;
    const symbol = checker.getSymbolAtLocation(name);
    if (symbol === undefined || !ts.isIdentifier(name)) return [];
    const scope = enclosingFunction(declaration) ?? declaration.getSourceFile();
    const references: ts.Identifier[] = [];
    const visit = (node: ts.Node): void => {
      const isReference =
        ts.isIdentifier(node) &&
        node !== name &&
        node.text === name.text &&
        variableOf(node) === symbol;
      if (isReference) references.push(node);
      ts.forEachChild(node, visit);
    };
    visit(scope);
    return references;
  }

  /**
  Where a builder ends up, through any `const` that holds it.
  */
  function outcomes(node: ts.Expression): readonly Position[] {
    const position = positionOf(node);
    return position.kind === "held"
      ? referencesOf(position.declaration).flatMap((reference) =>
          outcomes(reference),
        )
      : [position];
  }

  /**
   * A write `fn` returns for its callers to settle: returned, and with no
   * opt-out on it there, which would settle it for all of them.
   */
  function isOpenReturn(found: Found, fn: FunctionLike): boolean {
    const isReturned = outcomes(found.outer).some(
      (position) => position.kind === "returned" && position.fn === fn,
    );
    return isReturned && optOutAbove(found.outer) === undefined;
  }

  /**
  The beyond-key writes a named function hands back to its callers.
  */
  function helperReturns(fn: FunctionLike | undefined): readonly Write[] {
    if (fn?.body === undefined || isAsync(fn) || !isNamedHelper(fn)) return [];
    const cached = returnsCache.get(fn);
    if (cached !== undefined) return cached;
    if (inProgress.has(fn)) return [];
    inProgress.add(fn);
    const writes: Write[] = [];
    const visit = (node: ts.Node): void => {
      const found = ts.isCallExpression(node) ? writeAt(node) : undefined;
      if (found !== undefined && isOpenReturn(found, fn)) {
        writes.push(found.write);
      }
      ts.forEachChild(node, visit);
    };
    visit(fn.body);
    inProgress.delete(fn);
    returnsCache.set(fn, writes);
    return writes;
  }

  /**
   * The write at a call that is this file's to settle: one that goes into
   * a batch here (`shouldSettle`), or one a named function returns, which may
   * settle it once for every caller.
   */
  function siteAt(call: ts.CallExpression): Site | undefined {
    const found = writeAt(call);
    if (found === undefined) return undefined;
    const positions = outcomes(found.outer);
    const shouldSettle = positions.some(
      (position) => position.kind === "batched",
    );
    const isReturned = positions.some(
      (position) => position.kind === "returned",
    );
    return shouldSettle || isReturned ? { ...found, shouldSettle } : undefined;
  }

  /**
   * The update or delete a chain is built on, if the chain itself builds
   * it: `db.update(t).set(…)`, not `helper(db).set(…)` or `held.set(…)`.
   */
  function isBuiltInChain(expression: ts.Expression): boolean {
    let current = unwrap(expression);
    while (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression)
    ) {
      const built = tables.tableCall(current);
      if (built !== undefined && isKind(built.method)) return true;
      current = unwrap(current.expression.expression);
    }
    return false;
  }

  /**
   * A `.where()` put on an update or delete built somewhere else: a
   * function returned it, or a variable holds it. The rule reads a WHERE
   * where its builder is made, so it cannot read this one (#1281).
   */
  function isLateWhere(call: ts.CallExpression): boolean {
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee) || callee.name.text !== "where")
      return false;
    const declaration = checker.getResolvedSignature(call)?.getDeclaration();
    const file = declaration?.getSourceFile().fileName ?? "";
    return WRITE_BUILDERS.test(file) && !isBuiltInChain(callee.expression);
  }

  return { siteAt, isLateWhere };
}

interface Site extends Found {
  readonly shouldSettle: boolean;
}

/**
An opt-out: the line its marker is on, from 0, and the reason it gives.
*/
interface OptOut {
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
 * on a branch: `? // batch-unguarded -- …`.
 */
function commentOn(line: string | undefined): string | undefined {
  const trimmed = line?.trim().replace(/^[?:]\s*/u, "");
  return trimmed?.startsWith("//") === true
    ? trimmed.slice(2).trim()
    : undefined;
}

/**
 * The opt-out on the lines before a builder: the marker, then any `//`
 * lines that carry its reason on, with nothing else between them and the
 * builder.
 */
function optOutAbove(node: ts.Node): OptOut | undefined {
  const sourceFile = node.getSourceFile();
  const lines = linesOf(sourceFile);
  const start = node.getStart(sourceFile);
  const { line } = sourceFile.getLineAndCharacterOfPosition(start);
  const reason: string[] = [];
  for (let index = line - 1; index >= 0; index -= 1) {
    const text = commentOn(lines[index]);
    if (text === undefined) return undefined;
    if (text.startsWith(MARKER)) {
      reason.unshift(text.slice(MARKER.length).replace(/^\s*--/u, ""));
      return { line: index, reason: reason.join(" ").trim() };
    }
    reason.unshift(text);
  }
  return undefined;
}

/**
Every line of a file that starts an opt-out.
*/
function markerLines(sourceFile: ts.SourceFile): readonly number[] {
  const marked: number[] = [];
  for (const [index, line] of linesOf(sourceFile).entries()) {
    if (commentOn(line)?.startsWith(MARKER) === true) marked.push(index);
  }
  return marked;
}

const meta: Rule.RuleMetaData = {
  type: "problem",
  docs: {
    description:
      "A batched write that can change no row is wrapped in guarded(), or says why not (designs 277 and 308).",
  },
  schema: [],
  messages: {
    noTypes:
      "dialed/batch-guarded needs type information: run it with typed linting.",
    unguarded:
      "This {{kind}} of `{{table}}` goes into a batch and can change no rows while the rest still commits: {{why}}. If a miss must stop the batch, wrap it in `guarded()` (src/lib/sql/batch-guard.ts). If a miss is a correct no-op, say why on the line before it: `// batch-unguarded -- <reason>`.",
    shortReason:
      "A `batch-unguarded` opt-out gives its reason after `--`, in at least {{min}} characters: why a miss at this site is a correct no-op.",
    lateWhere:
      "This `.where()` is put on an update or delete built somewhere else, so dialed/batch-guarded cannot read it. Build the WHERE where the builder is made: pass the condition to the function that builds it.",
    unused:
      "This `batch-unguarded` opt-out is on the line before nothing the rule checks. Remove it, or move it to the line before the write.",
  },
};

function checkFile(
  context: Rule.RuleContext,
  program: ts.Program,
  sourceFile: ts.SourceFile,
  report: Report,
): void {
  const checks = createChecks(program);
  const used = new Set<number>();
  const reportLine = (line: number, messageId: string): void => {
    const start = sourceFile.getPositionOfLineAndCharacter(line, 0);
    const length = linesOf(sourceFile)[line]?.length ?? 0;
    context.report({
      loc: {
        start: context.sourceCode.getLocFromIndex(start),
        end: context.sourceCode.getLocFromIndex(start + length),
      },
      messageId,
      data: { min: String(MIN_REASON) },
    });
  };
  const settle = (site: Site): void => {
    const optOut = optOutAbove(site.outer);
    if (optOut === undefined) {
      if (site.shouldSettle) report(site.outer, "unguarded", { ...site.write });
      return;
    }
    used.add(optOut.line);
    if (optOut.reason.length < MIN_REASON) {
      reportLine(optOut.line, "shortReason");
    }
  };
  const visit = (current: ts.Node): void => {
    if (ts.isCallExpression(current)) {
      const site = checks.siteAt(current);
      if (site !== undefined) settle(site);
      if (checks.isLateWhere(current)) report(current, "lateWhere");
    }
    ts.forEachChild(current, visit);
  };
  visit(sourceFile);
  for (const line of markerLines(sourceFile)) {
    if (!used.has(line)) reportLine(line, "unused");
  }
}

export const batchGuarded: Rule.RuleModule = {
  meta,
  create: (context) =>
    typedListener(context, (program, sourceFile, report) => {
      checkFile(context, program, sourceFile, report);
    }),
};
