/**
 * `dialed/measures-door`: a measure's text comes from the measures door
 * (design 339, #1581).
 *
 * A runner picks units, and the door — `src/lib/contracts/measures.ts`,
 * which draws a measure and says it, and `temperature.ts`, which converts
 * — puts each measure in them. A component that converts a stored value
 * itself, types a unit beside a number, or draws a formatter's text with
 * no spoken form skips one or both, and nothing fails: #92 (wind in km/h
 * for everyone), #349 (Celsius under a bare °), #681 (mileage in km), #770
 * (a "Distance (km)" label) and #616 (measures drawn and never said).
 * Outside the door this reports five ways of building a measure by hand:
 *
 * - A, a stored value (a number named for its unit: `tempC`, `windKph`,
 *   `mileageM`, `precipMm`) multiplied or divided, rounded, or reaching
 *   text through arithmetic, a fallback or a branch;
 * - B, a conversion constant;
 * - C, a unit mark typed as text;
 * - D, a unit's key (`DistanceUnit`, `TempUnit`) printed as its mark;
 * - E, a drawn-only formatter called outside the door.
 *
 * Opt-out, on the line before: `// measures-door -- <reason>`, 20
 * characters or more; in JSX, `{/* measures-door -- <reason> *\/}`.
 */
import type { Rule } from "eslint";
import ts from "typescript";

import { optOutAbove, reportMarkers } from "./opt-out.ts";
import { type Report, typedRule } from "./typed.ts";

/**
The door's two files, where a measure is built by hand on purpose.
*/
export const DOOR = [
  "src/lib/contracts/measures.ts",
  "src/lib/contracts/temperature.ts",
] as const;

/**
 * The unit marks the door draws, matched in either case: a literal "MI"
 * in a component is the bug. A mark the door draws and this list does not
 * know fails `test/eslint/measures-door.node.test.ts`'s pin.
 */
export const MARKS: readonly (readonly [string, RegExp])[] = [
  ["°", /°/gu],
  ["km/h", /(?<![a-z_])km\/h(?![a-z_])/giu],
  ["kph", /(?<![a-z_])kph(?![a-z_])/giu],
  ["mph", /(?<![a-z_])mph(?![a-z_])/giu],
  ["km", /(?<![a-z_])km(?![a-z_/])/giu],
  ["mi", /(?<![a-z_])mi(?![a-z_])/giu],
  ["ft", /(?<![a-z_])ft(?![a-z_])/giu],
  ["% humidity", /%\s?hum(?:idity)?(?![a-z_])/giu],
];

/**
 * The marks a value may carry in a table keyed by unit, under its own
 * key: `{ km: "Distance (km)", mi: "Distance (mi)" }` (#770's fix).
 */
const OWN_MARKS: Readonly<Record<string, ReadonlySet<string>>> = {
  km: new Set(["km", "km/h"]),
  mi: new Set(["mi", "mph"]),
  f: new Set(["°F"]),
  c: new Set(["°C"]),
};

/**
The unit keys, as each unit type holds them. A test pins each set to its
schema's options, so a unit added there cannot pass here unseen.
*/
export const UNIT_KEY_SETS: readonly ReadonlySet<string>[] = [
  new Set(["mi", "km"]),
  new Set(["f", "c"]),
];

/**
A stored measure's name: its unit is its suffix.
*/
const STORED = /[a-z](?:C|Kph|Mm|M)$/u;

const CONVERSION =
  /^(?:1609(?:\.\d+)?|1\.609\d*|0\.621\d*|3\.28\d*|0\.3048|1\.8|2\.23\d*|0\.44704)$/u;

/**
 * Each drawn-only formatter, and the pair to take instead. Names, so a
 * test pins each to an export of the door: a rename here or there that
 * left a name behind would quietly stop the check.
 */
export const DRAWN_ONLY: Readonly<Record<string, string>> = {
  formatDistance: "`distanceForms` or `measuredLine`",
  formatWind: "`measuredLine`",
  formatPace: "`paceForms`",
  formatDuration: "`measuredLine`, or `spokenDuration` beside it",
  formatTempRange: "`rangeForms` or `measuredLine`",
  formatWorksAt: "`worksAtForms`",
  bandLabel: "`bandForms`",
};

/**
JSX attributes whose text no one reads.
*/
const NOT_TEXT_ATTRIBUTE =
  /^(?:className|class|data-[\w-]+|id|name|htmlFor|key|type|to|href|src|role|rel|target|method|autoComplete|inputMode)$/u;

