/**
 * `dialed/run-zone`: a run's zone comes through one door (design 338,
 * #1580).
 *
 * A run is dated where it was run: in its observation's zone, else its
 * runner's saved zone, else UTC (R-96; owner, 2026-11-20, #925).
 * `runZoneOf` and `runDayOf` in `src/lib/dates.ts` hold that rule, and a
 * screen that takes a zone of its own shows one run on two days (#681,
 * #770, #929, #1578). Three clauses, read from the types:
 *
 * 1. The observed zone, the `timeZone` that `Conditions` or the weather
 *    reading declares (through any type that takes the field from them),
 *    is read only as the door's first argument, or copied into another
 *    such `timeZone`. The weather module and `lib/dates` store and
 *    resolve it, and are its homes.
 * 2. The device's zone is asked only in `lib/dates`: an `Intl` formatter,
 *    or a `Date`'s `toLocale…String`, that names no `timeZone`, and a call
 *    of `deviceTimeZone()`.
 * 3. The door's runner zone is never written as `undefined` or `null`.
 *
 * A time that is not a run's opts out on the line before its statement:
 * `// run-zone -- <whose time this is>`.
 */
import type { Rule } from "eslint";
import ts from "typescript";

import { optOutAbove, reportMarkers } from "./opt-out.ts";
import { type Report, typedRule, unwrap } from "./typed.ts";

const MARKER = "run-zone";

/**
The files that declare a run's observed zone.
*/
export const OBSERVED_DECLARED_IN = [
  "src/lib/contracts/conditions.ts",
  "src/lib/contracts/weather.ts",
] as const;

/**
The door's own file, which resolves the zone and may ask the device for it.
*/
export const DATES = "src/lib/dates.ts";

/**
Where the observed zone is stored, and read as it is.
*/
const WEATHER_MODULE = "src/modules/weather/";

/**
 * The doors, and where each takes the observed zone and the runner's:
 * `runZoneOf(observed, runner)`, `runDayOf(startedAt, observed, runner)`.
 */
const DOORS: ReadonlyMap<string, { observed: number; runner: number }> =
  new Map([
    ["runZoneOf", { observed: 0, runner: 1 }],
    ["runDayOf", { observed: 1, runner: 2 }],
  ]);

const DATE_METHODS: ReadonlySet<string> = new Set([
  "toLocaleDateString",
  "toLocaleTimeString",
  "toLocaleString",
]);

function isIn(node: ts.Node, path: string): boolean {
  return node.getSourceFile().fileName.endsWith(path);
}

/**
The function a call runs, by its declaration, if it is one of `lib/dates`'.
*/
function datesFunction(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
): string | undefined {
  const declaration = checker.getResolvedSignature(call)?.getDeclaration();
  return declaration === undefined ||
    !ts.isFunctionDeclaration(declaration) ||
    !isIn(declaration, DATES)
    ? undefined
    : declaration.name?.text;
}

function doorOf(checker: ts.TypeChecker, call: ts.CallExpression) {
  return DOORS.get(datesFunction(checker, call) ?? "");
}

/**
 * Whether a property is the observed zone: declared, itself or through
 * the mapped types it came by (`Pick`, zod's inferred output), in one of
 * `OBSERVED_DECLARED_IN`.
 */
function isObserved(checker: ts.TypeChecker, symbol: ts.Symbol): boolean {
  return [symbol, ...checker.getRootSymbols(symbol)].some((each) =>
    (each.declarations ?? []).some((declaration) =>
      OBSERVED_DECLARED_IN.some((path) => isIn(declaration, path)),
    ),
  );
}

/**
A type's `timeZone`, past `undefined` and `null`.
*/
function zoneOfType(
  checker: ts.TypeChecker,
  type: ts.Type,
): ts.Symbol | undefined {
  return checker.getPropertyOfType(
    checker.getApparentType(checker.getNonNullableType(type)),
    "timeZone",
  );
}

/**
 * The property a node reads as `timeZone`, if it reads one: `x.timeZone`,
 * `x["timeZone"]`, or `timeZone` destructured.
 */
function readZone(
  checker: ts.TypeChecker,
  node: ts.Node,
): ts.Symbol | undefined {
  if (ts.isPropertyAccessExpression(node) && node.name.text === "timeZone") {
    return checker.getSymbolAtLocation(node.name);
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression) &&
    node.argumentExpression.text === "timeZone"
  ) {
    return zoneOfType(checker, checker.getTypeAtLocation(node.expression));
  }
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
    const key = node.propertyName ?? node.name;
    return ts.isIdentifier(key) && key.text === "timeZone"
      ? zoneOfType(checker, checker.getTypeAtLocation(node.parent))
      : undefined;
  }
  return undefined;
}

/**
The node's place once parentheses and `!` are stepped out of.
*/
function outerOf(node: ts.Node): ts.Node {
  let current = node;
  while (
    ts.isParenthesizedExpression(current.parent) ||
    ts.isNonNullExpression(current.parent)
  ) {
    current = current.parent;
  }
  return current;
}

