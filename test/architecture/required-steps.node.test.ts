/**
 * A step every caller hands in is required (#1589, design 341).
 *
 * A module cannot import another module's blur, purge or server function,
 * so a route or a queue entry hands it in. Where that parameter is
 * optional, a caller that leaves it out compiles and the step is skipped
 * without a word: #100 (photos uploaded without the blur) and #288 (an
 * imported run's weather never attached). Routes are outside the mutation
 * ratchet and a consumer's tests hand in their own dependencies, so the
 * type is what holds this wiring, and this scan reads the types for it.
 *
 * A _step_ is an optional property or parameter (`name?:`, or a default)
 * declared in `src/` whose type is callable, a render slot (`ReactNode`),
 * or an object declared in `src/` with a callable member. Every place in
 * `src/` that hands a value to something with the step is a _site_: a
 * call argument, a JSX element, a typed initializer, a return, an object
 * nested in one of those, an assignment. At each, the step is supplied,
 * omitted, maybe supplied (its value may be `undefined`), forwarded from
 * another optional step, or the same member handed along (a spread),
 * which is no site of its own. It reports:
 *
 * 1. a step every production site supplies, counting a forward as
 *    supplied only when the step it forwards is one: make it required;
 * 2. a step no production site supplies, where nothing stands in (no
 *    default parameter, and some read is not the left of `??`): wire it,
 *    delete it, or write the real default.
 *
 * A step some production sites supply and others leave out is optional in
 * earnest and is not reported. One that stays optional though the count
 * says otherwise carries `// optional-step -- <why, 20+ characters>` on
 * the line before its declaration; a marker on a step the scan would not
 * report is itself reported.
 *
 * Not covered: an optional value (a cursor, a flag), and a required key
 * typed `T | undefined`, which a caller cannot leave out by forgetting. A
 * forward through such a key is a value that may be `undefined`.
 *
 * `NOT_YET_REQUIRED` lists what the scan reported when it landed. It only
 * shrinks (#1613 burns it down): a report not on it fails, and so does a
 * listed report the scan no longer makes.
 *
 * In the `node` project because it builds a TypeScript program from disk,
 * as `counted-plurals.node.test.ts` does.
 */
import ts from "typescript";
import { describe, expect, it } from "vitest";

const CONFIG = ts.getParsedCommandLineOfConfigFile(
  "tsconfig.json",
  {},
  {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new Error(
        ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"),
      );
    },
  },
);

const OPTIONS: ts.CompilerOptions = { ...CONFIG?.options, noEmit: true };

const ROOT = process.cwd();

/**
 * What the app ships: `src/`, less the generated route tree.
 */
const SOURCES = (CONFIG?.fileNames ?? []).filter(
  (name) => name.startsWith(`${ROOT}/src/`) && !name.endsWith(".gen.ts"),
);

const MARKER = /^\s*\/\/ optional-step(?: -- (?<reason>.*))?$/u;
const SHORTEST_REASON = 20;
const SLOT = /\bReact(?:Node|Element)\b|\bJSX\.Element\b/u;

const EVERY_SITE = "every production site supplies it";
const NO_SITE = "no production site supplies it";

type Declaration = ts.PropertySignature | ts.ParameterDeclaration;

/**
 * What one site does with one step.
 */
type Found =
  | { how: "supplied" | "omitted" | "maybe" | "along" }
  | { how: "forward"; from: ts.Node };

type Site = Exclude<Found, { how: "along" }>;

const SUPPLIED: Found = { how: "supplied" };
const OMITTED: Found = { how: "omitted" };
const MAYBE: Found = { how: "maybe" };
const ALONG: Found = { how: "along" };

interface Step {
  declaration: Declaration;
  sites: Site[];
}

/**
 * A program whose production files are those under `<root>/src/`.
 */
interface Scope {
  program: ts.Program;
  checker: ts.TypeChecker;
  isProduction: (node: ts.Node) => boolean;
  relative: (node: ts.Node) => string;
}

function scopeOf(program: ts.Program, root: string): Scope {
  return {
    program,
    checker: program.getTypeChecker(),
    isProduction: (node) =>
      node.getSourceFile().fileName.startsWith(`${root}/src/`),
    relative: (node) => node.getSourceFile().fileName.replace(`${root}/`, ""),
  };
}

function productionFiles(scope: Scope): ts.SourceFile[] {
  return scope.program
    .getSourceFiles()
    .filter((source) => scope.isProduction(source));
}

/**
 * Where `symbol` is declared. A mapped type's member (`Readonly<Props>`'s)
 * has no value declaration, only its source's.
 */
function declarationOf(symbol: ts.Symbol | undefined): ts.Node | undefined {
  return symbol?.valueDeclaration ?? symbol?.declarations?.[0];
}

/**
 * `value` without the parentheses, `as`, `satisfies` and `!` around it.
 */
function unwrap(value: ts.Expression): ts.Expression {
  return ts.isParenthesizedExpression(value) ||
    ts.isAsExpression(value) ||
    ts.isSatisfiesExpression(value) ||
    ts.isNonNullExpression(value)
    ? unwrap(value.expression)
    : value;
}

function isUndefinable(type: ts.Type): boolean {
  const members = type.isUnion() ? type.types : [type];
  return members.some(
    (member) =>
      (member.flags & (ts.TypeFlags.Undefined | ts.TypeFlags.Void)) !== 0,
  );
}