const TEXT_METHODS = new Set(["toString", "toLocaleString"]);
const ROUND_METHODS = new Set(["toFixed", "toPrecision"]);
const CASE_METHODS = new Set(["toUpperCase", "toLowerCase"]);

const MARKER = "measures-door";

/**
Whether two nodes are one, whatever their kinds.
*/
function isSame(one: ts.Node, other: ts.Node): boolean {
  return one === other;
}

function isDoor(fileName: string): boolean {
  return DOOR.some((file) => fileName.endsWith(file));
}

/**
The expression a node sits in, climbing through what changes nothing.
*/
function unwrapUp(node: ts.Node): ts.Node {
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

/**
Whether a template or string at this place is read: not code, not a key.
*/
function isTextPlace(node: ts.Node): boolean {
  const parent = node.parent;
  if (ts.isTaggedTemplateExpression(parent)) return false;
  if (ts.isPropertyAssignment(parent) && isSame(parent.name, node))
    return false;
  if (ts.isElementAccessExpression(parent)) return false;
  if (ts.isJsxAttribute(parent)) return !isQuietAttribute(parent);
  if (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)) {
    return !isQuietAttribute(parent.parent);
  }
  return !(
    ts.isImportDeclaration(parent) ||
    ts.isExportDeclaration(parent) ||
    ts.isLiteralTypeNode(parent) ||
    ts.isExternalModuleReference(parent) ||
    ts.isImportTypeNode(parent.parent)
  );
}

function isQuietAttribute(attribute: ts.JsxAttribute): boolean {
  return NOT_TEXT_ATTRIBUTE.test(attribute.name.getText());
}

function calleeText(call: ts.CallExpression): string {
  const callee = call.expression;
  return ts.isIdentifier(callee) || ts.isPropertyAccessExpression(callee)
    ? callee.getText()
    : "";
}

/**
Where a value becomes text: the node to report, or nothing.
*/
type Step = { readonly done: ts.Node | undefined } | { readonly next: ts.Node };

/**
One step up from a value toward text, through a method called on it.
*/
function stepThroughMethod(access: ts.PropertyAccessExpression): Step {
  const method = access.name.text;
  const call = access.parent;
  if (!ts.isCallExpression(call)) return { done: undefined };
  if (TEXT_METHODS.has(method) || ROUND_METHODS.has(method)) {
    return { done: call };
  }
  return CASE_METHODS.has(method) ? { next: call } : { done: undefined };
}

/**
One step up from a value toward text, through a function it is handed to.
*/
function stepThroughFunction(
  call: ts.CallExpression,
  canCompute: boolean,
): Step {
  const name = calleeText(call);
  if (name === "String") return { done: call };
  const isMath = /^(?:Math\.\w+|Number)$/u.test(name);
  return canCompute && isMath ? { next: call } : { done: undefined };
}

/**
One step up from a value toward text, through a call or a method.
*/
function stepThroughCall(at: ts.Node, canCompute: boolean): Step {
  const parent = at.parent;
  if (ts.isPropertyAccessExpression(parent) && parent.expression === at) {
    return stepThroughMethod(parent);
  }
  if (ts.isCallExpression(parent) && parent.expression !== at) {
    return stepThroughFunction(parent, canCompute);
  }
  return { done: undefined };
}

/**
One step up from a value toward text, through a binary operator.
*/
function stepThroughBinary(
  at: ts.Node,
  binary: ts.BinaryExpression,
  canCompute: boolean,
): Step {
  const op = binary.operatorToken.kind;
  const other = binary.left === at ? binary.right : binary.left;
  const isText =
    ts.isStringLiteralLike(other) || ts.isTemplateExpression(other);
  if (isText && op === ts.SyntaxKind.PlusToken) return { done: binary };
  const isFallback =
    op === ts.SyntaxKind.QuestionQuestionToken ||
    op === ts.SyntaxKind.BarBarToken;
  return isFallback || (canCompute && isArithmetic(op))
    ? { next: binary }
    : { done: undefined };
}

/**
One step up from a value toward text, through an operator or a branch.
*/
function stepThroughOperator(at: ts.Node, canCompute: boolean): Step {
  const parent = at.parent;
  if (ts.isBinaryExpression(parent)) {
    return stepThroughBinary(at, parent, canCompute);
  }
  if (ts.isConditionalExpression(parent) && parent.condition !== at) {
    return { next: parent };
  }
  if (canCompute && ts.isPrefixUnaryExpression(parent)) return { next: parent };
  return { done: undefined };
}