/**
 * The node's parent, if it is of the kind `isKind` names and holds the node
 * (past parentheses and `!`) in the slot `slot` reads.
 */
function heldBy<T extends ts.Node>(
  node: ts.Node,
  isKind: (parent: ts.Node) => parent is T,
  slot: (parent: T) => ts.Node | undefined,
): T | undefined {
  const outer = outerOf(node);
  const { parent } = outer;
  return isKind(parent) && slot(parent) === outer ? parent : undefined;
}

function isBinary(
  node: ts.Node,
  operator: ts.SyntaxKind,
): node is ts.BinaryExpression {
  return ts.isBinaryExpression(node) && node.operatorToken.kind === operator;
}

const isAssignment = (node: ts.Node): node is ts.BinaryExpression =>
  isBinary(node, ts.SyntaxKind.EqualsToken);

const isNotEqual = (node: ts.Node): node is ts.BinaryExpression =>
  isBinary(node, ts.SyntaxKind.ExclamationEqualsEqualsToken);

const isAnd = (node: ts.Node): node is ts.BinaryExpression =>
  isBinary(node, ts.SyntaxKind.AmpersandAmpersandToken);

function isWritten(node: ts.Node): boolean {
  return heldBy(node, isAssignment, (parent) => parent.left) !== undefined;
}

/**
The read is the observed-zone argument of `runZoneOf` or `runDayOf`.
*/
function isDoorArgument(checker: ts.TypeChecker, read: ts.Node): boolean {
  const call = heldBy(read, ts.isCallExpression, (parent) => {
    const door = doorOf(checker, parent);
    return door === undefined ? undefined : parent.arguments[door.observed];
  });
  return call !== undefined;
}

/**
The read is the value of a `timeZone` that is itself the observed zone.
*/
function isCopy(checker: ts.TypeChecker, read: ts.Node): boolean {
  const assignment = heldBy(
    read,
    ts.isPropertyAssignment,
    (parent) => parent.initializer,
  );
  if (
    assignment === undefined ||
    !ts.isObjectLiteralExpression(assignment.parent)
  ) {
    return false;
  }
  // Each member of the target on its own: an async function's return is
  // contextually `T | PromiseLike<T>`, which as a whole has no `timeZone`.
  const target = checker.getContextualType(assignment.parent);
  const members = target?.isUnion() === true ? target.types : [target];
  return members.some((member) => {
    const zone = member === undefined ? undefined : zoneOfType(checker, member);
    return zone !== undefined && isObserved(checker, zone);
  });
}

/**
 * The read is the test of a copy made only when there is a zone:
 * `x.timeZone !== undefined && { timeZone: x.timeZone }`.
 */
function isCopyTest(checker: ts.TypeChecker, read: ts.Node): boolean {
  const test = heldBy(read, isNotEqual, (parent) => parent.left);
  if (test?.right.getText() !== "undefined") return false;
  const guarded = heldBy(test, isAnd, (parent) => parent.left);
  const copy = guarded === undefined ? undefined : unwrap(guarded.right);
  return (
    copy !== undefined &&
    ts.isObjectLiteralExpression(copy) &&
    copy.properties.some(
      (property) =>
        ts.isPropertyAssignment(property) &&
        property.initializer.getText() === test.left.getText() &&
        isCopy(checker, property.initializer),
    )
  );
}

/**
Whether a formatter's options name the zone it formats in.
*/
function isZoneNamed(
  checker: ts.TypeChecker,
  options: ts.Expression | undefined,
): boolean {
  if (options === undefined) return false;
  const zone = zoneOfType(checker, checker.getTypeAtLocation(options));
  return zone !== undefined && (zone.flags & ts.SymbolFlags.Optional) === 0;
}

function isIntlFormatter(
  node: ts.Node,
): node is ts.CallExpression | ts.NewExpression {
  if (!ts.isNewExpression(node) && !ts.isCallExpression(node)) return false;
  const callee = node.expression;
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === "DateTimeFormat" &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === "Intl"
  );
}

/**
A call of `Date`'s own `toLocale…String`, by where the method is declared.
*/
function isDateLocale(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
): boolean {
  const callee = call.expression;
  if (
    !ts.isPropertyAccessExpression(callee) ||
    !DATE_METHODS.has(callee.name.text)
  ) {
    return false;
  }
  const owner = checker.getResolvedSignature(call)?.getDeclaration().parent;
  return (
    owner !== undefined &&
    ts.isInterfaceDeclaration(owner) &&
    owner.name.text === "Date"
  );
}