function isCallable(checker: ts.TypeChecker, type: ts.Type): boolean {
  return checker.getNonNullableType(type).getCallSignatures().length > 0;
}

function isSlot(declaration: ts.Node | undefined): boolean {
  return (
    declaration !== undefined &&
    (ts.isPropertySignature(declaration) || ts.isParameter(declaration)) &&
    SLOT.test(declaration.type?.getText() ?? "")
  );
}

/**
 * Callable, a render slot, or an object declared in `src/` with a
 * callable member.
 */
function isStepType(scope: Scope, declaration: Declaration): boolean {
  if (isSlot(declaration)) return true;
  const { checker } = scope;
  const type = checker.getNonNullableType(
    checker.getTypeAtLocation(declaration),
  );
  if (isCallable(checker, type)) return true;
  if (type.isUnion()) return false;
  return type
    .getProperties()
    .some(
      (property) =>
        property.declarations?.some((one) => scope.isProduction(one)) ===
          true && isCallable(checker, checker.getTypeOfSymbol(property)),
    );
}

function isOptionalDeclaration(node: ts.Node): node is Declaration {
  return ts.isPropertySignature(node)
    ? node.questionToken !== undefined
    : ts.isParameter(node) &&
        node.dotDotDotToken === undefined &&
        (node.questionToken !== undefined || node.initializer !== undefined);
}

class Census {
  private readonly notSteps = new Set<ts.Node>();
  readonly steps = new Map<ts.Node, Step>();

  constructor(readonly scope: Scope) {}

  /**
   * The step `node` declares, if it is one: optional, in `src/`, and of a
   * step's type.
   */
  stepAt(node: ts.Node | undefined): Step | undefined {
    if (node === undefined || this.notSteps.has(node)) return undefined;
    const known = this.steps.get(node);
    if (known !== undefined) return known;
    if (
      isOptionalDeclaration(node) &&
      this.scope.isProduction(node) &&
      isStepType(this.scope, node)
    ) {
      const step = { declaration: node, sites: [] };
      this.steps.set(node, step);
      return step;
    }
    this.notSteps.add(node);
    return undefined;
  }

  note(step: Step, at: ts.Node, found: Found): void {
    if (found.how !== "along" && this.scope.isProduction(at)) {
      step.sites.push(found);
    }
  }
}

/**
 * The declaration `value` reads: `props.onStale`'s member, a parameter,
 * or, for a destructured `onStale` with no default, its member.
 */
function readFrom(census: Census, value: ts.Expression): ts.Node | undefined {
  const { checker } = census.scope;
  if (ts.isPropertyAccessExpression(value)) {
    return declarationOf(checker.getSymbolAtLocation(value.name));
  }
  if (!ts.isIdentifier(value)) return undefined;
  const declaration = declarationOf(checker.getSymbolAtLocation(value));
  if (declaration === undefined || !ts.isBindingElement(declaration)) {
    return declaration;
  }
  if (declaration.initializer !== undefined) return undefined;
  return memberBound(census, declaration);
}

function memberBound(
  census: Census,
  binding: ts.BindingElement,
): ts.Node | undefined {
  const name = (binding.propertyName ?? binding.name).getText();
  return declarationOf(
    census.scope.checker.getTypeAtLocation(binding.parent).getProperty(name),
  );
}

/**
 * What `value` hands to `wanted`.
 */
function foundIn(
  census: Census,
  value: ts.Expression,
  wanted: ts.Node | undefined,
): Found {
  const from = readFrom(census, value);
  if (from !== undefined && from === wanted) return ALONG;
  if (from !== undefined && census.stepAt(from) !== undefined) {
    return { how: "forward", from };
  }
  if (isSlot(wanted)) return isSlotFilled(census, value) ? SUPPLIED : MAYBE;
  return isUndefinable(census.scope.checker.getTypeAtLocation(value))
    ? MAYBE
    : SUPPLIED;
}

function isMarkup(value: ts.Expression): boolean {
  return (
    ts.isJsxElement(value) ||
    ts.isJsxSelfClosingElement(value) ||
    ts.isJsxFragment(value) ||
    ts.isStringLiteralLike(value) ||
    ts.isTemplateExpression(value)
  );
}

/**
 * `ReactNode` admits `undefined`, so a slot's type says nothing about
 * whether a value fills it. JSX or text fills it, and so does a name
 * bound to them or to a required slot; anything else (a call, a ternary)
 * may be empty.
 */
function isSlotFilled(census: Census, value: ts.Expression): boolean {
  const inner = unwrap(value);
  if (isMarkup(inner)) return true;
  if (!ts.isIdentifier(inner)) return false;
  const declaration = declarationOf(
    census.scope.checker.getSymbolAtLocation(inner),
  );
  if (declaration !== undefined && ts.isVariableDeclaration(declaration)) {
    return (
      declaration.initializer !== undefined &&
      isSlotFilled(census, declaration.initializer)
    );
  }
  const bound = readFrom(census, inner);
  return bound !== undefined && isRequiredDeclaration(bound);
}