function isArithmetic(op: ts.SyntaxKind): boolean {
  return (
    op === ts.SyntaxKind.PlusToken ||
    op === ts.SyntaxKind.MinusToken ||
    op === ts.SyntaxKind.AsteriskToken ||
    op === ts.SyntaxKind.SlashToken ||
    op === ts.SyntaxKind.PercentToken
  );
}

/**
One step up from a value toward text.
*/
function step(at: ts.Node, canCompute: boolean): Step {
  const parent = at.parent;
  if (ts.isTemplateSpan(parent)) {
    const template = parent.parent;
    return { done: isTextPlace(template) ? template : undefined };
  }
  if (ts.isJsxExpression(parent)) {
    return { done: ts.isJsxAttribute(parent.parent) ? undefined : parent };
  }
  const throughCall = stepThroughCall(at, canCompute);
  return "next" in throughCall || throughCall.done !== undefined
    ? throughCall
    : stepThroughOperator(at, canCompute);
}

/**
 * Where a value becomes text — a template, a JSX child, `String()`,
 * `.toString()`, `+ "text"` — climbing only through what keeps it the
 * same value: a fallback, a branch, a change of case, and with `canCompute`
 * arithmetic and a `Math` call.
 */
function textReach(start: ts.Node, canCompute: boolean): ts.Node | undefined {
  let at = unwrapUp(start);
  for (;;) {
    const next = step(at, canCompute);
    if (!("next" in next)) return next.done;
    at = unwrapUp(next.next);
  }
}

/**
The marks a piece of text holds, with a degree's letter when it has one.
*/
export function marksIn(text: string): readonly string[] {
  const found: string[] = [];
  for (const [name, pattern] of MARKS) {
    for (const match of text.matchAll(pattern)) {
      const letter = text.charAt(match.index + 1);
      const isLettered = name === "°" && (letter === "F" || letter === "C");
      found.push(isLettered ? `°${letter}` : name);
    }
  }
  return found;
}

/**
Whether a name is read as a value here: not declared, not a key.
*/
function isRead(node: ts.Identifier | ts.PropertyAccessExpression): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent) && isSame(parent.name, node)) {
    return false;
  }
  if (ts.isCallExpression(parent) && parent.expression === node) return false;
  return !(
    ts.isPropertySignature(parent) ||
    ts.isParameter(parent) ||
    ts.isBindingElement(parent) ||
    ts.isPropertyDeclaration(parent) ||
    ts.isFunctionDeclaration(parent) ||
    ts.isMethodSignature(parent) ||
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    ts.isShorthandPropertyAssignment(parent) ||
    ts.isTypeReferenceNode(parent) ||
    ts.isQualifiedName(parent) ||
    ts.isTypeQueryNode(parent) ||
    (ts.isVariableDeclaration(parent) && isSame(parent.name, node)) ||
    (ts.isPropertyAssignment(parent) && isSame(parent.name, node))
  );
}

function nameOf(node: ts.Identifier | ts.PropertyAccessExpression): string {
  return ts.isIdentifier(node) ? node.text : node.name.text;
}

/**
A reported site: the node, the message, and its data.
*/
interface Found {
  readonly node: ts.Node;
  readonly messageId: string;
  readonly data: Record<string, string>;
}

