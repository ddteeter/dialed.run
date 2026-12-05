/**
 * `dialed/in-list-bounded`: an IN list read at run time is chunked, a
 * subquery, or states what caps it (#1584).
 *
 * D1 refuses a statement with more than 100 bound parameters, and drizzle's
 * `inArray` and `notInArray` bind one per item. A list read at run time
 * passes every test at seeded sizes and fails for the first runner with
 * enough rows (#98, #117, #1038). So the rule reads each call's list, and
 * passes one that is:
 *
 * 1. not an array, by its type: a subquery or SQL;
 * 2. fixed before any row is read: written out, a tuple, a module-scope
 *    constant, or an array whose element type is a closed set of literals;
 * 3. a chunk: the parameter of the callback `readInChunks` runs, or of a
 *    callback over (or a `for…of` loop over) `chunked(x, n)`;
 * 4. rows read under drizzle's `.limit(K)`, or cut by `.slice(0, K)`;
 * 5. mapped, filtered, sorted, spread or de-duplicated from any of these
 *    (`flatMap` is not: it can grow a list);
 * 6. a named function's parameter: then each call's argument is held to
 *    this list, through helpers and object properties, and reported at the
 *    call, as `dialed/table-writes` follows a table to its caller. Such a
 *    function handed on as a value is reported where it is handed on.
 *
 * Every size in 3 and 4 is read from its literal type and must be at most
 * `IN_LIST_CHUNK`, which is read from `src/lib/chunked.ts`'s own type.
 * Lists of kinds 3–6 written in one `and()`/`or()`/`.where()` tree share
 * the statement's hundred, so two or more are reported unless their proved
 * bounds add up to `IN_LIST_CHUNK` or less (#491).
 *
 * Anything else is reported. What caps a list the rule cannot read (a
 * schema's `.max`, a limit inside another helper) is said on the line
 * before the `inArray`, before the declaration that makes the list, or
 * before the call that hands it over:
 *
 *     // in-list-bounded -- <what caps the list>
 *
 * with a reason of at least `MIN_REASON` characters. An opt-out on the
 * line before nothing the rule holds is reported too.
 */
import type { Rule } from "eslint";
import ts from "typescript";

import { optOutAbove, reportMarkers, type OptOut } from "./opt-out.ts";
import {
  bodyReader,
  declarationOf,
  isFunctionLike,
  isNamedHelper,
  typeAtPath,
  typedRule,
  type FunctionLike,
  type Report,
} from "./typed.ts";

const MARKER = "in-list-bounded";

/**
Where `readInChunks`, `chunked` and `IN_LIST_CHUNK` live.
*/
export const CHUNKED_HOME = "src/lib/chunked.ts";

/**
Array methods whose result is no longer than the list they are called on.
*/
const NO_LONGER: ReadonlySet<string> = new Set([
  "filter",
  "map",
  "reverse",
  "slice",
  "sort",
  "toReversed",
  "toSorted",
]);

const COMBINERS: ReadonlySet<string> = new Set(["and", "not", "or"]);

/**
Which parameter of a named function a list comes from, then which properties.
*/
interface Origin {
  readonly fn: FunctionLike;
  readonly index: number;
  readonly path: readonly string[];
}

/**
 * What the rule knows of a list: fixed before any row is read (with its
 * length when the type says it), settled by an opt-out, read at run time
 * under a proved bound (plus the parameters whose callers must prove
 * theirs), or unbounded, and why.
 */
type Verdict =
  | { readonly kind: "fixed"; readonly length: number | undefined }
  | { readonly kind: "settled" }
  | {
      readonly kind: "runtime";
      readonly bound: number;
      readonly origins: readonly Origin[];
    }
  | { readonly kind: "unbounded"; readonly why: string };

type Runtime = Extract<Verdict, { kind: "runtime" }>;

const SETTLED: Verdict = { kind: "settled" };

function unbounded(why: string): Verdict {
  return { kind: "unbounded", why };
}

/**
A list at a call: an argument, then which of its properties.
*/
interface Located {
  readonly expression: ts.Expression;
  readonly path: readonly string[];
}