function isRequiredDeclaration(node: ts.Node): boolean {
  return ts.isPropertySignature(node)
    ? node.questionToken === undefined
    : ts.isParameter(node) &&
        node.questionToken === undefined &&
        node.initializer === undefined;
}

/**
 * What a value hands in for one wanted member.
 */
type Given = (wanted: ts.Symbol) => Found;

/**
 * The object types a value may be: a conditional spread's
 * `false | { poll }` is `{ poll }` or nothing.
 */
function objectsOf(type: ts.Type): readonly ts.Type[] {
  return type.isUnion()
    ? type.types.filter(
        (member) =>
          (member.flags & ts.TypeFlags.Object) !== 0 || member.isIntersection(),
      )
    : [type];
}

function fromType(census: Census, value: ts.Node): Given {
  const { checker } = census.scope;
  const objects = objectsOf(
    checker.getNonNullableType(checker.getTypeAtLocation(value)),
  );
  return (wanted) => {
    const found = objects.map((object) => object.getProperty(wanted.name));
    const [property] = found;
    if (found.every((one) => one === undefined)) return OMITTED;
    if (property === undefined || found.includes(undefined)) return MAYBE;
    if (declarationOf(property) === declarationOf(wanted)) return ALONG;
    const isOptional = (property.flags & ts.SymbolFlags.Optional) !== 0;
    return isOptional ||
      isUndefinable(checker.getTypeOfSymbolAtLocation(property, value))
      ? MAYBE
      : SUPPLIED;
  };
}

/**
 * The later of two readings of one member: a spread that lacks it leaves
 * the earlier one standing.
 */
function later(earlier: Found, next: Found): Found {
  return next === OMITTED ? earlier : next;
}

function fromObject(
  census: Census,
  literal: ts.ObjectLiteralExpression,
): Given {
  return (wanted) => {
    let found = OMITTED;
    for (const property of literal.properties) {
      if (ts.isSpreadAssignment(property)) {
        found = later(found, fromType(census, property.expression)(wanted));
      } else if (property.name.getText() === wanted.name) {
        found = foundInProperty(census, property, declarationOf(wanted));
      }
    }
    return found;
  };
}

function foundInProperty(
  census: Census,
  property: ts.ObjectLiteralElementLike,
  wanted: ts.Node | undefined,
): Found {
  if (ts.isPropertyAssignment(property)) {
    return foundIn(census, property.initializer, wanted);
  }
  return ts.isShorthandPropertyAssignment(property)
    ? foundIn(census, property.name, wanted)
    : SUPPLIED;
}

function hasChildren(attributes: ts.JsxAttributes): boolean {
  const opening = attributes.parent;
  return (
    ts.isJsxOpeningElement(opening) &&
    opening.parent.children.some(
      (child) => !ts.isJsxText(child) || child.text.trim() !== "",
    )
  );
}

function fromJsx(census: Census, attributes: ts.JsxAttributes): Given {
  return (wanted) => {
    let found = OMITTED;
    for (const attribute of attributes.properties) {
      if (ts.isJsxSpreadAttribute(attribute)) {
        found = later(found, fromType(census, attribute.expression)(wanted));
      } else if (attribute.name.getText() === wanted.name) {
        found = foundInAttribute(census, attribute, declarationOf(wanted));
      }
    }
    return found === OMITTED &&
      wanted.name === "children" &&
      hasChildren(attributes)
      ? SUPPLIED
      : found;
  };
}

function foundInAttribute(
  census: Census,
  attribute: ts.JsxAttribute,
  wanted: ts.Node | undefined,
): Found {
  const value = attribute.initializer;
  if (value === undefined || !ts.isJsxExpression(value)) return SUPPLIED;
  return value.expression === undefined
    ? MAYBE
    : foundIn(census, value.expression, wanted);
}

function givenFor(census: Census, value: ts.Expression): Given {
  const inner = unwrap(value);
  return ts.isObjectLiteralExpression(inner)
    ? fromObject(census, inner)
    : fromType(census, value);
}

/**
 * One site: `given` hands a value to something of type `target`.
 */
function site(
  census: Census,
  at: ts.Node,
  given: Given,
  target: ts.Type | undefined,
): void {
  if (target === undefined) return;
  const properties = census.scope.checker
    .getNonNullableType(target)
    .getProperties();
  for (const wanted of properties) {
    const step = census.stepAt(declarationOf(wanted));
    if (step !== undefined) census.note(step, at, given(wanted));
  }
}

/**
 * The values `value` may be, one per branch of a ternary.
 */
function branches(value: ts.Expression): ts.Expression[] {
  const inner = unwrap(value);
  return ts.isConditionalExpression(inner)
    ? [...branches(inner.whenTrue), ...branches(inner.whenFalse)]
    : [inner];
}

/**
 * `value` handed to something of type `target`: a site per branch.
 */
function valueSite(
  census: Census,
  value: ts.Expression,
  target: ts.Type | undefined,
): void {
  for (const branch of branches(value)) {
    site(census, branch, givenFor(census, branch), target);
  }
}

function visitCall(census: Census, call: ts.CallExpression): void {
  const { checker } = census.scope;
  const signature = checker.getResolvedSignature(call);
  if (signature === undefined) return;
  for (const [index, parameter] of signature.parameters.entries()) {
    const argument = call.arguments[index];
    const step = census.stepAt(declarationOf(parameter));
    if (step !== undefined) {
      census.note(
        step,
        call,
        argument === undefined
          ? OMITTED
          : foundIn(census, argument, step.declaration),
      );
    }
    if (argument !== undefined) {
      valueSite(
        census,
        argument,
        checker.getTypeOfSymbolAtLocation(parameter, call),
      );
    }
  }
}