function createChecks(checker: ts.TypeChecker) {
  function partsOf(expression: ts.Node): readonly ts.Type[] {
    const type = checker.getTypeAtLocation(expression);
    return type.isUnion() ? type.types : [type];
  }

  /**
  Whether a value is a number, or a number that may be missing (`a?.tempC`).
  */
  function isNumber(expression: ts.Node): boolean {
    const parts = partsOf(expression).filter(
      (part) =>
        (part.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Null)) === 0,
    );
    return (
      parts.length > 0 &&
      parts.every((part) => (part.flags & ts.TypeFlags.NumberLike) !== 0)
    );
  }

  /**
  Whether every value the expression can have is one unit type's key.
  */
  function isUnitKey(expression: ts.Node): boolean {
    const values = partsOf(expression).map((part) =>
      part.isStringLiteral() ? part.value : undefined,
    );
    return UNIT_KEY_SETS.some((keys) =>
      values.every((value) => value !== undefined && keys.has(value)),
    );
  }

  /**
  A: a stored value multiplied or divided, rounded, or reaching text.
  */
  function storedValue(
    node: ts.Identifier | ts.PropertyAccessExpression,
  ): Found | undefined {
    if (!STORED.test(nameOf(node)) || !isRead(node) || !isNumber(node)) {
      return undefined;
    }
    const whole = unwrapUp(node);
    const data = { name: nameOf(node), how: "" };
    const parent = whole.parent;
    if (ts.isBinaryExpression(parent) && isScaling(parent.operatorToken.kind)) {
      return {
        node: parent,
        messageId: "stored",
        data: { ...data, how: "scaled" },
      };
    }
    if (isRounding(whole)) {
      return {
        node: parent,
        messageId: "stored",
        data: { ...data, how: "rounded" },
      };
    }
    const reach = textReach(whole, true);
    return reach === undefined
      ? undefined
      : { node: reach, messageId: "stored", data: { ...data, how: "printed" } };
  }

  /**
  D: a unit's key printed as its mark.
  */
  function unitKey(
    node: ts.Identifier | ts.PropertyAccessExpression,
  ): Found | undefined {
    if (!isRead(node) || !isUnitKey(node)) return undefined;
    const reach = textReach(node, false);
    return reach === undefined
      ? undefined
      : { node: reach, messageId: "unitKey", data: { key: node.getText() } };
  }

  /**
  E: a drawn-only formatter used outside the door.
  */
  function drawnOnly(node: ts.Identifier): Found | undefined {
    const pair = Object.hasOwn(DRAWN_ONLY, node.text)
      ? DRAWN_ONLY[node.text]
      : undefined;
    if (pair === undefined || !isUse(node)) return undefined;
    const symbol = checker.getSymbolAtLocation(node);
    const target =
      symbol === undefined || (symbol.flags & ts.SymbolFlags.Alias) === 0
        ? symbol
        : checker.getAliasedSymbol(symbol);
    const home = target?.declarations?.[0]?.getSourceFile().fileName ?? "";
    return isDoor(home)
      ? { node, messageId: "drawnOnly", data: { name: node.text, pair } }
      : undefined;
  }

  return { storedValue, unitKey, drawnOnly };
}

function isScaling(op: ts.SyntaxKind): boolean {
  return (
    op === ts.SyntaxKind.AsteriskToken ||
    op === ts.SyntaxKind.SlashToken ||
    op === ts.SyntaxKind.PercentToken
  );
}

/**
`Math.round(value)`, or `value.toFixed(…)`.
*/
function isRounding(whole: ts.Node): boolean {
  const parent = whole.parent;
  return ts.isCallExpression(parent) && parent.expression !== whole
    ? calleeText(parent) === "Math.round"
    : ts.isPropertyAccessExpression(parent) &&
        parent.expression === whole &&
        ROUND_METHODS.has(parent.name.text);
}

/**
Whether an identifier uses the function, not imports or declares it.
*/
function isUse(node: ts.Identifier): boolean {
  const parent = node.parent;
  return !(
    ts.isImportSpecifier(parent) ||
    ts.isExportSpecifier(parent) ||
    (ts.isFunctionDeclaration(parent) && parent.name === node) ||
    (ts.isVariableDeclaration(parent) && isSame(parent.name, node)) ||
    (ts.isPropertyAccessExpression(parent) && isSame(parent.name, node))
  );
}

/**
B: a conversion constant.
*/
function conversion(node: ts.Node): Found | undefined {
  if (ts.isNumericLiteral(node) && CONVERSION.test(node.text)) {
    return { node, messageId: "conversion", data: { value: node.text } };
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.SlashToken &&
    ts.isNumericLiteral(node.left) &&
    ts.isNumericLiteral(node.right)
  ) {
    const value = `${node.left.text} / ${node.right.text}`;
    return value === "9 / 5" || value === "5 / 9"
      ? { node, messageId: "conversion", data: { value } }
      : undefined;
  }
  return undefined;
}

type TextNode =
  | ts.StringLiteral
  | ts.NoSubstitutionTemplateLiteral
  | ts.TemplateLiteralLikeNode
  | ts.JsxText;

function isTextNode(node: ts.Node): node is TextNode {
  return (
    ts.isStringLiteral(node) ||
    ts.isNoSubstitutionTemplateLiteral(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node) ||
    ts.isJsxText(node)
  );
}

/**
The template or string a piece of text belongs to, for its place.
*/
function holderOf(node: TextNode): ts.Node {
  return ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
    ? (ts.findAncestor(node, ts.isTemplateExpression) ?? node)
    : node;
}

/**
 * Whether a string's marks are allowed where it is: a string that is only
 * a unit's key, or a value under its own unit's key in a table.
 */