type OnOptOut = (optOut: OptOut) => void;

function strip(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isAsExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function nameOf(fn: FunctionLike): string {
  const named = fn.name ?? (isVariableArrow(fn) ? fn.parent.name : undefined);
  return named === undefined ? "this function" : named.getText();
}

function isVariableArrow(
  fn: FunctionLike,
): fn is FunctionLike & { parent: ts.VariableDeclaration } {
  return ts.isVariableDeclaration(fn.parent);
}

function shortText(node: ts.Node): string {
  const text = node.getText().replaceAll(/\s+/gu, " ");
  return text.length > 40 ? `${text.slice(0, 39)}…` : text;
}

/**
 * The sum of lists side by side in one array: fixed if every part is, and
 * otherwise as long as the runtime parts' bounds and the fixed parts'
 * lengths together. A fixed part whose length the type does not say makes
 * the sum unknown.
 */
function sumOf(parts: readonly Verdict[], written: number): Verdict {
  type Fixed = Extract<Verdict, { kind: "fixed" }>;
  const open = parts.find((part) => part.kind === "unbounded");
  if (open !== undefined) return open;
  const fixed = parts.filter((part): part is Fixed => part.kind === "fixed");
  const runtimes = parts.filter(
    (part): part is Runtime => part.kind === "runtime",
  );
  const lengths = fixed
    .map((part) => part.length)
    .filter((length) => length !== undefined);
  const isKnown = lengths.length === fixed.length;
  const fixedLength = lengths.reduce((sum, length) => sum + length, written);
  if (fixed.length === parts.length) {
    return { kind: "fixed", length: isKnown ? fixedLength : undefined };
  }
  if (runtimes.length === 0) return SETTLED;
  return isKnown
    ? {
        kind: "runtime",
        bound: runtimes.reduce((sum, part) => sum + part.bound, fixedLength),
        origins: runtimes.flatMap((part) => part.origins),
      }
    : unbounded("a constant list of unknown length beside a runtime one");
}

/**
Either of two lists: the longer, and every parameter either needs.
*/
function eitherOf(first: Verdict, second: Verdict): Verdict {
  if (first.kind === "unbounded") return first;
  if (second.kind === "unbounded") return second;
  if (first.kind === "fixed" && second.kind === "fixed") {
    const length =
      first.length === undefined || second.length === undefined
        ? undefined
        : Math.max(first.length, second.length);
    return { kind: "fixed", length };
  }
  const runtimes = [first, second].filter(
    (part): part is Runtime => part.kind === "runtime",
  );
  if (runtimes.length === 0) return SETTLED;
  return {
    kind: "runtime",
    bound: Math.max(...runtimes.map((part) => part.bound)),
    origins: runtimes.flatMap((part) => part.origins),
  };
}

/**
 * What the rule reads from the program: drizzle's calls by their
 * declarations, `chunked.ts`'s helpers and cap by theirs, and literal
 * sizes by their types.
 */
function createReader(program: ts.Program) {
  const checker = program.getTypeChecker();
  const home = program
    .getSourceFiles()
    .find((file) => file.fileName.endsWith(`/${CHUNKED_HOME}`));

  function capOf(): number {
    const declaration = home?.statements
      .filter((statement) => ts.isVariableStatement(statement))
      .flatMap((statement) => statement.declarationList.declarations)
      .find((item) => item.name.getText() === "IN_LIST_CHUNK");
    const type = declaration && checker.getTypeAtLocation(declaration.name);
    return type?.isNumberLiteral() === true ? type.value : 0;
  }

  const cap = capOf();

  function declared(call: ts.CallExpression): ts.Declaration | undefined {
    return checker.getResolvedSignature(call)?.getDeclaration();
  }

  function declaredName(declaration: ts.Declaration): string | undefined {
    const name = ts.getNameOfDeclaration(declaration);
    return name === undefined ? undefined : name.getText();
  }

  /**
  Whether a call runs one of drizzle's functions or methods of these names.
  */
  function isDrizzle(
    call: ts.CallExpression,
    names: ReadonlySet<string>,
  ): boolean {
    const declaration = declared(call);
    if (declaration === undefined) return false;
    const name = declaredName(declaration);
    const file = declaration.getSourceFile().fileName;
    return (
      name !== undefined && names.has(name) && file.includes("/drizzle-orm/")
    );
  }

  /**
  Whether a call runs `chunked.ts`'s function of this name.
  */
  function isHome(call: ts.CallExpression, name: string): boolean {
    const declaration = declared(call);
    return (
      declaration !== undefined &&
      declaration.getSourceFile() === home &&
      declaredName(declaration) === name
    );
  }

  /**
  An array method's name, when the call is one (by the lib's declaration).
  */
  function arrayMethod(call: ts.CallExpression): string | undefined {
    const declaration = declared(call);
    const owner = declaration?.parent;
    if (owner === undefined || !ts.isInterfaceDeclaration(owner)) {
      return undefined;
    }
    const isArray = ["Array", "ReadonlyArray"].includes(owner.name.text);
    return isArray && declaration !== undefined
      ? declaredName(declaration)
      : undefined;
  }

  /**
  Whether a call is `Array.from(x)`, by the lib's declaration.
  */
  function isArrayFrom(call: ts.CallExpression): boolean {
    const owner = declared(call)?.parent;
    return (
      owner !== undefined &&
      ts.isInterfaceDeclaration(owner) &&
      owner.name.text === "ArrayConstructor"
    );
  }

  /**
  The largest value a number's literal type allows, if it is one.
  */
  function literalNumber(expression: ts.Expression): number | undefined {
    const type = checker.getTypeAtLocation(expression);
    const parts = type.isUnion() ? type.types : [type];
    const values = parts.map((part) =>
      part.isNumberLiteral() ? part.value : undefined,
    );
    return values.every((value) => value !== undefined)
      ? Math.max(...values)
      : undefined;
  }

  return {
    checker,
    cap,
    isDrizzle,
    isHome,
    arrayMethod,
    isArrayFrom,
    literalNumber,
  };
}

type Reader = ReturnType<typeof createReader>;

const IN_LISTS: ReadonlySet<string> = new Set(["inArray", "notInArray"]);
const LIMITS: ReadonlySet<string> = new Set(["limit"]);
const WHERES: ReadonlySet<string> = new Set(["where"]);

const NULLISH = ts.TypeFlags.Null | ts.TypeFlags.Undefined | ts.TypeFlags.Void;

/**
What the list's type alone says: not an array, a tuple, or a closed set.
*/
function typeVerdict(
  checker: ts.TypeChecker,
  type: ts.Type,
): Verdict | undefined {
  const parts = (type.isUnion() ? type.types : [type]).filter(
    (part) => (part.flags & NULLISH) === 0,
  );
  if (parts.length === 0) return undefined;
  if (parts.every((part) => !canBeList(checker, part))) {
    return { kind: "fixed", length: undefined };
  }
  if (parts.every((part) => checker.isTupleType(part))) {
    const lengths = parts.map((part) => tupleLength(checker, part));
    return {
      kind: "fixed",
      length: lengths.every((length) => length !== undefined)
        ? Math.max(...lengths)
        : undefined,
    };
  }
  return parts.every((part) => isClosedSet(checker, part))
    ? { kind: "fixed", length: undefined }
    : undefined;
}

const UNTYPED = ts.TypeFlags.Any | ts.TypeFlags.Unknown;

/**
 * Whether a value of this type may be a list of items: an array, anything
 * iterable but a string (a `Set`, a `Map`'s keys) that a list can be made
 * from, or a type that says nothing. The rest (a subquery, `SQL`, a word
 * standing for "all") are not.
 */
function canBeList(checker: ts.TypeChecker, type: ts.Type): boolean {
  if ((type.flags & ts.TypeFlags.StringLike) !== 0) return false;
  if ((type.flags & UNTYPED) !== 0 || checker.isArrayLikeType(type)) {
    return true;
  }
  return checker
    .getPropertiesOfType(checker.getApparentType(type))
    .some((property) => property.name.startsWith("__@iterator"));
}

/**
A tuple's length, when its type gives one (a variadic tuple's does not).
*/
function tupleLength(
  checker: ts.TypeChecker,
  type: ts.Type,
): number | undefined {
  const length = checker.getPropertyOfType(type, "length");
  const value = length && checker.getTypeOfSymbol(length);
  return value?.isNumberLiteral() === true ? value.value : undefined;
}

const LITERAL_FLAGS =
  ts.TypeFlags.StringLiteral |
  ts.TypeFlags.NumberLiteral |
  ts.TypeFlags.BooleanLiteral |
  ts.TypeFlags.EnumLiteral;

/**
An array whose items can only be one of a few literals.
*/
function isClosedSet(checker: ts.TypeChecker, type: ts.Type): boolean {
  const item = checker.getIndexTypeOfType(type, ts.IndexKind.Number);
  if (item === undefined) return false;
  const parts = item.isUnion() ? item.types : [item];
  return parts.every((part) => (part.flags & LITERAL_FLAGS) !== 0);
}

/**
 * Classifies lists. `onOptOut` hears of each opt-out the classification
 * leans on, so the file being linted can tell a used marker from a stray.
 */
function createClassifier(reader: Reader, onOptOut: OnOptOut) {
  const { checker, cap } = reader;

  function runtime(bound: number, origins: readonly Origin[]): Verdict {
    return bound > cap
      ? unbounded(`may hold ${String(bound)}, over IN_LIST_CHUNK`)
      : { kind: "runtime", bound, origins };
  }

  /**
  The size of the chunks a `chunked(x, n)` call, or a const holding one, makes.
  */
  function chunkedSize(expression: ts.Expression): Verdict | undefined {
    const value = strip(expression);
    if (ts.isIdentifier(value)) {
      const declaration = valueDeclarationOf(value);
      return declaration !== undefined &&
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer !== undefined
        ? chunkedSize(declaration.initializer)
        : undefined;
    }
    return ts.isCallExpression(value) && reader.isHome(value, "chunked")
      ? sizeVerdict(value.arguments[1])
      : undefined;
  }

  function sizeVerdict(size: ts.Expression | undefined): Verdict {
    if (size === undefined) return runtime(cap, []);
    const value = reader.literalNumber(size);
    return value === undefined
      ? unbounded("chunks of a size no literal type gives")
      : runtime(value, []);
  }

  /**
  A callback's first parameter that is one chunk of a list, if it is.
  */
  function chunkParameter(
    fn: FunctionLike,
    index: number,
  ): Verdict | undefined {
    const call = fn.parent;
    const isCallback =
      index === 0 &&
      (ts.isArrowFunction(fn) || ts.isFunctionExpression(fn)) &&
      ts.isCallExpression(call);
    if (!isCallback) return undefined;
    if (reader.isHome(call, "readInChunks")) {
      return call.arguments[1] === fn
        ? sizeVerdict(call.arguments[2])
        : undefined;
    }
    const callee = call.expression;
    return ts.isPropertyAccessExpression(callee) && call.arguments[0] === fn
      ? chunkedSize(callee.expression)
      : undefined;
  }

  function valueDeclarationOf(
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
  The opt-out before a declaration's statement, told to `onOptOut`.
  */
  function isOptedOut(node: ts.Node): boolean {
    const optOut = optOutAbove(MARKER, node);
    if (optOut !== undefined) onOptOut(optOut);
    return optOut !== undefined;
  }

  function fromParameter(
    parameter: ts.ParameterDeclaration,
    path: readonly string[],
  ): Verdict {
    const fn = parameter.parent;
    if (!isFunctionLike(fn))
      return unbounded("a parameter the rule cannot follow");
    const index = fn.parameters.indexOf(parameter);
    const chunk = path.length === 0 ? chunkParameter(fn, index) : undefined;
    if (chunk !== undefined) return chunk;
    if (isNamedHelper(fn)) return runtime(0, [{ fn, index, path }]);
    return unbounded("a parameter of a callback written in place");
  }

  /**
  A name bound by destructuring: from a parameter, or from a `const`.
  */
  function fromBinding(
    element: ts.BindingElement,
    path: readonly string[],
    depth: number,
  ): Verdict {
    const keys = [...path];
    let current = element;
    for (;;) {
      const pattern = current.parent;
      if (!ts.isObjectBindingPattern(pattern)) {
        return unbounded("an item of a destructured list");
      }
      keys.unshift((current.propertyName ?? current.name).getText());
      const holder = pattern.parent;
      if (ts.isParameter(holder)) return fromParameter(holder, keys);
      if (!ts.isBindingElement(holder)) {
        return fromVariable(holder, keys, depth);
      }
      current = holder;
    }
  }

  function fromVariable(
    declaration: ts.VariableDeclaration,
    path: readonly string[],
    depth: number,
  ): Verdict {
    const list = declaration.parent;
    const loop = list.parent;
    if (ts.isForOfStatement(loop)) {
      return (
        chunkedSize(loop.expression) ?? unbounded("an item of a loop's list")
      );
    }
    if (ts.isVariableStatement(loop) && isOptedOut(loop)) return SETTLED;
    if ((list.flags & ts.NodeFlags.Const) === 0) {
      return unbounded("a `let` can be given another list");
    }
    if (ts.isSourceFile(loop.parent)) {
      return { kind: "fixed", length: undefined };
    }
    const { initializer } = declaration;
    return initializer === undefined
      ? unbounded("declared with no value")
      : classify(initializer, path, depth + 1);
  }

  function fromIdentifier(
    identifier: ts.Identifier,
    path: readonly string[],
    depth: number,
  ): Verdict {
    const declaration = valueDeclarationOf(identifier);
    if (declaration === undefined) {
      return unbounded(
        `\`${identifier.text}\`, declared nowhere the rule reads`,
      );
    }
    if (ts.isParameter(declaration)) return fromParameter(declaration, path);
    if (ts.isBindingElement(declaration)) {
      return fromBinding(declaration, path, depth);
    }
    if (ts.isVariableDeclaration(declaration)) {
      return fromVariable(declaration, path, depth);
    }
    return unbounded(`\`${identifier.text}\``);
  }

  function fromArray(
    array: ts.ArrayLiteralExpression,
    path: readonly string[],
    depth: number,
  ): Verdict {
    if (path.length > 0) return unbounded("a property of a written list");
    const spreads = array.elements.filter((element) =>
      ts.isSpreadElement(element),
    );
    const parts = spreads.map((spread) =>
      classify(spread.expression, [], depth + 1),
    );
    const written = array.elements.length - spreads.length;
    const sum = sumOf(parts, written);
    return sum.kind === "runtime" ? runtime(sum.bound, sum.origins) : sum;
  }

  function fromObject(
    object: ts.ObjectLiteralExpression,
    path: readonly string[],
    depth: number,
  ): Verdict {
    const [key, ...rest] = path;
    const property = object.properties.find(
      (candidate) => candidate.name?.getText() === key,
    );
    if (property !== undefined && ts.isPropertyAssignment(property)) {
      return classify(property.initializer, rest, depth + 1);
    }
    if (property !== undefined && ts.isShorthandPropertyAssignment(property)) {
      return fromIdentifier(property.name, rest, depth + 1);
    }
    return unbounded(`\`${key ?? ""}\`, not written in the object`);
  }

  /**
  Rows read under drizzle's `.limit(K)`: at most K.
  */
  function fromAwait(awaited: ts.AwaitExpression): Verdict {
    let current = strip(awaited.expression);
    while (
      ts.isCallExpression(current) &&
      ts.isPropertyAccessExpression(current.expression)
    ) {
      if (reader.isDrizzle(current, LIMITS)) {
        const [limit] = current.arguments;
        const value = limit && reader.literalNumber(limit);
        return value === undefined
          ? unbounded("rows read under a `.limit()` no literal type gives")
          : runtime(value, []);
      }
      current = strip(current.expression.expression);
    }
    return unbounded(`rows read with no \`.limit()\` (${shortText(awaited)})`);
  }

  function fromSlice(call: ts.CallExpression, depth: number): Verdict {
    const [start, end] = call.arguments;
    const receiver = receiverOf(call, depth);
    if (start === undefined || end === undefined) return receiver;
    const isFromStart = reader.literalNumber(start) === 0;
    const count = reader.literalNumber(end);
    if (!isFromStart || count === undefined) return receiver;
    if (receiver.kind !== "fixed") return runtime(count, []);
    const length =
      receiver.length === undefined ? count : Math.min(count, receiver.length);
    return { kind: "fixed", length };
  }

  function receiverOf(call: ts.CallExpression, depth: number): Verdict {
    const callee = call.expression;
    return ts.isPropertyAccessExpression(callee)
      ? classify(callee.expression, [], depth + 1)
      : unbounded(`the result of \`${shortText(call)}\``);
  }

  function fromCall(
    call: ts.CallExpression,
    path: readonly string[],
    depth: number,
  ): Verdict {
    if (path.length > 0) return unbounded("a property of a call's result");
    const method = reader.arrayMethod(call);
    if (method === "slice") return fromSlice(call, depth);
    if (method !== undefined && NO_LONGER.has(method)) {
      return receiverOf(call, depth);
    }
    const [source] = call.arguments;
    return source !== undefined && reader.isArrayFrom(call)
      ? classify(source, [], depth + 1)
      : unbounded(`the result of \`${shortText(call)}\``);
  }

  function fromNew(
    created: ts.NewExpression,
    path: readonly string[],
    depth: number,
  ): Verdict {
    const isSet =
      checker.getTypeAtLocation(created).getSymbol()?.name === "Set";
    if (!isSet || path.length > 0) {
      return unbounded(`\`${shortText(created)}\``);
    }
    const source = created.arguments?.[0];
    return source === undefined
      ? { kind: "fixed", length: 0 }
      : classify(source, [], depth + 1);
  }

  function fromSyntax(
    value: ts.Expression,
    path: readonly string[],
    depth: number,
  ): Verdict {
    if (ts.isArrayLiteralExpression(value))
      return fromArray(value, path, depth);
    if (ts.isObjectLiteralExpression(value) && path.length > 0) {
      return fromObject(value, path, depth);
    }
    if (ts.isPropertyAccessExpression(value)) {
      return classify(value.expression, [value.name.text, ...path], depth + 1);
    }
    if (ts.isConditionalExpression(value)) {
      return eitherOf(
        classify(value.whenTrue, path, depth + 1),
        classify(value.whenFalse, path, depth + 1),
      );
    }
    if (ts.isCallExpression(value)) return fromCall(value, path, depth);
    if (ts.isNewExpression(value)) return fromNew(value, path, depth);
    if (ts.isAwaitExpression(value) && path.length === 0) {
      return fromAwait(value);
    }
    if (ts.isIdentifier(value)) return fromIdentifier(value, path, depth);
    return unbounded(`\`${shortText(value)}\``);
  }

  /**
  What the rule knows of the list `path` names in `expression`.
  */
  function classify(
    expression: ts.Expression,
    path: readonly string[],
    depth: number,
  ): Verdict {
    if (depth > MAX_DEPTH) return unbounded("too many steps to follow");
    const value = strip(expression);
    const type = typeAtPath(checker, value, path);
    const byType = type && typeVerdict(checker, type);
    return byType ?? fromSyntax(value, path, depth);
  }

  return {
    classify: (located: Located): Verdict =>
      classify(located.expression, located.path, 0),
  };
}

const MAX_DEPTH = 24;

function ignoreOptOut(): void {
  // A helper's lists are read for every file that calls it; only the
  // file that holds a marker says whether it is used.
}

/**
 * The lists each function puts into an IN list from its parameters,
 * through any helpers it calls, for one program.
 */
function createHelpers(reader: Reader) {
  const quiet = createClassifier(reader, ignoreOptOut);

  /**
  The IN list a call makes, or the lists it hands a helper, once each.
  */
  function listsAt(call: ts.CallExpression): readonly Located[] {
    if (reader.isDrizzle(call, IN_LISTS)) {
      const list = call.arguments[1];
      return list === undefined ? [] : [{ expression: list, path: [] }];
    }
    const fn = declarationOf(reader.checker, call);
    if (fn === undefined) return [];
    const lists: Located[] = [];
    const seen = new Set<string>();
    for (const origin of helperOrigins(fn)) {
      const argument =
        call.arguments[origin.index] ??
        fn.parameters[origin.index]?.initializer;
      const key = [origin.index, ...origin.path].join(".");
      if (argument === undefined || seen.has(key)) {
        continue;
      }

      seen.add(key);
      lists.push({ expression: argument, path: origin.path });
    }
    return lists;
  }

  /**
  The parameters a function puts into an IN list, through any helpers it calls.
  */
  const helperOrigins = bodyReader<Origin>((node, fn) => {
    if (!ts.isCallExpression(node) || optOutAbove(MARKER, node) !== undefined) {
      return [];
    }
    return listsAt(node).flatMap((located) => {
      const verdict = quiet.classify(located);
      return verdict.kind === "runtime"
        ? verdict.origins.filter((origin) => origin.fn === fn)
        : [];
    });
  });

  return { listsAt, helperOrigins };
}

type Helpers = ReturnType<typeof createHelpers>;

const programs = new WeakMap<
  ts.Program,
  { reader: Reader; helpers: Helpers }
>();

function forProgram(program: ts.Program) {
  const cached = programs.get(program);
  if (cached !== undefined) return cached;
  const reader = createReader(program);
  const made = { reader, helpers: createHelpers(reader) };
  programs.set(program, made);
  return made;
}

const meta: Rule.RuleMetaData = {
  type: "problem",
  docs: {
    description:
      "An IN list read at run time is chunked, a subquery, or states what caps it, under D1's 100 bound parameters (#1584).",
  },
  schema: [],
  messages: {
    noTypes:
      "dialed/in-list-bounded needs type information: run it with typed linting.",
    unbounded:
      "D1 refuses a statement with more than 100 bound parameters, and this IN list's length is set at run time: {{why}}. Read it through `readInChunks` (src/lib/chunked.ts), make it a subquery, or say what caps it on the line before: `// in-list-bounded -- <reason>`.",
    unboundedArgument:
      "`{{callee}}` puts this into an IN list, and D1 refuses a statement with more than 100 bound parameters: its length is set at run time ({{why}}). Read it through `readInChunks` (src/lib/chunked.ts), or say what caps it on the line before this call: `// in-list-bounded -- <reason>`.",
    helperAsValue:
      "`{{callee}}` puts a parameter into an IN list and is handed on here as a value, so what its callers pass cannot be checked. Call it, or say what caps the list on the line before its `inArray`.",
    sharedWhere:
      "These {{count}} IN lists share one statement's 100 bound parameters, and the rule cannot prove that together they hold at most IN_LIST_CHUNK ({{cap}}). Read each through `readInChunks` in a statement of its own.",
    shortReason:
      "An `in-list-bounded` opt-out gives its reason after `--`, in at least {{min}} characters: what caps the list.",
    unused:
      "This `in-list-bounded` opt-out is on the line before nothing the rule checks. Remove it, or move it to the line before the `inArray`, the list's declaration, or the call that hands the list over.",
  },
};

/**
The outermost `and()`/`or()`/`not()` an IN list sits in, or its `.where()`.
*/
function whereRoot(reader: Reader, call: ts.CallExpression): ts.Node {
  let node: ts.Node = call;
  for (;;) {
    let parent = node.parent;
    while (ts.isParenthesizedExpression(parent)) parent = parent.parent;
    if (!ts.isCallExpression(parent) || parent.expression === node) {
      return node;
    }
    if (reader.isDrizzle(parent, WHERES)) return parent;
    if (!reader.isDrizzle(parent, COMBINERS)) return node;
    node = parent;
  }
}

/**
A function of ours, named somewhere other than as a call's callee.
*/
function handedOn(
  reader: Reader,
  node: ts.Identifier,
): FunctionLike | undefined {
  const parent = node.parent;
  const isHanded =
    (ts.isCallExpression(parent) && parent.expression !== node) ||
    ts.isArrayLiteralExpression(parent) ||
    (ts.isPropertyAssignment(parent) && parent.initializer === node) ||
    ts.isShorthandPropertyAssignment(parent);
  if (!isHanded) return undefined;
  const symbol = ts.isShorthandPropertyAssignment(parent)
    ? reader.checker.getShorthandAssignmentValueSymbol(parent)
    : reader.checker.getSymbolAtLocation(node);
  const resolved =
    symbol === undefined || (symbol.flags & ts.SymbolFlags.Alias) === 0
      ? symbol
      : reader.checker.getAliasedSymbol(symbol);
  const declaration = resolved?.valueDeclaration;
  const fn =
    declaration !== undefined && ts.isVariableDeclaration(declaration)
      ? declaration.initializer
      : declaration;
  const isOurs =
    fn !== undefined &&
    isFunctionLike(fn) &&
    !fn.getSourceFile().isDeclarationFile;
  return isOurs ? fn : undefined;
}

interface Group {
  readonly lists: Runtime[];
}

function checkFile(
  context: Rule.RuleContext,
  program: ts.Program,
  sourceFile: ts.SourceFile,
  report: Report,
): void {
  const { reader, helpers } = forProgram(program);
  const used = new Map<number, string>();
  const loud = createClassifier(reader, (optOut) => {
    if (optOut.sourceFile === sourceFile) {
      used.set(optOut.line, optOut.reason);
    }
  });
  const groups = new Map<ts.Node, Group>();

  /**
  The opt-out before a node, recorded as used when there is one.
  */
  const isOptedOut = (node: ts.Node): boolean => {
    const optOut = optOutAbove(MARKER, node);
    if (optOut !== undefined) used.set(optOut.line, optOut.reason);
    return optOut !== undefined;
  };

  const checkInList = (call: ts.CallExpression, list: ts.Expression): void => {
    if (isOptedOut(call)) return;
    const verdict = loud.classify({ expression: list, path: [] });
    if (verdict.kind === "unbounded") {
      report(call, "unbounded", { why: verdict.why });
    } else if (verdict.kind === "runtime") {
      const root = whereRoot(reader, call);
      const group = groups.get(root) ?? { lists: [] };
      group.lists.push(verdict);
      groups.set(root, group);
    }
  };

  const checkCall = (call: ts.CallExpression): void => {
    if (reader.isDrizzle(call, IN_LISTS)) {
      const list = call.arguments[1];
      if (list !== undefined) checkInList(call, list);
      return;
    }
    const lists = helpers.listsAt(call);
    if (lists.length === 0 || isOptedOut(call)) return;
    const fn = declarationOf(reader.checker, call);
    for (const located of lists) {
      const verdict = loud.classify(located);
      if (verdict.kind !== "unbounded") continue;
      const at = call.arguments.includes(located.expression)
        ? located.expression
        : call;
      if (at !== call && isOptedOut(at)) continue;
      report(at, "unboundedArgument", {
        callee: fn === undefined ? "this function" : nameOf(fn),
        why: verdict.why,
      });
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) checkCall(node);
    if (ts.isIdentifier(node)) {
      const fn = handedOn(reader, node);
      if (fn !== undefined && helpers.helperOrigins(fn).length > 0) {
        report(node, "helperAsValue", { callee: nameOf(fn) });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);

  for (const [root, group] of groups) {
    if (group.lists.length < 2) continue;
    const isProved = group.lists.every((list) => list.origins.length === 0);
    const total = group.lists.reduce((sum, list) => sum + list.bound, 0);
    if (!isProved || total > reader.cap) {
      report(root, "sharedWhere", {
        count: String(group.lists.length),
        cap: String(reader.cap),
      });
    }
  }

  reportMarkers(context, sourceFile, MARKER, used);
}

export const inListBounded = typedRule(meta, checkFile);