function isIntrinsic(element: ts.JsxOpeningLikeElement): boolean {
  return /^[a-z]/u.test(element.tagName.getText());
}

const PASSES_THROUGH = new Set([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

function isWrapping(parent: ts.Node, node: ts.Expression): boolean {
  return (
    ts.isParenthesizedExpression(parent) ||
    ts.isAsExpression(parent) ||
    ts.isSatisfiesExpression(parent) ||
    (ts.isConditionalExpression(parent) && parent.condition !== node) ||
    (ts.isBinaryExpression(parent) &&
      parent.right === node &&
      PASSES_THROUGH.has(parent.operatorToken.kind))
  );
}

/**
 * The expression a value is part of, climbing parentheses, a ternary's
 * branches and the right of `&&`, `||` and `??`.
 */
function valueRoot(node: ts.Expression): ts.Expression {
  const parent = node.parent;
  return isWrapping(parent, node) && ts.isExpression(parent)
    ? valueRoot(parent)
    : node;
}

/**
 * A value whose target is its contextual type: what a function returns.
 */
function returned(node: ts.Node): ts.Expression | undefined {
  if (ts.isReturnStatement(node)) return node.expression;
  return ts.isArrowFunction(node) && !ts.isBlock(node.body)
    ? node.body
    : undefined;
}

/**
 * A value another visit reads: a call's argument, a typed initializer, a
 * returned value, or a spread (read by type where it is spread). Or no
 * site at all: a parameter's default, which stands in only when a caller
 * leaves the holder out, and the holder's own step counts that.
 */
function isReadElsewhere(root: ts.Expression): boolean {
  const parent = root.parent;
  return (
    (ts.isCallExpression(parent) && parent.arguments.includes(root)) ||
    (ts.isVariableDeclaration(parent) && parent.type !== undefined) ||
    returned(parent) === root ||
    ts.isSpreadAssignment(parent) ||
    ts.isSpreadElement(parent) ||
    ts.isJsxSpreadAttribute(parent) ||
    ts.isParameter(parent) ||
    ts.isBindingElement(parent)
  );
}

const ASSIGNS = new Set([
  ts.SyntaxKind.EqualsToken,
  ts.SyntaxKind.QuestionQuestionEqualsToken,
  ts.SyntaxKind.BarBarEqualsToken,
]);

/**
 * `holder.step = value` (or `??=`) supplies the step there.
 */
function visitAssignment(census: Census, node: ts.BinaryExpression): void {
  if (
    !ASSIGNS.has(node.operatorToken.kind) ||
    !ts.isPropertyAccessExpression(node.left)
  ) {
    return;
  }
  const step = census.stepAt(readFrom(census, node.left));
  if (step !== undefined) {
    census.note(step, node, foundIn(census, node.right, step.declaration));
  }
}

function visitNode(census: Census, node: ts.Node): void {
  const { checker } = census.scope;
  if (ts.isCallExpression(node)) {
    visitCall(census, node);
  } else if (ts.isBinaryExpression(node)) {
    visitAssignment(census, node);
  } else if (
    (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
    !isIntrinsic(node)
  ) {
    site(
      census,
      node,
      fromJsx(census, node.attributes),
      checker.getContextualType(node.attributes),
    );
  } else if (ts.isVariableDeclaration(node) && node.type && node.initializer) {
    valueSite(census, node.initializer, checker.getTypeFromTypeNode(node.type));
  } else if (
    ts.isObjectLiteralExpression(node) &&
    !isReadElsewhere(valueRoot(node))
  ) {
    site(
      census,
      node,
      fromObject(census, node),
      checker.getContextualType(node),
    );
  }
}

function visit(census: Census, node: ts.Node): void {
  visitNode(census, node);
  const value = returned(node);
  if (value !== undefined && !ts.isCallExpression(value)) {
    valueSite(census, value, census.scope.checker.getContextualType(value));
  }
  ts.forEachChild(node, (child) => {
    visit(census, child);
  });
}

/**
 * Handing a step to another holder, or naming it in a declaration or
 * as `x.step`'s right side, is not a read of it.
 */
function isHandedOn(node: ts.Expression): boolean {
  const parent = node.parent;
  return (
    ts.isPropertyAssignment(parent) ||
    ts.isShorthandPropertyAssignment(parent) ||
    (ts.isJsxExpression(parent) && ts.isJsxAttribute(parent.parent)) ||
    (ts.isCallExpression(parent) && parent.arguments.includes(node)) ||
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    ts.isBindingElement(parent) ||
    ts.isParameter(parent) ||
    ts.isPropertySignature(parent)
  );
}

function isLeftOfDefault(node: ts.Expression): boolean {
  const parent = node.parent;
  return (
    ts.isBinaryExpression(parent) &&
    parent.left === node &&
    parent.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  );
}

/**
 * Each step's reads: `true` where the read stands in a default
 * (`step ?? fallback`, or a destructuring default), `false` otherwise.
 */
function readsOf(census: Census): Map<ts.Node, boolean[]> {
  const reads = new Map<ts.Node, boolean[]>();
  const record = (declaration: ts.Node | undefined, isDefault: boolean) => {
    if (declaration === undefined || !census.steps.has(declaration)) return;
    reads.set(declaration, [...(reads.get(declaration) ?? []), isDefault]);
  };
  const walk = (node: ts.Node): void => {
    if (ts.isBindingElement(node) && node.initializer !== undefined) {
      record(memberBound(census, node), true);
    } else if (
      (ts.isPropertyAccessExpression(node) || ts.isIdentifier(node)) &&
      !isHandedOn(node)
    ) {
      record(readFrom(census, node), isLeftOfDefault(node));
    }
    ts.forEachChild(node, walk);
  };
  for (const source of productionFiles(census.scope)) walk(source);
  return reads;
}

function count(step: Step, how: Site["how"]): number {
  return step.sites.filter((one) => one.how === how).length;
}

function isForwardFromOutside(one: Site, supplied: Set<Step>, census: Census) {
  if (one.how !== "forward") return false;
  const from = census.steps.get(one.from);
  return from === undefined || !supplied.has(from);
}

/**
 * Finding 1, read whole along forwards: the steps every production site
 * supplies, a forward counting only from a step that is itself one.
 */
function everySiteSupplies(census: Census): Set<Step> {
  // A loop, not a spread or `.toArray()`: see measures.test.ts's note.
  const supplied = new Set<Step>();
  for (const step of census.steps.values()) {
    if (
      step.sites.length > 0 &&
      count(step, "omitted") === 0 &&
      count(step, "maybe") === 0
    ) {
      supplied.add(step);
    }
  }
  let isChanged = true;
  while (isChanged) {
    isChanged = false;
    for (const step of supplied) {
      if (
        step.sites.every((one) => !isForwardFromOutside(one, supplied, census))
      ) {
        continue;
      }

      supplied.delete(step);
      isChanged = true;
    }
  }
  return supplied;
}

/**
 * Finding 2: no production site supplies it, and nothing stands in.
 */
function isUnsupplied(
  step: Step,
  reads: ReadonlyMap<ts.Node, readonly boolean[]>,
): boolean {
  const isDefaultParameter =
    ts.isParameter(step.declaration) &&
    step.declaration.initializer !== undefined;
  return (
    count(step, "omitted") > 0 &&
    count(step, "omitted") === step.sites.length &&
    !isDefaultParameter &&
    (reads.get(step.declaration) ?? []).includes(false)
  );
}

function functionName(node: ts.Node): string {
  if (
    (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node)) &&
    node.name !== undefined
  ) {
    return node.name.getText();
  }
  const parent = node.parent;
  return ts.isVariableDeclaration(parent) ? parent.name.getText() : "<fn>";
}

function typeLiteralName(literal: ts.Node): string {
  let at: ts.Node = literal.parent;
  while (ts.isTypeNode(at) && !ts.isTypeLiteralNode(at)) at = at.parent;
  if (ts.isTypeAliasDeclaration(at)) return at.name.getText();
  return ts.isParameter(at) ? `${functionName(at.parent)}()` : "<type>";
}

/**
 * `file#Holder.step`, or `file#fn(parameter)`.
 */
function nameOf(scope: Scope, declaration: Declaration): string {
  const file = scope.relative(declaration);
  const name = declaration.name.getText();
  if (ts.isParameter(declaration)) {
    return `${file}#${functionName(declaration.parent)}(${name})`;
  }
  const owner = declaration.parent;
  const holder = ts.isInterfaceDeclaration(owner)
    ? owner.name.getText()
    : typeLiteralName(owner);
  return `${file}#${holder}.${name}`;
}

function lineOf(scope: Scope, node: ts.Node): string {
  const source = node.getSourceFile();
  const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
  return `${scope.relative(node)}:${String(line)}`;
}

interface Marker {
  at: string;
  reason: string;
}

/**
 * Each `// optional-step` marker in production, by the line it stands
 * before.
 */
function markersOf(scope: Scope): Map<string, Marker> {
  const markers = new Map<string, Marker>();
  for (const source of productionFiles(scope)) {
    for (const [index, line] of source.text.split("\n").entries()) {
      const match = MARKER.exec(line);
      if (match === null) continue;
      const file = scope.relative(source);
      markers.set(`${file}:${String(index + 2)}`, {
        at: `${file}:${String(index + 1)}`,
        reason: match.groups?.reason ?? "",
      });
    }
  }
  return markers;
}

function findingOf(
  step: Step,
  supplied: Set<Step>,
  reads: ReadonlyMap<ts.Node, readonly boolean[]>,
): string | undefined {
  if (supplied.has(step)) return EVERY_SITE;
  return isUnsupplied(step, reads) ? NO_SITE : undefined;
}

/**
 * What a step's marker, if it has one, makes of its finding.
 */
function marked(finding: string | undefined, reason: string | undefined) {
  if (reason === undefined) return finding;
  if (reason.length < SHORTEST_REASON) {
    return `its marker needs a reason of ${String(SHORTEST_REASON)}+ characters`;
  }
  return finding === undefined
    ? "a marker on a step the scan does not report"
    : undefined;
}

/**
 * Every finding in `scope`, as `<file>#<holder>.<step>: <finding>`.
 */
function findings(scope: Scope): string[] {
  const census = new Census(scope);
  for (const source of productionFiles(scope)) visit(census, source);
  const reads = readsOf(census);
  const supplied = everySiteSupplies(census);
  const markers = markersOf(scope);
  const out: string[] = [];
  for (const step of census.steps.values()) {
    const at = lineOf(scope, step.declaration);
    const finding = marked(
      findingOf(step, supplied, reads),
      markers.get(at)?.reason,
    );
    markers.delete(at);
    if (finding !== undefined) {
      out.push(`${nameOf(scope, step.declaration)}: ${finding}`);
    }
  }
  for (const marker of markers.values()) {
    out.push(`${marker.at}: a marker on no optional step`);
  }
  return out.toSorted((a, b) => a.localeCompare(b));
}

/**
 * The reports not on `list`, and the listed ones no longer made.
 */
function listProblems(
  reported: readonly string[],
  list: readonly string[],
): { unlisted: string[]; stale: string[] } {
  return {
    unlisted: reported.filter((one) => !list.includes(one)),
    stale: list.filter((one) => !reported.includes(one)),
  };
}

const PROBE = `${ROOT}/__probe__`;

/**
 * `files` (paths under `src/` and `test/`) as a program read from memory,
 * so the checker answers for them as it does for the app, React's types
 * included.
 */
function probe(files: Readonly<Record<string, string>>): string[] {
  const contents = new Map(
    Object.entries(files).map(([name, code]) => [`${PROBE}/${name}`, code]),
  );
  const host = ts.createCompilerHost(OPTIONS);
  const readFile = host.readFile.bind(host);
  host.readFile = (name) => contents.get(name) ?? readFile(name);
  host.fileExists = (name) => contents.has(name) || ts.sys.fileExists(name);
  host.directoryExists = (name) =>
    name.startsWith(PROBE) || ts.sys.directoryExists(name);
  const program = ts.createProgram(
    Object.keys(files).map((name) => `${PROBE}/${name}`),
    OPTIONS,
    host,
  );
  return findings(scopeOf(program, PROBE));
}

/**
 * The steps the scan reported when it landed, each to be made required,
 * wired or deleted (#1613). Only ever remove a line.
 */
const NOT_YET_REQUIRED: readonly string[] = [
  "src/modules/account/data/components/Leaving.tsx#Leaving().onStale: every production site supplies it",
  "src/modules/account/handles/components/HandleForm.tsx#HandleForm().onStale: every production site supplies it",
  "src/modules/account/handles/components/OnboardingHandle.tsx#OnboardingHandle().onStale: every production site supplies it",
  "src/modules/account/verification/verification.ts#confirmEmail(options): every production site supplies it",
  "src/modules/account/verification/verification.ts#ConfirmOptions.report: every production site supplies it",
  "src/modules/auth/components/auth-page.tsx#AuthPage().crossLink: every production site supplies it",
  "src/modules/auth/components/SystemState.tsx#NotFound().loadBell: every production site supplies it",
  "src/modules/auth/components/SystemState.tsx#NotFoundState().loadBell: every production site supplies it",
  "src/modules/auth/components/SystemState.tsx#RouteFailed().loadBell: every production site supplies it",
  "src/modules/closet/components/AddPiece.tsx#Opened.link: every production site supplies it",
  "src/modules/closet/components/ClosetGrid.tsx#ClosetGridProps.onSearch: every production site supplies it",
  "src/modules/closet/components/GarmentDetail.tsx#GarmentDetailProps.bandCount: every production site supplies it",
  "src/modules/closet/components/GarmentDetail.tsx#GarmentDetailProps.correction: every production site supplies it",
  "src/modules/closet/components/GarmentDetail.tsx#GarmentDetailProps.photoChecking: every production site supplies it",
  "src/modules/closet/components/WorksAt.tsx#WorksAtHeading().children: every production site supplies it",
  "src/modules/closet/drafts/components/PasteBox.tsx#PasteBox().children: every production site supplies it",
  "src/modules/closet/photos.ts#removeItemPhoto(report): every production site supplies it",
  "src/modules/closet/photos.ts#uploadItemPhoto(report): every production site supplies it",
  "src/modules/dispatch/scheduled.ts#handleScheduled().upkeep: every production site supplies it",
  "src/modules/email/deliver.ts#deliverEmail(deps): every production site supplies it",
  "src/modules/email/deliver.ts#deliverOwedEmail(deps): every production site supplies it",
  "src/modules/enrichment/fetch-page.ts#FetchOptions.fetchImpl: every production site supplies it",
  "src/modules/feed/entries/components/EntryDetail.tsx#EntryDetailProps.reportAffordance: every production site supplies it",
  "src/modules/feed/entries/components/PhotoSlot.tsx#PhotoSlot().overlay: every production site supplies it",
  "src/modules/feed/following/components/ReportFoot.tsx#ReportFoot().children: every production site supplies it",
  "src/modules/onboarding/components/NamePieces.tsx#NamePieces().onStale: every production site supplies it",
  "src/modules/onboarding/components/NameRowForm.tsx#NameRowFormProps.onStale: every production site supplies it",
  "src/modules/onboarding/components/PrivateRunLine.tsx#TotalsHold.onStale: every production site supplies it",
  "src/modules/onboarding/components/PublicProfileSwitches.tsx#PublicProfileSwitches().onAnnounce: every production site supplies it",
  "src/modules/onboarding/components/saved-switch.tsx#SavedSwitchRowProps.onStale: every production site supplies it",
  "src/modules/onboarding/components/Settings.tsx#NotificationSettings().onStale: every production site supplies it",
  "src/modules/onboarding/components/Settings.tsx#SharingForm().onStatus: every production site supplies it",
  "src/modules/onboarding/components/SettingsSubPage.tsx#SectionPageProps.onStale: every production site supplies it",
  "src/modules/onboarding/components/TotalsSwitch.tsx#TotalsSwitchProps.onStale: every production site supplies it",
  "src/modules/ops/edge/turnstile.ts#verifyTurnstile(fetchImpl): every production site supplies it",
  "src/modules/runs/strava/components/StravaConnect.tsx#StravaConnectProps.onStale: every production site supplies it",
  "src/modules/safety/blur/components/PhotoBlur.tsx#PhotoBlur().onAnnounce: every production site supplies it",
  "src/modules/safety/reports/components/BlockedRunners.tsx#BlockedRunnersProps.onStale: every production site supplies it",
  "src/modules/safety/review/components/ReviewQueue.tsx#ReviewQueue().decideMatch: every production site supplies it",
  "src/modules/safety/review/components/ReviewQueue.tsx#ReviewQueue().reporters: every production site supplies it",
  "src/modules/safety/review/review.ts#pendingReviewQueue().copies: every production site supplies it",
  "src/modules/safety/runners/bans.ts#banUser(also): every production site supplies it",
  "src/modules/safety/runners/bans.ts#banUser(settle): every production site supplies it",
  "src/modules/safety/runners/bans.ts#unbanUser().deletion: every production site supplies it",
  "src/modules/safety/runners/bans.ts#unbanUser().reopening: every production site supplies it",
  "src/modules/safety/takedowns/components/RemovalRequests.tsx#RemovalRequests().decideMatch: every production site supplies it",
  "src/modules/safety/takedowns/components/TakedownBlocks.tsx#TakedownBlocks().onStale: every production site supplies it",
  "src/modules/weather/zone.ts#timeZoneAt(spend): every production site supplies it",
  "src/ui/DeskForm.tsx#DeskForm().children: every production site supplies it",
  "src/ui/form.tsx#FailureBand().children: no production site supplies it",
  "src/ui/form.tsx#TextAreaFieldProps.hint: every production site supplies it",
  "src/ui/Page.tsx#Page().headingAction: no production site supplies it",
  "src/ui/ScrollRegion.tsx#ScrollRegion().onScroll: every production site supplies it",
];

describe("#1589 · a step every caller hands in is required", () => {
  const reported = findings(scopeOf(ts.createProgram(SOURCES, OPTIONS), ROOT));

  it("reads the app's source, so the cases below are not vacuous", () => {
    expect(SOURCES.length).toBeGreaterThan(500);
    expect(reported.length).toBeGreaterThan(0);
  });

  it("reports nothing in src/ beyond the list, and the list only shrinks", () => {
    expect(listProblems(reported, NOT_YET_REQUIRED)).toStrictEqual({
      unlisted: [],
      stale: [],
    });
  });

  it("fails a new report and a listed one no longer made", () => {
    expect(
      listProblems(["a: new", "b: kept"], ["b: kept", "c: fixed"]),
    ).toStrictEqual({
      unlisted: ["a: new"],
      stale: ["c: fixed"],
    });
  });
});

describe("#1589 · how the scan reads a site", () => {
  it("reports a callable, a slot and a bundle every site supplies, through JSX, an Omit<> spread and an unannotated factory", () => {
    expect(
      probe({
        "src/ui.tsx": `
          import type { JSX, ReactNode } from "react";
          export type PhotoStep = (file: File) => ReactNode;
          export interface Actions { decide: () => void }
          export interface DetailProps {
            id: string;
            renderStep?: PhotoStep | undefined;
            report?: ReactNode;
            actions?: Actions | undefined;
          }
          export function Detail(props: Readonly<DetailProps>): JSX.Element {
            return <p>{ props.id }{ props.report }{props.renderStep?.(new File([], "x"))}{props.actions === undefined ? "" : "a"}</p>;
          }
          export interface FormProps { save: () => void; back?: ReactNode }
          export function Form(props: Readonly<FormProps>): JSX.Element {
            return <p>{ props.back }</p>;
          }
          export function Add({ form }: Readonly<{ form: Omit<FormProps, "save"> }>): JSX.Element {
            return <Form {...form} save={() => undefined} />;
          }
          export interface Deps { db: string; zone?: ((id: string) => string) | undefined }
          export function consume(deps: Deps): string {
            return deps.zone?.(deps.db) ?? "";
          }
        `,
        "src/routes.tsx": `
          import type { JSX } from "react";
          import { Add, Detail, consume, type PhotoStep } from "./ui";
          declare const blur: PhotoStep;
          export const A = (): JSX.Element => (
            <Detail id="a" renderStep={ blur } report={<p>Report</p>} actions={{ decide: () => undefined }} />
          );
          export const B = (): JSX.Element => (
            <Detail id="b" renderStep={ blur } report="Report" actions={{ decide: () => undefined }} />
          );
          export const C = (): JSX.Element => <Add form={{ back: <a href="/">Back</a> }} />;
          function deps() {
            return { db: "core", zone: (id: string) => id };
          }
          export const run = (): string => consume(deps());
        `,
        "test/ui.dom.test.tsx": `
          import { Detail } from "../src/ui";
          export const leftOut = <Detail id="t" />;
        `,
      }),
    ).toStrictEqual([
      `src/ui.tsx#Deps.zone: ${EVERY_SITE}`,
      `src/ui.tsx#DetailProps.actions: ${EVERY_SITE}`,
      `src/ui.tsx#DetailProps.renderStep: ${EVERY_SITE}`,
      `src/ui.tsx#DetailProps.report: ${EVERY_SITE}`,
      `src/ui.tsx#FormProps.back: ${EVERY_SITE}`,
    ]);
  });

  it("reports a step only a test supplies, as #288's attach was born", () => {
    expect(
      probe({
        "src/consumer.ts": `
          export interface ConsumerDeps {
            db: string;
            attach?: ((id: string) => Promise<void>) | undefined;
          }
          export async function consume(deps: ConsumerDeps): Promise<void> {
            await deps.attach?.(deps.db);
          }
        `,
        "src/queues.ts": `
          import { consume } from "./consumer";
          export const run = () => consume({ db: "core" });
        `,
        "test/consumer.test.ts": `
          import { consume } from "../src/consumer";
          export const t = consume({ db: "t", attach: async () => undefined });
        `,
      }),
    ).toStrictEqual([`src/consumer.ts#ConsumerDeps.attach: ${NO_SITE}`]);
  });

  it("is quiet for a mixed step, a value that may be undefined, a ?? default and a default parameter", () => {
    expect(
      probe({
        "src/deps.ts": `
          export interface Deps {
            db: string;
            mixed?: (() => void) | undefined;
            maybe?: (() => void) | undefined;
            seam?: (() => number) | undefined;
          }
          declare function live(): number;
          export function use(deps: Deps): number {
            deps.mixed?.();
            deps.maybe?.();
            return (deps.seam ?? live)();
          }
          export function fetchPage(url: string, spend: () => void = () => undefined): string {
            spend();
            return url;
          }
        `,
        "src/calls.ts": `
          import { fetchPage, use } from "./deps";
          declare function maybeFn(): (() => void) | undefined;
          export const a = use({ db: "a", mixed: () => undefined, maybe: maybeFn() });
          export const b = use({ db: "b", maybe: maybeFn() });
          export const c = fetchPage("x");
        `,
      }),
    ).toStrictEqual([]);
  });

  it("reads a forward along its chain, whole", () => {
    expect(
      probe({
        "src/ui.tsx": `
          import type { JSX } from "react";
          type OnStale = Readonly<{ onStale?: (() => void) | undefined }>;
          export function Inner({ onStale }: OnStale): JSX.Element {
            return <button type="button" onClick={() => onStale?.()}>Again</button>;
          }
          export function Outer({ onStale }: OnStale): JSX.Element {
            return <Inner onStale={ onStale } />;
          }
          type OnRead = Readonly<{ onRead?: (() => void) | undefined }>;
          export function Leaf({ onRead }: OnRead): JSX.Element {
            return <button type="button" onClick={() => onRead?.()}>Read</button>;
          }
          export function Mixed(props: OnRead): JSX.Element {
            return <Leaf onRead={ props.onRead } />;
          }
        `,
        "src/routes.tsx": `
          import type { JSX } from "react";
          import { Mixed, Outer } from "./ui";
          export const A = (): JSX.Element => <Outer onStale={() => undefined} />;
          export const B = (): JSX.Element => <Mixed onRead={() => undefined} />;
          export const C = (): JSX.Element => <Mixed />;
        `,
      }),
    ).toStrictEqual([`src/ui.tsx#OnStale.onStale: ${EVERY_SITE}`]);
  });

  it("lets a marker with a reason quiet a step, and reports a short reason or a marker on nothing", () => {
    expect(
      probe({
        "src/deps.ts": `
          export interface Deps {
            db: string;
            // optional-step -- a shared primitive with one caller so far
            zone?: ((id: string) => string) | undefined;
            // optional-step -- one caller
            other?: (() => void) | undefined;
            // optional-step -- marked though the callers differ on it
            mixed?: (() => void) | undefined;
          }
          export function use(deps: Deps): void {
            deps.zone?.(deps.db);
            deps.other?.();
            deps.mixed?.();
          }
          // optional-step -- a marker above something that is no step
          export const value = 1;
        `,
        "src/calls.ts": `
          import { use } from "./deps";
          use({ db: "a", zone: (id) => id, other: () => undefined, mixed: () => undefined });
          use({ db: "b", zone: (id) => id, other: () => undefined });
        `,
      }),
    ).toStrictEqual([
      "src/deps.ts:16: a marker on no optional step",
      "src/deps.ts#Deps.mixed: a marker on a step the scan does not report",
      `src/deps.ts#Deps.other: its marker needs a reason of ${String(SHORTEST_REASON)}+ characters`,
    ]);
  });
});