function isAllowedMark(node: TextNode, marks: readonly string[]): boolean {
  if (ts.isStringLiteral(node) && OWN_MARKS[node.text] !== undefined) {
    return !ts.isJsxAttribute(node.parent);
  }
  const property = node.parent;
  if (
    !ts.isPropertyAssignment(property) ||
    !isSame(property.initializer, node)
  ) {
    return false;
  }
  const key = property.name;
  const keyText =
    ts.isIdentifier(key) || ts.isStringLiteral(key) ? key.text : undefined;
  const own = keyText === undefined ? undefined : OWN_MARKS[keyText];
  return own !== undefined && marks.every((mark) => own.has(mark));
}

/**
C: a unit mark typed as text.
*/
function typedMark(node: ts.Node): Found | undefined {
  if (!isTextNode(node) || !isTextPlace(holderOf(node))) return undefined;
  const marks = marksIn(node.text);
  if (marks.length === 0 || isAllowedMark(node, marks)) return undefined;
  return {
    node,
    messageId: "mark",
    data: { mark: [...new Set(marks)].join(" ") },
  };
}

/**
The node an opt-out may sit above: the statement, entry or JSX child.
*/
function anchorOf(node: ts.Node): ts.Node {
  const anchor = ts.findAncestor(
    node,
    (current) =>
      ts.isStatement(current) ||
      ts.isPropertyAssignment(current) ||
      ts.isJsxExpression(current) ||
      ts.isJsxElement(current) ||
      ts.isJsxSelfClosingElement(current) ||
      ts.isJsxAttribute(current),
  );
  return anchor ?? node;
}

const meta: Rule.RuleMetaData = {
  type: "problem",
  docs: {
    description:
      "A measure's text comes from the measures door, which puts it in the runner's units and says it (design 339, #1581).",
  },
  schema: [],
  messages: {
    noTypes:
      "dialed/measures-door needs type information: run it with typed linting.",
    stored:
      "`{{name}}` is a stored value, {{how}} by hand here. Hand it to the measures door (src/lib/contracts/measures.ts: `measuredLine`, `distanceForms`, `formatTemp`), which converts it to the runner's units and says it in words. If this is not a measure on a page, say why on the line before: `// measures-door -- <reason>`.",
    conversion:
      "{{value}} is a unit conversion. Convert through the door (`tempInUnit`, `unitToC`, `metresPer` in src/lib/contracts/), so a unit is defined once. If this is not one, name it as the constant it is, or say why on the line before: `// measures-door -- <reason>`.",
    mark: "A unit mark ({{mark}}) typed as text skips the runner's units and a screen reader's words. Draw the measure with the door (`measuredLine`, `distanceForms`, `tempUnitMark`), or key the text by unit. If this is not a measure on a page, say why on the line before: `// measures-door -- <reason>`.",
    unitKey:
      "`{{key}}` is a unit's key printed as its mark, which a screen reader spells out. Take the mark and its words from the door (`tempUnitMark`, `distanceForms`, `paceUnit`). If this is not a measure on a page, say why on the line before: `// measures-door -- <reason>`.",
    drawnOnly:
      "`{{name}}` draws a measure with no spoken form, so a screen reader reads its letters. Take a pair from the door instead: {{pair}}, rendered with `ui/Spoken`. If this is not a measure on a page, say why on the line before: `// measures-door -- <reason>`.",
    shortReason:
      "A `measures-door` opt-out gives its reason after `--`, in at least {{min}} characters: why this is not a measure on a page.",
    unused:
      "This `measures-door` opt-out is on the line before nothing the rule reports. Remove it, or move it to the line before the measure.",
  },
};

function findAll(
  checker: ts.TypeChecker,
  sourceFile: ts.SourceFile,
): readonly Found[] {
  const checks = createChecks(checker);
  const found: Found[] = [];
  const add = (site: Found | undefined): void => {
    if (site !== undefined) found.push(site);
  };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
      add(checks.storedValue(node));
      add(checks.unitKey(node));
    }
    if (ts.isIdentifier(node)) add(checks.drawnOnly(node));
    add(conversion(node));
    add(typedMark(node));
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

function checkFile(
  context: Rule.RuleContext,
  program: ts.Program,
  sourceFile: ts.SourceFile,
  report: Report,
): void {
  const used = new Map<number, string>();
  for (const site of findAll(program.getTypeChecker(), sourceFile)) {
    const optOut =
      optOutAbove(MARKER, site.node) ??
      optOutAbove(MARKER, anchorOf(site.node));
    if (optOut === undefined) report(site.node, site.messageId, site.data);
    else used.set(optOut.line, optOut.reason);
  }
  reportMarkers(context, sourceFile, MARKER, used);
}

export const measuresDoor = typedRule(
  meta,
  (context, program, sourceFile, report) => {
    if (!isDoor(context.filename)) {
      checkFile(context, program, sourceFile, report);
    }
  },
);