/**
What a node asks of the device's zone, named for the report, if anything.
*/
function deviceAsk(checker: ts.TypeChecker, node: ts.Node): string | undefined {
  if (isIntlFormatter(node)) {
    return isZoneNamed(checker, node.arguments?.[1])
      ? undefined
      : "an `Intl.DateTimeFormat` with no `timeZone`";
  }
  if (!ts.isCallExpression(node)) return undefined;
  if (isDateLocale(checker, node)) {
    return isZoneNamed(checker, node.arguments[1])
      ? undefined
      : "a `Date`'s locale string with no `timeZone`";
  }
  return datesFunction(checker, node) === "deviceTimeZone"
    ? "`deviceTimeZone()`"
    : undefined;
}

/**
The door called with nothing for the runner's zone.
*/
function hasNoRunner(checker: ts.TypeChecker, node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const door = doorOf(checker, node);
  const runner = door === undefined ? undefined : node.arguments[door.runner];
  if (runner === undefined) return false;
  const value = unwrap(runner);
  return (
    value.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(value) && value.text === "undefined")
  );
}

/**
The statement a node is in: where an opt-out may stand above it.
*/
function statementOf(node: ts.Node): ts.Node {
  let current = node;
  while (
    !ts.isSourceFile(current.parent) &&
    !ts.isBlock(current.parent) &&
    !ts.isModuleBlock(current.parent) &&
    !ts.isCaseOrDefaultClause(current.parent) &&
    !ts.isClassLike(current.parent)
  ) {
    current = current.parent;
  }
  return current;
}

interface Found {
  readonly node: ts.Node;
  readonly messageId: "observedRead" | "deviceZone" | "noRunner";
  readonly data?: Record<string, string>;
}

/**
What the rule finds at a node, before any opt-out.
*/
function createFinder(checker: ts.TypeChecker, sourceFile: ts.SourceFile) {
  const isDates = isIn(sourceFile, DATES);
  const isHome = isDates || sourceFile.fileName.includes(`/${WEATHER_MODULE}`);

  function observedRead(node: ts.Node): Found | undefined {
    if (isHome) return undefined;
    const zone = readZone(checker, node);
    if (zone === undefined || !isObserved(checker, zone)) return undefined;
    const isAllowed =
      isWritten(node) ||
      isDoorArgument(checker, node) ||
      isCopy(checker, node) ||
      isCopyTest(checker, node);
    return isAllowed ? undefined : { node, messageId: "observedRead" };
  }

  function deviceZone(node: ts.Node): Found | undefined {
    if (isDates) return undefined;
    const what = deviceAsk(checker, node);
    return what === undefined
      ? undefined
      : { node, messageId: "deviceZone", data: { what } };
  }

  return (node: ts.Node): readonly Found[] =>
    [
      observedRead(node),
      deviceZone(node),
      hasNoRunner(checker, node)
        ? { node, messageId: "noRunner" as const }
        : undefined,
    ].filter((found) => found !== undefined);
}

const OPT_OUT =
  "say whose time it is on the line before: `// run-zone -- <reason>`";

const meta: Rule.RuleMetaData = {
  type: "problem",
  docs: {
    description:
      "A run's zone comes through runZoneOf or runDayOf, so one run is never on two days (design 338).",
  },
  schema: [],
  messages: {
    noTypes:
      "dialed/run-zone needs type information: run it with typed linting.",
    observedRead: `This reads a run's observed zone (the \`timeZone\` of \`Conditions\` or the weather reading) outside the door, so a run with none falls back to UTC or the device here and to its runner's zone everywhere else. Hand it to \`runZoneOf\` or \`runDayOf\` (src/lib/dates.ts) with the runner's saved zone. For a time that is not a run's, ${OPT_OUT}.`,
    deviceZone: `This asks the device's zone ({{what}}): UTC on the server, the viewer's clock in the browser. A run is dated through \`runZoneOf\` or \`runDayOf\`, and any other time names its zone. For a time that is the device's, ${OPT_OUT}.`,
    noRunner:
      "The door's runner zone is written as nothing, so a run with no observed zone reads in UTC. Hand it the runner's saved zone (design 338).",
    shortReason:
      "A `run-zone` opt-out gives its reason after `--`, in at least {{min}} characters: whose time this is.",
    unused:
      "This `run-zone` opt-out is on the line before nothing the rule checks. Remove it, or move it to the line before the statement.",
  },
};

function checkFile(
  context: Rule.RuleContext,
  program: ts.Program,
  sourceFile: ts.SourceFile,
  report: Report,
): void {
  const find = createFinder(program.getTypeChecker(), sourceFile);
  const used = new Map<number, string>();
  const settle = ({ node, messageId, data }: Found): void => {
    const optOut =
      optOutAbove(MARKER, node) ?? optOutAbove(MARKER, statementOf(node));
    if (optOut === undefined) {
      report(node, messageId, data);
      return;
    }
    used.set(optOut.line, optOut.reason);
  };
  const visit = (node: ts.Node): void => {
    for (const found of find(node)) settle(found);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  reportMarkers(context, sourceFile, MARKER, used);
}

export const runZone = typedRule(meta, checkFile);
